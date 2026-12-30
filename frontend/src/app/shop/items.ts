import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { money, qtyText } from '../core/format';
import { nameOf, otherName, t } from '../core/i18n';
import { searchProducts } from '../core/search';
import { ShopStore } from '../core/shop-store';
import { StockSheet } from '../shared/stock-sheet';
import { Icon, SearchBox } from '../shared/widgets';

@Component({
  selector: 'app-items',
  imports: [RouterLink, Icon, SearchBox, StockSheet],
  template: `
    <main class="page space-y-3">
      <div class="flex items-center gap-2">
        <h1 class="flex-1 text-xl font-extrabold">{{ t('Items') }} <span class="font-normal text-muted">({{ store.products().length }})</span></h1>
        <a routerLink="/shop/categories" class="btn btn-plain min-h-11 px-3"><app-icon name="tag" [size]="20" />{{ t('Categories') }}</a>
        <a routerLink="/shop/items/add" class="btn btn-accent min-h-11 px-4"><app-icon name="plus" [size]="20" />{{ t('Add') }}</a>
      </div>
      <app-search [(text)]="query" [scan]="true" [placeholder]="t('Search or speak an item')" (scanned)="onBarcode($event)" />
      <div class="hscroll">
        @for (f of filters; track f.value) {<button class="chip" [class.chip-on]="filter() === f.value" (click)="filter.set(f.value)">{{ t(f.label) }}@if (f.value === 'low') { ({{ store.lowStock().length }})}</button>}
      </div>
      <div class="hscroll">
        <button class="chip" [class.chip-on]="!top()" (click)="top.set(''); sub.set('')">{{ t('All categories') }}</button>
        @for (c of tops(); track c.id) {<button class="chip" [class.chip-on]="top() === c.id" (click)="top.set(c.id); sub.set('')">{{ c.icon }} {{ nameOf(c) }}</button>}
      </div>
      @if (subs().length) {
        <div class="hscroll">@for (c of subs(); track c.id) {<button class="chip" [class.chip-on]="sub() === c.id" (click)="sub.set(sub() === c.id ? '' : c.id)">{{ nameOf(c) }}</button>}</div>
      }
      <ul class="card divide-y divide-line overflow-hidden">
        @for (p of found().slice(0, limit()); track p.id) {
          <li class="flex items-center">
            <a [routerLink]="['/shop/items', p.id]" class="row min-w-0 flex-1">
              @if (p.photo) {<img [src]="p.photo" alt="" class="h-12 w-12 rounded-lg object-cover" loading="lazy" />}
              <span class="min-w-0 flex-1">
                <span class="block font-semibold">{{ nameOf(p) }}</span>
                @if (otherName(p)) {<span class="block text-sm text-muted">{{ otherName(p) }}</span>}
                <span class="text-sm" [class]="p.sell === null ? 'font-semibold text-bad' : 'text-muted'">{{ p.sell === null ? t('Add price') : money(p.sell) + ' / ' + t(p.unit) }}</span>
              </span>
            </a>
            <button class="mr-3 flex min-h-12 min-w-20 flex-col items-center justify-center rounded-xl border-2 border-line px-2 text-sm font-bold" (click)="stock.set(p.id)" [attr.aria-label]="t('Change stock') + ' ' + nameOf(p)">
              @if (p.track) {<span class="tabular-nums" [class]="p.stock <= 0 ? 'text-bad' : ''">{{ qty(p.stock) }} {{ t(p.unit) }}</span>
                @if (p.stock < 0) {<span class="text-xs text-bad">{{ t('Check stock') }}</span>} @else if (store.isLow(p)) {<span class="text-xs text-bad">{{ t('Low') }}</span>}}
              @else {<span class="text-brand">+ {{ t('Stock') }}</span>}
            </button>
          </li>
        } @empty {<li class="p-6 text-center font-semibold">{{ store.products().length ? t('No item found') : t('You have no items yet') }}</li>}
      </ul>
      @if (found().length > limit()) {<button class="btn btn-plain w-full" (click)="limit.set(limit() + 60)">{{ t('Show more') }}</button>}
    </main>
    @if (stockItem(); as p) {<app-stock-sheet [product]="p" (closed)="stock.set('')" />}
  `,
})
export class Items {
  protected readonly t = t;
  protected readonly money = money;
  protected readonly qty = qtyText;
  protected readonly nameOf = nameOf;
  protected readonly otherName = otherName;
  protected readonly store = inject(ShopStore);
  private router = inject(Router);
  /** From the address bar: ?show=low */
  readonly show = input<string>();
  protected readonly filters = [
    { value: '', label: 'All' }, { value: 'low', label: 'Running low' }, { value: 'price', label: 'No price' }, { value: 'uncounted', label: 'Not counted' },
  ];
  protected readonly filter = linkedSignal(() => this.show() ?? '');
  protected readonly query = signal('');
  protected readonly top = signal('');
  protected readonly sub = signal('');
  protected readonly limit = signal(60);
  protected readonly stock = signal('');
  /** Always the newest copy, so a count is compared with the right stock. */
  protected readonly stockItem = computed(() => this.store.productMap().get(this.stock()));
  protected readonly tops = computed(() => this.store.categories().filter((c) => !c.parent));
  protected readonly subs = computed(() => (this.top() ? this.store.categories().filter((c) => c.parent === this.top()) : []));
  protected readonly found = computed(() => {
    let rows = this.store.products();
    const [filter, top, sub] = [this.filter(), this.top(), this.sub()];
    if (filter === 'low') rows = this.store.lowStock();
    if (filter === 'price') rows = rows.filter((p) => p.sell === null);
    if (filter === 'uncounted') rows = rows.filter((p) => !p.track);
    if (sub) rows = rows.filter((p) => p.category === sub);
    else if (top) rows = rows.filter((p) => p.category === top || this.store.categoryMap().get(p.category ?? '')?.parent === top);
    return searchProducts(rows, this.query());
  });

  protected onBarcode(code: string) {
    const product = this.store.products().find((p) => p.barcode === code);
    void this.router.navigate(product ? ['/shop/items', product.id] : ['/shop/items/new'], { queryParams: product ? {} : { barcode: code } });
  }
}
