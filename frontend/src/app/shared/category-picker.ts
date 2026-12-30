import { Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { nameOf, t } from '../core/i18n';
import { Category } from '../core/models';
import { ShopStore } from '../core/shop-store';
import { Ui } from '../core/ui';
import { Icon, SearchBox, Sheet } from './widgets';

/** Choose a category from a searchable list, or make a new one on the spot. */
@Component({
  selector: 'app-category-picker',
  imports: [FormsModule, Icon, Sheet, SearchBox],
  template: `
    <button type="button" class="field flex items-center gap-2 text-left" (click)="open.set(true)">
      <span class="min-w-0 flex-1 truncate" [class.text-muted]="!value()">{{ label() }}</span><app-icon name="next" [size]="18" />
    </button>
    @if (open()) {
      <app-sheet [title]="t('Choose a category')" (closed)="close()">
        <app-search [(text)]="query" [placeholder]="t('Search or speak')" />
        <div class="mt-3 divide-y divide-line">
          @if (value()) {<button type="button" class="row text-muted" (click)="choose(null)">{{ t('No category') }}</button>}
          @for (row of rows(); track row.category.id) {
            <button type="button" class="row" [class.pl-10]="row.category.parent" (click)="choose(row.category.id)">
              <span>{{ row.category.icon }}</span><span class="flex-1 font-semibold">{{ nameOf(row.category) }}@if (row.parent) {<span class="block text-sm font-normal text-muted">{{ row.parent }}</span>}</span>
              @if (value() === row.category.id) {<app-icon name="check" class="text-brand" />}
            </button>
          }
          @if (query().trim()) {<button type="button" class="row font-bold text-brand" (click)="create()"><app-icon name="plus" />{{ t('Make new category "{0}"', query().trim()) }}</button>}
        </div>
      </app-sheet>
    }
  `,
})
export class CategoryPicker {
  protected readonly t = t;
  protected readonly nameOf = nameOf;
  private store = inject(ShopStore);
  private ui = inject(Ui);
  readonly value = input<string | null>(null);
  readonly picked = output<string | null>();
  private readonly busy = signal(false);
  protected readonly open = signal(false);
  protected readonly query = signal('');
  protected readonly label = computed(() => categoryPath(this.store, this.value()) || t('Choose a category'));
  protected readonly rows = computed(() => {
    const query = this.query().trim().toLowerCase();
    const all = this.store.categories();
    if (query) {
      return all.filter((c) => `${c.name} ${c.name_hi}`.toLowerCase().includes(query))
        .map((category) => ({ category, parent: nameOf(this.store.categoryMap().get(category.parent ?? '')) }));
    }
    return all.filter((c) => !c.parent).flatMap((top) => [top, ...all.filter((c) => c.parent === top.id)]).map((category) => ({ category, parent: '' }));
  });

  protected choose(id: string | null) {
    this.picked.emit(id);
    this.close();
  }
  protected close() {
    this.open.set(false);
    this.query.set('');
  }
  protected create() {
    return this.ui.once(this.busy, async () => this.choose(await this.store.saveCategory(newCategory(this.store, this.query()))));
  }
}

export function newCategory(store: ShopStore, name: string, parent: string | null = null): Partial<Category> {
  const sort = Math.max(0, ...store.categories().map((c) => c.sort)) + 1;
  return { name: name.trim().slice(0, 80), parent, icon: '', sort };
}

export function categoryPath(store: ShopStore, id: string | null): string {
  const category = id ? store.categoryMap().get(id) : undefined;
  if (!category) return '';
  const parent = category.parent ? store.categoryMap().get(category.parent) : undefined;
  return parent ? `${nameOf(parent)} › ${nameOf(category)}` : nameOf(category);
}
