import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { UNITS } from '../core/models';
import { Ui } from '../core/ui';
import { Icon, SearchBox, Sheet } from '../shared/widgets';

@Component({
  selector: 'app-shop-types',
  imports: [FormsModule, RouterLink, Icon, Sheet],
  template: `
    <main class="mx-auto max-w-4xl space-y-3 p-4 lg:p-8">
      <div class="flex items-center"><h1 class="flex-1 text-2xl font-extrabold">Shop types</h1><button class="btn btn-accent" (click)="form.set({ name: '', name_hi: '', icon: '🏪', sort: 99, is_active: true })"><app-icon name="plus" />Add type</button></div>
      <ul class="card divide-y divide-line overflow-hidden">
        @for (x of rows(); track x.id) {
          <li class="flex items-center"><a [routerLink]="['/admin/types', x.id]" class="row min-w-0 flex-1"><span class="text-2xl">{{ x.icon }}</span><span class="min-w-0 flex-1"><span class="block font-bold">{{ x.name }} <span class="font-normal text-muted">{{ x.name_hi }}</span></span><span class="text-sm text-muted">{{ x.shop_count }} shops · {{ x.category_count }} ready-made categories</span></span>@if (!x.is_active) {<span class="tag tag-bad">Off</span>}</a>
            <button class="icon-btn mr-2 text-muted" (click)="form.set(x)" [attr.aria-label]="'Edit ' + x.name"><app-icon name="edit" [size]="20" /></button></li>
        } @empty {<li class="p-6 text-center">Loading…</li>}
      </ul>
    </main>
    @if (form(); as f) {
      <app-sheet [title]="f.id ? 'Edit shop type' : 'New shop type'" (closed)="form.set(null)">
        <form class="space-y-4" (ngSubmit)="save()">
          <div class="flex gap-3"><div class="w-20"><label class="label" for="t-icon">Icon</label><input id="t-icon" name="icon" class="field text-center" maxlength="8" [ngModel]="f.icon" (ngModelChange)="set({ icon: $event })" /></div><div class="flex-1"><label class="label" for="t-name">Name</label><input id="t-name" name="name" class="field" maxlength="60" [ngModel]="f.name" (ngModelChange)="set({ name: $event })" /></div></div>
          <div><label class="label" for="t-hi">Hindi name</label><input id="t-hi" name="name_hi" class="field" maxlength="60" [ngModel]="f.name_hi" (ngModelChange)="set({ name_hi: $event })" /></div>
          <label class="flex min-h-11 items-center gap-2"><input type="checkbox" class="h-5 w-5 accent-brand" name="on" [ngModel]="f.is_active" (ngModelChange)="set({ is_active: $event })" />Can be chosen for new shops</label>
          <div class="flex gap-3">@if (f.id) {<button type="button" class="btn btn-plain text-bad" (click)="remove(f)">Delete</button>}<button class="btn btn-primary flex-1" [disabled]="!f.name.trim()">Save</button></div>
        </form>
      </app-sheet>
    }
  `,
})
export class ShopTypes {
  private api = inject(Api);
  private ui = inject(Ui);
  private readonly busy = signal(false);
  protected readonly rows = signal<any[]>([]);
  protected readonly form = signal<any>(null);
  constructor() {
    void this.load();
  }
  private async load() {
    await this.api.get('admin/shop-types').then((rows) => this.rows.set(rows), (error) => this.ui.fail(error));
  }
  protected set(changes: object) {
    this.form.update((form) => ({ ...form, ...changes }));
  }
  protected async save() {
    const { id, name, name_hi, icon, sort, is_active } = this.form();
    const data = { name, name_hi, icon, sort, is_active };
    await this.ui.once(this.busy, async () => {
      await (id ? this.api.patch(`admin/shop-types/${id}`, data) : this.api.post('admin/shop-types', data));
      this.form.set(null);
      await this.load();
    });
  }
  protected async remove(row: any) {
    this.form.set(null);
    if (!(await this.ui.ask(`Delete ${row.name}?`, 'Its ready-made categories and items are deleted too.', 'Delete', true))) return;
    try {
      await this.api.delete(`admin/shop-types/${row.id}`);
      await this.load();
    } catch (error) {
      this.ui.fail(error);
    }
  }
}

@Component({
  selector: 'app-type-catalog',
  imports: [FormsModule, RouterLink, Icon, Sheet, SearchBox],
  template: `
    <main class="mx-auto max-w-4xl space-y-3 p-4 lg:p-8">
      <div class="flex items-center gap-1"><a routerLink="/admin/types" class="icon-btn -ml-3" aria-label="Back"><app-icon name="back" /></a><h1 class="flex-1 text-2xl font-extrabold">{{ type()?.icon }} {{ type()?.name }}</h1><button class="btn btn-accent" (click)="category.set({ name: '', name_hi: '', icon: '', parent: null })"><app-icon name="plus" />Category</button></div>
      <p class="text-muted">New shops of this type start with these categories. Changes here do not alter existing shops. Items appear in every shop's ready list.</p>
      <app-search [(text)]="query" [voice]="false" placeholder="Search categories and items" />
      @for (c of shown(); track c.id) {
        <section class="card p-4" [class.ml-6]="c.parent">
          <div class="mb-2 flex items-center gap-2"><h2 class="flex-1 font-bold">{{ c.icon }} {{ c.name }} <span class="font-normal text-muted">{{ c.name_hi }}</span></h2>@if (!c.parent) {<button class="btn min-h-10 px-2 text-sm text-brand" (click)="category.set({ name: '', name_hi: '', icon: '', parent: c.id })">+ Subcategory</button>}<button class="icon-btn text-muted" (click)="category.set(c)" [attr.aria-label]="'Edit ' + c.name"><app-icon name="edit" [size]="18" /></button></div>
          <div class="flex flex-wrap gap-2">@for (p of c.products; track p.id) {<button class="chip" (click)="product.set(p)">{{ p.name }} <span class="font-normal text-muted">{{ p.unit }}</span></button>}<button class="chip border-dashed text-brand" (click)="product.set({ category: c.id, name: '', name_hi: '', unit: 'pcs' })">+ Item</button></div>
        </section>
      }
    </main>
    @if (category(); as f) {
      <app-sheet [title]="f.id ? 'Edit category' : 'New category'" (closed)="category.set(null)">
        <form class="space-y-4" (ngSubmit)="saveCategory()">
          <div class="flex gap-3">@if (!f.parent) {<div class="w-20"><label class="label" for="c-icon">Icon</label><input id="c-icon" name="icon" class="field text-center" maxlength="8" [ngModel]="f.icon" (ngModelChange)="patch(category, { icon: $event })" /></div>}<div class="flex-1"><label class="label" for="c-name">Name</label><input id="c-name" name="name" class="field" maxlength="80" [ngModel]="f.name" (ngModelChange)="patch(category, { name: $event })" /></div></div>
          <div><label class="label" for="c-hi">Hindi name</label><input id="c-hi" name="name_hi" class="field" maxlength="80" [ngModel]="f.name_hi" (ngModelChange)="patch(category, { name_hi: $event })" /></div>
          <div class="flex gap-3">@if (f.id) {<button type="button" class="btn btn-plain text-bad" (click)="remove('categories', f)">Delete</button>}<button class="btn btn-primary flex-1" [disabled]="!f.name.trim()">Save</button></div>
        </form>
      </app-sheet>
    }
    @if (product(); as f) {
      <app-sheet [title]="f.id ? 'Edit item' : 'New item'" (closed)="product.set(null)">
        <form class="space-y-4" (ngSubmit)="saveProduct()">
          <div><label class="label" for="i-name">Name</label><input id="i-name" name="name" class="field" maxlength="120" [ngModel]="f.name" (ngModelChange)="patch(product, { name: $event })" /></div>
          <div><label class="label" for="i-hi">Hindi name</label><input id="i-hi" name="name_hi" class="field" maxlength="120" [ngModel]="f.name_hi" (ngModelChange)="patch(product, { name_hi: $event })" /></div>
          <div><label class="label" for="i-unit">Sold in</label><select id="i-unit" name="unit" class="field" [ngModel]="f.unit" (ngModelChange)="patch(product, { unit: $event })">@for (u of units; track u) {<option [value]="u">{{ u }}</option>}</select></div>
          <div class="flex gap-3">@if (f.id) {<button type="button" class="btn btn-plain text-bad" (click)="remove('products', f)">Delete</button>}<button class="btn btn-primary flex-1" [disabled]="!f.name.trim()">Save</button></div>
        </form>
      </app-sheet>
    }
  `,
})
export class TypeCatalog {
  protected readonly units = UNITS;
  private api = inject(Api);
  private ui = inject(Ui);
  readonly id = input.required<string>();
  protected readonly type = signal<any>(null);
  protected readonly categories = signal<any[]>([]);
  protected readonly products = signal<any[]>([]);
  protected readonly query = signal('');
  protected readonly category = signal<any>(null);
  protected readonly product = signal<any>(null);
  protected readonly shown = computed(() => {
    const query = this.query().trim().toLowerCase();
    const has = (x: any) => `${x.name} ${x.name_hi}`.toLowerCase().includes(query);
    const tops = this.categories().filter((c) => !c.parent);
    return tops.flatMap((top) => [top, ...this.categories().filter((c) => c.parent === top.id)])
      .map((c) => ({ ...c, products: this.products().filter((p) => p.category === c.id && (has(c) || has(p))) }))
      .filter((c) => has(c) || c.products.length);
  });
  constructor() {
    effect(() => void this.load(this.id()));
  }
  private async load(id: string) {
    try {
      const [type, categories, products] = await Promise.all([this.api.get(`admin/shop-types/${id}`), this.api.get('admin/categories', { shop_type: id }), this.api.get('admin/products', { shop_type: id })]);
      this.type.set(type);
      this.categories.set(categories);
      this.products.set(products);
    } catch (error) {
      this.ui.fail(error);
    }
  }
  protected patch(target: typeof this.category, changes: object) {
    target.update((row) => ({ ...row, ...changes }));
  }
  private async send(path: string, id: number | undefined, data: object) {
    try {
      await (id ? this.api.patch(`admin/${path}/${id}`, data) : this.api.post(`admin/${path}`, data));
      this.category.set(null);
      this.product.set(null);
      await this.load(this.id());
    } catch (error) {
      this.ui.fail(error);
    }
  }
  protected saveCategory() {
    const { id, name, name_hi, icon, parent, sort } = this.category();
    void this.send('categories', id, { shop_type: Number(this.id()), name, name_hi, icon, parent, sort: sort ?? this.categories().length });
  }
  protected saveProduct() {
    const { id, name, name_hi, unit, category, sort } = this.product();
    void this.send('products', id, { name, name_hi, unit, category, sort: sort ?? this.products().length });
  }
  protected async remove(path: string, row: any) {
    this.category.set(null);
    this.product.set(null);
    if (!(await this.ui.ask(`Delete ${row.name}?`, path === 'categories' ? 'Its subcategories and items are deleted from the ready list. Existing shops keep theirs.' : 'Existing shops keep theirs.', 'Delete', true))) return;
    try {
      await this.api.delete(`admin/${path}/${row.id}`);
      await this.load(this.id());
    } catch (error) {
      this.ui.fail(error);
    }
  }
}
