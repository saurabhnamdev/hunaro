import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { plain } from '../core/format';
import { t } from '../core/i18n';
import { ShopStore } from '../core/shop-store';
import { Ui } from '../core/ui';
import { SpokenItem, parseItems } from '../core/voice';
import { CategoryPicker } from '../shared/category-picker';
import { Entry, EntryRows, entriesToProducts, entryError } from '../shared/entry-rows';
import { Icon } from '../shared/widgets';
import { SpeakItems } from './speak-items';

const DRAFT = 'manyDraft';

@Component({
  selector: 'app-many-items',
  imports: [FormsModule, RouterLink, Icon, SpeakItems, EntryRows, CategoryPicker],
  template: `
    <main class="page space-y-3 pb-48">
      <div class="flex items-center gap-1">
        <a routerLink="/shop/items/add" class="icon-btn -ml-3" [attr.aria-label]="t('Back')"><app-icon name="back" /></a>
        <h1 class="text-xl font-extrabold">{{ t('Speak or type many items') }}</h1>
      </div>
      <section class="card space-y-3 p-4">
        <app-speak-items (heard)="hear($event)" (finished)="spoken($event)" />
        <form class="flex gap-2" (ngSubmit)="add(line())">
          <input class="field flex-1" name="line" autocomplete="off" [(ngModel)]="line" [placeholder]="t('Sugar 10 kg 40 45')" [attr.aria-label]="t('Name, quantity, buy price, sell price')" />
          <button class="btn btn-plain" [attr.aria-label]="t('Add')"><app-icon name="plus" /></button>
        </form>
        <p class="text-sm text-muted">{{ t('Say or type: name, quantity, buy price, sell price.') }}</p>
        <div><span class="label">{{ t('Put these items in') }}</span><app-category-picker [value]="category()" (picked)="category.set($event)" /></div>
      </section>
      <app-entry-rows [rows]="rows()" (changed)="change($event)" (removed)="remove($event)" />
      <button class="btn btn-plain w-full" (click)="blank()"><app-icon name="plus" />{{ t('Add empty row') }}</button>
    </main>
    @if (filled().length) {
      <div class="fixed inset-x-0 bottom-20 z-10 mb-[env(safe-area-inset-bottom)] px-4">
        <button class="btn btn-primary mx-auto flex min-h-16 w-full max-w-[46rem] text-lg shadow-lg" (click)="save()" [disabled]="busy()"><app-icon name="check" />{{ t('Save {0} items', filled().length) }}</button>
      </div>
    }
  `,
})
export class ManyItems {
  protected readonly t = t;
  private store = inject(ShopStore);
  private ui = inject(Ui);
  private router = inject(Router);
  protected readonly line = signal('');
  protected readonly category = signal<string | null>(null);
  protected readonly rows = signal<Entry[]>([]);
  protected readonly busy = signal(false);
  private heard: SpokenItem[] = [];
  protected readonly filled = computed(() => this.rows().filter((row) => row.name.trim()));

  constructor() {
    // Unsaved rows survive a phone call or a closed app.
    void this.store.db.getMeta<Entry[]>(DRAFT).then((rows) => {
      if (rows?.length && !this.rows().length) this.rows.set(rows);
    });
  }

  private update(rows: Entry[]) {
    this.rows.set(rows);
    void this.store.db.setMeta(DRAFT, rows);
  }

  private entry(values: Partial<Entry>): Entry {
    const key = Math.max(0, ...this.rows().map((r) => r.key)) + 1;
    return { key, name: '', name_hi: '', category: null, unit: 'pcs', qty: '', buy: '', sell: '', ...values };
  }

  protected add(text: string) {
    if (!text.trim()) return;
    const items = parseItems([text]);
    if (!items.length) return this.ui.say(t('Say the item name first.'), 'error');
    this.update(this.withItems(items));
    this.line.set('');
  }

  /** New items go on top, the latest first. */
  private withItems(items: SpokenItem[]): Entry[] {
    const key = this.entry({}).key;
    const added = items.map((item, index) => this.entry({
      key: key + index, name: item.name.slice(0, 120), unit: item.unit ?? 'pcs', qty: plain(item.qty, 3), buy: plain(item.buy, 2), sell: plain(item.sell, 2),
    }));
    return [...added.reverse(), ...this.rows()];
  }

  /** While speaking, only the saved draft changes, so nothing is lost if the app closes. */
  protected hear(items: SpokenItem[]) {
    this.heard = items;
    void this.store.db.setMeta(DRAFT, this.withItems(items));
  }

  protected spoken(save: boolean) {
    if (this.heard.length) this.update(this.withItems(this.heard));
    this.heard = [];
    if (save) void this.save();
  }

  protected blank() {
    this.update([...this.rows(), this.entry({})]);
    setTimeout(() => Array.from(document.querySelectorAll<HTMLInputElement>('app-entry-rows section:last-of-type input'))[0]?.focus());
  }

  protected change(row: Entry) {
    this.update(this.rows().map((r) => (r.key === row.key ? row : r)));
  }

  protected remove(key: number) {
    this.update(this.rows().filter((r) => r.key !== key));
  }

  protected save() {
    return this.ui.once(this.busy, () => this.saveRows());
  }

  private async saveRows() {
    const rows = this.filled();
    const wrong = rows.find(entryError);
    if (wrong) return this.ui.say(t('Check the numbers for {0}.', wrong.name), 'error');
    const known = new Set(this.store.products().map((p) => p.name.toLowerCase()));
    const repeated = rows.filter((r, i) => known.has(r.name.trim().toLowerCase()) || rows.findIndex((o) => o.name.trim().toLowerCase() === r.name.trim().toLowerCase()) !== i);
    if (repeated.length) {
      const names = repeated.slice(0, 5).map((r) => r.name).join(', ');
      if (!(await this.ui.ask(t('Some items are already there'), t('{0}\n\nAdd them again as separate items?', names), t('Add anyway')))) return;
    }
    await this.store.addProducts(entriesToProducts(rows.map((r) => ({ ...r, category: this.category() }))));
    this.update([]);
    this.ui.say(t('{0} items saved', rows.length));
    await this.router.navigateByUrl('/shop/items');
  }
}
