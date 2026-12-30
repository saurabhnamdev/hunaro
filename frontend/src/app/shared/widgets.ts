import { Component, ElementRef, OnDestroy, afterNextRender, computed, effect, inject, input, model, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { t, lang } from '../core/i18n';
import { Listening, VoiceError, listen, voiceSupported } from '../core/voice';
import { Ui } from '../core/ui';

const ICONS: Record<string, string> = {
  home: 'M3 11l9-8 9 8M5 9.5V21h5v-6h4v6h5V9.5',
  bill: 'M6 2h12v20l-3-2-3 2-3-2-3 2zM9 7h6M9 11h6M9 15h4',
  box: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  menu: 'M4 6h16M4 12h16M4 18h16',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l5 5',
  mic: 'M12 3a3 3 0 00-3 3v5a3 3 0 006 0V6a3 3 0 00-3-3zM5 11a7 7 0 0014 0M12 18v3',
  scan: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M7 12h10',
  camera: 'M4 7h3l2-3h6l2 3h3v13H4zM12 10a3.5 3.5 0 100 7 3.5 3.5 0 000-7z',
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  close: 'M6 6l12 12M18 6L6 18',
  check: 'M5 13l5 5L20 7',
  edit: 'M4 20l1-5L16 4l4 4L9 19z',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14',
  people: 'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21c0-4 3-7 7-7s7 3 7 7M17 11a3.5 3.5 0 000-7M22 21c0-3.500-1.500-6-4-6.800',
  cloud: 'M7 18a5 5 0 01-.5-9.950A6 6 0 0118 9.500 4.300 4.300 0 0117.500 18z',
  shop: 'M4 10v11h16V10M2 9l2-6h16l2 6a3.300 3.300 0 01-6.700 0 3.300 3.300 0 01-6.600 0A3.300 3.300 0 012 9z',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  star: 'M12 3l2.800 5.900 6.400.800-4.700 4.500 1.200 6.400L12 17.500l-5.700 3.100 1.200-6.400L2.800 9.700l6.400-.8z',
  print: 'M7 9V3h10v6M7 17H4V9h16v8h-3M7 14h10v7H7z',
  download: 'M12 3v12M7 11l5 5 5-5M4 21h16',
  message: 'M4 4h16v12H9l-5 5z',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M6 14v6',
  logout: 'M10 4H4v16h6M15 8l4 4-4 4M19 12H9',
  warning: 'M12 3l10 18H2zM12 10v5M12 18h.01',
  history: 'M4 12a8 8 0 108-8 8 8 0 00-7 4M4 3v5h5M12 8v4l3 2',
  tag: 'M3 3h9l9 9-9 9-9-9zM7.500 7.500h.01',
  refresh: 'M20 11a8 8 0 00-14-4L4 9M4 4v5h5M4 13a8 8 0 0014 4l2-2M20 20v-5h-5',
};

@Component({
  selector: 'app-icon',
  host: { class: 'inline-flex shrink-0', 'aria-hidden': 'true' },
  template: `<svg viewBox="0 0 24 24" [attr.width]="size()" [attr.height]="size()" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path [attr.d]="path()" /></svg>`,
})
export class Icon {
  readonly name = input.required<string>();
  readonly size = input(24);
  protected readonly path = computed(() => ICONS[this.name()] ?? '');
}

/** Panel that slides up from the bottom on phones and sits in the middle on computers. */
@Component({
  selector: 'app-sheet',
  imports: [Icon],
  template: `
    <dialog #box class="sheet" (cancel)="$event.preventDefault(); closed.emit()" (click)="outside($event)" [attr.aria-label]="title()">
      <div class="flex max-h-[92dvh] flex-col sm:max-h-[86dvh]">
        <header class="flex items-center gap-2 border-b border-line px-4 py-2">
          <h2 class="flex-1 text-lg font-bold">{{ title() }}</h2>
          <button type="button" class="icon-btn -mr-2" (click)="closed.emit()" [attr.aria-label]="t('Close')"><app-icon name="close" /></button>
        </header>
        <div class="min-h-0 flex-1 overflow-y-auto p-4"><ng-content /></div>
      </div>
    </dialog>
  `,
})
export class Sheet {
  protected readonly t = t;
  readonly title = input.required<string>();
  readonly closed = output<void>();
  private box = viewChild.required<ElementRef<HTMLDialogElement>>('box');
  constructor() {
    afterNextRender(() => this.box().nativeElement.showModal());
  }
  protected outside(event: MouseEvent) {
    if (event.target === this.box().nativeElement) this.closed.emit();
  }
}

/** Microphone button. Shows what it hears, then emits the sentence. */
@Component({
  selector: 'app-mic',
  host: { '[class]': "big() ? 'block' : 'contents'" },
  imports: [Icon],
  template: `
    @if (supported) {
      <button type="button" [class]="big() ? 'btn btn-primary w-full' : 'icon-btn text-brand'" (click)="start()" [attr.aria-label]="t('Speak')">
        <app-icon name="mic" />@if (big()) {<span>{{ t('Speak') }}</span>}
      </button>
    }
    @if (active()) {
      <div class="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-ink/90 p-6 text-center text-white" role="status">
        <div class="mic-pulse flex h-28 w-28 items-center justify-center rounded-full bg-accent text-ink"><app-icon name="mic" [size]="52" /></div>
        <p class="min-h-16 text-2xl font-bold">{{ heard() || t('Speak now…') }}</p>
        @if (hint()) {<p class="text-white/80">{{ hint() }}</p>}
        <button type="button" class="btn bg-white text-ink" (click)="active()?.stop()">{{ t('Done') }}</button>
      </div>
    }
  `,
})
export class Mic implements OnDestroy {
  protected readonly t = t;
  private ui = inject(Ui);
  readonly big = input(false);
  readonly hint = input('');
  readonly said = output<string>();
  protected readonly supported = voiceSupported();
  protected readonly active = signal<Listening | null>(null);
  protected readonly heard = signal('');

  protected async start() {
    this.heard.set('');
    try {
      const listening = listen(lang(), (text) => this.heard.set(text));
      this.active.set(listening);
      const text = await listening.result;
      this.active.set(null);
      this.said.emit(text);
    } catch (error) {
      this.active.set(null);
      const reason = error instanceof VoiceError ? error.reason : 'nothing';
      const messages = {
        blocked: 'Allow the microphone for this app, then try again.',
        network: 'Speaking needs internet. You can type instead.',
        nothing: 'Could not hear anything. Please try again.',
      };
      this.ui.say(t(messages[reason]), 'error');
    }
  }
  ngOnDestroy() {
    this.active()?.stop();
  }
}

/** Camera barcode scanner. Uses the phone's own detector, or ZXing where there is none. */
@Component({
  selector: 'app-scanner',
  imports: [Icon, FormsModule],
  template: `
    <div class="fixed inset-0 z-50 flex flex-col bg-black text-white" role="dialog" [attr.aria-label]="t('Scan barcode')">
      <header class="flex items-center px-4 py-2">
        <h2 class="flex-1 text-lg font-bold">{{ t('Scan barcode') }}</h2>
        <button type="button" class="icon-btn -mr-2 text-white" (click)="closed.emit()" [attr.aria-label]="t('Close')"><app-icon name="close" /></button>
      </header>
      <div class="relative min-h-0 flex-1">
        <video #video class="h-full w-full object-cover" playsinline muted></video>
        @if (!error()) {<div class="absolute inset-x-8 top-1/2 h-36 -translate-y-1/2 rounded-2xl border-4 border-accent"></div>}
        @else {<p class="absolute inset-x-6 top-1/3 text-center text-lg">{{ error() }}</p>}
      </div>
      <form class="flex gap-2 p-4" (ngSubmit)="typed()">
        <input class="field flex-1 text-ink" name="code" inputmode="numeric" [(ngModel)]="code" [placeholder]="t('Or type the number')" [attr.aria-label]="t('Barcode number')" />
        <button class="btn btn-primary">{{ t('OK') }}</button>
      </form>
    </div>
  `,
})
export class Scanner implements OnDestroy {
  protected readonly t = t;
  readonly scanned = output<string>();
  readonly closed = output<void>();
  protected readonly error = signal('');
  protected readonly code = signal('');
  private video = viewChild.required<ElementRef<HTMLVideoElement>>('video');
  private stream?: MediaStream;
  private stopZxing?: () => void;
  private done = false;

  constructor() {
    afterNextRender(() => void this.start());
  }

  private async start() {
    try {
      if (!navigator.mediaDevices) throw new Error('no camera');
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } });
      if (this.done) return stream.getTracks().forEach((track) => track.stop());
      this.stream = stream;
      const video = this.video().nativeElement;
      video.srcObject = stream;
      await video.play();
      const Detector = (window as any).BarcodeDetector;
      const formats: string[] = Detector ? await Detector.getSupportedFormats() : [];
      if (formats.includes('ean_13')) await this.native(new Detector({ formats }), video);
      else {
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        const controls = await new BrowserMultiFormatReader().decodeFromVideoElement(video, (result) => {
          if (result) this.found(result.getText());
        });
        this.stopZxing = () => controls.stop();
        if (this.done) controls.stop();
      }
    } catch {
      this.error.set(t('The camera could not open. Allow the camera, or type the number below.'));
    }
  }

  private async native(detector: any, video: HTMLVideoElement) {
    while (!this.done) {
      const codes = await detector.detect(video).catch(() => []);
      if (codes.length) return this.found(codes[0].rawValue);
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
  }

  protected typed() {
    if (this.code().trim()) this.found(this.code().trim());
  }

  private found(code: string) {
    if (this.done) return;
    this.done = true;
    navigator.vibrate?.(80);
    this.scanned.emit(code.slice(0, 40));
  }

  ngOnDestroy() {
    this.done = true;
    this.stopZxing?.();
    this.stream?.getTracks().forEach((track) => track.stop());
  }
}

@Component({
  selector: 'app-qr',
  template: `<img [src]="src()" [attr.alt]="label()" class="mx-auto w-48 rounded-lg bg-white" />`,
})
export class Qr {
  readonly data = input.required<string>();
  readonly label = input('');
  protected readonly src = signal('data:,');
  constructor() {
    effect(() => {
      const data = this.data();
      void import('qrcode').then(({ default: QRCode }) => QRCode.toDataURL(data, { width: 400, margin: 1 })).then((url) => this.src.set(url));
    });
  }
}

/** Search box with microphone and scanner buttons. */
@Component({
  selector: 'app-search',
  imports: [FormsModule, Icon, Mic, Scanner],
  template: `
    <div class="flex items-center rounded-xl border-2 border-line bg-white focus-within:border-brand">
      <app-icon name="search" class="ml-3 text-muted" />
      <input class="min-h-12 min-w-0 flex-1 bg-transparent px-2 text-base outline-none" type="search" enterkeyhint="search" autocomplete="off"
        [(ngModel)]="text" [placeholder]="placeholder()" [attr.aria-label]="placeholder()" (keydown.enter)="$event.preventDefault(); enter.emit(text())" />
      @if (voice()) {<app-mic (said)="text.set($event); spoken.emit($event)" />}
      @if (scan()) {<button type="button" class="icon-btn text-brand" (click)="scanning.set(true)" [attr.aria-label]="t('Scan barcode')"><app-icon name="scan" /></button>}
    </div>
    @if (scanning()) {<app-scanner (closed)="scanning.set(false)" (scanned)="scanning.set(false); scanned.emit($event)" />}
  `,
})
export class SearchBox {
  protected readonly t = t;
  readonly text = model('');
  readonly placeholder = input('');
  readonly voice = input(true);
  readonly scan = input(false);
  readonly enter = output<string>();
  readonly spoken = output<string>();
  readonly scanned = output<string>();
  protected readonly scanning = signal(false);
}

/** Bars for daily totals. The same numbers are listed as text for screen readers. */
@Component({
  selector: 'app-bars',
  template: `
    <div class="flex h-36 items-end gap-0.5" role="img" [attr.aria-label]="summary()">
      @for (bar of bars(); track bar.label) {
        <div class="flex h-full flex-1 flex-col justify-end" [title]="bar.label + ': ' + bar.text">
          <div class="min-h-0.5 rounded-t bg-brand" [style.height.%]="bar.height"></div>
        </div>
      }
    </div>
    <div class="mt-1 flex justify-between text-xs text-muted"><span>{{ bars()[0]?.label }}</span><span>{{ bars().at(-1)?.label }}</span></div>
  `,
})
export class Bars {
  readonly data = input.required<{ label: string; value: number; text: string }[]>();
  protected readonly bars = computed(() => {
    const top = Math.max(1, ...this.data().map((d) => d.value));
    return this.data().map((d) => ({ ...d, height: (d.value / top) * 100 }));
  });
  protected readonly summary = computed(() => this.data().filter((d) => d.value).map((d) => `${d.label}: ${d.text}`).join(', '));
}
