import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { Ui } from '../core/ui';
import { Icon, Sheet } from '../shared/widgets';
import { day, rupees } from './admin-util';

@Component({
  selector: 'app-plans',
  imports: [FormsModule, Icon, Sheet],
  template: `
    <main class="mx-auto max-w-4xl space-y-3 p-4 lg:p-8">
      <div class="flex items-center"><h1 class="flex-1 text-2xl font-extrabold">Plans</h1><button class="btn btn-accent" (click)="form.set({ name: '', description: '', price: '', duration_days: 30, sms_per_month: 100, is_active: true })"><app-icon name="plus" />Add plan</button></div>
      <div class="grid gap-3 sm:grid-cols-2">
        @for (p of rows(); track p.id) {<button class="card p-5 text-left hover:border-brand" (click)="form.set(p)"><span class="flex items-center gap-2"><b class="flex-1 text-lg">{{ p.name }}</b>@if (!p.is_active) {<span class="tag tag-bad">Off</span>}</span><span class="block text-3xl font-extrabold tabular-nums">{{ rupees(p.price) }}</span><span class="block text-muted">{{ p.duration_days }} days · {{ p.sms_per_month }} SMS a month · unlimited items</span><span class="block text-sm">{{ p.description }}</span></button>}
      </div>
    </main>
    @if (form(); as f) {
      <app-sheet [title]="f.id ? 'Edit plan' : 'New plan'" (closed)="form.set(null)">
        <form class="space-y-4" (ngSubmit)="save()">
          @for (x of fields; track x.key) {<div><label class="label" [for]="'pl-' + x.key">{{ x.label }}</label><input [id]="'pl-' + x.key" [name]="x.key" class="field" [attr.inputmode]="x.mode" [ngModel]="f[x.key]" (ngModelChange)="set(x.key, $event)" /></div>}
          <label class="flex min-h-11 items-center gap-2"><input type="checkbox" class="h-5 w-5 accent-brand" name="on" [ngModel]="f.is_active" (ngModelChange)="set('is_active', $event)" />Can be chosen</label>
          <div class="flex gap-3">@if (f.id) {<button type="button" class="btn btn-plain text-bad" (click)="remove(f)">Delete</button>}<button class="btn btn-primary flex-1">Save</button></div>
        </form>
      </app-sheet>
    }
  `,
})
export class Plans {
  protected readonly rupees = rupees;
  private api = inject(Api);
  private ui = inject(Ui);
  private readonly busy = signal(false);
  protected readonly rows = signal<any[]>([]);
  protected readonly form = signal<any>(null);
  protected readonly fields = [{ key: 'name', label: 'Name' }, { key: 'description', label: 'Description' }, { key: 'price', label: 'Price (₹)', mode: 'decimal' }, { key: 'duration_days', label: 'Days', mode: 'numeric' }, { key: 'sms_per_month', label: 'SMS per month', mode: 'numeric' }];
  constructor() {
    void this.load();
  }
  private async load() {
    await this.api.get('admin/plans').then((rows) => this.rows.set(rows), (error) => this.ui.fail(error));
  }
  protected set(key: string, value: unknown) {
    this.form.update((form) => ({ ...form, [key]: value }));
  }
  protected async save() {
    const { id, ...data } = this.form();
    await this.ui.once(this.busy, async () => {
      await (id ? this.api.patch(`admin/plans/${id}`, data) : this.api.post('admin/plans', data));
      this.form.set(null);
      await this.load();
    });
  }
  protected async remove(row: any) {
    this.form.set(null);
    if (!(await this.ui.ask(`Delete ${row.name}?`, 'Plans that shops have used cannot be deleted, only switched off.', 'Delete', true))) return;
    try {
      await this.api.delete(`admin/plans/${row.id}`);
      await this.load();
    } catch (error) {
      this.ui.fail(error);
    }
  }
}

@Component({
  selector: 'app-payments',
  imports: [RouterLink],
  template: `
    <main class="mx-auto max-w-4xl space-y-3 p-4 lg:p-8">
      <h1 class="text-2xl font-extrabold">Plan payments</h1><p class="text-muted">To record a payment, open the shop.</p>
      <ul class="card divide-y divide-line overflow-hidden">
        @for (p of rows(); track p.id) {<li><a class="row" [routerLink]="['/admin/shops', p.shop]"><span class="min-w-0 flex-1"><span class="block truncate font-bold">{{ p.shop_name }}</span><span class="text-sm text-muted">{{ p.plan_name }} · {{ day(p.starts_on) }} to {{ day(p.ends_on) }}</span></span><span class="text-right"><b class="tabular-nums" [class.line-through]="p.cancelled">{{ rupees(p.amount) }}</b><span class="block text-sm text-muted">{{ p.cancelled ? 'cancelled' : p.method }}</span></span></a></li>}
        @empty {<li class="p-6 text-center font-semibold">No payments yet</li>}
      </ul>
      @if (next()) {<button class="btn btn-plain w-full" (click)="load()">Show more</button>}
    </main>
  `,
})
export class Payments {
  protected readonly rupees = rupees;
  protected readonly day = day;
  private api = inject(Api);
  private ui = inject(Ui);
  protected readonly rows = signal<any[]>([]);
  protected readonly next = signal(false);
  private page = 1;
  constructor() {
    void this.load();
  }
  protected async load() {
    try {
      const data = await this.api.get('admin/subscriptions', { page: this.page++ });
      this.rows.update((rows) => [...rows, ...data.results]);
      this.next.set(!!data.next);
    } catch (error) {
      this.ui.fail(error);
    }
  }
}
