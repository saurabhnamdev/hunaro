import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { indiaDay, money, qtyText } from '../core/format';
import { dateText, nameOf, t } from '../core/i18n';
import { ShopStore } from '../core/shop-store';
import { Icon } from '../shared/widgets';

@Component({
  selector: 'app-home',
  imports: [RouterLink, Icon],
  template: `
    <main class="page space-y-4">
      <section class="card p-4">
        <p class="text-sm font-semibold text-muted">{{ t("Today's sales") }}</p>
        <p class="text-4xl font-extrabold tabular-nums">{{ money(today().total) }}</p>
        <p class="text-muted">{{ t('{0} bills', today().bills) }}</p>
      </section>

      <div class="grid grid-cols-2 gap-3">
        <a routerLink="/shop/bill" class="btn btn-primary min-h-24 flex-col text-lg"><app-icon name="bill" [size]="32" />{{ t('New bill') }}</a>
        <a routerLink="/shop/items/add" class="btn btn-accent min-h-24 flex-col text-lg"><app-icon name="plus" [size]="32" />{{ t('Add items') }}</a>
      </div>

      @if (steps().length) {
        <section class="card overflow-hidden">
          <h2 class="px-4 pt-3 font-bold">{{ t('Start here') }}</h2>
          @for (step of steps(); track step.link) {
            <a [routerLink]="step.link" class="row border-b border-line last:border-0">
              <app-icon [name]="step.icon" class="text-brand" /><span class="flex-1 font-semibold">{{ t(step.text) }}</span><app-icon name="next" [size]="18" />
            </a>
          }
        </section>
      }

      @if (store.lowStock().length) {
        <section class="card overflow-hidden">
          <div class="flex items-center px-4 pt-3">
            <h2 class="flex-1 font-bold">{{ t('Running low') }} ({{ store.lowStock().length }})</h2>
            <a routerLink="/shop/items" [queryParams]="{ show: 'low' }" class="btn -mr-4 min-h-10 text-brand">{{ t('See all') }}</a>
          </div>
          @for (item of store.lowStock().slice(0, 5); track item.id) {
            <a [routerLink]="['/shop/items', item.id]" class="row border-b border-line last:border-0">
              <span class="min-w-0 flex-1 truncate font-semibold">{{ nameOf(item) }}</span>
              <span class="tag" [class]="item.stock <= 0 ? 'tag-bad' : 'tag-warn'">{{ item.stock < 0 ? t('Check stock') : item.stock === 0 ? t('Finished') : qty(item.stock) + ' ' + t(item.unit) }}</span>
            </a>
          }
        </section>
      }

      @if (store.sales().length) {
        <section class="card overflow-hidden">
          <div class="flex items-center px-4 pt-3">
            <h2 class="flex-1 font-bold">{{ t('Recent bills') }}</h2>
            <a routerLink="/shop/bills" class="btn -mr-4 min-h-10 text-brand">{{ t('See all') }}</a>
          </div>
          @for (sale of store.sales().slice(0, 4); track sale.id) {
            <a [routerLink]="['/shop/bills', sale.id]" class="row border-b border-line last:border-0">
              <span class="min-w-0 flex-1"><span class="block truncate font-semibold">{{ sale.customer_name || sale.number }}</span><span class="text-sm text-muted">{{ date(sale.sold_at) }}</span></span>
              <span class="font-bold tabular-nums" [class.line-through]="sale.status === 'cancelled'">{{ money(sale.total) }}</span>
            </a>
          }
        </section>
      }
    </main>
  `,
})
export class Home {
  protected readonly t = t;
  protected readonly money = money;
  protected readonly qty = qtyText;
  protected readonly nameOf = nameOf;
  protected readonly date = dateText;
  protected readonly store = inject(ShopStore);

  protected readonly today = computed(() => {
    const day = indiaDay();
    const sales = this.store.sales().filter((s) => s.status === 'done' && indiaDay(new Date(s.sold_at)) === day);
    return { bills: sales.length, total: sales.reduce((sum, s) => sum + s.total, 0) };
  });

  /** Gentle first steps. Each disappears once done. */
  protected readonly steps = computed(() => {
    const shop = this.store.shop();
    return [
      { done: this.store.products().length > 0, link: '/shop/items/ready', icon: 'list', text: 'Choose items from the ready list' },
      { done: !!shop?.address, link: '/shop/profile', icon: 'shop', text: 'Add your shop address' },
      { done: !!shop?.google_review_url, link: '/shop/review', icon: 'star', text: 'Get Google reviews from customers' },
    ].filter((step) => !step.done);
  });
}
