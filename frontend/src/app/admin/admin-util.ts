import { toPaise, money } from '../core/format';

/** Format an API amount such as "1999.00". */
export const rupees = (value: string | number | null | undefined) => money(toPaise(value));

export const day = (value: string | null | undefined) =>
  value ? new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(value.length === 10 ? `${value}T12:00:00+05:30` : value)) : '—';

export const STATUS: Record<string, { text: string; tag: string }> = {
  active: { text: 'Active plan', tag: 'tag-ok' },
  grace: { text: 'Grace days', tag: 'tag-warn' },
  expired: { text: 'Plan ended', tag: 'tag-bad' },
  none: { text: 'No plan', tag: 'tag-bad' },
};
