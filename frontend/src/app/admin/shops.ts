import { Component, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { Ui } from '../core/ui';
import { Icon, SearchBox } from '../shared/widgets';
import { STATUS, day } from './admin-util';

@Component({
  selector: 'app-shops',
  imports: [FormsModule, RouterLink, Icon, SearchBox],
  template: `
    <main class="mx-auto max-w-6xl space-y-3 p-4 lg:p-8">
      <div class="flex items-center"><h1 class="flex-1 text-2xl font-extrabold">Shops <span class="font-normal text-muted">({{ count() }})</span></h1><a routerLink="/admin/shops/new" class="btn btn-accent"><app-icon name="plus" />Add shop</a></div>
      <app-search [(text)]="search" [voice]="false" placeholder="Shop, owner, mobile or city" />
      <div class="grid grid-cols-3 gap-2">
        <select class="field px-2" aria-label="Shop type" [(ngModel)]="type"><option value="">All types</option>@for (x of types(); track x.id) {<option [value]="x.id">{{ x.name }}</option>}</select>
        <select class="field px-2" aria-label="Plan" [(ngModel)]="plan"><option value="">Any plan</option><option value="ending">Ending in 7 days</option><option value="ended">Ended or none</option></select>
        <select class="field px-2" aria-label="Status" [(ngModel)]="active"><option value="">On and off</option><option value="1">Switched on</option><option value="0">Switched off</option></select>
      </div>
      <ul class="card divide-y divide-line overflow-hidden">
        @for (s of rows(); track s.id) {
          <li><a [routerLink]="['/admin/shops', s.id]" class="row"><span class="min-w-0 flex-1"><span class="block truncate font-bold">{{ s.name }}</span><span class="block truncate text-sm text-muted">{{ s.owner_name }} · {{ s.owner_phone }} · {{ s.type_name }}@if (s.city) { · {{ s.city }}}</span></span>
            <span class="flex flex-col items-end gap-1">@if (!s.is_active) {<span class="tag tag-bad">Switched off</span>}<span class="tag" [class]="status[s.status].tag">{{ status[s.status].text }}</span>@if (s.ends_on) {<span class="text-xs text-muted">until {{ day(s.ends_on) }}</span>}</span></a></li>
        } @empty {<li class="p-6 text-center font-semibold">{{ loaded() ? 'No shops found' : 'Loading…' }}</li>}
      </ul>
      @if (next()) {<button class="btn btn-plain w-full" (click)="load(page + 1)">Show more</button>}
    </main>
  `,
})
export class Shops {
  protected readonly status = STATUS;
  protected readonly day = day;
  private api = inject(Api);
  private ui = inject(Ui);
  protected readonly search = signal('');
  protected readonly type = signal('');
  protected readonly plan = signal('');
  protected readonly active = signal('');
  protected readonly types = signal<any[]>([]);
  protected readonly rows = signal<any[]>([]);
  protected readonly count = signal(0);
  protected readonly next = signal(false);
  protected readonly loaded = signal(false);
  protected page = 1;
  private request = 0;

  constructor() {
    this.api.get('admin/shop-types').then((types) => this.types.set(types), () => undefined);
    effect((onCleanup) => {
      this.search(); this.type(); this.plan(); this.active();
      const timer = setTimeout(() => void this.load(1), 250);
      onCleanup(() => clearTimeout(timer));
    });
  }

  protected async load(page: number) {
    const request = ++this.request;
    try {
      const data = await this.api.get('admin/shops', { page, search: this.search(), shop_type: this.type(), plan: this.plan(), active: this.active() });
      if (request !== this.request) return;
      this.page = page;
      this.rows.update((rows) => (page === 1 ? data.results : [...rows, ...data.results]));
      this.count.set(data.count);
      this.next.set(!!data.next);
      this.loaded.set(true);
    } catch (error) {
      this.ui.fail(error);
    }
  }
}
