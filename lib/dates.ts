import { format } from 'date-fns';

/**
 * The one display format for dates: dd.mm.yyyy (with time dd.mm.yyyy HH:mm).
 * Use these everywhere a date is shown — UI, emails, PDFs, audit summaries —
 * never d.M.yyyy, toLocaleDateString or a raw ISO date.
 */

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Date or 'YYYY-MM-DD' → 'dd.mm.yyyy'. An ISO date string is taken as-is, no timezone shift. */
export function formatDate(value: Date | string): string {
  if (typeof value === 'string') {
    const m = ISO_DATE_RE.exec(value);
    if (m) return `${m[3]}.${m[2]}.${m[1]}`;
    value = new Date(value);
  }
  return format(value, 'dd.MM.yyyy');
}

/** 'dd.mm.yyyy HH:mm'. */
export function formatDateTime(value: Date | string): string {
  return format(typeof value === 'string' ? new Date(value) : value, 'dd.MM.yyyy HH:mm');
}

/** 'dd.mm.yyyy – dd.mm.yyyy'. */
export function formatDateRange(start: Date | string, end: Date | string): string {
  return `${formatDate(start)} – ${formatDate(end)}`;
}

/**
 * Rewrites every 'YYYY-MM-DD' inside free text as dd.mm.yyyy. For stored text
 * written before the format rule (append-only audit summaries keep it as-is).
 */
export function formatDatesInText(text: string): string {
  return text.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, '$3.$2.$1');
}
