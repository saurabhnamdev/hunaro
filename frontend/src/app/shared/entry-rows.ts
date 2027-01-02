import { Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { t } from '../core/i18n';
import { UNITS, Unit } from '../core/models';
import { toMilli, toPaise } from '../core/format';
import { Icon } from './widgets';

export interface Entry {
  key: number;
  name: string;
  name_hi: string;
  category: string | null;
  unit: Unit;
  qty: string;
  buy: string;
  sell: string;
}

const bad = (text: string, value: number | null, limit: number) => !!text.trim() && (value === null || value < 0 || value > limit);

/** Name of the first box that has an unreadable number, or null. */
export function entryError(row: Entry): 'qty' | 'buy' | 'sell' | null {
  if (bad(row.qty, toMilli(row.qty), 9_999_999_999)) return 'qty';
  if (bad(row.buy, toPaise(row.buy), 999_999_999_999)) return 'buy';
  if (bad(row.sell, toPaise(row.sell), 9_999_999_999)) return 'sell';
  return null;
}

/** Cards for entering quantity and prices of several items. Enter moves to the next box. */
@Component({
  selector: 'app-entry-rows',
  imports: [FormsModule, Icon],
  template: `
    @for (row of rows(); track row.key) {
      <section class="card mb-3 p-3" [attr.aria-label]="row.name || t('New item')">
        <div class="mb-2 flex items-center gap-2">
          @if (fixedNames()) {<h2 class="min-w-0 flex-1 truncate text-lg font-bold">{{ row.name_hi && hindi() ? row.name_hi : row.name }}</h2>}
          @else {<input class="field flex-1 font-bold" maxlength="120" [placeholder]="t('Item name')" [attr.aria-label]="t('Item name')" [ngModel]="row.name" (ngModelChange)="change(row, { name: $event })" (keydown.enter)="next($event)" />}
          <select class="field w-28" [attr.aria-label]="t('Sold in')" [ngModel]="row.unit" (ngModelChange)="change(row, { unit: $event })">@for (u of units; track u) {<option [value]="u">{{ t(u) }}</option>}</select>
          <button type="button" class="icon-btn -mr-2 text-muted" (click)="removed.emit(row.key)" [attr.aria-label]="t('Remove') + ' ' + row.name"><app-icon name="close" [size]="20" /></button>
        </div>
        <div class="grid grid-cols-3 gap-2">
          @for (box of boxes; track box.key) {
            <label class="flex flex-col justify-end"><span class="label">{{ t(box.label) }}{{ box.key === 'qty' ? '' : ' / ' + t(row.unit) }}</span><input class="field px-2 text-lg font-bold" [class.border-bad]="error(row) === box.key" inputmode="decimal" [ngModel]="row[box.key]" (ngModelChange)="change(row, box.make($event))" (keydown.enter)="next($event)" /></label>
          }
        </div>
      </section>
    }
  `,
})
export class EntryRows {
  protected readonly t = t;
  protected readonly units = UNITS;
  protected readonly error = entryError;
  readonly rows = input.required<Entry[]>();
  readonly fixedNames = input(false);
  readonly hindi = input(false);
  readonly changed = output<Entry>();
  readonly removed = output<number>();
  protected readonly boxes = [
    { key: 'qty', label: 'Quantity', make: (qty: string): Partial<Entry> => ({ qty }) },
    { key: 'buy', label: 'Buy ₹', make: (buy: string): Partial<Entry> => ({ buy }) },
    { key: 'sell', label: 'Sell ₹', make: (sell: string): Partial<Entry> => ({ sell }) },
  ] as const;

  protected change(row: Entry, changes: Partial<Entry>) {
    this.changed.emit({ ...row, ...changes });
  }

  protected next(event: Event) {
    event.preventDefault();
    const boxes = Array.from(document.querySelectorAll<HTMLInputElement>('app-entry-rows input'));
    const following = boxes[boxes.indexOf(event.target as HTMLInputElement) + 1];
    if (following) following.focus();
    else (event.target as HTMLInputElement).blur();
  }
}

/** Convert checked rows for saving. */
export function entriesToProducts(rows: Entry[]) {
  return rows.map((row) => ({
    product: { name: row.name.trim(), name_hi: row.name_hi, category: row.category, unit: row.unit, buy: toPaise(row.buy), sell: toPaise(row.sell) },
    opening: toMilli(row.qty),
  }));
}
