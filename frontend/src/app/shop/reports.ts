import { Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { addDays, indiaDay, money, qtyText, toMilli, toPaise } from '../core/format';
import { dateText, nameOf, t } from '../core/i18n';
import { ShopStore } from '../core/shop-store';
import { Bars, Icon } from '../shared/widgets';

interface SalesReport {
  bills: number;
  total: number;
  discount: number;
  tax: number;
  profit: number | null;
  items_without_cost: number;
  payments: { payment: string; total: number }[];
  days: { day: string; total: number }[];
  top_items: { name: string; unit: string; qty: number; total: number }[];
}

@Component({
  selector: 'app-reports',
  imports: [FormsModule, RouterLink, Icon, Bars],
  template: `
    <main class="page space-y-4">
      <h1 class="text-xl font-extrabold">{{ t('Reports') }}</h1>
      <div class="hscroll">@for (r of ranges; track r.label) {<button class="chip" [class.chip-on]="range() === r.label" (click)="choose(r.label)">{{ t(r.label) }}</button>}</div>
      @if (range() === 'Choose dates') {
        <div class="grid grid-cols-2 gap-3">
          <div><label class="label" for="from">{{ t('From') }}</label><input id="from" type="date" class="field" [max]="to()" [(ngModel)]="from" /></div>
          <div><label class="label" for="to">{{ t('To') }}</label><input id="to" type="date" class="field" [min]="from()" [max]="today" [(ngModel)]="to" /></div>
        </div>
      }
      @if (report(); as r) {
        @if (offline()) {<p class="rounded-xl bg-warn-soft p-3 text-sm font-semibold">{{ t('Offline: showing bills saved on this phone. Profit is shown when online.') }}</p>}
        <section class="card p-4">
          <p class="text-sm font-semibold text-muted">{{ t('Total sales') }}</p>
          <p class="text-4xl font-extrabold tabular-nums">{{ money(r.total) }}</p>
          <p class="text-muted">{{ t('{0} bills', r.bills) }}</p>
          @if (r.profit !== null) {
            <p class="mt-3 text-lg font-bold" [class]="r.profit < 0 ? 'text-bad' : 'text-brand'">{{ r.profit < 0 ? t('Loss') : t('Profit') }}: <span class="tabular-nums">{{ money(abs(r.profit)) }}</span></p>
            @if (r.items_without_cost) {<p class="text-sm text-muted">{{ t('{0} sold items have no purchase price, so they are not counted in profit.', r.items_without_cost) }}</p>}
          }
          @if (r.days.length > 1) {<app-bars class="mt-4 block" [data]="bars()" />}
        </section>
        @if (r.payments.length) {
          <section class="card p-4"><h2 class="mb-2 font-bold">{{ t('How customers paid') }}</h2>
            @for (p of r.payments; track p.payment) {<p class="flex justify-between py-1 tabular-nums"><span>{{ t('pay-' + p.payment) }}</span><b>{{ money(p.total) }}</b></p>}
            @if (r.discount) {<p class="flex justify-between border-t border-line py-1 tabular-nums"><span>{{ t('Discount given') }}</span><b>{{ money(r.discount) }}</b></p>}
            @if (r.tax) {<p class="flex justify-between border-t border-line py-1 tabular-nums"><span>GST</span><b>{{ money(r.tax) }}</b></p>}
          </section>
          <section class="card overflow-hidden"><h2 class="px-4 pt-3 font-bold">{{ t('Best selling items') }}</h2>
            @for (item of r.top_items; track $index) {<div class="row border-b border-line last:border-0"><span class="min-w-0 flex-1 font-semibold">{{ item.name }}<span class="block text-sm font-normal text-muted">{{ qty(item.qty) }} {{ t(item.unit) }}</span></span><b class="tabular-nums">{{ money(item.total) }}</b></div>}
          </section>
        } @else {<p class="card p-6 text-center font-semibold">{{ t('No sales in this period') }}</p>}
      } @else {<p class="py-8 text-center" role="status">{{ t('Please wait…') }}</p>}

      <section class="card p-4">
        <h2 class="mb-2 font-bold">{{ t('Stock') }}</h2>
        <div class="grid grid-cols-2 gap-3 text-center">
          <div class="rounded-xl bg-paper p-3"><p class="text-xl font-extrabold tabular-nums">{{ money(stock().cost) }}</p><p class="text-sm text-muted">{{ t('Stock value (purchase price)') }}</p></div>
          <div class="rounded-xl bg-paper p-3"><p class="text-xl font-extrabold tabular-nums">{{ money(stock().retail) }}</p><p class="text-sm text-muted">{{ t('Stock value (selling price)') }}</p></div>
          <a routerLink="/shop/items" [queryParams]="{ show: 'low' }" class="rounded-xl bg-warn-soft p-3"><p class="text-xl font-extrabold">{{ store.lowStock().length }}</p><p class="text-sm">{{ t('Running low') }}</p></a>
          <div class="rounded-xl bg-paper p-3"><p class="text-xl font-extrabold">{{ store.products().length }}</p><p class="text-sm text-muted">{{ t('Items') }}</p></div>
        </div>
        @for (row of stock().categories; track row.name) {<p class="flex justify-between border-t border-line py-2 tabular-nums first-of-type:mt-3"><span>{{ row.name }}</span><b>{{ money(row.cost) }}</b></p>}
        <a routerLink="/shop/history" class="btn btn-plain mt-3 w-full"><app-icon name="history" />{{ t('Stock history') }}</a>
      </section>
    </main>
  `,
})
export class Reports {
  protected readonly t = t;
  protected readonly money = money;
  protected readonly qty = qtyText;
  protected readonly abs = Math.abs;
  protected readonly store = inject(ShopStore);
  private api = inject(Api);
  protected readonly today = indiaDay();
  protected readonly ranges = [
    { label: 'Today', from: 0, to: 0 }, { label: 'Yesterday', from: -1, to: -1 }, { label: 'Last 7 days', from: -6, to: 0 },
    { label: 'Last 30 days', from: -29, to: 0 }, { label: 'Choose dates', from: -29, to: 0 },
  ];
  protected readonly range = signal('Today');
  protected readonly from = signal(this.today);
  protected readonly to = signal(this.today);
  protected readonly report = signal<SalesReport | null>(null);
  protected readonly offline = signal(false);
  protected readonly bars = computed(() => this.report()!.days.map((d) => ({ label: dateText(`${d.day}T12:00:00+05:30`, false).replace(/ \d{4}$/, ''), value: d.total, text: money(d.total) })));

  protected readonly stock = computed(() => {
    let cost = 0;
    let retail = 0;
    const categories = new Map<string, number>();
    for (const p of this.store.products()) {
      if (!p.track || p.stock <= 0) continue;
      const value = Math.round((p.stock * (p.buy ?? 0)) / 1000);
      cost += value;
      retail += Math.round((p.stock * (p.sell ?? 0)) / 1000);
      const own = this.store.categoryMap().get(p.category ?? '');
      const name = nameOf(own?.parent ? this.store.categoryMap().get(own.parent) : own) || t('No category');
      categories.set(name, (categories.get(name) ?? 0) + value);
    }
    return { cost, retail, categories: [...categories].map(([name, value]) => ({ name, cost: value })).filter((c) => c.cost).sort((a, b) => b.cost - a.cost) };
  });

  constructor() {
    effect((onCleanup) => {
      const [from, to] = [this.from(), this.to()];
      this.store.lastSync(); // refresh after new bills reach the server
      let stale = false;
      onCleanup(() => (stale = true));
      if (!from || !to || from > to) return;
      this.api.get('shop/reports/sales', { from, to }).then(
        (raw) => {
          if (stale) return;
          this.offline.set(false);
          this.report.set(this.fromApi(raw));
        },
        () => {
          if (stale) return;
          this.offline.set(true);
          this.report.set(this.fromDevice(from, to));
        },
      );
    });
  }

  protected choose(label: string) {
    const range = this.ranges.find((r) => r.label === label)!;
    this.range.set(label);
    this.from.set(addDays(this.today, range.from));
    this.to.set(addDays(this.today, range.to));
  }

  private fromApi(raw: any): SalesReport {
    const paise = (value: unknown) => toPaise(value as string) ?? 0;
    return {
      ...raw, total: paise(raw.total), discount: paise(raw.discount), tax: paise(raw.tax), profit: paise(raw.profit),
      payments: raw.payments.map((p: any) => ({ ...p, total: paise(p.total) })),
      days: raw.days.map((d: any) => ({ ...d, total: paise(d.total) })),
      top_items: raw.top_items.map((i: any) => ({ ...i, qty: toMilli(i.qty) ?? 0, total: paise(i.total) })),
    };
  }

  private fromDevice(from: string, to: string): SalesReport {
    const sales = this.store.sales().filter((s) => {
      const day = indiaDay(new Date(s.sold_at));
      return s.status === 'done' && day >= from && day <= to;
    });
    const sum = (pick: (s: (typeof sales)[number]) => number) => sales.reduce((total, s) => total + pick(s), 0);
    const group = <T>(rows: T[], key: (row: T) => string) => rows.reduce((map, row) => map.set(key(row), [...(map.get(key(row)) ?? []), row]), new Map<string, T[]>());
    const byDay = group(sales, (s) => indiaDay(new Date(s.sold_at)));
    const days = [];
    for (let day = from; day <= to && days.length < 366; day = addDays(day, 1)) days.push({ day, total: (byDay.get(day) ?? []).reduce((n, s) => n + s.total, 0) });
    return {
      bills: sales.length, total: sum((s) => s.total), discount: sum((s) => s.discount), tax: sum((s) => s.tax), profit: null, items_without_cost: 0, days,
      payments: [...group(sales, (s) => s.payment)].map(([payment, rows]) => ({ payment, total: rows.reduce((n, s) => n + s.total, 0) })),
      top_items: [...group(sales.flatMap((s) => s.items), (i) => `${i.name}|${i.unit}`).values()]
        .map((rows) => ({ name: rows[0].name, unit: rows[0].unit, qty: rows.reduce((n, i) => n + i.qty, 0), total: rows.reduce((n, i) => n + i.total, 0) }))
        .sort((a, b) => b.total - a.total).slice(0, 20),
    };
  }
}
