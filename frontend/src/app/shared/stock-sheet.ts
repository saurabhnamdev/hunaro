import { Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { plain, qtyText, toMilli, toPaise } from '../core/format';
import { nameOf, t } from '../core/i18n';
import { Product } from '../core/models';
import { ShopStore } from '../core/shop-store';
import { Ui } from '../core/ui';
import { Icon, Sheet } from './widgets';

type Mode = 'purchase' | 'count' | 'damage';

/** Three plain choices: new stock came, count what is there, or something was spoiled. */
@Component({
  selector: 'app-stock-sheet',
  imports: [FormsModule, Icon, Sheet],
  template: `
    <app-sheet [title]="nameOf(product())" (closed)="closed.emit()">
      <p class="mb-3 text-center">{{ t('In stock now') }}: <b class="text-xl tabular-nums">{{ product().track ? qty(product().stock) + ' ' + t(product().unit) : t('Not counted yet') }}</b></p>
      <div class="mb-4 grid grid-cols-3 gap-2">
        @for (m of modes; track m.value) {<button class="btn flex-col px-1 py-2 text-sm" [class]="mode() === m.value ? 'btn-primary' : 'btn-plain'" (click)="mode.set(m.value)" [attr.aria-pressed]="mode() === m.value"><app-icon [name]="m.icon" />{{ t(m.label) }}</button>}
      </div>
      <form class="space-y-4" (ngSubmit)="save()">
        <div><label class="label" for="s-qty">{{ t(question()) }} ({{ t(product().unit) }})</label>
          <input id="s-qty" name="qty" class="field text-center text-2xl font-bold" inputmode="decimal" [(ngModel)]="text" /></div>
        @if (mode() === 'purchase') {
          <div class="flex flex-wrap gap-2">@for (n of [1, 5, 10, 25, 50, 100]; track n) {<button type="button" class="chip" (click)="bump(n)">+{{ n }}</button>}</div>
          <div><label class="label" for="s-buy">{{ t('Purchase price') }} (₹ / {{ t(product().unit) }}) ({{ t('optional') }})</label>
            <input id="s-buy" name="buy" class="field" inputmode="decimal" [(ngModel)]="buy" [placeholder]="oldBuy()" /></div>
        }
        @if (after() !== null) {<p class="rounded-xl bg-brand-soft p-3 text-center font-bold text-brand">{{ t('New stock') }}: {{ qty(after()!) }} {{ t(product().unit) }}</p>}
        <button class="btn btn-primary w-full text-lg">{{ t('Save') }}</button>
      </form>
    </app-sheet>
  `,
})
export class StockSheet {
  protected readonly t = t;
  protected readonly qty = qtyText;
  protected readonly nameOf = nameOf;
  private store = inject(ShopStore);
  private ui = inject(Ui);
  readonly product = input.required<Product>();
  readonly closed = output<void>();
  protected readonly modes: { value: Mode; label: string; icon: string }[] = [
    { value: 'purchase', label: 'New stock came', icon: 'plus' },
    { value: 'count', label: 'Count again', icon: 'list' },
    { value: 'damage', label: 'Spoiled or lost', icon: 'minus' },
  ];
  private readonly busy = signal(false);
  protected readonly mode = signal<Mode>('purchase');
  protected readonly text = signal('');
  protected readonly buy = signal('');
  protected readonly oldBuy = computed(() => plain(this.product().buy, 2));
  protected readonly question = computed(() =>
    ({ purchase: 'How much came?', count: 'How much is there now?', damage: 'How much was spoiled?' })[this.mode()]);
  /** Change to send. A count is sent as a difference so sales on other phones still add up. */
  private readonly delta = computed(() => {
    const value = toMilli(this.text());
    if (value === null || value < 0 || value > 9_999_999_999) return null;
    if (this.mode() === 'count') return value - this.product().stock;
    return value === 0 ? null : this.mode() === 'purchase' ? value : -value;
  });
  protected readonly after = computed(() => (this.delta() === null ? null : this.product().stock + this.delta()!));

  protected bump(count: number) {
    this.text.set(plain((toMilli(this.text()) ?? 0) + count * 1000, 3));
  }

  protected async save() {
    const delta = this.delta();
    if (delta === null) return this.ui.say(t('Enter the quantity.'), 'error');
    const buy = this.mode() === 'purchase' && this.buy().trim() ? toPaise(this.buy()) : null;
    if (buy !== null && (buy < 0 || buy > 999_999_999_999)) return this.ui.say(t('Enter a valid price.'), 'error');
    await this.ui.once(this.busy, async () => {
      await this.store.adjustStock(this.product().id, delta, this.mode(), buy);
      this.ui.say(t('Stock updated'));
      this.closed.emit();
    });
  }
}
