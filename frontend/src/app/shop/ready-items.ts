import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api, ApiError } from '../core/api';
import { lang, nameOf, otherName, t } from '../core/i18n';
import { Category, Unit } from '../core/models';
import { ShopStore } from '../core/shop-store';
import { Ui } from '../core/ui';
import { Entry, EntryRows, entriesToProducts, entryError } from '../shared/entry-rows';
import { Icon, SearchBox } from '../shared/widgets';

const DRAFT = 'readyDraft';

interface ReadyCategory { id: number; parent: number | null; name: string; name_hi: string; icon: string }
interface ReadyProduct { id: number; category: number; name: string; name_hi: string; unit: Unit }
interface Catalog { categories: ReadyCategory[]; products: ReadyProduct[] }

@Component({
  selector: 'app-ready-items',
  imports: [RouterLink, Icon, SearchBox, EntryRows],
  template: `
    <main class="page pb-48">
      <div class="mb-3 flex items-center gap-1">
        @if (rows().length) {<button class="icon-btn -ml-3" (click)="rows.set([])" [attr.aria-label]="t('Back')"><app-icon name="back" /></button>}
        @else {<a routerLink="/shop/items/add" class="icon-btn -ml-3" [attr.aria-label]="t('Back')"><app-icon name="back" /></a>}
        <h1 class="text-xl font-extrabold">{{ rows().length ? t('Enter price and stock') : t('Tap the items you sell') }}</h1>
      </div>
      @if (rows().length) {
        <p class="mb-3 text-muted">{{ t('Leave a box empty if you do not know. You can add it later.') }}</p>
        <app-entry-rows [rows]="rows()" [fixedNames]="true" [hindi]="lang() === 'hi'" (changed)="change($event)" (removed)="removeRow($event)" />
      } @else if (catalog(); as c) {
        <app-search [(text)]="query" [placeholder]="t('Search or speak an item')" />
        <div class="hscroll mt-3">
          <button class="chip" [class.chip-on]="!top()" (click)="top.set(0)">{{ t('All') }}</button>
          @for (cat of tops(); track cat.id) {<button class="chip" [class.chip-on]="top() === cat.id" (click)="top.set(cat.id)">{{ cat.icon }} {{ nameOf(cat) }}</button>}
        </div>
        @for (group of groups(); track group.category.id) {
          <section class="mt-4">
            <h2 class="mb-2 font-bold text-muted">{{ nameOf(group.category) }}</h2>
            <div class="grid grid-cols-2 gap-2 sm:grid-cols-3">
              @for (p of group.products; track p.id) {
                @if (have().has(p.name.toLowerCase())) {<div class="card flex min-h-16 items-center gap-2 bg-paper p-3 text-muted"><app-icon name="check" [size]="20" /><span>{{ nameOf(p) }}<span class="block text-xs">{{ t('Already added') }}</span></span></div>}
                @else {<button class="card flex min-h-16 items-center gap-2 p-3 text-left" [class]="chosen().has(p.id) ? 'border-brand bg-brand text-white' : ''" (click)="toggle(p.id)" [attr.aria-pressed]="chosen().has(p.id)">
                  <span class="min-w-0 flex-1 font-semibold">{{ nameOf(p) }}<span class="block text-xs font-normal opacity-75">{{ otherName(p) }}</span></span>@if (chosen().has(p.id)) {<app-icon name="check" [size]="20" />}</button>}
              }
            </div>
          </section>
        } @empty {<p class="py-8 text-center font-semibold">{{ t('No item found') }}</p>}
      } @else if (error()) {
        <p class="py-8 text-center font-semibold">{{ error() }}</p><button class="btn btn-primary w-full" (click)="load()">{{ t('Try again') }}</button>
      } @else {<p class="py-8 text-center" role="status">{{ t('Please wait…') }}</p>}
    </main>
    @if (chosen().size) {
      <div class="fixed inset-x-0 bottom-20 z-10 mb-[env(safe-area-inset-bottom)] px-4">
        @if (rows().length) {<button class="btn btn-primary mx-auto flex min-h-16 w-full max-w-[46rem] text-lg shadow-lg" (click)="save()" [disabled]="busy()"><app-icon name="check" />{{ t('Save {0} items', rows().length) }}</button>}
        @else {<button class="btn btn-accent mx-auto flex min-h-16 w-full max-w-[46rem] text-lg shadow-lg" (click)="next()">{{ t('{0} chosen', chosen().size) }} · {{ t('Next') }}<app-icon name="next" /></button>}
      </div>
    }
  `,
})
export class ReadyItems {
  protected readonly t = t;
  protected readonly lang = lang;
  protected readonly nameOf = nameOf;
  protected readonly otherName = otherName;
  private api = inject(Api);
  private store = inject(ShopStore);
  private ui = inject(Ui);
  private router = inject(Router);
  protected readonly catalog = signal<Catalog | null>(null);
  protected readonly error = signal('');
  protected readonly query = signal('');
  protected readonly top = signal(0);
  protected readonly chosen = signal(new Set<number>());
  protected readonly rows = signal<Entry[]>([]);
  protected readonly busy = signal(false);
  /** What was typed for each chosen item. Kept when going back, and when the app is closed. */
  private typed = new Map<number, Entry>();
  protected readonly have = computed(() => new Set(this.store.products().map((p) => p.name.toLowerCase())));
  protected readonly tops = computed(() => this.catalog()?.categories.filter((c) => !c.parent) ?? []);
  protected readonly groups = computed(() => {
    const { categories, products } = this.catalog() ?? { categories: [], products: [] };
    const query = this.query().trim().toLowerCase();
    return categories
      .filter((c) => !this.top() || c.id === this.top() || c.parent === this.top())
      .map((category) => ({
        category,
        products: products.filter((p) => p.category === category.id && (!query || `${p.name} ${p.name_hi}`.toLowerCase().includes(query))),
      }))
      .filter((group) => group.products.length);
  });

  constructor() {
    void this.load();
    void this.store.db.getMeta<{ chosen: number[]; typed: Entry[] }>(DRAFT).then((draft) => {
      if (!draft || this.chosen().size) return;
      this.typed = new Map(draft.typed.map((row) => [row.key, row]));
      this.chosen.set(new Set(draft.chosen));
    });
  }

  private keepDraft() {
    void this.store.db.setMeta(DRAFT, { chosen: [...this.chosen()], typed: [...this.typed.values()] });
  }

  protected async load() {
    this.error.set('');
    const saved = await this.store.db.getMeta<Catalog>('catalog');
    if (saved) this.catalog.set(saved);
    try {
      const catalog = await this.api.get<Catalog>('shop/catalog');
      this.catalog.set(catalog);
      await this.store.db.setMeta('catalog', catalog); // so it opens offline next time
    } catch (error) {
      if (!saved) this.error.set(t((error as ApiError).message));
    }
  }

  protected toggle(id: number) {
    const chosen = new Set(this.chosen());
    if (!chosen.delete(id)) chosen.add(id);
    this.chosen.set(chosen);
    this.keepDraft();
  }

  protected next() {
    const products = this.catalog()!.products.filter((p) => this.chosen().has(p.id) && !this.have().has(p.name.toLowerCase()));
    this.chosen.set(new Set(products.map((p) => p.id)));
    this.rows.set(products.map((p) => ({
      unit: p.unit, qty: '', buy: '', sell: '', ...this.typed.get(p.id),
      key: p.id, name: p.name, name_hi: p.name_hi, category: this.matchCategory(p.category),
    })));
    window.scrollTo(0, 0);
  }

  /** The shop's own copy of a ready-made category, matched by name. */
  private matchCategory(id: number): string | null {
    const ready = this.catalog()!.categories;
    const wanted = ready.find((c) => c.id === id)!;
    const parent = ready.find((c) => c.id === wanted.parent);
    const mine = this.store.categories();
    const find = (name: string | undefined, under: string | null): Category | undefined => mine.find((c) => c.name === name && c.parent === under);
    if (!parent) return find(wanted.name, null)?.id ?? null;
    const top = find(parent.name, null);
    return (top && find(wanted.name, top.id)?.id) ?? top?.id ?? null;
  }

  protected change(row: Entry) {
    this.rows.update((rows) => rows.map((r) => (r.key === row.key ? row : r)));
    this.typed.set(row.key, row);
    this.keepDraft();
  }

  protected removeRow(key: number) {
    this.toggle(key);
    this.rows.update((rows) => rows.filter((r) => r.key !== key));
  }

  protected async save() {
    const wrong = this.rows().find(entryError);
    if (wrong) return this.ui.say(t('Check the numbers for {0}.', nameOf(wrong)), 'error');
    await this.ui.once(this.busy, async () => {
      await this.store.addProducts(entriesToProducts(this.rows()));
      await this.store.db.meta.delete(DRAFT);
      this.ui.say(t('{0} items saved', this.rows().length));
      await this.router.navigateByUrl('/shop/items');
    });
  }
}
