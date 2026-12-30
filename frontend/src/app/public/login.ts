import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Api } from '../core/api';
import { cleanPhone } from '../core/format';
import { lang, setLang, t } from '../core/i18n';
import { Session } from '../core/session';
import { Icon } from '../shared/widgets';

@Component({
  selector: 'app-login',
  imports: [FormsModule, Icon],
  template: `
    <main class="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-8">
      <div class="mb-6 flex items-center gap-3">
        <span class="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand text-white"><app-icon name="shop" [size]="32" /></span>
        <h1 class="text-3xl font-extrabold">{{ info().name }}</h1>
      </div>
      <div class="mb-6 grid grid-cols-2 gap-2" role="group" aria-label="Language / भाषा">
        <button class="btn" [class]="lang() === 'hi' ? 'btn-primary' : 'btn-plain'" (click)="setLang('hi')" [attr.aria-pressed]="lang() === 'hi'">हिंदी</button>
        <button class="btn" [class]="lang() === 'en' ? 'btn-primary' : 'btn-plain'" (click)="setLang('en')" [attr.aria-pressed]="lang() === 'en'">English</button>
      </div>
      <form class="card space-y-4 p-5" (ngSubmit)="submit()">
        <div>
          <label class="label" for="phone">{{ t('Mobile number') }}</label>
          <input id="phone" name="phone" class="field text-lg" type="tel" inputmode="numeric" autocomplete="username" [(ngModel)]="phone" />
        </div>
        <div>
          <label class="label" for="password">{{ t('Password') }}</label>
          <input id="password" name="password" class="field text-lg" [type]="show() ? 'text' : 'password'" autocomplete="current-password" [(ngModel)]="password" />
          <label class="mt-2 flex min-h-10 items-center gap-2"><input type="checkbox" class="h-5 w-5 accent-brand" name="show" [(ngModel)]="show" />{{ t('Show password') }}</label>
        </div>
        @if (error()) {<p class="error" role="alert">{{ error() }}</p>}
        <button class="btn btn-primary w-full text-lg" [disabled]="busy()">{{ busy() ? t('Please wait…') : t('Sign in') }}</button>
      </form>
      @if (info().support_phone) {
        <a class="btn mt-4 text-brand" [href]="'tel:' + info().support_phone">{{ t('Need help? Call {0}', info().support_phone) }}</a>
      }
    </main>
  `,
})
export class Login {
  protected readonly t = t;
  protected readonly lang = lang;
  protected readonly setLang = setLang;
  private session = inject(Session);
  private router = inject(Router);
  protected readonly info = signal({ name: 'Dukaan Saathi', support_phone: '' });
  protected readonly phone = signal('');
  protected readonly password = signal('');
  protected readonly show = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  constructor() {
    inject(Api).open('GET', 'info').then((info) => this.info.set(info), () => undefined);
  }

  protected async submit() {
    const phone = cleanPhone(this.phone());
    if (!phone) return this.error.set(t('Enter a valid 10-digit mobile number.'));
    if (!this.password()) return this.error.set(t('Enter your password.'));
    this.busy.set(true);
    this.error.set('');
    try {
      await this.session.login(phone, this.password());
      await this.router.navigateByUrl(this.session.home());
    } catch (error) {
      this.error.set(t((error as Error).message));
    } finally {
      this.busy.set(false);
    }
  }
}
