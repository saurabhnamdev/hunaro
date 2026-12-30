import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ApiError } from '../core/api';
import { toMilli, milliText } from '../core/format';
import { t } from '../core/i18n';
import { ShopProfile } from '../core/models';
import { Session } from '../core/session';
import { ShopStore } from '../core/shop-store';
import { Ui } from '../core/ui';
import { Icon, Qr } from '../shared/widgets';

@Component({
  selector: 'app-profile',
  imports: [FormsModule, RouterLink, Icon],
  template: `
    <main class="page">
      <form class="space-y-4" (ngSubmit)="save()">
        <div class="flex items-center gap-1"><a routerLink="/shop/more" class="icon-btn -ml-3" [attr.aria-label]="t('Back')"><app-icon name="back" /></a><h1 class="text-xl font-extrabold">{{ t('Shop details') }}</h1></div>
        <section class="card space-y-4 p-4">
          @for (f of basic; track f.key) {
            <div><label class="label" [for]="f.key">{{ t(f.label) }}</label><input class="field" [id]="f.key" [name]="f.key" [attr.maxlength]="f.max" [attr.inputmode]="f.mode" [ngModel]="form()[f.key]" (ngModelChange)="set(f.key, $event)" />
              @if (errors()[f.key]) {<p class="error">{{ t(errors()[f.key]) }}</p>}</div>
          }
        </section>
        <section class="card space-y-4 p-4">
          <h2 class="font-bold">{{ t('Billing') }}</h2>
          <div><label class="label" for="upi_id">{{ t('UPI ID (shows a payment QR on bills)') }}</label><input id="upi_id" name="upi_id" class="field" placeholder="name@bank" autocapitalize="off" [ngModel]="form().upi_id" (ngModelChange)="set('upi_id', $event.trim())" />
            @if (errors()['upi_id']) {<p class="error">{{ t(errors()['upi_id']) }}</p>}</div>
          @for (s of switches(); track s.key) {<label class="flex min-h-11 items-center gap-3"><input type="checkbox" class="h-6 w-6 accent-brand" [name]="s.key" [ngModel]="form()[s.key]" (ngModelChange)="set(s.key, $event)" /><span>{{ t(s.label) }}</span></label>}
          @if (form().gst_enabled) {<div><label class="label" for="gstin">GSTIN</label><input id="gstin" name="gstin" class="field uppercase" maxlength="15" [ngModel]="form().gstin" (ngModelChange)="set('gstin', $event)" />@if (errors()['gstin']) {<p class="error">{{ t(errors()['gstin']) }}</p>}</div>}
          <div><label class="label" for="footer">{{ t('Message at the bottom of bills') }}</label><input id="footer" name="footer" class="field" maxlength="200" [placeholder]="t('Thank you! Please visit again.')" [ngModel]="form().bill_footer" (ngModelChange)="set('bill_footer', $event)" /></div>
          <div><label class="label" for="low">{{ t('Warn me when stock is below') }}</label><input id="low" name="low" class="field" inputmode="decimal" [ngModel]="low()" (ngModelChange)="low.set($event)" /></div>
        </section>
        <button class="btn btn-primary w-full text-lg" [disabled]="busy()">{{ t('Save') }}</button>
      </form>
    </main>
  `,
})
export class Profile {
  protected readonly t = t;
  private store = inject(ShopStore);
  private ui = inject(Ui);
  private router = inject(Router);
  protected readonly form = signal<ShopProfile>({ ...this.store.shop()! });
  protected readonly low = signal(String(Number(this.store.shop()!.low_stock_default)));
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly busy = signal(false);
  protected readonly basic: { key: 'name' | 'phone' | 'address' | 'city' | 'state' | 'pincode'; label: string; max: number; mode?: string }[] = [
    { key: 'name', label: 'Shop name', max: 120 }, { key: 'phone', label: 'Phone', max: 15, mode: 'tel' }, { key: 'address', label: 'Address', max: 300 },
    { key: 'city', label: 'City or village', max: 80 }, { key: 'state', label: 'State', max: 80 }, { key: 'pincode', label: 'PIN code', max: 6, mode: 'numeric' },
  ];
  protected readonly switches = computed(() => [
    { key: 'round_off' as const, label: 'Round bills to the nearest rupee' },
    { key: 'gst_enabled' as const, label: 'My shop charges GST' },
    ...(this.form().gst_enabled ? [{ key: 'prices_include_tax' as const, label: 'My prices already include GST' }] : []),
  ]);

  protected set(key: keyof ShopProfile, value: string | boolean) {
    this.form.update((form) => ({ ...form, [key]: value }));
  }

  protected async save() {
    const low = toMilli(this.low());
    if (low === null || low < 0) return this.ui.say(t('Enter the quantity.'), 'error');
    const { id: _, type_name: __, google_review_url: ___, ...form } = this.form();
    if (this.busy()) return;
    this.busy.set(true);
    this.errors.set({});
    try {
      await this.store.saveProfile({ ...form, low_stock_default: milliText(low) });
      this.ui.say(t('Saved'));
      void this.router.navigateByUrl('/shop/more');
    } catch (error) {
      if (error instanceof ApiError) this.errors.set(error.fields);
      this.ui.fail(error);
    } finally {
      this.busy.set(false);
    }
  }
}

@Component({
  selector: 'app-review',
  imports: [FormsModule, RouterLink, Icon, Qr],
  template: `
    <main class="page space-y-4">
      <div class="no-print flex items-center gap-1"><a routerLink="/shop/more" class="icon-btn -ml-3" [attr.aria-label]="t('Back')"><app-icon name="back" /></a><h1 class="text-xl font-extrabold">{{ t('Google review') }}</h1></div>
      <form class="card no-print space-y-3 p-4" (ngSubmit)="save()">
        <ol class="list-decimal space-y-1 pl-5">@for (step of steps; track step) {<li>{{ t(step) }}</li>}</ol>
        <div><label class="label" for="url">{{ t('Review link') }}</label><input id="url" name="url" class="field" type="url" placeholder="https://g.page/r/…" [(ngModel)]="url" />@if (error()) {<p class="error">{{ t(error()) }}</p>}</div>
        <button class="btn btn-primary w-full">{{ t('Save') }}</button>
      </form>
      @if (store.shop()?.google_review_url; as link) {
        <section class="card print-area p-6 text-center">
          <p class="text-2xl font-extrabold">{{ store.shop()!.name }}</p><p class="my-2 text-3xl text-accent" aria-hidden="true">★★★★★</p>
          <app-qr [data]="link" [label]="t('QR code')" /><p class="mt-3 text-lg font-bold">{{ t('Scan to review us on Google') }}</p>
        </section>
        <div class="no-print grid grid-cols-2 gap-3"><button class="btn btn-plain" (click)="print()"><app-icon name="print" />{{ t('Print') }}</button><a class="btn btn-plain" [href]="link" target="_blank" rel="noopener">{{ t('Test link') }}</a></div>
      }
    </main>
  `,
})
export class Review {
  protected readonly t = t;
  protected readonly store = inject(ShopStore);
  private ui = inject(Ui);
  protected readonly url = signal(this.store.shop()?.google_review_url ?? '');
  protected readonly error = signal('');
  protected readonly steps = ['Open Google Maps and find your shop.', 'In your business profile, tap "Ask for reviews".', 'Copy the link and paste it here.'];

  protected async save() {
    this.error.set('');
    try {
      await this.store.saveProfile({ google_review_url: this.url().trim() });
      this.ui.say(t('Saved'));
    } catch (error) {
      if (error instanceof ApiError && error.fields['google_review_url']) this.error.set(error.fields['google_review_url']);
      else this.ui.fail(error);
    }
  }
  protected print() {
    window.print();
  }
}

@Component({
  selector: 'app-password',
  imports: [FormsModule, RouterLink, Icon],
  template: `
    <main class="page">
      <form class="space-y-4" (ngSubmit)="save()">
        <div class="flex items-center gap-1"><a [routerLink]="back" class="icon-btn -ml-3" [attr.aria-label]="t('Back')"><app-icon name="back" /></a><h1 class="text-xl font-extrabold">{{ t('Change password') }}</h1></div>
        <section class="card space-y-4 p-4">
          <div><label class="label" for="current">{{ t('Current password') }}</label><input id="current" name="current" class="field" type="password" autocomplete="current-password" [(ngModel)]="current" />@if (errors()['current']) {<p class="error">{{ t(errors()['current']) }}</p>}</div>
          <div><label class="label" for="next">{{ t('New password (8 or more letters or numbers)') }}</label><input id="next" name="next" class="field" [type]="show() ? 'text' : 'password'" autocomplete="new-password" [(ngModel)]="next" />@if (errors()['new']) {<p class="error">{{ t(errors()['new']) }}</p>}</div>
          <label class="flex min-h-11 items-center gap-2"><input type="checkbox" class="h-5 w-5 accent-brand" name="show" [(ngModel)]="show" />{{ t('Show password') }}</label>
        </section>
        <button class="btn btn-primary w-full text-lg">{{ t('Save') }}</button>
      </form>
    </main>
  `,
})
export class Password {
  protected readonly t = t;
  private session = inject(Session);
  private ui = inject(Ui);
  private router = inject(Router);
  protected readonly back = this.session.user()?.role === 'admin' ? '/admin' : '/shop/more';
  protected readonly current = signal('');
  protected readonly next = signal('');
  private busy = false;
  protected readonly show = signal(false);
  protected readonly errors = signal<Record<string, string>>({});

  protected async save() {
    if (this.busy) return;
    this.busy = true;
    this.errors.set({});
    try {
      await this.session.changePassword(this.current(), this.next());
      this.ui.say(t('Password changed'));
      void this.router.navigateByUrl(this.back);
    } catch (error) {
      if (error instanceof ApiError && Object.keys(error.fields).length) this.errors.set(error.fields);
      else this.ui.fail(error);
    } finally {
      this.busy = false;
    }
  }
}
