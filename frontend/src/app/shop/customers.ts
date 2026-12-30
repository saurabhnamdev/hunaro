import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { cleanPhone } from '../core/format';
import { t } from '../core/i18n';
import { Customer } from '../core/models';
import { ShopStore } from '../core/shop-store';
import { Ui } from '../core/ui';
import { Icon, SearchBox, Sheet } from '../shared/widgets';

@Component({
  selector: 'app-customers',
  imports: [FormsModule, RouterLink, Icon, SearchBox, Sheet],
  template: `
    <main class="page space-y-3">
      <div class="flex items-center gap-1">
        <a routerLink="/shop/more" class="icon-btn -ml-3" [attr.aria-label]="t('Back')"><app-icon name="back" /></a>
        <h1 class="flex-1 text-xl font-extrabold">{{ t('Customers') }} <span class="font-normal text-muted">({{ store.customers().length }})</span></h1>
        <button class="btn btn-accent min-h-11 px-4" (click)="form.set({ name: '', phone: '' })"><app-icon name="plus" [size]="20" />{{ t('New') }}</button>
      </div>
      <app-search [(text)]="query" [placeholder]="t('Name or mobile')" />
      <ul class="card divide-y divide-line overflow-hidden">
        @for (c of rows(); track c.id) {
          <li class="flex items-center"><button class="row min-w-0 flex-1" (click)="form.set(c)"><span class="min-w-0 flex-1"><span class="block truncate font-semibold">{{ c.name || c.phone }}</span><span class="text-sm text-muted">{{ c.phone }}</span></span></button>
            <a class="icon-btn mr-2 text-brand" [href]="'tel:+91' + c.phone" [attr.aria-label]="t('Call') + ' ' + (c.name || c.phone)"><app-icon name="message" /></a></li>
        } @empty {<li class="p-6 text-center"><p class="font-semibold">{{ t('No customers yet') }}</p><p class="text-muted">{{ t('Customers are saved when you enter their number on a bill.') }}</p></li>}
      </ul>
    </main>
    @if (form(); as f) {
      <app-sheet [title]="f.id ? t('Customer') : t('New customer')" (closed)="form.set(null)">
        <form class="space-y-4" (ngSubmit)="save()">
          <div><label class="label" for="cu-name">{{ t('Name') }}</label><input id="cu-name" name="name" class="field" maxlength="120" [ngModel]="f.name" (ngModelChange)="form.set({ id: f.id, name: $event, phone: f.phone })" /></div>
          <div><label class="label" for="cu-phone">{{ t('Mobile number') }}</label><input id="cu-phone" name="phone" class="field" type="tel" inputmode="numeric" [ngModel]="f.phone" (ngModelChange)="form.set({ id: f.id, name: f.name, phone: $event })" /></div>
          <div class="flex gap-3">
            @if (f.id) {<button type="button" class="btn btn-plain text-bad" (click)="remove(f.id)"><app-icon name="trash" />{{ t('Delete') }}</button>}
            <button class="btn btn-primary flex-1">{{ t('Save') }}</button>
          </div>
        </form>
      </app-sheet>
    }
  `,
})
export class Customers {
  protected readonly t = t;
  protected readonly store = inject(ShopStore);
  private ui = inject(Ui);
  private readonly busy = signal(false);
  protected readonly query = signal('');
  protected readonly form = signal<(Partial<Customer> & { name: string; phone: string }) | null>(null);
  protected readonly rows = computed(() => {
    const query = this.query().trim().toLowerCase();
    return this.store.customers().filter((c) => `${c.name} ${c.phone}`.toLowerCase().includes(query)).slice(0, 200);
  });

  protected async save() {
    const form = this.form()!;
    const phone = cleanPhone(form.phone);
    if (!phone) return this.ui.say(t('Enter a valid 10-digit mobile number.'), 'error');
    if (this.store.customers().some((c) => c.phone === phone && c.id !== form.id)) return this.ui.say(t('Another customer already has this mobile number.'), 'error');
    await this.ui.once(this.busy, async () => {
      await this.store.saveCustomer({ id: form.id, name: form.name.trim(), phone });
      this.form.set(null);
    });
  }

  protected async remove(id: string) {
    this.form.set(null);
    if (!(await this.ui.ask(t('Delete this customer?'), t('Old bills will not change.'), t('Delete'), true))) return;
    try {
      await this.store.deleteCustomer(id);
    } catch (error) {
      this.ui.fail(error);
    }
  }
}
