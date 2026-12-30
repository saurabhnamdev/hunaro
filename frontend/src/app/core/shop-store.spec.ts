import 'fake-indexeddb/auto';
import { TestBed } from '@angular/core/testing';
import { Cart } from '../shop/cart';
import { Api, ApiError } from './api';
import { ShopDb } from './db';
import { newId } from './format';
import { NewSale, ShopStore } from './shop-store';

/** A small stand-in for the server: one list of rows, ordered by version. */
class FakeApi {
  products: any[] = [];
  sales: any[] = [];
  received: any[] = [];
  registered = 0;
  pageSize = 2;
  now = () => new Date().toISOString();
  onPush: (ops: any[], device: string) => void = () => {};
  onPull: (since: number) => void = () => {};
  onPhoto: () => any = () => ({ photo: '/media/p.jpg' });

  add(name: string, changes: object = {}) {
    const row = {
      id: newId(), category: null, name, name_hi: '', unit: 'pcs', barcode: '', purchase_price: null, selling_price: '10.00',
      tax_rate: '0.00', hsn: '', track_stock: true, stock: '100.000', low_stock_at: null, photo: '', deleted: false,
      version: Math.max(0, ...this.products.map((p) => p.version)) + 1, ...changes,
    };
    this.products.push(row);
    return row;
  }
  async post(path: string, body: any) {
    if (path === 'shop/device') return { id: body.id, code: 'A' + (this.registered++ || ''), last_numbers: {} };
    if (path.endsWith('/photo')) return this.onPhoto();
    this.onPush(body.ops, body.device);
    this.received.push(...body.ops);
    return { results: body.ops.map((op: any) => (op.data.name === 'refuse me' ? { status: 'rejected', message: 'No' } : { status: 'ok', number: op.data.number, row_id: op.data.id })) };
  }
  async get(_: string, { since }: { since: number }) {
    this.onPull(since);
    const rows = this.products.filter((p) => p.version > since).sort((a, b) => a.version - b.version);
    const page = rows.slice(0, this.pageSize);
    return {
      categories: [], customers: [], sales: since ? [] : this.sales, products: page, more: rows.length > page.length,
      version: page.at(-1)?.version ?? since, now: this.now(), sms: { available: false, left: 0 }, app: {},
      shop: { low_stock_default: '5', round_off: true, gst_enabled: false, prices_include_tax: true },
      access: { status: 'active', ends_on: null, write_until: '2999-01-01', can_write: true },
    };
  }
}

const bill = (lines: NewSale['lines'], changes: Partial<NewSale> = {}): NewSale =>
  ({ lines, discount_type: 'amount', discount_value: 0, payment: 'cash', customer_name: '', customer_phone: '', ...changes });
const until = async (check: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('Waited too long');
};

describe('shop data on the phone', () => {
  let api: FakeApi;
  let store: ShopStore;
  let shop: string;
  const names = async () => (await store.db.products.toArray()).map((p) => p.name).sort();
  const open = async () => {
    await store.open(shop);
    await store.sync();
  };

  beforeEach(() => {
    localStorage.clear();
    api = new FakeApi();
    shop = newId();
    TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: api }] });
    store = TestBed.inject(ShopStore);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    store.close();
    vi.restoreAllMocks();
  });

  it('continues a broken first download, and shows nothing until it is complete', async () => {
    for (const name of ['a', 'b', 'c', 'd', 'e']) api.add(name);
    const asked: number[] = [];
    let broken = true;
    api.onPull = (since) => {
      asked.push(since);
      if (since === 2 && broken) throw new ApiError(0, 'offline', '');
    };
    await open();
    expect(store.ready()).toBe(false);
    expect(await names()).toEqual([]);
    broken = false;
    await store.sync();
    expect(store.ready()).toBe(true);
    expect(await names()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(asked.filter((since) => since === 0)).toHaveLength(1);
  });

  it('does not bring back old data from a finished download that was never saved', async () => {
    api.add('old');
    await open();
    const page = await api.get('', { since: 0 });
    await store.db.setMeta('page:00000', page);
    api.add('new');
    await store.sync(true);
    expect(await names()).toEqual(['new', 'old']);
    expect(await store.db.meta.where('key').startsWith('page:').count()).toBe(0);
  });

  it('remembers to download everything after a refusal, even if the app closes first', async () => {
    api.add('real');
    await open();
    let broken = true;
    api.onPull = () => {
      if (broken) throw new ApiError(0, 'offline', '');
    };
    await store.addProducts([{ product: { name: 'refuse me' }, opening: null }]);
    await store.sync();
    expect(await names()).toEqual(['real', 'refuse me']);
    expect(await store.db.problems.count()).toBe(1);
    store.close(); // as if the app was closed
    broken = false;
    await open();
    expect(await names()).toEqual(['real']);
  });

  it('sets aside the one entry that breaks the request and sends the rest', async () => {
    await open();
    api.onPush = (ops) => {
      if (ops.some((op) => op.data.name === 'poison')) throw new ApiError(400, 'invalid', 'Bad request');
    };
    await store.addProducts(['x', 'poison', 'y'].map((name) => ({ product: { name }, opening: null })));
    await store.sync();
    expect(api.received.map((op) => op.data.name)).toEqual(['x', 'y']);
    expect((await store.db.problems.toArray()).map((p) => p.data['name'])).toEqual(['poison']);
    expect(await store.db.outbox.count()).toBe(0);
  });

  it('keeps everything while the server is down', async () => {
    await open();
    api.onPush = () => {
      throw new ApiError(500, 'error', 'Down');
    };
    await store.addProducts(['x', 'y'].map((name) => ({ product: { name }, opening: null })));
    for (let i = 0; i < 5; i++) await store.sync();
    expect(await store.db.outbox.count()).toBe(2);
    expect(await store.db.problems.count()).toBe(0);
    api.onPush = () => {};
    await store.sync();
    expect(api.received.map((op) => op.data.name)).toEqual(['x', 'y']);
  });

  it('registers again when the server does not know this phone', async () => {
    await open();
    let first = true;
    api.onPush = () => {
      if (first) {
        first = false;
        throw new ApiError(400, 'unknown_device', '');
      }
    };
    await store.addProducts([{ product: { name: 'x' }, opening: null }]);
    await store.sync();
    expect(api.registered).toBe(2);
    expect(api.received).toHaveLength(1);
    expect(store.syncError()).toBe('');
  });

  it('receives changes even when a photo cannot be sent', async () => {
    const row = api.add('a');
    await open();
    api.onPhoto = () => {
      throw new ApiError(500, 'error', '');
    };
    await store.savePhoto(row.id, 'data:image/jpeg;base64,AAAA');
    api.add('b');
    await store.sync();
    expect(await names()).toEqual(['a', 'b']);
    expect(await store.db.photos.count()).toBe(1);
  });

  it('refuses an empty bill, and counts stock and numbers for real ones', async () => {
    const row = api.add('Soap');
    await open();
    await until(() => store.products().length === 1);
    await expect(store.createSale(bill([]))).rejects.toThrow('at least one item');
    const line = { product: row.id, name: 'Soap', unit: 'pcs' as const, qty: 3000, price: 1000, tax_bp: 0 };
    const [one, two] = [await store.createSale(bill([line])), await store.createSale(bill([line]))];
    expect([one.number.slice(-5), two.number.slice(-5)]).toEqual(['00001', '00002']);
    expect((await store.db.products.get(row.id))!.stock).toBe(94_000);
  });

  it('puts unsent bills back on top of a full download', async () => {
    const row = api.add('Soap');
    await open();
    await until(() => store.products().length === 1);
    api.onPush = () => {
      throw new ApiError(402, 'plan_ended', '');
    };
    const sale = await store.createSale(bill([{ product: row.id, name: 'Soap', unit: 'pcs', qty: 5000, price: 1000, tax_bp: 0 }]));
    await store.sync(true);
    expect((await store.db.products.get(row.id))!.stock).toBe(95_000);
    expect(await store.db.sales.get(sale.id)).toBeDefined();
  });

  it('notices a wrong date on the phone', async () => {
    api.now = () => new Date(Date.now() + 3 * 86_400_000).toISOString();
    await open();
    expect(store.clockWrong()).toBe(true);
  });

  it('cart: joins quantities and follows prices nobody typed', async () => {
    const row = api.add('Soap');
    await open();
    await until(() => store.products().length === 1);
    const cart = TestBed.inject(Cart);
    cart.open(shop);
    cart.clear();
    cart.add(store.products()[0], 2000);
    cart.addLine({ ...cart.bill().lines[0], qty: 1000, price: 900 }); // a special price
    expect(cart.quantities().get(row.id)).toBe(3000);
    await store.editProduct(row.id, { sell: 1200 });
    await until(() => store.products()[0].sell === 1200);
    expect(cart.refreshPrices()).toBe(true);
    expect(cart.bill().lines.map((l) => l.price)).toEqual([1200, 900]);
    expect(cart.refreshPrices()).toBe(false);
  });

  it('uses a separate database for each shop', () => {
    expect(new ShopDb('one').name).not.toBe(new ShopDb('two').name);
  });
});

describe('session', () => {
  it('never continues as another person', async () => {
    const api = new Api();
    api.userId = () => 1;
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ access: 'token', user: { id: 2 } })));
    await expect(api.get('shop/sync/pull')).rejects.toMatchObject({ status: 401 });
    expect(api.ended()).toBe('session_ended');
    vi.restoreAllMocks();
  });
});
