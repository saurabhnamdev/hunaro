import { Component, computed, inject, input, linkedSignal, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api } from '../core/api';
import { cleanPhone, money } from '../core/format';
import { t } from '../core/i18n';
import { Sale } from '../core/models';
import { ShopStore } from '../core/shop-store';
import { Ui, billLink } from '../core/ui';
import { Icon, Qr, Sheet } from '../shared/widgets';

/** Send, print and download one bill. */
@Component({
  selector: 'app-bill-actions',
  imports: [FormsModule, Icon, Sheet, Qr],
  template: `
    <section class="card no-print space-y-3 p-4">
      <div><label class="label" for="share-phone">{{ t("Customer's mobile number") }}</label>
        <input id="share-phone" class="field text-lg" type="tel" inputmode="numeric" [(ngModel)]="phone" placeholder="98765 43210" /></div>
      <div class="grid grid-cols-2 gap-2">
        @if (smsByServer()) {<button class="btn btn-primary" (click)="sms()" [disabled]="sent()"><app-icon name="message" />{{ sent() ? t('SMS sent') : t('Send SMS') }}</button>}
        @else {<button class="btn btn-primary" (click)="phoneSms()"><app-icon name="message" />{{ t('Send SMS') }}</button>}
        <button class="btn bg-[#0f7a3d] text-white" (click)="whatsapp()">WhatsApp</button>
        <button class="btn btn-plain" (click)="pdf()" [disabled]="busy()"><app-icon name="download" />PDF</button>
        <button class="btn btn-plain" (click)="print()"><app-icon name="print" />{{ t('Print') }}</button>
        <button class="btn btn-plain" (click)="show.set('bill')"><app-icon name="scan" />{{ t('Bill QR') }}</button>
        @if (store.shop()?.google_review_url) {<button class="btn btn-plain" (click)="show.set('review')"><app-icon name="star" />{{ t('Review QR') }}</button>}
      </div>
      @if (!store.online() || store.pending()) {<p class="text-sm text-muted">{{ t('The link opens for the customer once this phone is online.') }}</p>}
    </section>
    @if (show(); as kind) {
      <app-sheet [title]="kind === 'bill' ? t('Customer scans to see the bill') : t('Customer scans to give a review')" (closed)="show.set('')">
        <app-qr [data]="kind === 'bill' ? link() : store.shop()!.google_review_url" [label]="t('QR code')" />
      </app-sheet>
    }
  `,
})
export class BillActions {
  protected readonly t = t;
  protected readonly store = inject(ShopStore);
  private api = inject(Api);
  private ui = inject(Ui);
  readonly sale = input.required<Sale>();
  /** Typing is kept when sync brings a new copy of the same bill. */
  private readonly saleId = computed(() => this.sale().id);
  protected readonly phone = linkedSignal({ source: this.saleId, computation: () => untracked(this.sale).customer_phone });
  protected readonly sent = linkedSignal({ source: this.saleId, computation: () => false });
  private readonly sending = signal(false);
  protected readonly busy = signal(false);
  protected readonly show = signal<'' | 'bill' | 'review'>('');
  protected readonly link = computed(() => billLink(this.sale().share_token));
  protected readonly smsByServer = computed(() => {
    const sms = this.store.summary()?.sms;
    return !!sms?.available && sms.left > 0 && this.store.canWrite();
  });

  private number(): string | null {
    const phone = cleanPhone(this.phone());
    if (!phone) this.ui.say(t('Enter a valid 10-digit mobile number.'), 'error');
    return phone;
  }

  private message() {
    return t('{0}: your bill of {1}. See it here: {2}', this.store.shop()?.name ?? '', money(this.sale().total), this.link());
  }

  protected async sms() {
    const phone = this.number();
    if (!phone) return;
    await this.ui.once(this.sending, async () => {
      await this.store.sendSms(this.sale().id, phone);
      this.sent.set(true);
      this.ui.say(this.store.online() ? t('Sending SMS') : t('SMS will go when you are online'));
    });
  }

  protected phoneSms() {
    const phone = this.number();
    if (phone) location.href = `sms:+91${phone}?body=${encodeURIComponent(this.message())}`;
  }

  protected whatsapp() {
    const phone = this.number();
    if (phone) window.open(`https://wa.me/91${phone}?text=${encodeURIComponent(this.message())}`, '_blank', 'noopener');
  }

  protected async pdf() {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await this.store.sync();
      await this.api.download(`shop/sales/${this.sale().id}/pdf`, `bill-${this.sale().number}.pdf`);
    } catch {
      this.ui.say(t('PDF needs internet. You can use Print and choose "Save as PDF".'), 'error');
    } finally {
      this.busy.set(false);
    }
  }

  protected print() {
    window.print();
  }
}
