import { formatDate } from '@/lib/dates';

const DAY_MS = 86_400_000;

/**
 * Late-payment interest for consumers (korkolaki 4 §: reference rate + 7 points),
 * published by the Bank of Finland for each half-year around 20.6. and 20.12.
 * ponytail: add a row twice a year; without one the invoice still refers to
 * korkolaki but names no percentage, and /admin/reminders says so.
 */
const RATES: Record<string, number> = {
  '2026-2': 9.5,
  '2027-1': 10,
};

/** Invoices sent before this carried no interest term, so theirs starts from the reminder. */
const TERM_ON_INVOICES_SINCE = new Date('2026-12-23T00:00:00Z');

export function lateInterestPercent(at: Date): number | null {
  return RATES[`${at.getUTCFullYear()}-${at.getUTCMonth() < 6 ? 1 : 2}`] ?? null;
}

/**
 * The day interest starts. We set the due date ourselves, so it may not bind the
 * customer in advance; korkolaki 6 § then starts interest 30 days after the
 * invoice was sent. Never before the due date.
 */
function lateInterestFrom(issuedAt: Date, dueDate: Date): Date {
  return new Date(Math.max(dueDate.getTime(), issuedAt.getTime() + 30 * DAY_MS));
}

function termText(from: Date, at: Date): string {
  const percent = lateInterestPercent(at);
  const rate = percent === null ? '' : `${String(percent).replace('.', ',')} % vuodessa `;
  return `${rate}${formatDate(from)} alkaen (korkolaki)`;
}

/** The term printed on an invoice, or null for one sent before the term existed. */
export function invoiceInterestTerm(issuedAt: Date, dueDate: Date): string | null {
  if (issuedAt < TERM_ON_INVOICES_SINCE) return null;
  return termText(lateInterestFrom(issuedAt, dueDate), issuedAt);
}

/** The term printed on a reminder sent at `now`, with the rate in force then. */
export function reminderInterestTerm(issuedAt: Date, dueDate: Date, now: Date): string {
  const from = lateInterestFrom(issuedAt, dueDate);
  return termText(issuedAt < TERM_ON_INVOICES_SINCE && from < now ? now : from, now);
}
