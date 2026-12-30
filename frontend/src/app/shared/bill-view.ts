import { Component, computed, input } from '@angular/core';
import { money, qtyText } from '../core/format';
import { dateText, t } from '../core/i18n';
import { Sale } from '../core/models';

export interface BillShop {
  name: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  bill_footer: string;
}

/** The bill as the customer sees it. Used on screen, for printing and on the public page. */
@Component({
  selector: 'app-bill-view',
  template: `
    <article class="card print-area p-5">
      <header class="text-center">
        <h1 class="text-2xl font-extrabold">{{ shop().name }}</h1>
        <p class="text-sm text-muted">{{ place() }}</p>
        <p class="text-sm text-muted">
          @if (shop().phone) {<span>{{ t('Phone') }}: {{ shop().phone }}</span>} @if (sale().gstin) {<span>GSTIN: {{ sale().gstin }}</span>}
        </p>
      </header>
      @if (sale().status === 'cancelled') {<p class="mt-3 rounded-lg bg-bad-soft py-2 text-center font-bold text-bad">{{ t('This bill is cancelled') }}</p>}
      <div class="my-3 flex justify-between gap-2 border-y border-line py-2 text-sm">
        <span class="font-bold">{{ t('Bill') }} {{ sale().number }}</span><span>{{ date(sale().sold_at) }}</span>
      </div>
      @if (sale().customer_name || sale().customer_phone) {<p class="mb-2 text-sm">{{ t('Customer') }}: {{ sale().customer_name }} {{ sale().customer_phone }}</p>}
      <table class="w-full text-left">
        <thead class="sr-only"><tr><th>{{ t('Item') }}</th><th>{{ t('Amount') }}</th></tr></thead>
        <tbody>
          @for (item of sale().items; track $index) {
            <tr class="border-b border-line align-top">
              <td class="py-2 pr-2">
                <span class="font-semibold">{{ item.name }}</span>
                <span class="block text-sm text-muted">{{ qty(item.qty) }} {{ t(item.unit) }} × {{ money(item.price) }}@if (sale().gst_enabled && item.tax_bp) { · GST {{ item.tax_bp / 100 }}%}</span>
              </td>
              <td class="py-2 text-right font-semibold tabular-nums">{{ money(item.gross) }}</td>
            </tr>
          }
        </tbody>
      </table>
      <dl class="mt-3 space-y-1 tabular-nums">
        @for (row of rows(); track row.label) {<div class="flex justify-between text-sm"><dt>{{ row.label }}</dt><dd>{{ money(row.value) }}</dd></div>}
        <div class="flex justify-between border-t-2 border-ink pt-2 text-2xl font-extrabold"><dt>{{ t('Total') }}</dt><dd>{{ money(sale().total) }}</dd></div>
      </dl>
      <p class="mt-1 text-right text-sm text-muted">{{ t('Paid by') }}: {{ t('pay-' + sale().payment) }}</p>
      <p class="mt-4 text-center text-sm">{{ shop().bill_footer || t('Thank you! Please visit again.') }}</p>
    </article>
  `,
})
export class BillView {
  protected readonly t = t;
  protected readonly money = money;
  protected readonly qty = qtyText;
  protected readonly date = dateText;
  readonly sale = input.required<Sale>();
  readonly shop = input.required<BillShop>();
  protected readonly place = computed(() => [this.shop().address, this.shop().city, this.shop().state, this.shop().pincode].filter(Boolean).join(', '));
  protected readonly rows = computed(() => {
    const sale = this.sale();
    const cgst = Math.floor(sale.tax / 2);
    const rows = [{ label: t('Subtotal'), value: sale.subtotal }];
    if (sale.discount) rows.push({ label: t('Discount'), value: -sale.discount });
    if (sale.tax) rows.push({ label: t('Taxable amount'), value: sale.taxable }, { label: 'CGST', value: cgst }, { label: 'SGST', value: sale.tax - cgst });
    if (sale.round_off) rows.push({ label: t('Round off'), value: sale.round_off });
    return rows.length > 1 ? rows : [];
  });
}
