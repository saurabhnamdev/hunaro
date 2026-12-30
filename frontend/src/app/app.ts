import { Component, ElementRef, effect, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterOutlet } from '@angular/router';
import { SwUpdate } from '@angular/service-worker';
import { setupLanguage, t } from './core/i18n';
import { Ui } from './core/ui';
import { Sheet } from './shared/widgets';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, Sheet],
  template: `
    @if (updateReady()) {
      <div class="no-print flex items-center gap-3 bg-accent px-4 py-2 font-semibold">
        <span class="flex-1">{{ t('A new version is ready.') }}</span>
        <button class="btn btn-plain min-h-10" (click)="reload()">{{ t('Update') }}</button>
      </div>
    }
    <router-outlet />
    @if (ui.question(); as q) {
      <app-sheet [title]="q.title" (closed)="q.answer(false)">
        <p class="mb-5 whitespace-pre-line">{{ q.text }}</p>
        <div class="grid grid-cols-2 gap-3">
          <button class="btn btn-plain" (click)="q.answer(false)">{{ t('No, go back') }}</button>
          <button class="btn" [class]="q.danger ? 'btn-danger' : 'btn-primary'" (click)="q.answer(true)">{{ q.yes }}</button>
        </div>
      </app-sheet>
    }
    <div #toast popover="manual" role="status" class="fixed inset-x-4 top-auto bottom-24 mx-auto w-fit max-w-[92vw] rounded-xl px-5 py-3 text-center font-semibold text-white shadow-lg"
      [class]="ui.toast()?.kind === 'error' ? 'bg-bad' : 'bg-ink'">{{ ui.toast()?.text }}</div>
  `,
})
export class App {
  protected readonly t = t;
  protected readonly ui = inject(Ui);
  protected readonly updateReady = signal(false);
  private toast = viewChild.required<ElementRef<HTMLElement>>('toast');

  constructor() {
    setupLanguage();
    inject(SwUpdate).versionUpdates.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event.type === 'VERSION_READY') this.updateReady.set(true);
    });
    effect(() => {
      // A popover is drawn above open dialogs; showing it again keeps it on top.
      const element = this.toast().nativeElement;
      const visible = !!this.ui.toast();
      element.hidePopover?.();
      if (visible) element.showPopover?.();
    });
  }

  protected reload() {
    location.reload();
  }
}
