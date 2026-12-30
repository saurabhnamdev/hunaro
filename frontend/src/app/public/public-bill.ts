import { Component, effect, inject, input, signal } from '@angular/core';
import { Api, ApiError } from '../core/api';
import { lang, setLang, t } from '../core/i18n';
import { Sale, saleFromApi } from '../core/models';
import { BillShop, BillView } from '../shared/bill-view';
import { Icon } from '../shared/widgets';

/** The bill a customer opens from the SMS link. No account needed. */
@Component({
  selector: 'app-public-bill',
  imports: [BillView, Icon],
  template: `
    <main class="mx-auto max-w-lg space-y-4 px-4 py-5">
      @if (bill(); as b) {
        <app-bill-view [sale]="b" [shop]="b.shop" />
        @if (b.shop.google_review_url) {
          <a class="btn btn-accent no-print min-h-16 w-full text-lg" [href]="b.shop.google_review_url" target="_blank" rel="noopener noreferrer"><app-icon name="star" />{{ t('Rate us on Google') }}</a>
        }
        <a class="btn btn-plain no-print w-full" [href]="'/api/public/bills/' + token() + '/pdf'" download><app-icon name="download" />{{ t('Download bill (PDF)') }}</a>
        <button class="btn no-print w-full text-brand" (click)="setLang(lang() === 'hi' ? 'en' : 'hi')">{{ lang() === 'hi' ? 'English' : 'हिंदी' }}</button>
      } @else if (error()) {
        <div class="card p-8 text-center"><p class="mb-4 text-lg font-bold">{{ error() }}</p><button class="btn btn-primary" (click)="load(token())">{{ t('Try again') }}</button></div>
      } @else {<p class="py-20 text-center" role="status">{{ t('Please wait…') }}</p>}
    </main>
  `,
})
export class PublicBill {
  protected readonly t = t;
  protected readonly lang = lang;
  protected readonly setLang = setLang;
  private api = inject(Api);
  readonly token = input.required<string>();
  protected readonly bill = signal<(Sale & { shop: BillShop & { google_review_url: string } }) | null>(null);
  protected readonly error = signal('');

  constructor() {
    const robots = document.createElement('meta');
    robots.name = 'robots';
    robots.content = 'noindex';
    document.head.append(robots);
    effect(() => void this.load(this.token()));
  }

  protected async load(token: string) {
    this.error.set('');
    try {
      const raw = await this.api.open('GET', `public/bills/${encodeURIComponent(token)}`);
      this.bill.set({ ...saleFromApi(raw), shop: raw.shop });
    } catch (error) {
      const missing = error instanceof ApiError && error.status === 404;
      this.error.set(missing ? t('This bill was not found. If it is new, please try again in a few minutes.') : t((error as Error).message));
    }
  }
}
