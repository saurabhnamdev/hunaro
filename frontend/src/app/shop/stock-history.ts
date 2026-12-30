import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { qtyText, toMilli } from '../core/format';
import { dateText, t } from '../core/i18n';
import { ShopStore } from '../core/shop-store';
import { Icon } from '../shared/widgets';

@Component({
  selector: 'app-stock-history',
  imports: [RouterLink, Icon],
  template: `
    <main class="page space-y-3">
      <div class="flex items-center gap-1"><a routerLink="/shop/reports" class="icon-btn -ml-3" [attr.aria-label]="t('Back')"><app-icon name="back" /></a><h1 class="text-xl font-extrabold">{{ t('Stock history') }}</h1></div>
      <ul class="card divide-y divide-line overflow-hidden">
        @for (m of rows(); track m.id) {
          <li class="row"><span class="min-w-0 flex-1"><span class="block font-semibold">{{ m.name }}</span><span class="text-sm text-muted">{{ t('move-' + m.reason) }}@if (m.bill) { · {{ m.bill }}} · {{ date(m.at) }}</span></span>
            <span class="text-right tabular-nums"><b [class]="m.delta < 0 ? 'text-bad' : 'text-brand'">{{ m.delta > 0 ? '+' : '' }}{{ qty(m.delta) }} {{ t(m.unit) }}</b><span class="block text-sm text-muted">{{ t('Left') }}: {{ qty(m.balance) }}</span></span></li>
        } @empty {<li class="p-6 text-center font-semibold">{{ error() || (loaded() ? t('No stock changes yet') : t('Please wait…')) }}</li>}
      </ul>
      @if (more()) {<button class="btn btn-plain w-full" (click)="load()">{{ t('Show more') }}</button>}
    </main>
  `,
})
export class StockHistory {
  protected readonly t = t;
  protected readonly qty = qtyText;
  protected readonly date = dateText;
  private api = inject(Api);
  private store = inject(ShopStore);
  protected readonly rows = signal<{ id: string; name: string; unit: string; delta: number; balance: number; reason: string; bill: string; at: string }[]>([]);
  protected readonly more = signal(false);
  protected readonly loaded = signal(false);
  protected readonly error = signal('');
  private page = 1;

  constructor() {
    void this.store.sync().then(() => this.load());
  }

  protected async load() {
    try {
      const result = await this.api.get('shop/movements', { page: this.page++ });
      this.rows.update((rows) => [...rows, ...result.results.map((m: any) => ({
        id: m.id, name: m.product_name, unit: m.unit, delta: toMilli(m.delta) ?? 0, balance: toMilli(m.balance) ?? 0, reason: m.reason, bill: m.bill, at: m.happened_at,
      }))]);
      this.more.set(!!result.next);
      this.loaded.set(true);
    } catch (error) {
      this.error.set(t((error as Error).message));
    }
  }
}
