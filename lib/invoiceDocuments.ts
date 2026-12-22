import { prisma } from '@/lib/prisma';
import { renderInvoicePdf, type InvoicePdfData } from '@/lib/invoicePdf';
import { resolveInvoiceTerm } from '@/lib/invoiceTerm';
import { formatReference, referenceForInvoice } from '@/lib/reference';
import { toISODate } from '@/lib/kammi';
import { formatDateRange } from '@/lib/dates';
import { invoiceInterestTerm, reminderInterestTerm } from '@/lib/lateInterest';
import { REMINDER_TERM_DAYS } from '@/lib/paymentReminders';

/**
 * Builds the invoice PDF for an event order or a Kammi booking from what is
 * stored, so the emailed attachment, the customer's download link and the admin
 * view are the same document. The invoice is dated by `invoiceSentAt` once it
 * has gone out, otherwise by `now` (the moment it is being sent).
 * With `reminder` it is a payment reminder dated `now`: same reference, a new last
 * payment day and possibly a reminder fee (`feeCents`).
 */

type InvoiceSettingsRow = NonNullable<
  Awaited<ReturnType<typeof prisma.invoiceSettings.findUnique>>
>;

export type BuiltInvoice = {
  pdf: Uint8Array;
  invoiceNumber: string;
  dueDate: Date;
  payment: NonNullable<InvoicePdfData['payment']>;
};

function sellerFrom(settings: InvoiceSettingsRow | null): InvoicePdfData['seller'] {
  return {
    legalName: settings?.legalName ?? '',
    businessId: settings?.businessId ?? '',
    vatStatus: settings?.vatStatus ?? '',
    address: settings?.address ?? '',
    postal: settings?.postal ?? '',
    email: settings?.email ?? '',
    phone: settings?.phone ?? '',
    website: settings?.website ?? '',
    vatNote: settings?.vatNote ?? '',
    footer: settings?.footer ?? '',
  };
}

function fallbackDueDate(settings: InvoiceSettingsRow | null, now: Date): Date {
  const term = resolveInvoiceTerm(
    { invoiceTermDays: null, invoiceDueDate: null },
    settings ? { termDays: settings.termDays } : null,
    now,
  );
  return new Date(now.getTime() + (term.daysUntilDue ?? 14) * 86_400_000);
}

async function build(args: {
  settings: InvoiceSettingsRow | null;
  invoiceNumber: string;
  referenceBase: string;
  issuedAt: Date;
  dueDate: Date;
  billTo: InvoicePdfData['billTo'];
  lines: InvoicePdfData['lines'];
  totalCents: number;
  /** Set when this is a payment reminder sent at this moment. */
  remindedAt?: Date;
  /** Reminder fee added as its own row and to the sum. */
  feeCents?: number;
}): Promise<BuiltInvoice> {
  const seller = sellerFrom(args.settings);
  const feeCents = args.feeCents ?? 0;
  const totalCents = args.totalCents + feeCents;
  const lines = feeCents
    ? [
        ...args.lines,
        { name: 'Muistutusmaksu', quantity: 1, unitCents: feeCents, totalCents: feeCents },
      ]
    : args.lines;
  const payment = {
    accountHolder: args.settings?.accountHolder?.trim() || seller.legalName,
    iban: args.settings?.iban ?? '',
    bic: args.settings?.bic ?? '',
    reference: formatReference(referenceForInvoice(args.referenceBase)),
    amountCents: totalCents,
    dueDate: args.remindedAt
      ? new Date(args.remindedAt.getTime() + REMINDER_TERM_DAYS * 86_400_000)
      : args.dueDate,
    lateInterest: args.remindedAt
      ? reminderInterestTerm(args.issuedAt, args.dueDate, args.remindedAt)
      : invoiceInterestTerm(args.issuedAt, args.dueDate),
  };
  const pdf = await renderInvoicePdf({
    seller,
    invoiceNumber: args.invoiceNumber,
    issuedAt: args.remindedAt ?? args.issuedAt,
    reminder: Boolean(args.remindedAt),
    dueDate: args.dueDate,
    billTo: args.billTo,
    lines,
    totalCents,
    payment,
  });
  return { pdf, invoiceNumber: args.invoiceNumber, dueDate: args.dueDate, payment };
}

const getSettings = () => prisma.invoiceSettings.findUnique({ where: { id: 'singleton' } });

/** Invoice for an event order. `where` narrows the lookup (e.g. by access token). */
export async function buildOrderInvoice(
  where: { id: string } | { invoiceAccessToken: string },
  now = new Date(),
  options: { reminder?: boolean; feeCents?: number } = {},
) {
  const order = await prisma.order.findFirst({
    where:
      'id' in where
        ? { id: where.id }
        : {
            invoiceAccessToken: where.invoiceAccessToken,
            invoiceAccessTokenExpiresAt: { gt: now },
            status: { in: ['RECEIVED', 'PAID', 'COMPLETED'] },
          },
    select: {
      id: true,
      email: true,
      name: true,
      totalCents: true,
      invoiceNumber: true,
      invoiceDueAt: true,
      invoiceSentAt: true,
      lines: {
        select: {
          name: true,
          quantity: true,
          priceCents: true,
          participants: {
            select: { name: true, priceCents: true, cancelledAt: true },
            orderBy: { createdAt: 'asc' },
          },
        },
      },
    },
  });
  if (!order) return null;
  const settings = await getSettings();

  const lines = order.lines.flatMap((line) => {
    const active = line.participants.filter((participant) => !participant.cancelledAt);
    if (active.length > 0) {
      return active.map((participant) => ({
        name: `${line.name} — ${participant.name}`,
        quantity: 1,
        unitCents: participant.priceCents,
        totalCents: participant.priceCents,
      }));
    }
    if (line.participants.length > 0) return [];
    return [
      {
        name: line.name,
        quantity: line.quantity,
        unitCents: line.priceCents,
        totalCents: line.priceCents * line.quantity,
      },
    ];
  });

  const invoice = await build({
    settings,
    invoiceNumber: order.invoiceNumber ?? `#${order.id.slice(-8).toUpperCase()}`,
    referenceBase: order.invoiceNumber?.trim() || order.id,
    issuedAt: order.invoiceSentAt ?? now,
    dueDate: order.invoiceDueAt ?? fallbackDueDate(settings, now),
    billTo: { name: order.name, email: order.email },
    lines,
    totalCents: order.totalCents,
    remindedAt: options.reminder ? now : undefined,
    feeCents: options.feeCents,
  });
  return { ...invoice, order, settings };
}

/** Invoice for a Kammi booking, addressed to the billing email when one was given. */
export async function buildKammiInvoice(
  bookingId: string,
  now = new Date(),
  options: { reminder?: boolean; feeCents?: number } = {},
) {
  const booking = await prisma.kammiBooking.findUnique({
    where: { id: bookingId },
    select: {
      id: true,
      email: true,
      billingEmail: true,
      name: true,
      startDate: true,
      endDate: true,
      nights: true,
      totalCents: true,
      invoiceNumber: true,
      invoiceDueAt: true,
      invoiceSentAt: true,
    },
  });
  if (!booking) return null;
  const settings = await getSettings();
  const recipient = booking.billingEmail ?? booking.email;
  const invoiceNumber = booking.invoiceNumber ?? booking.id.slice(-8).toUpperCase();

  const invoice = await build({
    settings,
    invoiceNumber,
    referenceBase: invoiceNumber,
    issuedAt: booking.invoiceSentAt ?? now,
    dueDate: booking.invoiceDueAt ?? fallbackDueDate(settings, now),
    billTo: { name: booking.name, email: recipient },
    lines: [
      {
        name: `Kammi ${formatDateRange(toISODate(booking.startDate), toISODate(booking.endDate))} (${booking.nights} yötä)`,
        quantity: 1,
        unitCents: booking.totalCents,
        totalCents: booking.totalCents,
      },
    ],
    totalCents: booking.totalCents,
    remindedAt: options.reminder ? now : undefined,
    feeCents: options.feeCents,
  });
  return { ...invoice, booking, recipient, settings };
}
