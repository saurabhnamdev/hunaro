import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { money } from '../core/format';
import { dateText, t } from '../core/i18n';
import { Sale, saleFromApi } from '../core/models';
import { ShopStore } from '../core/shop-store';
import { Ui } from '../core/ui';
import { BillView } from '../shared/bill-view';
import { Icon, SearchBox } from '../shared/widgets';
import { BillActions } from './bill-actions';

@Component({
  selector: 'app-bills',
  imports: [RouterLink, Icon, SearchBox],
  template: `
    <main class="page space-y-3">
      <div class="flex items-center gap-1"><a routerLink="/shop/more" class="icon-btn -ml-3" [attr.aria-label]="t('Back')"><app-icon name="back" /></a><h1 class="text-xl font-extrabold">{{ t('Old bills') }}</h1></div>
      <app-search [(text)]="query" [placeholder]="t('Bill number, name or mobile')" />
      <ul class="card divide-y divide-line overflow-hidden">
        @for (sale of rows(); track sale.id) {
          <li><a [routerLink]="['/shop/bills', sale.id]" class="row">
            <span class="min-w-0 flex-1"><span class="block truncate font-semibold">{{ sale.customer_name || sale.customer_phone || sale.number }}</span><span class="text-sm text-muted">{{ sale.number }} · {{ date(sale.sold_at) }}</span></span>
            @if (sale.status === 'cancelled') {<span class="tag tag-bad">{{ t('Cancelled') }}</span>}
            <span class="font-bold tabular-nums">{{ money(sale.total) }}</span></a></li>
        } @empty {<li class="p-6 text-center font-semibold">{{ t('No bills found') }}</li>}
      </ul>
      @if (store.online() && more()) {<button class="btn btn-plain w-full" (click)="load()" [disabled]="busy()">{{ older().length ? t('Show more') : t('Search older bills') }}</button>}
    </main>
  `,
})
export class Bills {
  protected readonly t = t;
  protected readonly money = money;
  protected readonly date = dateText;
  protected readonly store = inject(ShopStore);
  private api = inject(Api);
  private ui = inject(Ui);
  protected readonly query = signal('');
  protected readonly older = signal<Sale[]>([]);
  protected readonly more = signal(true);
  protected readonly busy = signal(false);
  private page = 1;
  protected readonly rows = computed(() => {
    const query = this.query().trim().toLowerCase();
    const mine = this.store.sales().filter((s) => `${s.number} ${s.customer_name} ${s.customer_phone}`.toLowerCase().includes(query));
    const ids = new Set(mine.map((s) => s.id));
    return [...mine, ...this.older().filter((s) => !ids.has(s.id))].sort((a, b) => b.sold_at.localeCompare(a.sold_at));
  });

  constructor() {
    effect(() => {
      this.query();
      this.page = 1;
      this.older.set([]);
      this.more.set(true);
    });
  }

  protected async load() {
    this.busy.set(true);
    try {
      const query = this.query().trim();
      const result = await this.api.get('shop/sales', { search: query, page: this.page });
      if (query !== this.query().trim()) return;
      this.page++;
      this.more.set(!!result.next);
      this.older.update((rows) => [...rows, ...result.results.map(saleFromApi)]);
    } catch (error) {
      this.ui.fail(error);
    } finally {
      this.busy.set(false);
    }
  }
}

@Component({
  selector: 'app-bill-page',
  imports: [RouterLink, Icon, BillView, BillActions],
  template: `
    <main class="page space-y-4">
      <div class="no-print flex items-center gap-1">
        <a routerLink="/shop/bills" class="icon-btn -ml-3" [attr.aria-label]="t('Back')"><app-icon name="back" /></a>
        <h1 class="flex-1 text-xl font-extrabold">{{ t('Bill') }}</h1>
        @if (sale()?.status === 'done') {<button class="btn min-h-10 text-bad" (click)="cancel()">{{ t('Cancel bill') }}</button>}
      </div>
      @if (sale(); as s) {<app-bill-view [sale]="s" [shop]="store.shop()!" /><app-bill-actions [sale]="s" />}
      @else {<p class="py-8 text-center font-semibold">{{ missing() ? t('No bills found') : t('Please wait…') }}</p>}
    </main>
  `,
})
export class BillPage {
  protected readonly t = t;
  protected readonly store = inject(ShopStore);
  private api = inject(Api);
  private ui = inject(Ui);
  private readonly busy = signal(false);
  readonly id = input.required<string>();
  private readonly fetched = signal<Sale | null>(null);
  protected readonly missing = signal(false);
  protected readonly sale = computed(() => this.store.sales().find((s) => s.id === this.id()) ?? this.fetched());

  constructor() {
    effect(() => {
      const id = this.id();
      this.api.get(`shop/sales/${id}`).then((raw) => this.fetched.set(saleFromApi(raw)), () => this.missing.set(true));
    });
  }

  protected async cancel() {
    const sale = this.sale()!;
    const yes = await this.ui.ask(t('Cancel this bill?'), t('The items will go back into stock. This cannot be undone.'), t('Cancel bill'), true);
    if (!yes) return;
    await this.ui.once(this.busy, async () => {
      await this.store.cancelSale(sale);
      this.fetched.set({ ...sale, status: 'cancelled' });
      this.ui.say(t('Bill cancelled. Stock updated.'));
    });
  }
}
