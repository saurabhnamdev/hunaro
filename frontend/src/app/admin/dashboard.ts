import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { toPaise } from '../core/format';
import { Ui } from '../core/ui';
import { Bars, Icon } from '../shared/widgets';
import { day, rupees } from './admin-util';

@Component({
  selector: 'app-dashboard',
  imports: [RouterLink, Icon, Bars],
  template: `
    <main class="mx-auto max-w-6xl space-y-4 p-4 lg:p-8">
      <div class="flex items-center"><h1 class="flex-1 text-2xl font-extrabold">Dashboard</h1><a routerLink="/admin/shops/new" class="btn btn-accent"><app-icon name="plus" />Add shop</a></div>
      @if (data(); as d) {
        <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
          @for (card of cards(); track card.label) {<a [routerLink]="card.link" class="card p-4"><p class="text-sm font-semibold text-muted">{{ card.label }}</p><p class="text-2xl font-extrabold tabular-nums lg:text-3xl">{{ card.value }}</p><p class="text-sm text-muted">{{ card.note }}</p></a>}
        </div>
        <section class="card p-4"><h2 class="font-bold">Sales by all shops, last 30 days</h2><p class="mb-4 text-muted">{{ rupees(d.sales_30_days.total) }} from {{ d.sales_30_days.bills }} bills</p><app-bars [data]="bars()" /></section>
        <div class="grid gap-4 lg:grid-cols-3">
          <section class="card p-4"><h2 class="mb-2 font-bold">Plans ending in 7 days</h2>
            @for (s of d.ending; track s.id) {<a [routerLink]="['/admin/shops', s.id]" class="flex min-h-11 items-center justify-between border-t border-line"><span class="truncate font-semibold">{{ s.name }}</span><span class="text-sm text-muted">{{ day(s.ends_on) }}</span></a>} @empty {<p class="text-muted">None</p>}</section>
          <section class="card p-4"><h2 class="mb-2 font-bold">Top shops, 30 days</h2>
            @for (s of d.top_shops; track s.shop) {<a [routerLink]="['/admin/shops', s.shop]" class="flex min-h-11 items-center justify-between border-t border-line"><span class="truncate font-semibold">{{ s.name }}</span><span class="tabular-nums">{{ rupees(s.total) }}</span></a>} @empty {<p class="text-muted">No sales yet</p>}</section>
          <section class="card p-4"><h2 class="mb-2 font-bold">Shops by type</h2>
            @for (x of d.types; track x.name) {<p class="flex min-h-11 items-center justify-between border-t border-line"><span>{{ x.icon }} {{ x.name }}</span><b>{{ x.count }}</b></p>} @empty {<p class="text-muted">No shops yet</p>}</section>
        </div>
      } @else {<p role="status">Loading…</p>}
    </main>
  `,
})
export class Dashboard {
  protected readonly rupees = rupees;
  protected readonly day = day;
  protected readonly data = signal<any>(null);
  protected readonly cards = computed(() => {
    const d = this.data();
    return [
      { label: 'Shops', value: d.shops.total, note: `${d.shops.active} switched on, ${d.shops.new_30_days} new this month`, link: '/admin/shops' },
      { label: 'Active plans', value: d.plans.active, note: `${d.plans.grace} in grace days, ${d.plans.expired + d.plans.none} ended or none`, link: '/admin/shops' },
      { label: 'Plan income, 30 days', value: rupees(d.revenue_30_days), note: `${rupees(d.revenue_total)} in total`, link: '/admin/payments' },
      { label: "Shops' sales today", value: rupees(d.sales_today.total), note: `${d.sales_today.bills} bills, ${d.shops.selling_7_days} shops sold this week`, link: '/admin/shops' },
    ];
  });
  protected readonly bars = computed(() => this.data().days.map((x: any) => ({ label: day(x.day).replace(/ \d{4}$/, ''), value: toPaise(x.total) ?? 0, text: rupees(x.total) })));

  constructor() {
    const ui = inject(Ui);
    inject(Api).get('admin/dashboard').then((data) => this.data.set(data), (error) => ui.fail(error));
  }
}
