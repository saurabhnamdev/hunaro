import { Component, computed, effect, inject, linkedSignal, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { cleanPhone, money, plain, qtyText, toPaise } from '../core/format';
import { nameOf, t } from '../core/i18n';
import { LOOSE_UNITS, Payment, Product, Sale } from '../core/models';
import { searchProducts } from '../core/search';
import { CartLine, ShopStore } from '../core/shop-store';
import { Ui } from '../core/ui';
import { parseItem } from '../core/voice';
import { BillView } from '../shared/bill-view';
import { QtySheet } from '../shared/qty-sheet';
import { Icon, Qr, SearchBox } from '../shared/widgets';
import { BillActions } from './bill-actions';
import { Cart, cartLine } from './cart';

@Component({
  selector: 'app-pos',
  imports: [FormsModule, RouterLink, Icon, SearchBox, QtySheet, Qr, BillView, BillActions],
  template: `
    @if (saved(); as sale) {
      <main class="page space-y-4">
        <div class="no-print flex items-center gap-3 rounded-2xl bg-brand p-4 text-white" role="status">
          <app-icon name="check" [size]="36" />
          <div class="flex-1"><p class="text-lg font-extrabold">{{ t('Bill saved') }}</p><p class="text-sm">{{ t('Stock updated') }}</p></div>
          <p class="text-2xl font-extrabold tabular-nums">{{ money(sale.total) }}</p>
        </div>
        <button class="btn btn-accent no-print w-full text-lg" (click)="done.set(null)"><app-icon name="plus" />{{ t('Next bill') }}</button>
        <app-bill-actions [sale]="sale" />
        <app-bill-view [sale]="sale" [shop]="store.shop()!" />
      </main>
    } @else if (paying()) {
      <main class="page space-y-4">
        <div class="flex items-center gap-1">
          <button class="icon-btn -ml-3" (click)="paying.set(false)" [attr.aria-label]="t('Back')"><app-icon name="back" /></button>
          <h1 class="flex-1 text-xl font-extrabold">{{ t('Bill') }}</h1>
          <button class="btn min-h-10 text-bad" (click)="clear()">{{ t('Clear') }}</button>
        </div>
        <section class="card overflow-hidden">
          @for (line of cart.bill().lines; track $index) {
            <button class="row border-b border-line last:border-0" (click)="editing.set({ index: $index, line })">
              <span class="min-w-0 flex-1"><span class="block truncate font-semibold">{{ line.name }}</span><span class="text-sm text-muted">{{ qty(line.qty) }} {{ t(line.unit) }} × {{ money(line.price) }}</span></span>
              <span class="font-bold tabular-nums">{{ money(cart.totals().lines[$index].gross) }}</span><app-icon name="edit" [size]="18" class="text-muted" />
            </button>
          }
        </section>
        <section class="card space-y-3 p-4">
          <div>
            <label class="label" for="discount">{{ t('Discount') }}</label>
            <div class="flex gap-2">
              <input id="discount" class="field flex-1" inputmode="decimal" placeholder="0" [ngModel]="discountText()" (ngModelChange)="setDiscount($event)" />
              @for (kind of discountKinds; track kind.value) {
                <button class="chip min-h-12" [class.chip-on]="cart.bill().discount_type === kind.value" (click)="setDiscountType(kind.value)" [attr.aria-pressed]="cart.bill().discount_type === kind.value">{{ kind.label }}</button>
              }
            </div>
          </div>
          <div class="grid gap-3 sm:grid-cols-2">
            <div><label class="label" for="c-phone">{{ t("Customer's mobile number") }} ({{ t('optional') }})</label>
              <input id="c-phone" class="field" type="tel" inputmode="numeric" [ngModel]="cart.bill().customer_phone" (ngModelChange)="setPhone($event)" /></div>
            <div><label class="label" for="c-name">{{ t("Customer's name") }} ({{ t('optional') }})</label>
              <input id="c-name" class="field" maxlength="120" [ngModel]="cart.bill().customer_name" (ngModelChange)="cart.update({ customer_name: $event })" /></div>
          </div>
        </section>
        <section class="card p-4">
          <p class="label">{{ t('How did they pay?') }}</p>
          <div class="grid grid-cols-4 gap-2">
            @for (way of payments; track way) {<button class="btn px-2" [class]="cart.bill().payment === way ? 'btn-primary' : 'btn-plain'" (click)="cart.setPayment(way)" [attr.aria-pressed]="cart.bill().payment === way">{{ t('pay-' + way) }}</button>}
          </div>
          @if (upi(); as link) {<div class="pt-4 text-center"><app-qr [data]="link" [label]="t('UPI QR code')" /><p class="mt-2 font-semibold">{{ t('Customer scans to pay {0}', money(cart.totals().total)) }}</p></div>}
        </section>
        <section class="card space-y-1 p-4 tabular-nums">
          @if (cart.totals().discount || cart.totals().tax || cart.totals().round_off) {
            <p class="flex justify-between"><span>{{ t('Subtotal') }}</span><span>{{ money(cart.totals().subtotal) }}</span></p>
            @if (cart.totals().discount) {<p class="flex justify-between"><span>{{ t('Discount') }}</span><span>{{ money(-cart.totals().discount) }}</span></p>}
            @if (cart.totals().tax) {<p class="flex justify-between"><span>GST</span><span>{{ money(cart.totals().tax) }}</span></p>}
            @if (cart.totals().round_off) {<p class="flex justify-between"><span>{{ t('Round off') }}</span><span>{{ money(cart.totals().round_off) }}</span></p>}
          }
          <p class="flex justify-between text-3xl font-extrabold"><span>{{ t('Total') }}</span><span>{{ money(cart.totals().total) }}</span></p>
        </section>
        <button class="btn btn-primary min-h-16 w-full text-xl" (click)="save()" [disabled]="busy()"><app-icon name="check" />{{ t('Save bill') }}</button>
      </main>
    } @else {
      <main class="page space-y-3" [class.pb-48]="cart.count()">
        <app-search [(text)]="query" [scan]="true" [placeholder]="t('Search or speak an item')" (enter)="onEnter($event)" (spoken)="onSpoken($event)" (scanned)="onBarcode($event)" />
        <div class="hscroll">
          <button class="chip" [class.chip-on]="!category()" (click)="category.set('')">{{ t('All') }}</button>
          @for (c of topCategories(); track c.id) {<button class="chip" [class.chip-on]="category() === c.id" (click)="category.set(c.id)">{{ c.icon }} {{ nameOf(c) }}</button>}
        </div>
        <ul class="card divide-y divide-line overflow-hidden">
          @for (p of shown(); track p.id) {
            <li class="flex items-center">
              <button class="row min-w-0 flex-1" (click)="pick(p)">
                @if (p.photo) {<img [src]="p.photo" alt="" class="h-12 w-12 rounded-lg object-cover" loading="lazy" />}
                <span class="min-w-0 flex-1">
                  <span class="block font-semibold">{{ nameOf(p) }}</span>
                  <span class="text-sm text-muted">{{ p.sell === null ? t('No price yet') : money(p.sell) + ' / ' + t(p.unit) }}
                    @if (p.track) {<span [class.text-bad]="p.stock <= 0"> · {{ t('Stock') }} {{ qty(p.stock) }}</span>}</span>
                </span>
              </button>
              @if (cart.quantities().get(p.id); as inCart) {
                <div class="flex items-center pr-2">
                  <button class="icon-btn bg-brand-soft text-brand" (click)="cart.reduce(p.id)" [attr.aria-label]="t('One less')"><app-icon name="minus" /></button>
                  <span class="min-w-12 text-center font-extrabold tabular-nums">{{ qty(inCart) }}</span>
                  <button class="icon-btn bg-brand text-white" (click)="pick(p)" [attr.aria-label]="t('Add more')"><app-icon name="plus" /></button>
                </div>
              } @else {<button class="icon-btn mr-2 text-brand" (click)="pick(p)" [attr.aria-label]="t('Add') + ' ' + nameOf(p)"><app-icon name="plus" /></button>}
            </li>
          } @empty {
            <li class="p-6 text-center">
              <p class="mb-3 font-semibold">{{ store.products().length ? t('No item found') : t('You have no items yet') }}</p>
              <a routerLink="/shop/items/add" class="btn btn-plain">{{ t('Add items') }}</a>
            </li>
          }
        </ul>
        @if (found().length > limit()) {<button class="btn btn-plain w-full" (click)="limit.set(limit() + 60)">{{ t('Show more') }}</button>}
        <button class="btn btn-plain w-full" (click)="other()"><app-icon name="plus" />{{ t('Item not in the list') }}</button>
      </main>
      @if (cart.count()) {
        <div class="fixed inset-x-0 bottom-20 z-10 mb-[env(safe-area-inset-bottom)] px-4">
          <button class="btn btn-accent mx-auto flex min-h-16 w-full max-w-[46rem] justify-between text-lg shadow-lg" (click)="paying.set(true)">
            <span>{{ t('{0} items', cart.count()) }} · <span class="tabular-nums">{{ money(cart.totals().total) }}</span></span><span class="flex items-center">{{ t('Next') }}<app-icon name="next" /></span>
          </button>
        </div>
      }
    }
    @if (editing(); as e) {
      <app-qty-sheet [line]="e.line" [editing]="e.index !== null" (closed)="editing.set(null)" (saved)="saveLine(e.index, $event)" (removed)="saveLine(e.index, null)" />
    }
  `,
})
export class Pos {
  protected readonly t = t;
  protected readonly money = money;
  protected readonly qty = qtyText;
  protected readonly nameOf = nameOf;
  protected readonly store = inject(ShopStore);
  protected readonly cart = inject(Cart);
  private ui = inject(Ui);

  protected readonly payments: Payment[] = ['cash', 'upi', 'card', 'other'];
  protected readonly discountKinds = [{ value: 'amount', label: '₹' }, { value: 'percent', label: '%' }] as const;
  protected readonly query = signal('');
  protected readonly category = signal('');
  protected readonly limit = signal(60);
  protected readonly paying = signal(false);
  protected readonly busy = signal(false);
  protected readonly done = signal<Sale | null>(null);
  /** The stored copy, because the server may still correct the bill number. */
  protected readonly saved = computed(() => {
    const done = this.done();
    return done && (this.store.sales().find((sale) => sale.id === done.id) ?? done);
  });
  protected readonly editing = signal<{ index: number | null; line: CartLine } | null>(null);
  /** Keeps what was typed while it still means the same discount. */
  protected readonly discountText = linkedSignal<number, string>({
    source: () => this.cart.bill().discount_value,
    computation: (value, before) => (before && (toPaise(before.value) ?? 0) === value ? before.value : value ? plain(value, 2) : ''),
  });

  protected readonly topCategories = computed(() => {
    const used = new Set(this.store.products().map((p) => this.topOf(p.category)));
    return this.store.categories().filter((c) => !c.parent && used.has(c.id));
  });
  protected readonly found = computed(() => {
    const category = this.category();
    const rows = category ? this.store.products().filter((p) => this.topOf(p.category) === category) : this.store.products();
    return searchProducts(rows, this.query());
  });
  protected readonly shown = computed(() => this.found().slice(0, this.limit()));
  protected readonly upi = computed(() => {
    const shop = this.store.shop();
    const total = this.cart.totals().total;
    if (this.cart.bill().payment !== 'upi' || !shop?.upi_id || !total) return '';
    return `upi://pay?pa=${encodeURIComponent(shop.upi_id)}&pn=${encodeURIComponent(shop.name)}&am=${(total / 100).toFixed(2)}&cu=INR`;
  });

  constructor() {
    // Once per visit, when the items have loaded.
    const refresh = effect(() => {
      if (!this.store.products().length) return;
      untracked(() => {
        if (this.cart.refreshPrices()) this.ui.say(t('Prices in this bill were updated.'));
      });
      refresh.destroy();
    });
  }

  private topOf(id: string | null) {
    const category = id ? this.store.categoryMap().get(id) : undefined;
    return category?.parent ?? category?.id;
  }

  protected pick(product: Product) {
    if (LOOSE_UNITS.includes(product.unit) || product.sell === null) this.editing.set({ index: null, line: cartLine(product) });
    else this.add(product, 1000);
  }

  private add(product: Product, qty: number) {
    this.cart.add(product, qty);
    navigator.vibrate?.(30);
  }

  protected other() {
    this.editing.set({ index: null, line: { product: null, name: '', unit: 'pcs', qty: 1000, price: 0, tax_bp: 0 } });
  }

  protected saveLine(index: number | null, line: CartLine | null) {
    if (index === null && line) this.cart.addLine(line);
    else if (index !== null) this.cart.replace(index, line);
    this.editing.set(null);
    if (!this.cart.count()) this.paying.set(false);
  }

  /** Hand-held scanners type the number and press Enter. */
  protected onEnter(text: string) {
    const code = text.trim();
    if (code && this.store.products().some((p) => p.barcode === code)) this.onBarcode(code);
    else if (this.found().length === 1) {
      this.pick(this.found()[0]);
      this.query.set('');
    }
  }

  protected onBarcode(code: string) {
    const product = this.store.products().find((p) => p.barcode === code);
    this.query.set('');
    if (!product) return this.ui.say(t('No item has the barcode {0}', code), 'error');
    this.pick(product);
    this.ui.say(t('{0} added', nameOf(product)));
  }

  /** "2 kilo sugar" adds it straight away when only one item matches. */
  protected onSpoken(text: string) {
    const spoken = parseItem(text, true);
    const matches = searchProducts(this.store.products(), spoken.name);
    this.query.set(spoken.name || text);
    if (matches.length !== 1 || !spoken.name) return;
    const [product] = matches;
    let qty = spoken.qty ?? 1000;
    if (spoken.unit && spoken.unit !== product.unit) {
      if ((spoken.unit === 'g' && product.unit === 'kg') || (spoken.unit === 'ml' && product.unit === 'ltr')) qty = Math.round(qty / 1000);
      else return;
    }
    if (product.sell === null || !qty) this.editing.set({ index: null, line: cartLine(product, qty || 1000) });
    else {
      this.add(product, qty);
      this.ui.say(t('{0} added', `${qtyText(qty)} ${t(product.unit)} ${nameOf(product)}`));
    }
    this.query.set('');
  }

  protected setDiscount(text: string) {
    this.discountText.set(text);
    // Paise for an amount and basis points for a percentage are both hundredths.
    this.cart.update({ discount_value: Math.min(Math.max(0, toPaise(text) ?? 0), 999_999_999_999) });
  }

  protected setDiscountType(discount_type: 'amount' | 'percent') {
    this.cart.update({ discount_type });
  }

  protected setPhone(text: string) {
    const phone = cleanPhone(text);
    const known = phone ? this.store.customers().find((c) => c.phone === phone) : undefined;
    this.cart.update({ customer_phone: text, ...(known?.name && !this.cart.bill().customer_name ? { customer_name: known.name } : {}) });
  }

  protected async clear() {
    if (!(await this.ui.ask(t('Clear this bill?'), t('All items will be removed from the bill.'), t('Clear'), true))) return;
    this.cart.clear();
    this.discountText.set('');
    this.paying.set(false);
  }

  protected async save() {
    const bill = this.cart.bill();
    const typed = bill.customer_phone.trim();
    const phone = typed ? cleanPhone(typed) : '';
    if (phone === null) return this.ui.say(t('Enter a valid 10-digit mobile number.'), 'error');
    await this.ui.once(this.busy, async () => {
      const sale = await this.store.createSale({ ...bill, customer_phone: phone });
      this.cart.clear();
      this.discountText.set('');
      this.query.set('');
      this.paying.set(false);
      this.done.set(sale);
      window.scrollTo(0, 0);
    });
  }
}
