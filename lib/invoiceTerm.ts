import { prisma } from '@/lib/prisma';

export type InvoiceTerm = { daysUntilDue?: number; dueDate?: Date };

/** The fallback payment term (days) when nothing else is configured. */
const DEFAULT_TERM_DAYS = 14;

function tomorrow(from: Date): Date {
  const next = new Date(from);
  next.setDate(next.getDate() + 1);
  return next;
}

/**
 * Resolve the payment term for one item. A fixed `invoiceDueDate` wins over a
 * per-item `invoiceTermDays`, which wins over the global `settings.termDays`;
 * the hard fallback is 14 days. A due date already in the past is clamped to
 * tomorrow so a late registration still gets a usable invoice.
 */
export function resolveInvoiceTerm(
  item: { invoiceTermDays: number | null; invoiceDueDate: Date | null },
  settings: { termDays: number } | null,
  now: Date = new Date(),
): InvoiceTerm {
  if (item.invoiceDueDate) {
    const dueDate =
      item.invoiceDueDate.getTime() <= now.getTime() ? tomorrow(now) : item.invoiceDueDate;
    return { dueDate };
  }
  if (item.invoiceTermDays != null) return { daysUntilDue: item.invoiceTermDays };
  if (settings) return { daysUntilDue: settings.termDays };
  return { daysUntilDue: DEFAULT_TERM_DAYS };
}

/** "PITVA-2026-0001": prefix, issue year and a zero-padded sequence. */
export function formatInvoiceNumber(refPrefix: string, sequence: number, year: number): string {
  return `${refPrefix}-${year}-${String(sequence).padStart(4, '0')}`;
}

/**
 * Allocate the next invoice number from the database sequence. The sequence is
 * gap-tolerant but never repeats, so two invoices cannot share a number.
 */
export async function nextInvoiceNumber(refPrefix: string): Promise<string> {
  const rows = await prisma.$queryRaw<{ nextval: bigint }[]>`SELECT nextval('"InvoiceNumber_seq"')`;
  const sequence = Number(rows[0]?.nextval ?? 1);
  return formatInvoiceNumber(refPrefix, sequence, new Date().getFullYear());
}
