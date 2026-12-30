import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Problem } from '../core/db';
import { dateText, t } from '../core/i18n';
import { ShopStore } from '../core/shop-store';
import { Ui } from '../core/ui';
import { Icon } from '../shared/widgets';

@Component({
  selector: 'app-sync-page',
  imports: [RouterLink, Icon],
  template: `
    <main class="page space-y-4">
      <div class="flex items-center gap-1"><a routerLink="/shop/more" class="icon-btn -ml-3" [attr.aria-label]="t('Back')"><app-icon name="back" /></a><h1 class="text-xl font-extrabold">{{ t('Saved work and internet') }}</h1></div>
      <section class="card space-y-2 p-5 text-center">
        <p class="text-2xl font-extrabold">{{ store.pending() ? t('{0} entries waiting to be sent', store.pending()) : t('Everything is saved') }}</p>
        <p class="text-muted">{{ t('You can keep working without internet. Your work is sent when internet returns.') }}</p>
        @if (store.lastSync()) {<p class="text-sm text-muted">{{ t('Last sent: {0}', date(store.lastSync()!)) }}</p>}
        <button class="btn btn-primary w-full" (click)="now()" [disabled]="store.syncing()"><app-icon name="refresh" />{{ store.syncing() ? t('Please wait…') : t('Send now') }}</button>
        <button class="btn w-full text-brand" (click)="everything()" [disabled]="store.syncing()">{{ t('Download everything again') }}</button>
      </section>
      @if (store.problems().length) {
        <section><h2 class="mb-2 font-bold">{{ t('Need your attention') }}</h2>
          @for (p of store.problems(); track p.id) {
            <div class="card mb-3 p-4"><p class="font-bold">{{ title(p) }}</p><p class="text-bad">{{ t(p.message) }}</p><p class="text-sm text-muted">{{ date(p.at) }}</p>
              <div class="mt-3 grid grid-cols-2 gap-3"><button class="btn btn-plain" (click)="remove(p)">{{ t('Remove') }}</button><button class="btn btn-primary" (click)="store.retryProblem(p)">{{ t('Try again') }}</button></div></div>
          }
        </section>
      }
    </main>
  `,
})
export class SyncPage {
  protected readonly t = t;
  protected readonly date = dateText;
  protected readonly store = inject(ShopStore);
  private ui = inject(Ui);

  protected title(problem: Problem): string {
    const { data } = problem;
    const kind = t('op-' + problem.type);
    return [kind, data['number'] ?? data['name'] ?? this.store.productMap().get(data['product'] ?? data['id'])?.name ?? data['phone'] ?? ''].filter(Boolean).join(': ');
  }

  protected async now() {
    await this.store.sync();
    if (this.store.syncError()) this.ui.say(t('Could not send. Check your internet and try again.'), 'error');
  }

  protected async everything() {
    await this.store.sync(true);
    this.ui.say(this.store.syncError() ? t('Could not send. Check your internet and try again.') : t('Everything is up to date'), this.store.syncError() ? 'error' : 'ok');
  }

  protected async remove(problem: Problem) {
    const yes = await this.ui.ask(t('Remove this entry?'), problem.type === 'sale.create' ? t('This bill will not be in your sales.') : t('This change will be lost.'), t('Remove'), true);
    if (yes) await this.store.dismissProblem(problem.id);
  }
}
