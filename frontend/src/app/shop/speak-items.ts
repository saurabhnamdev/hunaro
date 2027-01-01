import { Component, OnDestroy, computed, inject, output, signal } from '@angular/core';
import { plain } from '../core/format';
import { lang, t } from '../core/i18n';
import { Ui } from '../core/ui';
import { Dictation, SpokenItem, VoiceError, dictate, parseItems, prepareBeep, sayAloud, voiceSupported } from '../core/voice';
import { Icon } from '../shared/widgets';

const PROBLEMS = {
  blocked: 'Allow the microphone for this app, then try again.',
  network: 'Speaking needs internet. You can type instead.',
  nothing: 'The microphone stopped. Tap Speak to go on.',
};

/** Speak button that keeps listening for many items until Done is tapped. */
@Component({
  selector: 'app-speak-items',
  imports: [Icon],
  host: { class: 'block' },
  template: `
    @if (supported) {
      <button type="button" class="btn btn-primary w-full" (click)="open()"><app-icon name="mic" />{{ t('Speak') }}</button>
    }
    @if (state() !== 'closed') {
      <div class="fixed inset-0 z-50 flex flex-col bg-paper pb-[env(safe-area-inset-bottom)]" role="dialog" aria-modal="true" [attr.aria-label]="t('Speak your items')">
        <div class="bg-ink px-4 py-5 text-center text-white">
          <div class="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-full" [class]="state() === 'listening' ? 'mic-pulse bg-accent text-ink' : 'bg-white/20'"><app-icon name="mic" [size]="32" /></div>
          @switch (state()) {
            @case ('prompt') {<p class="text-lg font-bold">{{ t('Please speak your item entries now.') }}</p>}
            @case ('starting') {<p class="text-lg font-bold">{{ t('Starting the microphone…') }}</p>}
            @case ('listening') {<p class="text-lg font-bold">{{ t('Listening. Tap Done when you finish.') }}</p>}
            @case ('finishing') {<p class="text-lg font-bold">{{ t('Please wait…') }}</p>}
            @case ('stopped') {
              <p class="mb-3 text-lg font-bold" role="alert">{{ t(problem()) }}</p>
              <button type="button" class="btn bg-white text-ink" (click)="resume()"><app-icon name="mic" />{{ t('Speak') }}</button>
            }
          }
          <p class="mt-1 min-h-6 truncate text-white/80" dir="rtl"><bdi>{{ pieces().at(-1) || t('Example: Sugar 10, Rice 15, Wheat 20, Oil 5') }}</bdi></p>
        </div>
        <ul class="mx-auto min-h-0 w-full max-w-3xl flex-1 space-y-2 overflow-y-auto p-4">
          @for (row of newestFirst(); track row.index) {
            <li class="card flex items-center gap-2 py-1 pr-1 pl-4">
              <span class="min-w-0 flex-1"><span class="block truncate text-lg font-bold">{{ row.item.name }}</span>
                @if (row.prices) {<span class="text-sm text-muted">{{ row.prices }}</span>}</span>
              <span class="text-lg font-extrabold text-brand">{{ row.count }}</span>
              <button type="button" class="icon-btn text-muted" (click)="remove(row.index, row.item.name)" [attr.aria-label]="t('Remove') + ' ' + row.item.name"><app-icon name="close" [size]="20" /></button>
            </li>
          }
        </ul>
        <div class="mx-auto flex w-full max-w-3xl gap-2 border-t border-line p-4">
          <button type="button" class="btn btn-plain min-h-16" [disabled]="state() === 'finishing'" (click)="finish(false)">{{ items().length ? t('Edit first') : t('Close') }}</button>
          <button type="button" class="btn btn-primary min-h-16 flex-1 text-lg" [disabled]="state() === 'finishing'" (click)="finish(true)"><app-icon name="check" />{{ t('Done') }}@if (items().length) { ({{ items().length }})}</button>
        </div>
      </div>
    }
  `,
})
export class SpeakItems implements OnDestroy {
  protected readonly t = t;
  private ui = inject(Ui);
  /** Everything understood so far, each time it changes. */
  readonly heard = output<SpokenItem[]>();
  /** The recording is over. True: save the items. False: show them for editing. */
  readonly finished = output<boolean>();

  protected readonly supported = voiceSupported();
  protected readonly state = signal<'closed' | 'prompt' | 'starting' | 'listening' | 'stopped' | 'finishing'>('closed');
  protected readonly problem = signal('');
  protected readonly pieces = signal<string[]>([]);
  private earlier: string[] = [];
  private readonly removed = signal<ReadonlyMap<number, string>>(new Map());
  private readonly rows = computed(() => parseItems(this.pieces()).map((item, index) => ({ item, index }))
    .filter(({ item, index }) => this.removed().get(index) !== item.name));
  protected readonly items = computed(() => this.rows().map(({ item }) => item));
  protected readonly newestFirst = computed(() => this.rows().map(({ item, index }) => ({
    item, index,
    count: item.qty === null ? '' : `${plain(item.qty, 3)} ${t(item.unit ?? 'pcs')}`,
    prices: [item.buy === null ? '' : `${t('Buy ₹')}${plain(item.buy, 2)}`, item.sell === null ? '' : `${t('Sell ₹')}${plain(item.sell, 2)}`].filter(Boolean).join(' · '),
  })).reverse());
  private dictation?: Dictation;
  private prompt?: { done: Promise<void>; cancel: () => void };
  private screen?: Promise<{ release(): Promise<void> } | undefined>;

  protected async open() {
    this.pieces.set([]);
    this.removed.set(new Map());
    this.state.set('prompt');
    const beep = prepareBeep();
    this.prompt = sayAloud(t('Please speak your item entries now.'), lang());
    await this.prompt.done;
    if (this.state() === 'prompt') this.listen(beep);
  }

  protected resume() {
    this.listen(prepareBeep());
  }

  private listen(beep: () => void) {
    this.earlier = this.pieces();
    this.state.set('starting');
    this.keepScreenOn();
    this.dictation = dictate(lang(), {
      started: () => {
        beep();
        this.state.set('listening');
      },
      heard: (pieces) => {
        this.pieces.set([...this.earlier, ...pieces]);
        this.heard.emit(this.items());
      },
      failed: (reason: VoiceError['reason']) => {
        this.problem.set(PROBLEMS[reason]);
        this.state.set('stopped');
        this.letScreenSleep();
      },
    });
  }

  protected remove(index: number, name: string) {
    this.removed.update((all) => new Map(all).set(index, name));
    this.heard.emit(this.items());
  }

  protected async finish(save: boolean) {
    this.state.set('finishing');
    this.prompt?.cancel();
    await this.dictation?.stop();
    this.dictation = undefined;
    this.letScreenSleep();
    this.state.set('closed');
    if (save && !this.items().length) this.ui.say(t('Could not hear anything. Please try again.'), 'error');
    this.finished.emit(save && this.items().length > 0);
  }

  /** A phone that locks itself would end the recording. */
  private keepScreenOn() {
    this.screen ??= (navigator as any).wakeLock?.request('screen').catch(() => undefined);
  }

  private letScreenSleep() {
    void this.screen?.then((lock) => lock?.release());
    this.screen = undefined;
  }

  ngOnDestroy() {
    this.state.set('closed');
    this.prompt?.cancel();
    void this.dictation?.stop();
    this.letScreenSleep();
  }
}
