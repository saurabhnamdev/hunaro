import { Injectable, WritableSignal, signal } from '@angular/core';
import { ApiError } from './api';
import { t } from './i18n';
import { PlanEnded } from './shop-store';

export interface Question {
  title: string;
  text: string;
  yes: string;
  danger: boolean;
  answer: (value: boolean) => void;
}

/** Short messages and yes/no questions. */
@Injectable({ providedIn: 'root' })
export class Ui {
  readonly toast = signal<{ text: string; kind: 'ok' | 'error' } | null>(null);
  readonly question = signal<Question | null>(null);
  private timer?: ReturnType<typeof setTimeout>;

  say(text: string, kind: 'ok' | 'error' = 'ok') {
    clearTimeout(this.timer);
    this.toast.set({ text, kind });
    this.timer = setTimeout(() => this.toast.set(null), kind === 'ok' ? 2500 : 6000);
  }

  fail(error: unknown) {
    if (error instanceof PlanEnded) this.say(t('Your plan has ended. Renew it to save new work.'), 'error');
    else {
      if (!(error instanceof ApiError)) console.error(error);
      this.say(t(error instanceof Error ? error.message : 'Something went wrong. Please try again.'), 'error');
    }
  }

  /** Runs the work unless it is still running, so a double tap never saves twice. Shows any error. */
  async once(busy: WritableSignal<boolean>, work: () => Promise<unknown>) {
    if (busy()) return;
    busy.set(true);
    try {
      await work();
    } catch (error) {
      this.fail(error);
    } finally {
      busy.set(false);
    }
  }

  ask(title: string, text: string, yes: string, danger = false): Promise<boolean> {
    return new Promise((resolve) =>
      this.question.set({
        title, text, yes, danger,
        answer: (value) => {
          this.question.set(null);
          resolve(value);
        },
      }),
    );
  }
}

/** Shrinks a photo on the phone so uploads are small. */
export async function shrinkPhoto(file: Blob, size = 640): Promise<string> {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw new Error('This file is not a photo.');
  });
  const scale = Math.min(1, size / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff'; // transparent images would turn black in JPEG
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas.toDataURL('image/jpeg', 0.75);
}

/** A share message with the bill link. */
export function billLink(token: string) {
  return `${location.origin}/b/${token}`;
}
