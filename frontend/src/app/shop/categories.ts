import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { nameOf, otherName, t } from '../core/i18n';
import { Category } from '../core/models';
import { ShopStore } from '../core/shop-store';
import { Ui } from '../core/ui';
import { newCategory } from '../shared/category-picker';
import { Icon, Mic, SearchBox, Sheet } from '../shared/widgets';

const EMOJI = ['🛒', '🌾', '🧂', '🌶️', '☕', '🍪', '🥛', '🥫', '🥜', '🍎', '🥦', '🧼', '🧴', '🧹', '🪔', '💊', '🩹', '👕', '👗', '🧒', '👟', '📱', '💡', '🔧', '✏️', '🎁', '🍽️', '📦'];

@Component({
  selector: 'app-categories',
  imports: [FormsModule, RouterLink, Icon, Mic, SearchBox, Sheet],
  template: `
    <main class="page space-y-3">
      <div class="flex items-center gap-1">
        <a routerLink="/shop/items" class="icon-btn -ml-3" [attr.aria-label]="t('Back')"><app-icon name="back" /></a>
        <h1 class="flex-1 text-xl font-extrabold">{{ t('Categories') }} <span class="font-normal text-muted">({{ store.categories().length }})</span></h1>
        <button class="btn btn-accent min-h-11 px-4" (click)="edit({})"><app-icon name="plus" [size]="20" />{{ t('New') }}</button>
      </div>
      <app-search [(text)]="query" [placeholder]="t('Search or speak')" />
      <ul class="space-y-3">
        @for (group of groups(); track group.top.id) {
          <li class="card overflow-hidden">
            <button class="row" (click)="edit(group.top)">
              <span class="text-2xl">{{ group.top.icon || '📦' }}</span>
              <span class="min-w-0 flex-1"><span class="block text-lg font-bold">{{ nameOf(group.top) }}</span><span class="text-sm text-muted">{{ otherName(group.top) }}</span></span>
              <span class="text-sm text-muted">{{ t('{0} items', counts().get(group.top.id) ?? 0) }}</span><app-icon name="edit" [size]="18" class="text-muted" />
            </button>
            @for (sub of group.subs; track sub.id) {
              <button class="row border-t border-line pl-14" (click)="edit(sub)"><span class="min-w-0 flex-1 font-semibold">{{ nameOf(sub) }}</span><span class="text-sm text-muted">{{ t('{0} items', counts().get(sub.id) ?? 0) }}</span><app-icon name="edit" [size]="18" class="text-muted" /></button>
            }
            <button class="row min-h-11 border-t border-line pl-14 text-sm font-bold text-brand" (click)="edit({ parent: group.top.id })"><app-icon name="plus" [size]="18" />{{ t('Add subcategory') }}</button>
          </li>
        } @empty {<li class="card p-6 text-center font-semibold">{{ t('No category found') }}</li>}
      </ul>
    </main>
    @if (form(); as f) {
      <app-sheet [title]="f.id ? t('Edit category') : f.parent ? t('New subcategory') : t('New category')" (closed)="form.set(null)">
        <form class="space-y-4" (ngSubmit)="save()">
          <div><label class="label" for="cat-name">{{ t('Name') }}</label>
            <div class="flex"><input id="cat-name" name="name" class="field" maxlength="80" [ngModel]="f.name" (ngModelChange)="set({ name: $event })" autocomplete="off" /><app-mic (said)="set({ name: $event })" /></div></div>
          @if (f.id) {<div><label class="label" for="cat-hi">{{ t('Name in the other language') }}</label><input id="cat-hi" name="name_hi" class="field" maxlength="80" [ngModel]="f.name_hi" (ngModelChange)="set({ name_hi: $event })" /></div>}
          @if (canMove()) {
            <div><label class="label" for="cat-parent">{{ t('Inside') }}</label>
              <select id="cat-parent" name="parent" class="field" [ngModel]="f.parent ?? ''" (ngModelChange)="set({ parent: $event || null })">
                <option value="">{{ t('Main category') }}</option>
                @for (c of tops(); track c.id) {@if (c.id !== f.id) {<option [value]="c.id">{{ nameOf(c) }}</option>}}
              </select></div>
          }
          @if (!f.parent) {
            <div><span class="label">{{ t('Picture') }}</span><div class="flex flex-wrap gap-1">@for (e of emoji; track e) {<button type="button" class="flex h-11 w-11 items-center justify-center rounded-xl border-2 text-2xl" [class]="f.icon === e ? 'border-brand bg-brand-soft' : 'border-transparent'" (click)="set({ icon: e })" [attr.aria-pressed]="f.icon === e">{{ e }}</button>}</div></div>
          }
          <div class="flex gap-3">
            @if (f.id) {<button type="button" class="btn btn-plain text-bad" (click)="remove()"><app-icon name="trash" />{{ t('Delete') }}</button>}
            <button class="btn btn-primary flex-1">{{ t('Save') }}</button>
          </div>
        </form>
      </app-sheet>
    }
  `,
})
export class Categories {
  protected readonly t = t;
  protected readonly nameOf = nameOf;
  protected readonly otherName = otherName;
  protected readonly emoji = EMOJI;
  protected readonly store = inject(ShopStore);
  private ui = inject(Ui);
  private readonly busy = signal(false);
  protected readonly query = signal('');
  protected readonly form = signal<Partial<Category> | null>(null);
  protected readonly tops = computed(() => this.store.categories().filter((c) => !c.parent));
  protected readonly canMove = computed(() => !this.store.categories().some((c) => c.parent === this.form()?.id));
  protected readonly counts = computed(() => {
    const counts = new Map<string, number>();
    for (const { category } of this.store.products()) {
      if (!category) continue;
      counts.set(category, (counts.get(category) ?? 0) + 1);
      const parent = this.store.categoryMap().get(category)?.parent;
      if (parent) counts.set(parent, (counts.get(parent) ?? 0) + 1);
    }
    return counts;
  });
  protected readonly groups = computed(() => {
    const query = this.query().trim().toLowerCase();
    const matches = (c: Category) => `${c.name} ${c.name_hi}`.toLowerCase().includes(query);
    return this.tops()
      .map((top) => {
        const subs = this.store.categories().filter((c) => c.parent === top.id);
        return { top, subs: matches(top) ? subs : subs.filter(matches) };
      })
      .filter(({ top, subs }) => matches(top) || subs.length);
  });

  protected edit(category: Partial<Category>) {
    this.form.set({ name: '', name_hi: '', icon: '', parent: null, ...category });
  }

  protected set(changes: Partial<Category>) {
    this.form.update((form) => ({ ...form, ...changes }));
  }

  protected async save() {
    const form = this.form()!;
    const name = form.name!.trim();
    if (!name) return this.ui.say(t('Enter a category name.'), 'error');
    const twin = this.store.categories().find((c) => c.name.toLowerCase() === name.toLowerCase() && c.parent === form.parent && c.id !== form.id);
    if (twin) return this.ui.say(t('This category already exists.'), 'error');
    await this.ui.once(this.busy, async () => {
      if (form.id) await this.store.saveCategory({ id: form.id, name, name_hi: form.name_hi!.trim(), icon: form.icon, parent: form.parent });
      else await this.store.saveCategory({ ...newCategory(this.store, name, form.parent), icon: form.icon });
      this.form.set(null);
      this.ui.say(t('{0} saved', name));
    });
  }

  protected async remove() {
    const form = this.form()!;
    this.form.set(null);
    if (!(await this.ui.ask(t('Delete {0}?', nameOf(form as Category)), t('Items inside it will not be deleted.'), t('Delete'), true))) return;
    try {
      await this.store.deleteCategory(form.id!);
    } catch (error) {
      this.ui.fail(error);
    }
  }
}
