import { prisma } from '@/lib/prisma';
import { formatDateRange } from '@/lib/dates';
import { toISODate } from '@/lib/kammi';

const DAY_MS = 86_400_000;
export const FIRST_REMINDER_DAYS = 3;
export const SECOND_REMINDER_DAYS = 14;
export const MAX_REMINDERS = 2;
/** How long the customer gets to pay after a reminder. */
export const REMINDER_TERM_DAYS = 7;
/**
 * Added to the second reminder only. This is the legal maximum for a consumer, and
 * a fee is allowed only 14 days after the due date and after the previous reminder;
 * the second reminder always meets both.
 */
export const REMINDER_FEE_CENTS = 500;

/** The fee on the next reminder of an invoice that has had `reminderCount` so far. */
export function nextReminderFeeCents(reminderCount: number): number {
  return reminderCount >= 1 ? REMINDER_FEE_CENTS : 0;
}

export type ReminderKind = 'order' | 'kammi';

export type OverdueInvoice = {
  kind: ReminderKind;
  id: string;
  invoiceNumber: string;
  name: string | null;
  email: string | null;
  description: string;
  totalCents: number;
  dueAt: Date;
  reminderCount: number;
  reminderSentAt: Date | null;
  /** Received so far, when only part of the invoice has been paid. */
  partialCents: number;
  /** Whether the next reminder can be sent now. */
  sendable: boolean;
};

/** True when the invoice is ready for its first or second reminder. */
export function isReminderDue(
  row: { dueAt: Date; reminderCount: number; reminderSentAt: Date | null },
  now: Date,
): boolean {
  if (row.reminderCount >= MAX_REMINDERS) return false;
  const [since, days] = row.reminderSentAt
    ? [row.reminderSentAt, SECOND_REMINDER_DAYS]
    : [row.dueAt, FIRST_REMINDER_DAYS];
  return now.getTime() >= since.getTime() + days * DAY_MS;
}

/**
 * Every emailed, unpaid invoice past its due date (events, joining fees and
 * Kammi bookings), oldest first. Nothing is stored: the list is what the
 * database says right now, so a paid or cancelled invoice drops off by itself.
 * A part-paid invoice is listed but never sendable, since the reminder would ask
 * for the full sum.
 */
export async function listOverdueInvoices(now = new Date()): Promise<OverdueInvoice[]> {
  const open = {
    invoiceNumber: { not: null },
    invoiceSentAt: { not: null },
    // Legacy Stripe invoices were paid to another account.
    stripeInvoiceId: null,
    totalCents: { gt: 0 },
    invoiceDueAt: { lte: new Date(now.getTime() - FIRST_REMINDER_DAYS * DAY_MS) },
  };
  const common = {
    id: true,
    invoiceNumber: true,
    name: true,
    email: true,
    totalCents: true,
    invoiceDueAt: true,
    reminderCount: true,
    reminderSentAt: true,
    holviPayments: { where: { status: 'PARTIAL' as const }, select: { amountCents: true } },
  };
  const [orders, bookings] = await Promise.all([
    prisma.order.findMany({
      where: { ...open, status: 'RECEIVED' },
      select: { ...common, lines: { select: { name: true } } },
    }),
    prisma.kammiBooking.findMany({
      where: { ...open, status: 'PENDING' },
      select: { ...common, billingEmail: true, startDate: true, endDate: true },
    }),
  ]);

  const toRow = (
    kind: ReminderKind,
    row: Omit<(typeof orders)[number], 'lines'>,
    email: string | null,
    description: string,
  ): OverdueInvoice => {
    const partialCents = row.holviPayments.reduce((sum, p) => sum + p.amountCents, 0);
    const base = {
      dueAt: row.invoiceDueAt!,
      reminderCount: row.reminderCount,
      reminderSentAt: row.reminderSentAt,
    };
    return {
      ...base,
      kind,
      id: row.id,
      invoiceNumber: row.invoiceNumber!,
      name: row.name,
      email,
      description,
      totalCents: row.totalCents,
      partialCents,
      sendable: Boolean(email) && partialCents === 0 && isReminderDue(base, now),
    };
  };

  return [
    ...orders.map((o) => toRow('order', o, o.email, o.lines.map((l) => l.name).join(', '))),
    ...bookings.map((b) =>
      toRow(
        'kammi',
        b,
        b.billingEmail ?? b.email,
        `Kammi ${formatDateRange(toISODate(b.startDate), toISODate(b.endDate))}`,
      ),
    ),
  ].sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
}

/**
 * Reserve the next reminder before emailing, so two admins (or a double click)
 * can never send the same one twice. False when the invoice has moved on.
 */
export async function claimReminder(row: OverdueInvoice, now: Date): Promise<boolean> {
  const data = { reminderCount: row.reminderCount + 1, reminderSentAt: now };
  const where = { id: row.id, reminderCount: row.reminderCount };
  const { count } =
    row.kind === 'order'
      ? await prisma.order.updateMany({ where: { ...where, status: 'RECEIVED' }, data })
      : await prisma.kammiBooking.updateMany({ where: { ...where, status: 'PENDING' }, data });
  return count === 1;
}

/** Undo a claim whose email never went out. */
export async function releaseReminder(row: OverdueInvoice): Promise<void> {
  const data = { reminderCount: row.reminderCount, reminderSentAt: row.reminderSentAt };
  const where = { id: row.id, reminderCount: row.reminderCount + 1 };
  if (row.kind === 'order') await prisma.order.updateMany({ where, data });
  else await prisma.kammiBooking.updateMany({ where, data });
}
