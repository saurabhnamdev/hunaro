import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { t } from '../core/i18n';
import { ShopStore } from '../core/shop-store';
import { Icon, Scanner } from '../shared/widgets';

@Component({
  selector: 'app-add-items',
  imports: [RouterLink, Icon, Scanner],
  template: `
    <main class="page space-y-3">
      <h1 class="text-xl font-extrabold">{{ t('How do you want to add items?') }}</h1>
      @for (way of ways; track way.title) {
        <button class="card flex w-full items-center gap-4 p-4 text-left hover:border-brand" (click)="go(way.link)">
          <span class="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl" [class]="$first ? 'bg-accent text-ink' : 'bg-brand-soft text-brand'"><app-icon [name]="way.icon" [size]="30" /></span>
          <span class="flex-1"><span class="block text-lg font-bold">{{ t(way.title) }}</span><span class="text-muted">{{ t(way.text) }}</span></span>
          <app-icon name="next" />
        </button>
      }
      <a routerLink="/shop/items" class="btn w-full text-brand">{{ t('See my items') }}</a>
    </main>
    @if (scanning()) {<app-scanner (closed)="scanning.set(false)" (scanned)="scanned($event)" />}
  `,
})
export class AddItems {
  protected readonly t = t;
  private router = inject(Router);
  private store = inject(ShopStore);
  protected readonly scanning = signal(false);
  protected readonly ways = [
    { link: '/shop/items/ready', icon: 'list', title: 'Choose from ready list', text: 'Tap the items you sell. Fastest way to begin.' },
    { link: '/shop/items/many', icon: 'mic', title: 'Speak or type many items', text: 'Say "Sugar 10 kilo, buy 40, sell 45".' },
    { link: 'scan', icon: 'scan', title: 'Scan barcode', text: 'Point the camera at the packet.' },
    { link: '/shop/items/new', icon: 'camera', title: 'Add one item', text: 'With photo, price and stock.' },
  ];

  protected go(link: string) {
    if (link === 'scan') this.scanning.set(true);
    else void this.router.navigateByUrl(link);
  }

  protected scanned(code: string) {
    this.scanning.set(false);
    const product = this.store.products().find((p) => p.barcode === code);
    void this.router.navigate(product ? ['/shop/items', product.id] : ['/shop/items/new'], { queryParams: product ? {} : { barcode: code } });
  }
}
