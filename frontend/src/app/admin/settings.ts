import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { dateText } from '../core/i18n';
import { Ui } from '../core/ui';

@Component({
  selector: 'app-settings',
  imports: [FormsModule, RouterLink],
  template: `
    <main class="mx-auto max-w-2xl space-y-4 p-4 lg:p-8">
      <h1 class="text-2xl font-extrabold">Settings</h1>
      @if (form(); as f) {
        <form class="card space-y-4 p-4" (ngSubmit)="save()">
          @for (x of fields; track x.key) {<div><label class="label" [for]="x.key">{{ x.label }}</label><input class="field" [id]="x.key" [name]="x.key" [attr.inputmode]="x.mode" [ngModel]="f[x.key]" (ngModelChange)="set(x.key, $event)" /><p class="text-sm text-muted">{{ x.help }}</p></div>}
          <label class="flex min-h-11 items-center gap-2"><input type="checkbox" class="h-5 w-5 accent-brand" name="sms" [ngModel]="f.sms_enabled" (ngModelChange)="set('sms_enabled', $event)" />Send bill SMS (needs an SMS provider on the server)</label>
          <button class="btn btn-primary w-full">Save</button>
        </form>
        <a routerLink="/admin/password" class="btn btn-plain w-full">Change my password</a>
      }
    </main>
  `,
})
export class Settings {
  private api = inject(Api);
  private ui = inject(Ui);
  private readonly busy = signal(false);
  protected readonly form = signal<any>(null);
  protected readonly fields = [
    { key: 'app_name', label: 'App name', help: 'Shown on the sign-in page.' },
    { key: 'support_phone', label: 'Support phone', help: 'Shop owners can call this number from the app.', mode: 'tel' },
    { key: 'grace_days', label: 'Grace days', help: 'Shops can keep working this many days after their plan ends.', mode: 'numeric' },
    { key: 'announcement', label: 'Announcement', help: 'Shown at the top of every shop. Leave empty to hide.' },
  ];
  constructor() {
    this.api.get('admin/settings').then((data) => this.form.set(data), (error) => this.ui.fail(error));
  }
  protected set(key: string, value: unknown) {
    this.form.update((form) => ({ ...form, [key]: value }));
  }
  protected async save() {
    await this.ui.once(this.busy, async () => {
      this.form.set(await this.api.patch('admin/settings', this.form()));
      this.ui.say('Saved');
    });
  }
}

@Component({
  selector: 'app-activity',
  template: `
    <main class="mx-auto max-w-4xl space-y-3 p-4 lg:p-8">
      <h1 class="text-2xl font-extrabold">Activity</h1>
      <ul class="card divide-y divide-line overflow-hidden">
        @for (a of rows(); track a.id) {<li class="row"><span class="min-w-0 flex-1"><b>{{ a.action }}</b>@if (a.shop) {<span> · {{ a.shop }}</span>}<span class="block text-sm text-muted">{{ a.detail }}</span></span><span class="text-right text-sm text-muted">{{ date(a.created_at) }}<span class="block">{{ a.actor }}</span></span></li>}
        @empty {<li class="p-6 text-center font-semibold">Nothing yet</li>}
      </ul>
      @if (next()) {<button class="btn btn-plain w-full" (click)="load()">Show more</button>}
    </main>
  `,
})
export class Activity {
  protected readonly date = dateText;
  private api = inject(Api);
  private ui = inject(Ui);
  protected readonly rows = signal<any[]>([]);
  protected readonly next = signal(false);
  private page = 1;
  constructor() {
    void this.load();
  }
  protected async load() {
    try {
      const data = await this.api.get('admin/activity', { page: this.page++ });
      this.rows.update((rows) => [...rows, ...data.results]);
      this.next.set(!!data.next);
    } catch (error) {
      this.ui.fail(error);
    }
  }
}
