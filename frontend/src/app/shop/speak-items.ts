import { Component, OnDestroy, computed, inject, output, signal } from '@angular/core';
import { Api } from '../core/api';
import { plain } from '../core/format';
import { lang, t } from '../core/i18n';
import { Names } from '../core/names';
import { ShopStore } from '../core/shop-store';
import { Ui } from '../core/ui';
import { Dictation, SpokenItem, VoiceError, dictate, joinRepeats, parseItems, pickBest, prepareBeep, sayAloud, voiceSupported } from '../core/voice';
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
          <p class="mt-1 min-h-6 truncate text-white/80" dir="rtl"><bdi>{{ pieces().at(-1) || t('Example: Sugar 10 kilo, buy 40, sell 50') }}</bdi></p>
        </div>
        <ul class="mx-auto min-h-0 w-full max-w-3xl flex-1 space-y-2 overflow-y-auto p-4">
          @for (row of newestFirst(); track row.indexes[0]) {
            <li class="card py-1 pr-1 pl-4" [class.bg-warn-soft]="row.doubt" [class.border-accent]="row.doubt">
              <div class="flex items-center gap-2">
              <span class="min-w-0 flex-1"><span class="block truncate text-lg font-bold">{{ row.item.name }}</span>
                <span class="text-sm text-muted">{{ row.prices }}</span></span>
              <span class="text-lg font-extrabold text-brand">{{ row.count }}</span>
              <button type="button" class="icon-btn text-muted" (click)="remove(row.indexes, row.item.name)" [attr.aria-label]="t('Remove') + ' ' + row.item.name"><app-icon name="close" [size]="20" /></button>
              </div>
              @if (row.suggestion; as name) {
                <button type="button" class="chip mb-2 border-accent" (click)="rename(row.item.name, name)"><app-icon name="edit" [size]="16" />{{ t('Did you mean {0}?', name) }}</button>
              } @else if (row.doubt) {<p class="pb-2 text-sm font-semibold"><app-icon name="warning" [size]="16" class="mr-1 align-text-bottom" />{{ row.doubt }}</p>}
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
  /** The recording is over. Without `save`, the items are shown for editing. */
  readonly finished = output<{ items: SpokenItem[]; save: boolean }>();

  protected readonly supported = voiceSupported();
  protected readonly state = signal<'closed' | 'prompt' | 'starting' | 'listening' | 'stopped' | 'finishing'>('closed');
  protected readonly problem = signal('');
  protected readonly pieces = signal<string[]>([]);
  private earlier: string[] = [];
  private readonly removed = signal<ReadonlyMap<number, string>>(new Map());
  private readonly renamed = signal<ReadonlyMap<string, string>>(new Map());
  private readonly ready = signal<{ name: string; name_hi: string }[]>([]);
  /** Words of the shop's own items and the ready list, to check what the phone heard. */
  private readonly names = computed(() => new Names([...this.store.products(), ...this.ready()].flatMap((p) => [p.name, p.name_hi])));
  private readonly parsed = computed(() => parseItems(this.pieces(), this.names()));
  private readonly rows = computed(() => joinRepeats(this.parsed().map((item, index) => ({ item, indexes: [index] }))
    .filter(({ item, indexes }) => this.removed().get(indexes[0]) !== item.name)
    .map(({ item, indexes }) => {
      const name = this.names().fix(item.name);
      return { item: { ...item, name: this.renamed().get(name) ?? name }, indexes };
    })));
  protected readonly items = computed(() => this.rows().map(({ item }) => item));
  protected readonly newestFirst = computed(() => this.rows().map(({ item, indexes }) => ({
    item, indexes,
    count: item.qty === null ? '' : `${plain(item.qty, 3)} ${t(item.unit ?? 'pcs')}`,
    prices: `${t('Buy ₹')}${this.each(item.buy, item)} · ${t('Sell ₹')}${this.each(item.sell, item)}`,
    suggestion: this.names().suggest(item.name),
    doubt: this.doubt(item),
  })).reverse());
  private store = inject(ShopStore);
  private api = inject(Api);
  private dictation?: Dictation;
  private prompt?: { done: Promise<void>; cancel: () => void };
  private screen?: Promise<{ release(): Promise<void> } | undefined>;

  constructor() {
    if (this.supported) void this.loadReady();
  }

  private async loadReady() {
    try {
      let list = await this.store.db.getMeta<{ products: { name: string; name_hi: string }[] }>('catalog');
      if (!list) {
        list = await this.api.get<{ products: { name: string; name_hi: string }[] }>('shop/catalog');
        await this.store.db.setMeta('catalog', list);
      }
      this.ready.set(list.products);
    } catch {
      // Without the ready list, names are checked against the shop's own items only.
    }
  }

  /** Prices are for one unit, so the unit is always shown: "50 / kg". */
  private each(price: number | null, item: SpokenItem): string {
    return price === null ? ' —' : `${plain(price, 2)} / ${t(item.unit ?? 'pcs')}`;
  }

  /** Why the shopkeeper should look at this entry, or nothing. */
  private doubt(item: SpokenItem): string {
    if (this.names().suggest(item.name)) return t('Check this entry.');
    if (item.buy !== null && item.sell !== null && item.sell < item.buy) return t('The selling price is less than the purchase price.');
    return item.guessed ? t('Check this entry.') : '';
  }

  protected rename(from: string, to: string) {
    this.renamed.update((all) => new Map(all).set(from, to));
  }

  protected async open() {
    this.pieces.set([]);
    this.removed.set(new Map());
    this.renamed.set(new Map());
    this.state.set('prompt');
    const beep = prepareBeep();
    this.prompt = sayAloud(`${t('Please speak your item entries now.')} ${t('For example: Sugar 10 kilo, buy 40, sell 50.')} ${t('Say the price for 1 kilo or 1 piece.')}`, lang());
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
      heard: (pieces) => this.pieces.set([...this.earlier, ...pieces]),
      failed: (reason: VoiceError['reason']) => {
        this.problem.set(PROBLEMS[reason]);
        this.state.set('stopped');
        this.letScreenSleep();
      },
    }, (choices, before) => pickBest(choices, [...this.earlier, ...before], this.names()));
  }

  protected remove(indexes: number[], name: string) {
    // By the words as heard, before names are corrected.
    const items = this.parsed();
    this.removed.update((all) => new Map([...all, ...indexes.map((index): [number, string] => [index, items[index]?.name ?? name])]));
  }

  protected async finish(save: boolean) {
    this.state.set('finishing');
    this.prompt?.cancel();
    await this.dictation?.stop();
    this.dictation = undefined;
    this.letScreenSleep();
    this.state.set('closed');
    if (save && !this.items().length) this.ui.say(t('Could not hear anything. Please try again.'), 'error');
    this.finished.emit({ items: this.items(), save: save && this.items().length > 0 });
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
