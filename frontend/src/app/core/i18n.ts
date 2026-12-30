import { effect, signal } from '@angular/core';
import { CODES, HINDI } from './hindi';

export type Lang = 'hi' | 'en';
const KEY = 'shopapp-lang';

const initial = (): Lang => {
  const saved = localStorage.getItem(KEY);
  if (saved === 'hi' || saved === 'en') return saved;
  return navigator.language.startsWith('hi') ? 'hi' : 'en';
};

export const lang = signal<Lang>(initial());

export function setLang(value: Lang) {
  localStorage.setItem(KEY, value);
  lang.set(value);
  document.documentElement.lang = value;
}

/** Translate. The English text is the key; {0}, {1} are replaced by the arguments. */
export function t(text: string, ...args: (string | number)[]): string {
  const template = (lang() === 'hi' ? HINDI[text] : undefined) ?? CODES[text] ?? text;
  return args.length ? template.replace(/\{(\d)\}/g, (_, index) => String(args[+index])) : template;
}

/** Show the Hindi name when the app is in Hindi and one exists. */
export function nameOf(row: { name: string; name_hi?: string } | null | undefined): string {
  if (!row) return '';
  return lang() === 'hi' && row.name_hi ? row.name_hi : row.name;
}

/** The name in the other language, for showing below the main one. */
export function otherName(row: { name: string; name_hi?: string }): string {
  if (!row.name_hi || row.name_hi === row.name) return '';
  return lang() === 'hi' ? row.name : row.name_hi;
}

export function setupLanguage() {
  effect(() => (document.documentElement.lang = lang()));
}

export function dateText(iso: string, withTime = true): string {
  const options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' };
  if (withTime) Object.assign(options, { hour: 'numeric', minute: '2-digit' });
  else options.year = 'numeric';
  return new Intl.DateTimeFormat(lang() === 'hi' ? 'hi-IN-u-nu-latn' : 'en-IN', options).format(new Date(iso));
}
