import { Component, effect, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Api } from '../core/api';
import { Session } from '../core/session';
import { Icon } from '../shared/widgets';

@Component({
  selector: 'app-admin-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon],
  template: `
    <div class="lg:flex">
      <aside class="sticky top-0 z-20 bg-brand text-white lg:h-dvh lg:w-60 lg:shrink-0">
        <div class="flex items-center gap-2 px-4 py-2 lg:py-5"><img src="icons/logo.png" alt="" width="40" height="40" class="h-10 w-10 rounded-xl bg-white p-0.5" /><span class="flex-1 text-lg leading-tight font-extrabold">Hunaro<span class="block text-xs font-semibold text-white/80">Super Admin</span></span>
          <button class="icon-btn -mr-2 lg:hidden" (click)="logout()" aria-label="Sign out"><app-icon name="logout" /></button></div>
        <nav class="flex gap-1 overflow-x-auto px-2 pb-2 lg:flex-col" style="scrollbar-width: none" aria-label="Admin menu">
          @for (item of links; track item.link) {
            <a [routerLink]="item.link" routerLinkActive="bg-white/20" ariaCurrentWhenActive="page" [routerLinkActiveOptions]="{ exact: item.link === '/admin' }" class="flex min-h-11 shrink-0 items-center gap-3 rounded-xl px-3 font-semibold"><app-icon [name]="item.icon" [size]="20" />{{ item.text }}</a>
          }
          <button class="hidden min-h-11 items-center gap-3 rounded-xl px-3 font-semibold lg:flex" (click)="logout()"><app-icon name="logout" [size]="20" />Sign out</button>
        </nav>
      </aside>
      <div class="min-w-0 flex-1"><router-outlet /></div>
    </div>
  `,
})
export class AdminShell {
  private session = inject(Session);
  private router = inject(Router);
  protected readonly links = [
    { link: '/admin', icon: 'home', text: 'Dashboard' }, { link: '/admin/shops', icon: 'shop', text: 'Shops' },
    { link: '/admin/types', icon: 'grid', text: 'Shop types' }, { link: '/admin/plans', icon: 'tag', text: 'Plans' },
    { link: '/admin/payments', icon: 'bill', text: 'Payments' }, { link: '/admin/settings', icon: 'settings', text: 'Settings' },
    { link: '/admin/activity', icon: 'history', text: 'Activity' },
  ];

  constructor() {
    const api = inject(Api);
    effect(() => {
      if (!api.ended()) return;
      this.session.remember(null);
      void this.router.navigateByUrl('/login');
    });
  }

  protected async logout() {
    await this.session.logout().catch(() => undefined);
    await this.router.navigateByUrl('/login');
  }
}
