import { Injectable, computed, inject, signal } from '@angular/core';
import { Subscription, liveQuery } from 'dexie';
import { Api, ApiError } from './api';
import { BillOptions, computeBill } from './billing';
import { Problem, ShopDb } from './db';
import { addDays, financialYear, indiaDay, milliText, newId, newToken, paiseText, toMilli, toPaise } from './format';
import {
  Category, Customer, Op, Payment, Product, Sale, ShopSummary, Unit, productChangesFromApi, productFromApi, productToApi, saleFromApi,
} from './models';

export interface CartLine {
  product: string | null;
  name: string;
  unit: Unit;
  qty: number;
  price: number;
  tax_bp: number;
  /** The item's price when it was added. While the two are equal, nobody has typed another price. */
  listed?: number;
}

export interface NewSale {
  lines: CartLine[];
  discount_type: 'amount' | 'percent';
  discount_value: number;
  payment: Payment;
  customer_name: string;
  customer_phone: string;
}

export class PlanEnded extends Error {}

const PUSH_SIZE = 40;
const KEEP_SALES_DAYS = 40;
const STUCK_TRIES = 20;
/** Milliseconds to wait for sync requests, which are larger than others. */
const SLOW = 90_000;

/**
 * The shop's data on this device, and the engine that keeps it in step with the server.
 *
 * Every change is saved as an operation in the outbox in the same local transaction
 * that updates the screen data. Sync sends the outbox, then pulls server changes and
 * puts any still-unsent operations back on top of them.
 */
@Injectable({ providedIn: 'root' })
export class ShopStore {
  private api = inject(Api);
  db!: ShopDb;
  private shopId = '';
  private subscriptions: Subscription[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private interval?: ReturnType<typeof setInterval>;
  private running: Promise<void> | null = null;
  private again = false;
  private pushSize = PUSH_SIZE;

  readonly products = signal<Product[]>([]);
  readonly categories = signal<Category[]>([]);
  readonly customers = signal<Customer[]>([]);
  readonly sales = signal<Sale[]>([]);
  readonly problems = signal<Problem[]>([]);
  readonly pending = signal(0);
  readonly summary = signal<ShopSummary | null>(null);
  /** True once the first full download has finished on this device. */
  readonly ready = signal(false);
  readonly syncing = signal(false);
  readonly online = signal(navigator.onLine);
  readonly lastSync = signal<string | null>(null);
  readonly syncError = signal('');
  /** The phone's date is over a day away from the server's. */
  readonly clockWrong = signal(false);

  readonly shop = computed(() => this.summary()?.shop ?? null);
  readonly productMap = computed(() => new Map(this.products().map((p) => [p.id, p])));
  readonly categoryMap = computed(() => new Map(this.categories().map((c) => [c.id, c])));
  readonly lowDefault = computed(() => toMilli(this.shop()?.low_stock_default ?? '5') ?? 5000);
  readonly lowStock = computed(() =>
    this.products()
      .filter((p) => this.isLow(p))
      .sort((a, b) => a.stock - b.stock),
  );
  /** Works offline too: the last allowed day is stored on the device. */
  readonly canWrite = computed(() => {
    const until = this.summary()?.access.write_until;
    return !!until && indiaDay() <= until;
  });

  isLow(product: Product) {
    return product.track && product.stock <= (product.low ?? this.lowDefault());
  }

  // ---- Opening and closing ----------------------------------------------------

  async open(shopId: string) {
    if (this.shopId === shopId) return;
    this.close();
    this.shopId = shopId;
    const db = (this.db = new ShopDb(shopId));
    const watch = <T>(query: () => Promise<T>, target: (value: T) => void) =>
      this.subscriptions.push(liveQuery(query).subscribe({ next: target, error: (e) => console.error(e) }));

    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
    watch(() => db.products.toArray(), (rows) => this.products.set(rows.filter((r) => !r.deleted).sort(byName)));
    watch(() => db.categories.toArray(), (rows) =>
      this.categories.set(rows.filter((r) => !r.deleted).sort((a, b) => a.sort - b.sort || byName(a, b))));
    watch(() => db.customers.toArray(), (rows) => this.customers.set(rows.filter((r) => !r.deleted).sort(byName)));
    watch(() => db.sales.orderBy('sold_at').reverse().toArray(), (rows) => this.sales.set(rows));
    watch(() => db.problems.toArray(), (rows) => this.problems.set(rows));
    watch(() => Promise.all([db.outbox.count(), db.photos.count()]), ([ops, photos]) => this.pending.set(ops + photos));

    this.summary.set((await db.getMeta<ShopSummary>('summary')) ?? null);
    this.lastSync.set((await db.getMeta<string>('lastSync')) ?? null);
    this.ready.set(!!(await db.getMeta('ready')));
    // Ask the browser not to clear unsent work when storage is low.
    void navigator.storage?.persist?.().catch(() => false);

    window.addEventListener('online', this.onOnline);
    window.addEventListener('offline', this.onOffline);
    document.addEventListener('visibilitychange', this.onVisible);
    this.interval = setInterval(() => void this.sync(), 60_000);
    void this.sync();
  }

  close() {
    this.subscriptions.forEach((s) => s.unsubscribe());
    this.subscriptions = [];
    clearTimeout(this.timer);
    clearInterval(this.interval);
    window.removeEventListener('online', this.onOnline);
    window.removeEventListener('offline', this.onOffline);
    document.removeEventListener('visibilitychange', this.onVisible);
    this.db?.close();
    this.shopId = '';
    for (const list of [this.products, this.categories, this.customers, this.sales, this.problems]) list.set([]);
    this.summary.set(null);
    this.ready.set(false);
  }

  /** On sign-out: remove shop data from the device, unless some work was never sent. */
  async forget() {
    const db = this.db;
    if (!db) return;
    const unsent = (await db.outbox.count()) + (await db.photos.count()) + (await db.problems.count());
    this.close();
    if (!unsent) await db.delete();
  }

  private onOnline = () => {
    this.online.set(true);
    void this.sync();
  };
  private onOffline = () => this.online.set(false);
  private onVisible = () => {
    if (document.visibilityState === 'visible') void this.sync();
  };

  // ---- Changes made by the shopkeeper -------------------------------------------

  private assertCanWrite() {
    if (!this.canWrite()) throw new PlanEnded();
  }

  /** Save operations locally and update the screen data, all or nothing. */
  private async record(...ops: Omit<Op, 'id' | 'at'>[]) {
    this.assertCanWrite();
    const at = new Date().toISOString();
    const db = this.db;
    await db.transaction('rw', [db.outbox, db.products, db.categories, db.customers, db.sales, db.photos], async () => {
      for (const op of ops) {
        const full = { ...op, id: newId(), at };
        await db.outbox.add(full);
        await this.apply(full);
      }
    });
    this.syncSoon();
  }

  /** Update local tables for one operation. `only` limits it to rows just replaced by the server's copy. */
  private async apply(op: Op, only?: Set<string>) {
    const { data } = op;
    const db = this.db;
    const skip = (id: string) => !!only && !only.has(id);
    switch (op.type) {
      case 'category.save': {
        if (skip(data['id'])) return;
        const old = await db.categories.get(data['id']);
        if (!old && !data['name']) return; // an edit whose row has not been downloaded yet
        await db.categories.put({ parent: null, name: '', name_hi: '', icon: '', sort: 0, ...old, ...data, deleted: false } as Category);
        return;
      }
      case 'category.delete': {
        const row = await db.categories.get(data['id']);
        if (!skip(data['id'])) await db.categories.update(data['id'], { deleted: true });
        await db.categories.filter((c) => c.parent === data['id'] && !skip(c.id)).modify({ parent: null });
        await db.products.filter((p) => p.category === data['id'] && !skip(p.id)).modify({ category: row?.parent ?? null });
        return;
      }
      case 'product.save': {
        if (skip(data['id'])) return;
        const old = await db.products.get(data['id']);
        if (!old && !data['name']) return; // an edit whose row has not been downloaded yet
        const blank: Product = {
          id: data['id'], category: null, name: '', name_hi: '', unit: 'pcs', barcode: '', buy: null, sell: null,
          tax_bp: 0, hsn: '', track: false, stock: 0, low: null, photo: '',
        };
        const row = { ...(old ?? blank), ...productChangesFromApi(data), deleted: false };
        const opening = toMilli(data['opening_stock']);
        if (!old && opening !== null) Object.assign(row, { track: true, stock: opening });
        const photo = await db.photos.get(row.id);
        if (photo) row.photo = photo.data;
        await db.products.put(row);
        return;
      }
      case 'product.delete':
        if (!skip(data['id'])) await db.products.update(data['id'], { deleted: true });
        return;
      case 'stock.adjust':
        if (skip(data['product'])) return;
        await db.products.where('id').equals(data['product']).modify((p) => {
          p.stock += toMilli(data['delta']) ?? 0;
          p.track = true;
          if (data['purchase_price'] != null) p.buy = toPaise(data['purchase_price']);
        });
        return;
      case 'customer.save': {
        if (skip(data['id'])) return;
        await db.customers.put({ id: data['id'], name: data['name'], phone: data['phone'], deleted: false });
        return;
      }
      case 'customer.delete':
        if (!skip(data['id'])) await db.customers.update(data['id'], { deleted: true });
        return;
      case 'sale.create':
        for (const item of data['items']) {
          if (!item.product || skip(item.product)) continue;
          await db.products.where('id').equals(item.product).modify((p) => {
            if (p.track) p.stock -= toMilli(item.qty) ?? 0;
          });
        }
        return;
      case 'sale.cancel': {
        const sale = await db.sales.get(data['id']);
        if (!skip(data['id'])) await db.sales.update(data['id'], { status: 'cancelled' });
        for (const item of sale?.items ?? []) {
          if (!item.product || skip(item.product)) continue;
          await db.products.where('id').equals(item.product).modify((p) => {
            if (p.track) p.stock += item.qty;
          });
        }
        return;
      }
    }
  }

  async saveCategory(changes: Partial<Category> & { id?: string }): Promise<string> {
    const id = changes.id ?? newId();
    const { deleted: _, ...data } = changes;
    await this.record({ type: 'category.save', data: { ...data, id } });
    return id;
  }

  deleteCategory(id: string) {
    return this.record({ type: 'category.delete', data: { id } });
  }

  /** `opening` is the starting quantity in thousandths, for new products only. */
  async addProducts(items: { product: Partial<Product>; opening: number | null }[]): Promise<string[]> {
    const ids = items.map(() => newId());
    await this.record(
      ...items.map(({ product, opening }, index) => ({
        type: 'product.save',
        data: { ...productToApi({ ...product, id: ids[index] }), ...(opening === null ? {} : { opening_stock: milliText(opening) }) },
      })),
    );
    return ids;
  }

  editProduct(id: string, changes: Partial<Product>) {
    return this.record({ type: 'product.save', data: { ...productToApi(changes), id } });
  }

  deleteProduct(id: string) {
    return this.record({ type: 'product.delete', data: { id } });
  }

  adjustStock(product: string, delta: number, reason: 'purchase' | 'count' | 'damage', buy: number | null = null) {
    return this.record({
      type: 'stock.adjust',
      data: {
        id: newId(), product, delta: milliText(delta), reason, at: new Date().toISOString(),
        ...(buy === null ? {} : { purchase_price: paiseText(buy) }),
      },
    });
  }

  async savePhoto(product: string, data: string) {
    this.assertCanWrite();
    const db = this.db;
    await db.transaction('rw', db.photos, db.products, async () => {
      await db.photos.put({ id: product, data });
      await db.products.update(product, { photo: data });
    });
    this.syncSoon();
  }

  saveCustomer(customer: { id?: string; name: string; phone: string }) {
    const existing = this.customers().find((c) => c.phone === customer.phone);
    const id = customer.id ?? existing?.id ?? newId();
    return this.record({ type: 'customer.save', data: { ...customer, id } });
  }

  deleteCustomer(id: string) {
    return this.record({ type: 'customer.delete', data: { id } });
  }

  billOptions(sale: Pick<NewSale, 'discount_type' | 'discount_value'>): BillOptions {
    const shop = this.shop();
    return {
      discount_type: sale.discount_type,
      discount_value: sale.discount_value,
      gst_enabled: shop?.gst_enabled ?? false,
      prices_include_tax: shop?.prices_include_tax ?? true,
      round_off: shop?.round_off ?? true,
    };
  }

  /** Saves the bill, takes the next number and reduces stock, all in one local transaction. */
  async createSale(input: NewSale): Promise<Sale> {
    this.assertCanWrite();
    if (!input.lines.length) throw new Error('Add at least one item to the bill.');
    const db = this.db;
    const options = this.billOptions(input);
    const totals = computeBill(input.lines, options);
    const now = new Date();
    const year = financialYear(now);
    const sale: Sale = {
      id: newId(), number: '', sold_at: now.toISOString(), customer_name: input.customer_name.trim(),
      customer_phone: input.customer_phone, subtotal: totals.subtotal, discount_type: input.discount_type,
      discount_value: input.discount_value, discount: totals.discount, taxable: totals.taxable, tax: totals.tax,
      round_off: totals.round_off, total: totals.total, payment: input.payment, status: 'done', share_token: newToken(),
      gst_enabled: options.gst_enabled, gstin: options.gst_enabled ? (this.shop()?.gstin ?? '') : '',
      prices_include_tax: options.prices_include_tax,
      items: input.lines.map((line, index) => ({
        product: line.product, name: line.name, unit: line.unit,
        hsn: this.productMap().get(line.product ?? '')?.hsn ?? '', qty: line.qty, price: line.price,
        tax_bp: options.gst_enabled ? line.tax_bp : 0, ...totals.lines[index],
      })),
    };
    await db.transaction('rw', [db.meta, db.outbox, db.sales, db.products, db.categories, db.customers, db.photos], async () => {
      const device = await db.getMeta<{ code: string }>('device');
      if (!device) throw new Error('Connect to the internet once to finish setting up this phone.');
      const next = ((await db.getMeta<number>(`seq:${year}`)) ?? 0) + 1;
      await db.setMeta(`seq:${year}`, next);
      sale.number = `${year}-${device.code}-${String(next).padStart(5, '0')}`;
      const op: Op = {
        id: newId(), type: 'sale.create', at: sale.sold_at,
        data: {
          id: sale.id, number: sale.number, share_token: sale.share_token, sold_at: sale.sold_at,
          customer_name: sale.customer_name, customer_phone: sale.customer_phone, discount_type: sale.discount_type,
          discount_value: paiseText(sale.discount_value), payment: sale.payment, gst_enabled: sale.gst_enabled,
          prices_include_tax: sale.prices_include_tax, round_off: options.round_off, total: paiseText(sale.total),
          items: input.lines.map((line) => ({
            product: line.product, name: line.name, unit: line.unit, qty: milliText(line.qty),
            price: paiseText(line.price), tax_rate: paiseText(line.tax_bp),
          })),
        },
      };
      await db.outbox.add(op);
      await db.sales.put(sale);
      await this.apply(op);
    });
    this.syncSoon();
    return sale;
  }

  /** `sale` may be an old bill that is not stored on this device. */
  async cancelSale(sale: Sale) {
    if (!(await this.db.sales.get(sale.id))) await this.db.sales.put(sale);
    await this.record({ type: 'sale.cancel', data: { id: sale.id } });
  }

  sendSms(sale: string, phone: string) {
    return this.record({ type: 'sms.send', data: { sale, phone } });
  }

  dismissProblem(id: string) {
    return this.db.problems.delete(id);
  }

  async retryProblem(problem: Problem) {
    const db = this.db;
    await db.transaction('rw', [db.outbox, db.problems, db.products, db.categories, db.customers, db.sales, db.photos], async () => {
      const op: Op = { id: newId(), type: problem.type, data: problem.data, at: problem.at };
      await db.outbox.add(op);
      await db.problems.delete(problem.id);
      await this.apply(op);
    });
    this.syncSoon();
  }

  // ---- Sync ------------------------------------------------------------------------

  private syncSoon() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.sync(), 400);
  }

  /** Send and receive now. Calls made while a sync is running cause one more run. */
  sync(full = false): Promise<void> {
    if (!this.shopId) return Promise.resolve();
    if (this.running && !full) {
      this.again = true;
      return this.running;
    }
    const previous = this.running ?? Promise.resolve();
    const mine: Promise<void> = previous
      .then(() => this.lockedSync(full))
      .finally(() => {
        if (this.running !== mine) return;
        this.running = null;
        if (this.again) {
          this.again = false;
          if (!this.syncError()) this.syncSoon();
        }
      });
    this.running = mine;
    return mine;
  }

  private async lockedSync(full: boolean) {
    const db = this.db;
    const shopId = this.shopId;
    if (!shopId) return;
    this.syncing.set(true);
    try {
      const work = () => this.exchange(db, full);
      // Two open tabs share one database, so only one may sync at a time.
      if (navigator.locks) await navigator.locks.request(`sync-${shopId}`, work);
      else await work();
      if (this.shopId === shopId) this.syncError.set('');
    } catch (error) {
      if (this.shopId !== shopId) return; // signed out meanwhile
      if (!(error instanceof ApiError)) console.error('Sync failed', error);
      else if (error.offline && !navigator.onLine) this.online.set(false);
      this.syncError.set(error instanceof ApiError ? error.code : 'error');
    } finally {
      this.syncing.set(false);
    }
  }

  private async exchange(db: ShopDb, full: boolean) {
    await this.ensureDevice(db);
    try {
      await this.push(db);
    } catch (error) {
      // With an ended plan we cannot send, but can still receive the renewal.
      if (!(error instanceof ApiError) || error.status !== 402) throw error;
    }
    // After a refusal the local copy may be wrong, so download everything again. This is
    // remembered in the database, because the app may be closed before the download ends.
    await this.pull(db, full || !!(await db.getMeta('needsFull')) || !(await db.getMeta('ready')));
    this.online.set(true);
    const now = new Date().toISOString();
    await db.setMeta('lastSync', now);
    this.lastSync.set(now);
    // Last, so a photo that cannot be sent never holds up bills.
    if (this.canWrite()) await this.uploadPhotos(db);
  }

  private async ensureDevice(db: ShopDb) {
    if (await db.getMeta('device')) return;
    // Kept outside the database so signing out and in again reuses the same bill series.
    const key = `shopapp-device-${this.shopId}`;
    const id = localStorage.getItem(key) ?? newId();
    localStorage.setItem(key, id);
    const device = await this.api.post('shop/device', { id, label: navigator.userAgent.slice(0, 80) });
    await db.transaction('rw', db.meta, async () => {
      for (const [year, last] of Object.entries<number>(device.last_numbers)) {
        const mine = (await db.getMeta<number>(`seq:${year}`)) ?? 0;
        await db.setMeta(`seq:${year}`, Math.max(mine, last));
      }
      await db.setMeta('device', { id: device.id, code: device.code });
    });
  }

  private async push(db: ShopDb) {
    let renewed = false;
    for (;;) {
      const batch = await db.outbox.orderBy('seq').limit(this.pushSize).toArray();
      if (!batch.length) return;
      const device = (await db.getMeta<{ id: string }>('device'))!;
      let results: any[];
      try {
        ({ results } = await this.api.post('shop/sync/push', {
          device: device.id,
          ops: batch.map(({ id, type, data }) => ({ id, type, data })),
        }, SLOW));
      } catch (error) {
        if (error instanceof ApiError && error.code === 'unknown_device' && !renewed) {
          renewed = true;
          await db.meta.delete('device');
          await this.ensureDevice(db);
          continue;
        }
        if (!(await this.isolate(db, batch, error))) throw error;
        continue;
      }
      this.pushSize = Math.min(PUSH_SIZE, this.pushSize * 2); // small after a failure, then grows again
      await db.transaction('rw', [db.outbox, db.problems, db.sales, db.customers, db.meta], async () => {
        for (const [index, op] of batch.entries()) {
          const result = results[index];
          if (result.status === 'ok') {
            if (op.type === 'sale.create') await this.confirmNumber(db, op.data['id'], result.number);
            if (op.type === 'customer.save' && result.row_id !== op.data['id']) await db.customers.delete(op.data['id']);
          } else await this.moveToProblems(db, op, result.message);
          await db.outbox.delete(op.seq!);
        }
        await db.meta.delete('stuck');
      });
    }
  }

  /**
   * The whole request failed. If one entry could be the cause, send entries one at a time and set
   * aside the one that keeps failing, so it never blocks the bills behind it. True means go on.
   */
  private async isolate(db: ShopDb, batch: Op[], error: unknown): Promise<boolean> {
    if (!(error instanceof ApiError) || [401, 402, 403, 404, 429].includes(error.status) || error.code === 'unknown_device') return false;
    if (batch.length > 1) {
      this.pushSize = 1;
      return !error.offline && error.status < 500;
    }
    if (error.offline) return false;
    const [op] = batch;
    if (error.status >= 500) {
      // More likely a broken server than a broken entry, so be patient.
      const stuck = await db.getMeta<{ id: string; tries: number }>('stuck');
      const tries = stuck?.id === op.id ? stuck.tries + 1 : 1;
      await db.setMeta('stuck', { id: op.id, tries });
      if (tries < STUCK_TRIES) return false;
    }
    await db.transaction('rw', [db.outbox, db.problems, db.meta], async () => {
      await this.moveToProblems(db, op, error.message);
      await db.outbox.delete(op.seq!);
      await db.meta.delete('stuck');
    });
    return true;
  }

  /** Call inside a transaction that also removes the operation from the outbox. */
  private async moveToProblems(db: ShopDb, op: Op, message: string) {
    await db.problems.put({ id: op.id, type: op.type, data: op.data, at: op.at, message });
    await db.setMeta('needsFull', true);
  }

  private async confirmNumber(db: ShopDb, saleId: string, number: string) {
    const [year, , sequence] = number.split('-');
    const mine = (await db.getMeta<number>(`seq:${year}`)) ?? 0;
    if (Number(sequence) > mine) await db.setMeta(`seq:${year}`, Number(sequence));
    await db.sales.update(saleId, { number });
  }

  private async uploadPhotos(db: ShopDb) {
    let failure: unknown;
    for (const photo of await db.photos.toArray()) {
      const form = new FormData();
      form.append('photo', await (await fetch(photo.data)).blob(), 'photo.jpg');
      let saved: string | null = null;
      try {
        saved = (await this.api.post(`shop/products/${photo.id}/photo`, form)).photo;
      } catch (error) {
        // Refused for good (not a photo, too big, product gone): drop it. Otherwise try again later.
        if (!(error instanceof ApiError) || error.offline || [401, 402, 403].includes(error.status)) throw error;
        if (![400, 404, 413].includes(error.status)) {
          failure = error;
          continue;
        }
      }
      await db.transaction('rw', db.photos, db.products, async () => {
        const current = await db.photos.get(photo.id);
        if (current?.data !== photo.data) return; // replaced by a newer photo meanwhile
        await db.photos.delete(photo.id);
        await db.products.update(photo.id, { photo: saved ?? '' });
      });
    }
    if (failure) throw failure;
  }

  private async pull(db: ShopDb, full: boolean) {
    if (full) await this.pullAll(db);
    else {
      let more = true;
      while (more) {
        const page = await this.fetchPage((await db.getMeta<number>('version')) ?? 0);
        await this.saveRows(db, [page], false);
        more = page.more;
      }
    }
    if (this.db === db) this.ready.set(true);
  }

  /**
   * Download everything, then replace the local copy in one step, so the screens never show half a shop.
   * Finished pages are kept: on a slow connection the next try goes on from there. That is safe
   * because anything changed since then has a higher version and comes in a later page.
   */
  private async pullAll(db: ShopDb) {
    const pages: any[] = (await db.meta.where('key').startsWith('page:').toArray()).map((row) => row.value);
    // Always ask at least once, because work may have been sent since the last kept page.
    let more = true;
    while (more) {
      const page = await this.fetchPage(pages.at(-1)?.version ?? 0);
      await db.setMeta(`page:${String(pages.length).padStart(5, '0')}`, page);
      pages.push(page);
      more = page.more;
    }
    await this.saveRows(db, pages, true);
  }

  private async fetchPage(since: number) {
    const page = await this.api.get('shop/sync/pull', { since }, SLOW);
    this.clockWrong.set(Math.abs(Date.parse(page.now) - Date.now()) > 86_400_000);
    return page;
  }

  private async saveRows(db: ShopDb, pages: any[], full: boolean) {
    const last = pages.at(-1);
    const tables = [db.products, db.categories, db.customers, db.sales, db.outbox, db.photos, db.meta];
    await db.transaction('rw', tables, async () => {
      const unsent = await db.outbox.orderBy('seq').toArray();
      const unsentSales = new Set(unsent.filter((op) => op.type.startsWith('sale.')).map((op) => op.data['id']));
      if (full) {
        await Promise.all([db.products.clear(), db.categories.clear(), db.customers.clear()]);
        await db.sales.filter((sale) => !unsentSales.has(sale.id)).delete();
      }
      const replaced = new Set<string>();
      for (const page of pages) {
        await db.categories.bulkPut(page.categories);
        await db.products.bulkPut(page.products.map(productFromApi));
        await db.customers.bulkPut(page.customers);
        await db.sales.bulkPut(page.sales.map(saleFromApi));
        for (const row of [...page.categories, ...page.products, ...page.customers, ...page.sales]) replaced.add(row.id);
      }
      // Put unsent work back on top of the rows that were just replaced.
      for (const op of unsent) {
        if (full && ['category.save', 'product.save', 'customer.save'].includes(op.type)) replaced.add(op.data['id']);
        await this.apply(op, replaced);
      }
      for (const photo of await db.photos.toArray()) await db.products.update(photo.id, { photo: photo.data });
      const oldest = addDays(indiaDay(), -KEEP_SALES_DAYS);
      await db.sales.where('sold_at').below(oldest).filter((sale) => !unsentSales.has(sale.id)).delete();
      const { shop, access, sms, app } = last;
      await db.setMeta('summary', { shop, access, sms, app });
      await db.setMeta('version', last.version);
      if (full) {
        await db.setMeta('ready', true);
        await db.meta.delete('needsFull');
        await db.meta.where('key').startsWith('page:').delete();
      }
    });
    if (this.db === db) this.setSummary(last);
  }

  private setSummary({ shop, access, sms, app }: ShopSummary) {
    this.summary.set({ shop, access, sms, app });
  }

  async saveProfile(changes: Record<string, unknown>) {
    const summary = await this.api.patch<ShopSummary>('shop/profile', changes);
    this.setSummary(summary);
    await this.db.setMeta('summary', summary);
  }
}
