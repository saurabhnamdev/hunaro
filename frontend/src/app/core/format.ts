/** Converts between typed text, API decimals and the integers used inside the app. */

const DEVANAGARI_ZERO = 0x0966;

export function asciiDigits(text: string): string {
  return text.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - DEVANAGARI_ZERO));
}

/** "12.5" with 2 places gives 1250. Returns null for empty or invalid text. */
export function toInt(text: string | number | null | undefined, places: number): number | null {
  const clean = asciiDigits(String(text ?? ''))
    .replace(/[,\s₹]/g, '')
    .trim();
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(clean)) return null;
  const [whole, fraction = ''] = clean.replace('-', '').split('.');
  const digits = fraction.padEnd(places + 1, '0');
  const value = Number(whole || '0') * 10 ** places + Number(digits.slice(0, places)) + (digits[places] >= '5' ? 1 : 0);
  return clean.startsWith('-') ? -value : value;
}

export const toPaise = (text: string | number | null | undefined) => toInt(text, 2);
export const toMilli = (text: string | number | null | undefined) => toInt(text, 3);

function toDecimal(value: number, places: number): string {
  const text = String(Math.abs(value)).padStart(places + 1, '0');
  return `${value < 0 ? '-' : ''}${text.slice(0, -places)}.${text.slice(-places)}`;
}

/** For the API: 1250 paise gives "12.50". */
export const paiseText = (value: number) => toDecimal(value, 2);
export const milliText = (value: number) => toDecimal(value, 3);

/** For input boxes: no needless zeros. */
export function plain(value: number | null, places: number): string {
  if (value === null) return '';
  return toDecimal(value, places).replace(/\.?0+$/, '');
}

const rupee = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rupeeWhole = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

/** ₹1,23,456 or ₹45.50 */
export function money(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '—';
  const sign = paise < 0 ? '−' : '';
  const value = Math.abs(paise) / 100;
  return `${sign}₹${paise % 100 === 0 ? rupeeWhole.format(value) : rupee.format(value)}`;
}

export function qtyText(milli: number): string {
  return plain(milli, 3) || '0';
}

/** YYYY-MM-DD in India time. */
export function indiaDay(date: Date = new Date()): string {
  return new Date(date.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

export function addDays(day: string, count: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

/** April to March in India: 15 May 2026 gives "2627". */
export function financialYear(date: Date): string {
  const [year, month] = indiaDay(date).split('-').map(Number);
  const start = month >= 4 ? year : year - 1;
  return `${String(start % 100).padStart(2, '0')}${String((start + 1) % 100).padStart(2, '0')}`;
}

/** Ten-digit Indian mobile number, or null. */
export function cleanPhone(text: string): string | null {
  let digits = asciiDigits(text).replace(/[\s\-()+]/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

/** UUID v4. crypto.randomUUID is missing on non-HTTPS pages, for example a phone testing over Wi-Fi. */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** 128 random bits for a bill link. */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
