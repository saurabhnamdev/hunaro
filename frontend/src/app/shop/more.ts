import { Component, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { dateText, lang, setLang, t } from '../core/i18n';
import { Session } from '../core/session';
import { ShopStore } from '../core/shop-store';
import { Ui } from '../core/ui';
import { Icon } from '../shared/widgets';

@Component({
  selector: 'app-more',
  imports: [RouterLink, Icon],
  template: `
    <main class="page space-y-4">
      <h1 class="text-xl font-extrabold">{{ t('More') }}</h1>
      @if (store.summary(); as s) {
        <section class="card p-4">
          <p class="flex items-center gap-2"><span class="flex-1 font-bold">{{ t('Your plan') }}</span>
            <span class="tag" [class]="s.access.status === 'active' ? 'tag-ok' : 'tag-bad'">{{ s.access.status === 'active' ? t('Running') : t('Ended') }}</span></p>
          @if (s.access.ends_on) {<p class="text-muted">{{ t('Last day: {0}', date(s.access.ends_on + 'T12:00:00+05:30', false)) }}</p>}
          @if (s.sms.available) {<p class="text-muted">{{ t('SMS left this month: {0}', s.sms.left) }}</p>}
          @if (s.app.support_phone) {<a class="btn btn-plain mt-3 w-full" [href]="'tel:' + s.app.support_phone">{{ t('Call for help or renewal') }}</a>}
        </section>
      }
      <section class="card divide-y divide-line overflow-hidden">
        @for (item of links; track item.link) {<a [routerLink]="item.link" class="row"><app-icon [name]="item.icon" class="text-brand" /><span class="flex-1 font-semibold">{{ t(item.text) }}</span><app-icon name="next" [size]="18" /></a>}
      </section>
      <section class="card p-4"><p class="label">{{ t('Language') }}</p>
        <div class="grid grid-cols-2 gap-2"><button class="btn" [class]="lang() === 'hi' ? 'btn-primary' : 'btn-plain'" (click)="setLang('hi')">हिंदी</button><button class="btn" [class]="lang() === 'en' ? 'btn-primary' : 'btn-plain'" (click)="setLang('en')">English</button></div>
      </section>
      <button class="btn btn-plain w-full text-bad" (click)="logout()"><app-icon name="logout" />{{ t('Sign out') }}</button>
    </main>
  `,
})
export class More {
  protected readonly t = t;
  protected readonly lang = lang;
  protected readonly setLang = setLang;
  protected readonly date = dateText;
  protected readonly store = inject(ShopStore);
  private session = inject(Session);
  private router = inject(Router);
  private ui = inject(Ui);
  protected readonly links = [
    { link: '/shop/bills', icon: 'bill', text: 'Old bills' },
    { link: '/shop/customers', icon: 'people', text: 'Customers' },
    { link: '/shop/categories', icon: 'tag', text: 'Categories' },
    { link: '/shop/history', icon: 'history', text: 'Stock history' },
    { link: '/shop/profile', icon: 'shop', text: 'Shop details' },
    { link: '/shop/review', icon: 'star', text: 'Google review' },
    { link: '/shop/password', icon: 'settings', text: 'Change password' },
    { link: '/shop/sync', icon: 'cloud', text: 'Saved work and internet' },
  ];

  protected async logout() {
    await this.store.sync();
    const unsent = this.store.pending() + this.store.problems().length;
    const text = unsent ? t('{0} entries are not sent yet. They stay on this phone and go when you sign in again.', unsent) : t('You will need your password to open the shop again.');
    if (!(await this.ui.ask(t('Sign out?'), text, t('Sign out'), !!unsent))) return;
    await this.store.forget();
    await this.session.logout().catch(() => undefined);
    await this.router.navigateByUrl('/login');
  }
}
