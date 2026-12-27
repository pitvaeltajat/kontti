// Server-only Holvi reconciliation: match incoming bank transactions to open
// self-issued invoices by their domestic reference and mark the order paid or
// confirm the Kammi booking. Only references in Kontti's own format are
// considered; every other payment on the troop's account is ignored (never
// matched, queued or stored).

import type { HolviConnection, Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getHolviConnection, markReconciled, updateHolviMetadata } from '@/lib/holviConnection';
import {
  getMe,
  listAccounts,
  listTransactions,
  withAuth,
  type HolviTransaction,
} from '@/lib/holviMcp';
import { markOrderPaid } from '@/lib/orders';
import { confirmKammiBooking } from '@/lib/kammiBookings';
import {
  sendKammiConfirmationEmail,
  sendKammiHostNotificationEmail,
  sendOrderReceiptEmail,
  trySendEmail,
} from '@/lib/emails';
import { isValidReference, referenceForInvoice } from '@/lib/reference';
import { recordAudit } from '@/lib/audit-record';
import { reportError } from '@/lib/reportError';
import { shortOrderId } from '@/lib/audit';
import { addDays, todayISO } from '@/lib/kammi';

const DEFAULT_LOOKBACK_DAYS = 30;
const PAGE_LIMIT = 100;
const MAX_PAGES = 20;

/** A Holvi decimal amount string ("26385.57") as integer cents. */
export function toCents(decimalString: string): number {
  const raw = String(decimalString ?? '').trim();
  if (!raw) return 0;
  const match = /^(-)?(\d+)(?:[.,](\d+))?$/.exec(raw);
  if (!match) {
    const value = Number(raw);
    return Number.isFinite(value) ? Math.round(value * 100) : 0;
  }
  const sign = match[1] ? -1 : 1;
  const whole = Number(match[2]);
  const fraction = (match[3] ?? '').padEnd(3, '0');
  const cents = whole * 100 + Number(fraction.slice(0, 2));
  const roundUp = Number(fraction[2]) >= 5 ? 1 : 0;
  return sign * (cents + roundUp);
}

/** Strip everything but digits, so "2026 0001 7" and "202600017" match. */
export function normalizeReference(raw: string | null | undefined): string {
  return String(raw ?? '').replace(/\D/g, '');
}

/**
 * True when `raw` is a valid domestic reference whose base (the reference
 * without its check digit) matches Kontti's invoice-number format: a plausible
 * 4-digit year (2000–2099) followed by at least four digits. This is the gate
 * that keeps unrelated payments on the troop's account out of Kontti.
 */
export function isKonttiReference(raw: string | null | undefined): boolean {
  const compact = normalizeReference(raw);
  if (!isValidReference(compact)) return false;
  return /^(20\d{2})(\d{4,})$/.test(compact.slice(0, -1));
}

export type ReconcileTarget = { id: string; totalCents: number };

export type ReconcileMatch = {
  kind: 'ignored' | 'matched' | 'partial' | 'unmatched';
  targetKind?: 'order' | 'kammi';
  targetId?: string;
};

export type ReconcileTransaction = Pick<
  HolviTransaction,
  'structuredReference' | 'unstructuredReference' | 'amountCents'
>;

function konttiReference(tx: ReconcileTransaction): string | null {
  for (const raw of [tx.structuredReference, tx.unstructuredReference]) {
    const normalized = normalizeReference(raw);
    if (isKonttiReference(normalized)) return normalized;
  }
  return null;
}

/**
 * Classify one transaction against the open invoices. `ignored` means the
 * reference is not in Kontti's format at all (never stored); `unmatched` is a
 * Kontti reference with no open order or booking (queued for the admin);
 * `matched` covers the full total; `partial` is a short payment. Orders are
 * looked up first, then Kammi invoice bookings, and the match carries which
 * kind of target it points at.
 */
export function matchTransaction(
  tx: ReconcileTransaction,
  ordersByReference: Map<string, ReconcileTarget>,
  bookingsByReference: Map<string, ReconcileTarget> = new Map(),
): ReconcileMatch {
  const reference = konttiReference(tx);
  if (!reference) return { kind: 'ignored' };
  const order = ordersByReference.get(reference);
  if (order) {
    return tx.amountCents >= order.totalCents
      ? { kind: 'matched', targetKind: 'order', targetId: order.id }
      : { kind: 'partial', targetKind: 'order', targetId: order.id };
  }
  const booking = bookingsByReference.get(reference);
  if (booking) {
    return tx.amountCents >= booking.totalCents
      ? { kind: 'matched', targetKind: 'kammi', targetId: booking.id }
      : { kind: 'partial', targetKind: 'kammi', targetId: booking.id };
  }
  return { kind: 'unmatched' };
}

export type ReconcileResult = {
  skipped: boolean;
  reason: 'no-connection' | 'needs-reauth' | 'disconnected' | 'no-account' | null;
  scanned: number;
  ignored: number;
  matched: number;
  partial: number;
  unmatched: number;
  paidOrderIds: string[];
  confirmedBookingIds: string[];
  dryRun: boolean;
};

/** The raw Holvi amount is a decimal string; fall back to the parsed cents. */
function amountCentsFromRaw(tx: HolviTransaction): number {
  const raw = tx.raw;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const amount = (raw as Record<string, unknown>).amount;
    if (amount && typeof amount === 'object' && !Array.isArray(amount)) {
      const nested = (amount as Record<string, unknown>).amount;
      if (typeof nested === 'string' || typeof nested === 'number') return toCents(String(nested));
    }
    if (typeof amount === 'string' || typeof amount === 'number') return toCents(String(amount));
  }
  return tx.amountCents;
}

function toDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Refresh the stored company/account display metadata from Holvi when any of it
 * is missing (e.g. a connection made before the fields existed, or a response
 * shape the parser previously missed). Best-effort: a failure is reported but
 * never blocks reconciliation. Returns the account uuid to reconcile against.
 * When `dryRun` is true the refresh is still fetched (which may rotate tokens
 * via `withAuth`), but only the metadata write is skipped.
 */
async function ensureHolviMetadata(connection: HolviConnection, dryRun: boolean): Promise<string> {
  if (connection.companyName && connection.iban && connection.accountUuid) {
    return connection.accountUuid;
  }
  try {
    const me = await getMe();
    const accounts = await listAccounts();
    const account = accounts[0];
    if (!dryRun) {
      await updateHolviMetadata({
        companyName: me.companyName ?? connection.companyName,
        iban: account?.iban ?? connection.iban,
        accountUuid: account?.uuid || connection.accountUuid,
        companyUuid: me.companyUuid ?? connection.companyUuid,
        workspaceHandle: me.workspaceHandle ?? connection.workspaceHandle,
      });
    }
    return account?.uuid || connection.accountUuid;
  } catch (error) {
    await reportError('Holvi-metatietojen päivitys epäonnistui:', error);
    return connection.accountUuid;
  }
}

async function upsertPayment(tx: HolviTransaction) {
  const data = {
    amountCents: tx.amountCents,
    currency: tx.currency,
    direction: tx.direction,
    bookingDate: toDate(tx.bookingDate) ?? new Date(),
    valueDate: toDate(tx.valueDate),
    structuredReference: tx.structuredReference,
    unstructuredReference: tx.unstructuredReference,
    counterpartyName: tx.counterpartyName,
    raw: tx.raw as Prisma.InputJsonValue,
  };
  return prisma.holviPayment.upsert({
    where: { transactionUuid: tx.uuid },
    update: data,
    create: { transactionUuid: tx.uuid, ...data },
  });
}

async function auditOrderPaid(orderId: string): Promise<void> {
  try {
    await recordAudit({
      actor: { type: 'SYSTEM' },
      action: 'order.paid',
      entityType: 'order',
      entityId: orderId,
      entityLabel: shortOrderId(orderId),
      summary: `Holvi-täsmäytys: tilaus ${shortOrderId(orderId)} maksettu.`,
      changes: [
        { field: 'status', before: 'RECEIVED', after: 'PAID' },
        { field: 'paidAt', before: null, after: new Date() },
      ],
    });
  } catch (err) {
    await reportError('Audit order.paid epäonnistui:', err);
  }
}

/** Send the same receipt the Stripe invoice.paid webhook does, then audit. */
async function notifyOrderPaid(orderId: string): Promise<void> {
  await trySendEmail(`order receipt ${orderId}`, () => sendOrderReceiptEmail(orderId));
  await auditOrderPaid(orderId);
}

async function auditKammiConfirmed(bookingId: string): Promise<void> {
  try {
    await recordAudit({
      actor: { type: 'SYSTEM' },
      action: 'kammi.booking_confirmed',
      entityType: 'kammi_booking',
      entityId: bookingId,
      entityLabel: null,
      summary: 'Holvi-täsmäytys: Kammi-varaus vahvistettiin laskun maksun jälkeen.',
      changes: [{ field: 'status', before: 'PENDING', after: 'CONFIRMED' }],
    });
  } catch (err) {
    await reportError('Audit kammi.booking_confirmed epäonnistui:', err);
  }
}

/** Confirm a booking and send the same mail the Stripe invoice.paid webhook does. */
async function confirmBookingFromPayment(bookingId: string): Promise<boolean> {
  const newlyConfirmed = await confirmKammiBooking(bookingId, null);
  if (newlyConfirmed) {
    await trySendEmail(`kammi confirmation ${bookingId}`, () =>
      sendKammiConfirmationEmail(bookingId),
    );
    await trySendEmail(`kammi host notice ${bookingId}`, () =>
      sendKammiHostNotificationEmail(bookingId),
    );
    await auditKammiConfirmed(bookingId);
  }
  return newlyConfirmed;
}

/**
 * Read incoming Holvi transactions and reconcile them against open invoices.
 * The `HolviPayment` row is the idempotency ledger: a transaction is stored
 * once by `transactionUuid` and never applied twice. `dryRun` computes the
 * same decisions but writes nothing.
 */
export async function reconcileHolviPayments(
  options: { dryRun?: boolean } = {},
): Promise<ReconcileResult> {
  const dryRun = options.dryRun ?? false;
  const skipped = (reason: ReconcileResult['reason']): ReconcileResult => ({
    skipped: true,
    reason,
    scanned: 0,
    ignored: 0,
    matched: 0,
    partial: 0,
    unmatched: 0,
    paidOrderIds: [],
    confirmedBookingIds: [],
    dryRun,
  });

  const connection = await getHolviConnection();
  if (!connection) return skipped('no-connection');
  if (connection.status === 'NEEDS_REAUTH') return skipped('needs-reauth');
  if (connection.status === 'DISCONNECTED') return skipped('disconnected');

  const accountUuid = await ensureHolviMetadata(connection, dryRun);
  if (!accountUuid) return skipped('no-account');

  const orders = await prisma.order.findMany({
    where: { status: 'RECEIVED', invoiceNumber: { not: null } },
    select: { id: true, invoiceNumber: true, totalCents: true },
  });
  const ordersByReference = new Map<string, ReconcileTarget>();
  const orderTotals = new Map<string, number>();
  for (const order of orders) {
    if (!order.invoiceNumber) continue;
    ordersByReference.set(normalizeReference(referenceForInvoice(order.invoiceNumber)), {
      id: order.id,
      totalCents: order.totalCents,
    });
    orderTotals.set(order.id, order.totalCents);
  }

  // Open Kammi invoice bookings: PENDING with an invoice number (the
  // invoice-awaiting-payment state). AWAITING_CONFIRMATION is a free PITVA
  // booking with no invoice, so it is excluded.
  const bookings = await prisma.kammiBooking.findMany({
    where: { status: 'PENDING', invoiceNumber: { not: null } },
    select: { id: true, invoiceNumber: true, totalCents: true },
  });
  const bookingsByReference = new Map<string, ReconcileTarget>();
  const bookingTotals = new Map<string, number>();
  for (const booking of bookings) {
    if (!booking.invoiceNumber) continue;
    bookingsByReference.set(normalizeReference(referenceForInvoice(booking.invoiceNumber)), {
      id: booking.id,
      totalCents: booking.totalCents,
    });
    bookingTotals.set(booking.id, booking.totalCents);
  }

  const rawLookbackDays = Number(process.env.HOLVI_RECONCILE_LOOKBACK_DAYS);
  const lookbackDays = Number.isFinite(rawLookbackDays) ? rawLookbackDays : DEFAULT_LOOKBACK_DAYS;
  const dateTo = todayISO();
  const dateFrom = addDays(dateTo, -lookbackDays);

  const transactions = await withAuth(async () => {
    const collected: HolviTransaction[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await listTransactions({
        accountUuid,
        direction: 'in',
        dateFrom,
        dateTo,
        limit: PAGE_LIMIT,
        cursor,
      });
      collected.push(...page.transactions);
      cursor = page.nextCursor ?? undefined;
      pages += 1;
    } while (cursor && pages < MAX_PAGES);
    return collected;
  });

  const now = new Date();
  const paidOrderIds: string[] = [];
  const confirmedBookingIds: string[] = [];
  let scanned = 0;
  let ignored = 0;
  let matched = 0;
  let partial = 0;
  let unmatched = 0;

  for (const rawTx of transactions) {
    scanned += 1;
    const tx: HolviTransaction = { ...rawTx, amountCents: amountCentsFromRaw(rawTx) };
    const match = matchTransaction(tx, ordersByReference, bookingsByReference);
    if (match.kind === 'ignored') {
      ignored += 1;
      continue;
    }

    if (dryRun) {
      if (match.kind === 'matched') matched += 1;
      else if (match.kind === 'partial') partial += 1;
      else unmatched += 1;
      continue;
    }

    const payment = await upsertPayment(tx);
    if (payment.status === 'MATCHED' || payment.status === 'DISMISSED') continue;

    if (match.kind === 'matched' && match.targetKind === 'order' && match.targetId) {
      const orderId = match.targetId;
      const newlyPaid = await markOrderPaid(orderId, null);
      await prisma.holviPayment.update({
        where: { id: payment.id },
        data: { status: 'MATCHED', matchedOrderId: orderId, matchedAt: now },
      });
      if (newlyPaid) {
        paidOrderIds.push(orderId);
        await notifyOrderPaid(orderId);
      }
      matched += 1;
    } else if (match.kind === 'matched' && match.targetKind === 'kammi' && match.targetId) {
      const bookingId = match.targetId;
      const newlyConfirmed = await confirmBookingFromPayment(bookingId);
      await prisma.holviPayment.update({
        where: { id: payment.id },
        data: { status: 'MATCHED', matchedKammiBookingId: bookingId, matchedAt: now },
      });
      if (newlyConfirmed) confirmedBookingIds.push(bookingId);
      matched += 1;
    } else if (match.kind === 'partial' && match.targetKind === 'order' && match.targetId) {
      const orderId = match.targetId;
      await prisma.holviPayment.update({
        where: { id: payment.id },
        data: { status: 'PARTIAL', matchedOrderId: orderId },
      });
      const total = orderTotals.get(orderId) ?? 0;
      const siblings = await prisma.holviPayment.findMany({
        where: { matchedOrderId: orderId, status: { not: 'DISMISSED' } },
        select: { id: true, amountCents: true },
      });
      const sum = siblings.reduce((acc, sibling) => acc + sibling.amountCents, 0);
      if (sum >= total) {
        const newlyPaid = await markOrderPaid(orderId, null);
        await prisma.holviPayment.updateMany({
          where: { id: { in: siblings.map((sibling) => sibling.id) } },
          data: { status: 'MATCHED', matchedAt: now },
        });
        if (newlyPaid) {
          paidOrderIds.push(orderId);
          await notifyOrderPaid(orderId);
        }
      }
      partial += 1;
    } else if (match.kind === 'partial' && match.targetKind === 'kammi' && match.targetId) {
      const bookingId = match.targetId;
      await prisma.holviPayment.update({
        where: { id: payment.id },
        data: { status: 'PARTIAL', matchedKammiBookingId: bookingId },
      });
      const total = bookingTotals.get(bookingId) ?? 0;
      const siblings = await prisma.holviPayment.findMany({
        where: { matchedKammiBookingId: bookingId, status: { not: 'DISMISSED' } },
        select: { id: true, amountCents: true },
      });
      const sum = siblings.reduce((acc, sibling) => acc + sibling.amountCents, 0);
      if (sum >= total) {
        const newlyConfirmed = await confirmBookingFromPayment(bookingId);
        await prisma.holviPayment.updateMany({
          where: { id: { in: siblings.map((sibling) => sibling.id) } },
          data: { status: 'MATCHED', matchedAt: now },
        });
        if (newlyConfirmed) confirmedBookingIds.push(bookingId);
      }
      partial += 1;
    } else {
      unmatched += 1;
    }
  }

  if (!dryRun) {
    if (matched + partial + unmatched > 0) {
      try {
        await recordAudit({
          actor: { type: 'SYSTEM' },
          action: 'holvi.reconcile',
          entityType: 'holvi_connection',
          entityId: 'singleton',
          entityLabel: null,
          summary: `Holvi-täsmäytys: ${matched} täsmäytetty, ${partial} osittainen, ${unmatched} yhdistämätön.`,
          changes: null,
        });
      } catch (err) {
        await reportError('Audit holvi.reconcile epäonnistui:', err);
      }
    }
    await markReconciled(now);
  }

  return {
    skipped: false,
    reason: null,
    scanned,
    ignored,
    matched,
    partial,
    unmatched,
    paidOrderIds,
    confirmedBookingIds,
    dryRun,
  };
}
