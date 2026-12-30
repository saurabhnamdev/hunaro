import { Component, computed, inject, OnDestroy } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Api } from '../core/api';
import { dateText, t } from '../core/i18n';
import { Session } from '../core/session';
import { ShopStore } from '../core/shop-store';
import { Icon } from '../shared/widgets';
import { Cart } from './cart';

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon],
  template: `
    <header class="no-print sticky top-0 z-20 bg-brand text-white">
      <div class="mx-auto flex max-w-3xl items-center gap-2 px-4 py-2">
        <img src="icons/logo.png" alt="Hunaro" width="32" height="32" class="h-8 w-8 shrink-0 rounded-lg bg-white p-0.5" />
        <a routerLink="/shop" class="min-w-0 flex-1 truncate text-lg font-extrabold">{{ store.shop()?.name ?? session.user()?.shop?.name }}</a>
        <a routerLink="/shop/sync" class="flex min-h-10 items-center gap-1.5 rounded-full bg-white/15 px-3 text-sm font-semibold">
          <span class="h-2.5 w-2.5 rounded-full" [class]="status().colour"></span>{{ status().text }}
        </a>
      </div>
      @if (notice(); as n) {
        <a [routerLink]="n.link" (click)="n.action?.()" class="block bg-accent px-4 py-2 text-center text-sm font-bold text-ink">{{ n.text }}</a>
      }
    </header>
    @if (store.ready()) {
      <router-outlet />
    } @else {
      <div class="page py-16 text-center">
        @if (store.syncError()) {
          <p class="mb-4 text-lg font-bold">{{ t('Connect to the internet once to finish setting up this phone.') }}</p>
          <button class="btn btn-primary" (click)="store.sync()">{{ t('Try again') }}</button>
        } @else {<p class="text-lg font-bold" role="status">{{ t('Getting your shop ready…') }}</p>}
      </div>
    }
    <nav class="no-print fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white pb-[env(safe-area-inset-bottom)]" [attr.aria-label]="t('Main menu')">
      <div class="mx-auto grid max-w-3xl grid-cols-5">
        @for (item of tabs; track item.link) {
          <a [routerLink]="item.link" routerLinkActive="text-brand" ariaCurrentWhenActive="page" [routerLinkActiveOptions]="{ exact: item.link === '/shop' }"
            class="relative flex min-h-16 flex-col items-center justify-center gap-0.5 text-xs font-bold text-muted">
            @if (item.main) {
              <span class="-mt-7 flex h-14 w-14 items-center justify-center rounded-full border-4 border-paper bg-brand text-white"><app-icon [name]="item.icon" /></span>
              @if (cart.count()) {<span class="absolute -top-6 right-3 rounded-full bg-accent px-2 text-xs text-ink">{{ cart.count() }}</span>}
            } @else {<app-icon [name]="item.icon" />}
            {{ t(item.label) }}
          </a>
        }
      </div>
    </nav>
  `,
})
export class Shell implements OnDestroy {
  protected readonly t = t;
  protected readonly store = inject(ShopStore);
  protected readonly session = inject(Session);
  protected readonly cart = inject(Cart);
  private api = inject(Api);
  private router = inject(Router);

  protected readonly tabs = [
    { link: '/shop', label: 'Home', icon: 'home', main: false },
    { link: '/shop/items', label: 'Items', icon: 'box', main: false },
    { link: '/shop/bill', label: 'New bill', icon: 'bill', main: true },
    { link: '/shop/reports', label: 'Reports', icon: 'chart', main: false },
    { link: '/shop/more', label: 'More', icon: 'menu', main: false },
  ];

  protected readonly status = computed(() => {
    const pending = this.store.pending();
    if (!this.store.online() || this.store.syncError() === 'offline')
      return { text: pending ? t('Offline · {0} saved', pending) : t('Offline'), colour: 'bg-accent' };
    if (pending) return { text: t('Sending {0}', pending), colour: 'bg-accent' };
    return { text: t('Saved'), colour: 'bg-emerald-300' };
  });

  protected readonly notice = computed(() => {
    const ended = this.api.ended();
    if (ended === 'shop_inactive' || ended === 'account_inactive')
      return { text: t('This shop is switched off. Please contact support.'), link: '/shop/more' };
    if (ended) return { text: t('Please sign in again to send your saved work.'), link: '/login', action: () => this.session.remember(null) };
    if (this.store.problems().length) return { text: t('{0} entries need your attention', this.store.problems().length), link: '/shop/sync' };
    const summary = this.store.summary();
    if (!summary) return null;
    if (this.store.clockWrong()) return { text: t('The date on this phone is wrong. Correct it in the phone settings.'), link: '/shop/sync' };
    if (!this.store.canWrite()) return { text: t('Your plan has ended. Renew it to save new work.'), link: '/shop/more' };
    if (summary.access.status === 'grace') return { text: t('Your plan has ended. Renew before {0}.', dateText(summary.access.write_until!, false)), link: '/shop/more' };
    return summary.app.announcement ? { text: summary.app.announcement, link: '/shop' } : null;
  });

  constructor() {
    const shop = this.session.user()?.shop;
    if (shop) {
      this.cart.open(shop.id);
      void this.store.open(shop.id);
    } else void this.router.navigateByUrl('/login');
  }

  ngOnDestroy() {
    this.store.close();
  }
}
