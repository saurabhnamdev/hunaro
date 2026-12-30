import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { computeBill } from '../core/billing';
import { money, plain, toMilli, toPaise } from '../core/format';
import { t } from '../core/i18n';
import { LOOSE_UNITS } from '../core/models';
import { CartLine } from '../core/shop-store';
import { Ui } from '../core/ui';
import { Sheet } from './widgets';

/** Choose how much and at what price. For loose items an amount in rupees also works. */
@Component({
  selector: 'app-qty-sheet',
  imports: [FormsModule, Sheet],
  template: `
    <app-sheet [title]="line().name || t('Other item')" (closed)="closed.emit()">
      <form class="space-y-4" (ngSubmit)="save()">
        @if (!line().product) {
          <div><label class="label" for="q-name">{{ t('Item name') }}</label><input id="q-name" name="name" class="field" [(ngModel)]="name" [placeholder]="t('Other item')" /></div>
        }
        <div class="grid grid-cols-2 gap-3">
          <div><label class="label" for="q-qty">{{ t('Quantity') }} ({{ t(line().unit) }})</label><input id="q-qty" name="qty" class="field text-xl font-bold" inputmode="decimal" [(ngModel)]="qty" (focus)="select($event)" /></div>
          <div><label class="label" for="q-price">{{ t('Price') }} (₹ / {{ t(line().unit) }})</label><input id="q-price" name="price" class="field text-xl font-bold" inputmode="decimal" [(ngModel)]="price" (focus)="select($event)" /></div>
        </div>
        <div class="flex flex-wrap gap-2">
          @for (quick of quicks(); track quick.label) {<button type="button" class="chip" [class.chip-on]="milli() === quick.value" (click)="qty.set(quick.text)">{{ quick.label }}</button>}
        </div>
        @if (loose()) {
          <div>
            <p class="label">{{ t('Or sell by amount') }}</p>
            <div class="flex flex-wrap gap-2">@for (rupees of [10, 20, 50, 100]; track rupees) {<button type="button" class="chip" (click)="byAmount(rupees)">₹{{ rupees }}</button>}</div>
          </div>
        }
        <p class="flex justify-between text-xl font-extrabold"><span>{{ t('Total') }}</span><span class="tabular-nums">{{ money(total()) }}</span></p>
        <div class="flex gap-3">
          @if (editing()) {<button type="button" class="btn btn-plain text-bad" (click)="removed.emit()">{{ t('Remove') }}</button>}
          <button class="btn btn-primary flex-1 text-lg">{{ editing() ? t('Done') : t('Add to bill') }}</button>
        </div>
      </form>
    </app-sheet>
  `,
})
export class QtySheet {
  protected readonly t = t;
  protected readonly money = money;
  private ui = inject(Ui);
  readonly line = input.required<CartLine>();
  readonly editing = input(false);
  readonly saved = output<CartLine>();
  readonly removed = output<void>();
  readonly closed = output<void>();

  protected readonly name = linkedSignal(() => this.line().name);
  protected readonly qty = linkedSignal(() => plain(this.line().qty, 3));
  protected readonly price = linkedSignal(() => (this.line().price ? plain(this.line().price, 2) : ''));
  protected readonly loose = computed(() => LOOSE_UNITS.includes(this.line().unit) && !!toPaise(this.price()));
  protected readonly milli = computed(() => toMilli(this.qty()));
  protected readonly total = computed(() =>
    computeBill([{ price: Math.max(0, toPaise(this.price()) ?? 0), qty: Math.max(0, this.milli() ?? 0), tax_bp: 0 }], {
      discount_type: 'amount', discount_value: 0, gst_enabled: false, prices_include_tax: true, round_off: false,
    }).total,
  );
  protected readonly quicks = computed(() => {
    const unit = this.line().unit;
    const small = unit === 'kg' ? 'g' : unit === 'ltr' ? 'ml' : '';
    const values = small ? [100, 250, 500, 1000, 2000, 5000] : unit === 'g' || unit === 'ml' ? [50_000, 100_000, 250_000, 500_000] : [1000, 2000, 3000, 5000, 10_000];
    return values.map((value) => ({
      value, text: plain(value, 3), label: small && value < 1000 ? `${value} ${t(small)}` : `${plain(value, 3)} ${t(unit)}`,
    }));
  });

  protected select(event: FocusEvent) {
    (event.target as HTMLInputElement).select();
  }

  protected byAmount(rupees: number) {
    const price = toPaise(this.price());
    if (price) this.qty.set(plain(Math.max(1, Math.round((rupees * 100 * 1000) / price)), 3));
  }

  protected save() {
    const qty = this.milli();
    const price = toPaise(this.price());
    if (!qty || qty < 0 || qty > 9_999_999_999) return this.ui.say(t('Enter the quantity.'), 'error');
    if (price === null || price < 0 || price > 9_999_999_999) return this.ui.say(t('Enter the price.'), 'error');
    this.saved.emit({ ...this.line(), name: this.name().trim().slice(0, 120) || t('Other item'), qty, price });
  }
}
