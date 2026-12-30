import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Api, ApiError } from '../core/api';
import { cleanPhone } from '../core/format';
import { Ui } from '../core/ui';
import { Icon, Sheet } from '../shared/widgets';
import { STATUS, day, rupees } from './admin-util';

const FIELDS = [
  { key: 'name', label: 'Shop name' }, { key: 'owner_name', label: "Owner's name" }, { key: 'owner_phone', label: "Owner's mobile (used to sign in)", mode: 'tel' },
  { key: 'address', label: 'Address' }, { key: 'city', label: 'City or village' }, { key: 'state', label: 'State' }, { key: 'pincode', label: 'PIN code', mode: 'numeric' },
];

@Component({
  selector: 'app-shop-form',
  imports: [FormsModule, RouterLink, Icon, Sheet],
  template: `
    <main class="mx-auto max-w-3xl space-y-4 p-4 lg:p-8">
      <div class="flex items-center gap-1"><a routerLink="/admin/shops" class="icon-btn -ml-3" aria-label="Back"><app-icon name="back" /></a><h1 class="flex-1 text-2xl font-extrabold">{{ id() ? (shop()?.name ?? 'Shop') : 'Add shop' }}</h1></div>
      @if (shop(); as s) {
        <section class="card space-y-3 p-4">
          <div class="flex flex-wrap items-center gap-2"><span class="tag" [class]="s.is_active ? 'tag-ok' : 'tag-bad'">{{ s.is_active ? 'Switched on' : 'Switched off' }}</span><span class="tag" [class]="status[s.status].tag">{{ status[s.status].text }}</span>@if (s.ends_on) {<span class="text-sm text-muted">until {{ day(s.ends_on) }}</span>}</div>
          <dl class="grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
            @for (x of facts(); track x.label) {<div class="rounded-xl bg-paper p-2"><dd class="font-extrabold tabular-nums">{{ x.value }}</dd><dt class="text-xs text-muted">{{ x.label }}</dt></div>}
          </dl>
          <div class="grid gap-2 sm:grid-cols-3">
            <button class="btn btn-primary" (click)="paying.set(true)">Record payment</button>
            <button class="btn btn-plain" (click)="reset()">New password</button>
            <button class="btn btn-plain" [class.text-bad]="s.is_active" (click)="toggle()">{{ s.is_active ? 'Switch off' : 'Switch on' }}</button>
          </div>
        </section>
        <section class="card overflow-hidden"><h2 class="px-4 pt-3 font-bold">Plan payments</h2>
          @for (p of payments(); track p.id) {<div class="row border-b border-line last:border-0"><span class="flex-1" [class.line-through]="p.cancelled"><b>{{ p.plan_name }}</b> · {{ rupees(p.amount) }} · {{ p.method }}<span class="block text-sm text-muted">{{ day(p.starts_on) }} to {{ day(p.ends_on) }} {{ p.reference }}</span></span>@if (!p.cancelled) {<button class="btn min-h-10 px-2 text-sm text-bad" (click)="cancel(p)">Cancel</button>}</div>}
          @empty {<p class="p-4 text-muted">No payments yet</p>}</section>
      }
      @if (!id() || shop()) {
        <form class="card space-y-4 p-4" (ngSubmit)="save()">
          <h2 class="font-bold">Details</h2>
          <div class="grid gap-4 sm:grid-cols-2">
            @for (f of fields; track f.key) {<div><label class="label" [for]="f.key">{{ f.label }}</label><input class="field" [id]="f.key" [name]="f.key" [attr.inputmode]="f.mode" [ngModel]="form()[f.key]" (ngModelChange)="set(f.key, $event)" />@if (errors()[f.key]) {<p class="error">{{ errors()[f.key] }}</p>}</div>}
            <div><label class="label" for="type">Shop type</label><select id="type" name="type" class="field" [ngModel]="form()['shop_type']" (ngModelChange)="set('shop_type', $event)"><option value="" disabled>Choose</option>@for (x of types(); track x.id) {<option [value]="x.id">{{ x.icon }} {{ x.name }}</option>}</select>@if (errors()['shop_type']) {<p class="error">{{ errors()['shop_type'] }}</p>}</div>
            @if (!id()) {<div><label class="label" for="plan">Plan</label><select id="plan" name="plan" class="field" [ngModel]="form()['plan']" (ngModelChange)="set('plan', $event)">@for (p of plans(); track p.id) {<option [value]="p.id">{{ p.name }} ({{ rupees(p.price) }}, {{ p.duration_days }} days)</option>}</select></div>}
          </div>
          @if (!id()) {<p class="text-sm text-muted">Ready-made categories for the shop type are added automatically.</p>}
          <button class="btn btn-primary w-full" [disabled]="busy()">{{ id() ? 'Save details' : 'Create shop' }}</button>
        </form>
      }
    </main>
    @if (login(); as l) {
      <app-sheet title="Give this to the shop owner" (closed)="closeLogin()">
        <dl class="mb-3 space-y-2 rounded-xl bg-paper p-4 text-lg"><div><dt class="text-sm text-muted">Mobile number</dt><dd class="font-bold select-all">{{ l.phone }}</dd></div><div><dt class="text-sm text-muted">Password</dt><dd class="font-mono text-2xl font-bold select-all">{{ l.password }}</dd></div></dl>
        <p class="mb-4 text-sm text-muted">The password is shown only once.</p><button class="btn btn-primary w-full" (click)="closeLogin()">Done</button>
      </app-sheet>
    }
    @if (paying()) {
      <app-sheet title="Record payment" (closed)="paying.set(false)">
        <form class="space-y-4" (ngSubmit)="pay()">
          <div><label class="label" for="p-plan">Plan</label><select id="p-plan" name="plan" class="field" [ngModel]="payment().plan" (ngModelChange)="choosePlan($event)"><option value="" disabled>Choose</option>@for (p of plans(); track p.id) {<option [value]="p.id">{{ p.name }} ({{ p.duration_days }} days)</option>}</select></div>
          <div class="grid grid-cols-2 gap-3"><div><label class="label" for="p-amount">Amount (₹)</label><input id="p-amount" name="amount" class="field" inputmode="decimal" [ngModel]="payment().amount" (ngModelChange)="payment.set({ plan: payment().plan, amount: $event, method: payment().method, reference: payment().reference })" /></div>
          <div><label class="label" for="p-method">Paid by</label><select id="p-method" name="method" class="field" [ngModel]="payment().method" (ngModelChange)="payment.set({ plan: payment().plan, amount: payment().amount, method: $event, reference: payment().reference })"><option value="cash">Cash</option><option value="upi">UPI</option><option value="bank">Bank</option><option value="free">Free</option></select></div></div>
          <div><label class="label" for="p-ref">Reference (optional)</label><input id="p-ref" name="reference" class="field" maxlength="80" [ngModel]="payment().reference" (ngModelChange)="payment.set({ plan: payment().plan, amount: payment().amount, method: payment().method, reference: $event })" /></div>
          <p class="text-sm text-muted">New days are added after the current plan ends.</p><button class="btn btn-primary w-full" [disabled]="!payment().plan || busy()">Save payment</button>
        </form>
      </app-sheet>
    }
  `,
})
export class ShopForm {
  protected readonly status = STATUS;
  protected readonly day = day;
  protected readonly rupees = rupees;
  protected readonly fields = FIELDS;
  private api = inject(Api);
  private ui = inject(Ui);
  private router = inject(Router);
  readonly id = input<string>();
  protected readonly shop = signal<any>(null);
  protected readonly payments = signal<any[]>([]);
  protected readonly types = signal<any[]>([]);
  protected readonly plans = signal<any[]>([]);
  protected readonly form = signal<Record<string, any>>({ shop_type: '' });
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly login = signal<{ phone: string; password: string; next?: string } | null>(null);
  protected readonly paying = signal(false);
  protected readonly busy = signal(false);
  protected readonly payment = signal({ plan: '', amount: '', method: 'cash', reference: '' });
  protected readonly facts = computed(() => {
    const s = this.shop();
    return [{ label: 'Total sales', value: rupees(s.sales_total) }, { label: 'Bills', value: s.sales_count }, { label: 'Items', value: s.product_count }, { label: 'Last bill', value: day(s.last_sale) }];
  });

  constructor() {
    Promise.all([this.api.get('admin/shop-types'), this.api.get('admin/plans')]).then(([types, plans]) => {
      this.types.set(types.filter((x: any) => x.is_active || x.id === this.shop()?.shop_type));
      this.plans.set(plans.filter((x: any) => x.is_active));
      if (!this.id()) this.set('plan', this.plans()[0]?.id ?? null);
    }, (error) => this.ui.fail(error));
    effect(() => {
      const id = this.id();
      if (id) void this.load(id);
    });
  }

  private async load(id: string) {
    try {
      this.show(await this.api.get(`admin/shops/${id}`));
      this.payments.set((await this.api.get('admin/subscriptions', { shop: id })).results);
    } catch (error) {
      this.ui.fail(error);
    }
  }

  private show(shop: any) {
    this.shop.set(shop);
    this.form.set(Object.fromEntries([...FIELDS.map((f) => f.key), 'shop_type'].map((key) => [key, shop[key]])));
  }

  protected set(key: string, value: unknown) {
    this.form.update((form) => ({ ...form, [key]: value }));
  }

  protected async save() {
    if (this.busy()) return;
    this.errors.set({});
    const form = this.form();
    if (!cleanPhone(form['owner_phone'] ?? '')) return this.errors.set({ owner_phone: 'Enter a valid 10-digit mobile number.' });
    if (!form['shop_type']) return this.errors.set({ shop_type: 'Choose a shop type.' });
    this.busy.set(true);
    try {
      const id = this.id();
      const shop = id ? await this.api.patch(`admin/shops/${id}`, form) : await this.api.post('admin/shops', form);
      if (id) {
        this.show(shop);
        this.ui.say('Saved');
      } else this.login.set({ phone: shop.owner_phone, password: shop.password, next: shop.id });
    } catch (error) {
      if (error instanceof ApiError) this.errors.set(error.fields);
      this.ui.fail(error);
    } finally {
      this.busy.set(false);
    }
  }

  protected closeLogin() {
    const next = this.login()?.next;
    this.login.set(null);
    if (next) void this.router.navigate(['/admin/shops', next]);
  }

  protected async reset() {
    const s = this.shop();
    if (!(await this.ui.ask('Make a new password?', `${s.owner_name} will be signed out on every phone.`, 'New password'))) return;
    try {
      const { password } = await this.api.post(`admin/shops/${s.id}/reset-password`);
      this.login.set({ phone: s.owner_phone, password });
    } catch (error) {
      this.ui.fail(error);
    }
  }

  protected async toggle() {
    const s = this.shop();
    if (s.is_active && !(await this.ui.ask(`Switch off ${s.name}?`, 'The owner cannot use the app until you switch it on again. No data is deleted.', 'Switch off', true))) return;
    try {
      this.show(await this.api.post(`admin/shops/${s.id}/set-active`, { active: !s.is_active }));
    } catch (error) {
      this.ui.fail(error);
    }
  }

  protected choosePlan(id: string) {
    this.payment.update((p) => ({ ...p, plan: id, amount: this.plans().find((x) => String(x.id) === String(id))?.price ?? '' }));
  }

  protected async pay() {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await this.api.post('admin/subscriptions', { ...this.payment(), shop: this.id() });
      this.paying.set(false);
      this.payment.set({ plan: '', amount: '', method: 'cash', reference: '' });
      await this.load(this.id()!);
      this.ui.say('Payment saved');
    } catch (error) {
      this.ui.fail(error);
    } finally {
      this.busy.set(false);
    }
  }

  protected async cancel(p: any) {
    if (!(await this.ui.ask('Cancel this payment?', `The shop loses the days from ${day(p.starts_on)} to ${day(p.ends_on)}.`, 'Cancel payment', true))) return;
    try {
      await this.api.post(`admin/subscriptions/${p.id}/cancel`);
      await this.load(this.id()!);
    } catch (error) {
      this.ui.fail(error);
    }
  }
}
