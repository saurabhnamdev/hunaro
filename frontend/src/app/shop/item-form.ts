import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { plain, qtyText, toMilli, toPaise } from '../core/format';
import { nameOf, t } from '../core/i18n';
import { Product, UNITS, Unit } from '../core/models';
import { ShopStore } from '../core/shop-store';
import { Ui, shrinkPhoto } from '../core/ui';
import { parseItem } from '../core/voice';
import { CategoryPicker } from '../shared/category-picker';
import { StockSheet } from '../shared/stock-sheet';
import { Icon, Mic, Scanner } from '../shared/widgets';

const BLANK = { name: '', name_hi: '', category: null as string | null, unit: 'pcs' as Unit, qty: '', buy: '', sell: '', barcode: '', low: '', tax: '0', hsn: '' };
type Form = typeof BLANK;
const DRAFT = 'itemDraft';

@Component({
  selector: 'app-item-form',
  imports: [FormsModule, RouterLink, Icon, Mic, Scanner, CategoryPicker, StockSheet],
  template: `
    <main class="page">
      @if (id() && !product()) {
        <p class="py-10 text-center font-semibold">{{ t('This item no longer exists.') }}</p><a routerLink="/shop/items" class="btn btn-plain w-full">{{ t('Items') }}</a>
      } @else {
        <form class="space-y-4" (ngSubmit)="save(false)">
          <div class="flex items-center gap-1">
            <a [routerLink]="id() ? '/shop/items' : '/shop/items/add'" class="icon-btn -ml-3" [attr.aria-label]="t('Back')"><app-icon name="back" /></a>
            <h1 class="flex-1 text-xl font-extrabold">{{ id() ? t('Edit item') : t('New item') }}</h1>
            @if (id()) {<button type="button" class="icon-btn text-bad" (click)="remove()" [attr.aria-label]="t('Delete')"><app-icon name="trash" /></button>}
          </div>
          @if (restored()) {
            <div class="flex items-center gap-3 rounded-xl bg-warn-soft p-3"><p class="flex-1 font-semibold">{{ t('You had not saved this item.') }}</p>
              <button type="button" class="btn btn-plain min-h-11" (click)="startAgain()">{{ t('Start again') }}</button></div>
          }
          @if (!id()) {<app-mic [big]="true" [hint]="t('Say the name, quantity and price')" (said)="spoken($event)" />}

          <div class="flex gap-4">
            <label class="card relative flex h-28 w-28 shrink-0 cursor-pointer flex-col items-center justify-center overflow-hidden text-sm font-semibold text-brand focus-within:border-brand">
              @if (photo()) {<img [src]="photo()" [alt]="t('Photo')" class="h-full w-full object-cover" />} @else {<app-icon name="camera" [size]="32" />{{ t('Photo') }}}
              <input type="file" accept="image/*" class="absolute inset-0 cursor-pointer opacity-0" (change)="choosePhoto($event)" [attr.aria-label]="t('Photo')" />
            </label>
            <div class="flex-1"><label class="label" for="name">{{ t('Item name') }}</label>
              <input id="name" name="name" class="field text-lg" maxlength="120" [ngModel]="form().name" (ngModelChange)="set({ name: $event })" autocomplete="off" />
              @if (twin(); as other) {<a [routerLink]="['/shop/items', other.id]" class="mt-1 block text-sm font-semibold text-bad">{{ t('You already have this item. Open it.') }}</a>}
            </div>
          </div>

          <div><span class="label">{{ t('Category') }}</span><app-category-picker [value]="form().category" (picked)="set({ category: $event })" /></div>

          <div><span class="label">{{ t('Sold in') }}</span>
            <div class="flex flex-wrap gap-2">@for (u of units(); track u) {<button type="button" class="chip" [class.chip-on]="form().unit === u" (click)="set({ unit: u })" [attr.aria-pressed]="form().unit === u">{{ t(u) }}</button>}
              @if (!allUnits()) {<button type="button" class="chip" (click)="allUnits.set(true)">{{ t('More') }}…</button>}</div>
          </div>

          <div class="grid grid-cols-2 items-end gap-3">
            <div><label class="label" for="buy">{{ t('Purchase price') }} (₹ / {{ t(form().unit) }})</label><input id="buy" name="buy" class="field text-xl font-bold" inputmode="decimal" [ngModel]="form().buy" (ngModelChange)="set({ buy: $event })" /></div>
            <div><label class="label" for="sell">{{ t('Selling price') }} (₹ / {{ t(form().unit) }})</label><input id="sell" name="sell" class="field text-xl font-bold" inputmode="decimal" [ngModel]="form().sell" (ngModelChange)="set({ sell: $event })" /></div>
          </div>
          @if (loss()) {<p class="rounded-xl bg-warn-soft p-3 font-semibold">{{ t('The selling price is less than the purchase price.') }}</p>}

          @if (product(); as p) {
            <button type="button" class="card row" (click)="stock.set(true)"><span class="flex-1"><span class="label mb-0">{{ t('Stock') }}</span><b class="text-xl tabular-nums">{{ p.track ? qty(p.stock) + ' ' + t(p.unit) : t('Not counted yet') }}</b></span><span class="font-bold text-brand">{{ t('Change stock') }}</span></button>
          } @else {
            <div><label class="label" for="qty">{{ t('How many do you have?') }} ({{ t(form().unit) }}) ({{ t('can add later') }})</label><input id="qty" name="qty" class="field text-xl font-bold" inputmode="decimal" [ngModel]="form().qty" (ngModelChange)="set({ qty: $event })" /></div>
          }

          <details class="card p-4" [open]="!!form().barcode || !!form().hsn">
            <summary class="min-h-8 font-bold">{{ t('More details') }} ({{ t('optional') }})</summary>
            <div class="mt-3 space-y-4">
              <div><label class="label" for="barcode">{{ t('Barcode number') }}</label><div class="flex gap-2"><input id="barcode" name="barcode" class="field" maxlength="40" [ngModel]="form().barcode" (ngModelChange)="set({ barcode: $event })" /><button type="button" class="btn btn-plain" (click)="scanning.set(true)" [attr.aria-label]="t('Scan barcode')"><app-icon name="scan" /></button></div></div>
              <div><label class="label" for="name_hi">{{ t('Name in the other language') }}</label><input id="name_hi" name="name_hi" class="field" maxlength="120" [ngModel]="form().name_hi" (ngModelChange)="set({ name_hi: $event })" /></div>
              <div><label class="label" for="low">{{ t('Warn me when stock is below') }}</label><input id="low" name="low" class="field" inputmode="decimal" [placeholder]="qty(store.lowDefault())" [ngModel]="form().low" (ngModelChange)="set({ low: $event })" /></div>
              @if (store.shop()?.gst_enabled) {
                <div><label class="label" for="tax">GST %</label><div class="mb-2 flex flex-wrap gap-2">@for (rate of ['0', '5', '12', '18', '28', '40']; track rate) {<button type="button" class="chip" [class.chip-on]="form().tax === rate" (click)="set({ tax: rate })">{{ rate }}%</button>}</div><input id="tax" name="tax" class="field" inputmode="decimal" [ngModel]="form().tax" (ngModelChange)="set({ tax: $event })" /></div>
                <div><label class="label" for="hsn">HSN</label><input id="hsn" name="hsn" class="field" inputmode="numeric" maxlength="8" [ngModel]="form().hsn" (ngModelChange)="set({ hsn: $event })" /></div>
              }
            </div>
          </details>

          <div class="flex gap-3">
            @if (!id()) {<button type="button" class="btn btn-plain flex-1" (click)="save(true)" [disabled]="busy()">{{ t('Save and add next') }}</button>}
            <button class="btn btn-primary flex-1 text-lg" [disabled]="busy()">{{ t('Save') }}</button>
          </div>
        </form>
      }
    </main>
    @if (scanning()) {<app-scanner (closed)="scanning.set(false)" (scanned)="scanning.set(false); set({ barcode: $event })" />}
    @if (stock() && product(); as p) {<app-stock-sheet [product]="p" (closed)="stock.set(false)" />}
  `,
})
export class ItemForm {
  protected readonly t = t;
  protected readonly qty = qtyText;
  protected readonly nameOf = nameOf;
  protected readonly store = inject(ShopStore);
  private ui = inject(Ui);
  private router = inject(Router);
  readonly id = input<string>();
  readonly barcode = input<string>();

  protected readonly product = computed(() => (this.id() ? this.store.productMap().get(this.id()!) : undefined));
  protected readonly form = signal<Form>({ ...BLANK });
  private original: Form = { ...BLANK };
  protected readonly newPhoto = signal('');
  protected readonly photo = computed(() => this.newPhoto() || this.product()?.photo || '');
  protected readonly allUnits = signal(false);
  protected readonly scanning = signal(false);
  protected readonly stock = signal(false);
  protected readonly busy = signal(false);
  /** The form was filled from work that was left unsaved earlier. */
  protected readonly restored = signal(false);
  private leaving = false;
  protected readonly units = computed(() => {
    const common: Unit[] = ['pcs', 'kg', 'pkt', 'ltr', 'box'];
    return this.allUnits() ? [...UNITS] : common.includes(this.form().unit) ? common : [this.form().unit, ...common];
  });
  protected readonly loss = computed(() => {
    const [buy, sell] = [toPaise(this.form().buy), toPaise(this.form().sell)];
    return buy !== null && sell !== null && sell < buy;
  });
  protected readonly twin = computed(() => {
    const name = this.form().name.trim().toLowerCase();
    return name && !this.id() ? this.store.products().find((p) => p.name.toLowerCase() === name || p.name_hi === name) : undefined;
  });

  constructor() {
    // Fill the form once per item, so a background sync never overwrites typing.
    let loaded: string | undefined;
    effect(() => {
      const product = this.product();
      const code = this.barcode();
      untracked(() => {
        if (product && loaded !== product.id) {
          loaded = product.id;
          this.original = this.toForm(product);
          this.form.set({ ...this.original });
        } else if (!this.id() && loaded === undefined) {
          loaded = 'new';
          void this.restore(code ?? '');
        }
      });
    });
  }

  /** A scanned code starts a new item, unless the unsaved one has that same code. */
  private async restore(code: string) {
    const draft = await this.store.db.getMeta<{ form: Form; photo: string }>(DRAFT);
    if (this.dirty()) return; // already typing
    if (draft && (!code || draft.form.barcode === code)) {
      this.form.set({ ...BLANK, ...draft.form });
      this.newPhoto.set(draft.photo);
      this.restored.set(true);
    } else if (code) this.set({ barcode: code });
  }

  private keepDraft() {
    if (!this.id()) void this.store.db.setMeta(DRAFT, { form: this.form(), photo: this.newPhoto() });
  }

  protected startAgain() {
    this.form.set({ ...BLANK });
    this.newPhoto.set('');
    this.restored.set(false);
    void this.store.db.meta.delete(DRAFT);
  }

  private dirty() {
    return !!this.newPhoto() || JSON.stringify(this.form()) !== JSON.stringify(this.original);
  }

  /** Asked by the router. A new item is kept as a draft, but changes to a saved item would be lost. */
  canLeave(): boolean | Promise<boolean> {
    if (this.leaving || !this.id() || !this.product() || !this.dirty()) return true;
    return this.ui.ask(t('Leave without saving?'), t('Your changes to this item will be lost.'), t('Leave'), true);
  }

  private toForm(p: Product): Form {
    return {
      name: p.name, name_hi: p.name_hi, category: p.category, unit: p.unit, qty: '', buy: plain(p.buy, 2), sell: plain(p.sell, 2),
      barcode: p.barcode, low: plain(p.low, 3), tax: plain(p.tax_bp, 2), hsn: p.hsn,
    };
  }

  protected set(changes: Partial<Form>) {
    this.form.update((form) => ({ ...form, ...changes }));
    this.keepDraft();
  }

  protected spoken(text: string) {
    const item = parseItem(text);
    this.set({
      ...(item.name ? { name: item.name } : {}), ...(item.unit ? { unit: item.unit } : {}),
      ...(item.qty !== null ? { qty: plain(item.qty, 3) } : {}), ...(item.buy !== null ? { buy: plain(item.buy, 2) } : {}),
      ...(item.sell !== null ? { sell: plain(item.sell, 2) } : {}),
    });
  }

  protected async choosePhoto(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      this.newPhoto.set(await shrinkPhoto(file));
      this.keepDraft();
    } catch (error) {
      this.ui.fail(error);
    }
  }

  /** Reads an optional number. Returns undefined, after telling the user, when it is not valid. */
  private number(text: string, convert: (text: string) => number | null, limit: number): number | null | undefined {
    if (!text.trim()) return null;
    const value = convert(text);
    if (value !== null && value >= 0 && value <= limit) return value;
    this.ui.say(t('"{0}" is not a valid number.', text), 'error');
    return undefined;
  }

  protected async save(another: boolean) {
    const form = this.form();
    const name = form.name.trim();
    if (!name) return this.ui.say(t('Enter the item name.'), 'error');
    const buy = this.number(form.buy, toPaise, 999_999_999_999);
    const sell = this.number(form.sell, toPaise, 9_999_999_999);
    const low = this.number(form.low, toMilli, 9_999_999_999);
    const qty = this.number(form.qty, toMilli, 9_999_999_999);
    const tax = this.number(form.tax, toPaise, 10_000);
    if ([buy, sell, low, qty, tax].includes(undefined)) return;
    if (!/^\d{0,8}$/.test(form.hsn)) return this.ui.say(t('HSN has up to 8 digits.'), 'error');
    const clash = form.barcode.trim() && this.store.products().find((p) => p.barcode === form.barcode.trim() && p.id !== this.id());
    if (clash) return this.ui.say(t('{0} already has this barcode.', nameOf(clash)), 'error');

    const values: Partial<Product> = {
      name, name_hi: form.name_hi.trim(), category: form.category, unit: form.unit, barcode: form.barcode.trim(),
      buy, sell, low, tax_bp: tax ?? 0, hsn: form.hsn,
    };
    await this.ui.once(this.busy, async () => {
      let id = this.id();
      if (id) {
        // Send only what changed, so edits from another phone are kept.
        const before = this.original;
        const same: Record<string, boolean> = {
          name: form.name === before.name, name_hi: form.name_hi === before.name_hi, category: form.category === before.category,
          unit: form.unit === before.unit, barcode: form.barcode === before.barcode, buy: form.buy === before.buy,
          sell: form.sell === before.sell, low: form.low === before.low, tax_bp: form.tax === before.tax, hsn: form.hsn === before.hsn,
        };
        const changes = Object.fromEntries(Object.entries(values).filter(([key]) => !same[key]));
        if (Object.keys(changes).length) await this.store.editProduct(id, changes);
      } else [id] = await this.store.addProducts([{ product: values, opening: qty! }]);
      if (this.newPhoto()) await this.store.savePhoto(id!, this.newPhoto());
      if (!this.id()) await this.store.db.meta.delete(DRAFT);
      this.restored.set(false);
      this.ui.say(t('{0} saved', name));
      if (another) {
        this.newPhoto.set('');
        this.form.set({ ...BLANK, category: form.category, unit: form.unit });
        window.scrollTo(0, 0);
        document.getElementById('name')?.focus();
      } else {
        this.leaving = true;
        await this.router.navigateByUrl('/shop/items');
      }
    });
  }

  protected async remove() {
    const product = this.product()!;
    const yes = await this.ui.ask(t('Delete {0}?', nameOf(product)), t('Old bills will not change.'), t('Delete'), true);
    if (!yes) return;
    try {
      await this.store.deleteProduct(product.id);
      this.leaving = true;
      void this.router.navigateByUrl('/shop/items');
    } catch (error) {
      this.ui.fail(error);
    }
  }
}
