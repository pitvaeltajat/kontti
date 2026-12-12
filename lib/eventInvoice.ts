import { reportError } from '@/lib/reportError';
import { prisma } from '@/lib/prisma';
import { getInvoiceSettings } from '@/lib/invoiceSettings';
import { nextInvoiceNumber, resolveDueDate, resolveInvoiceTerm } from '@/lib/invoiceTerm';

export type CreateEventInvoiceOptions = { now?: Date };

export type CreateEventInvoiceOutcome =
  | { ok: true; invoiceNumber: string; dueDate: Date | null; alreadyCreated: boolean }
  | { ok: false; error: string };

/**
 * True when an event order still needs its invoice emailed. A RECEIVED order
 * with an access token is pending until it has been sent; PAID/CANCELLED
 * orders and orders without a token are never pending.
 */
export function isInvoicePending(order: {
  status: string;
  invoiceAccessToken: string | null;
  invoiceSentAt: Date | null;
}): boolean {
  return (
    order.status === 'RECEIVED' && order.invoiceAccessToken !== null && order.invoiceSentAt === null
  );
}

/**
 * Issues a self-issued event invoice for an order: allocates the invoice number
 * and persists the number and due date. The troop's own bank details and the RF
 * reference are rendered by the caller from `InvoiceSettings`. Safe to retry: an
 * order that already has an `invoiceNumber` is returned as-is. Does not email
 * anything - the caller sends the invoice. On failure it returns `{ ok: false }`
 * rather than throwing.
 */
export async function createEventInvoice(
  orderId: string,
  options: CreateEventInvoiceOptions = {},
): Promise<CreateEventInvoiceOutcome> {
  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        email: true,
        name: true,
        totalCents: true,
        invoiceNumber: true,
        invoiceDueAt: true,
        lines: {
          select: {
            item: { select: { isEvent: true, invoiceTermDays: true, invoiceDueDate: true } },
          },
        },
      },
    });
    if (!order) return { ok: false, error: 'Tilausta ei löydy.' };

    if (order.invoiceNumber) {
      return {
        ok: true,
        invoiceNumber: order.invoiceNumber,
        dueDate: order.invoiceDueAt,
        alreadyCreated: true,
      };
    }

    // The payment term comes from the event item; when several event lines
    // disagree, the first one wins.
    const settings = await getInvoiceSettings();
    const now = options.now ?? new Date();
    const termItem = order.lines.find((line) => line.item.isEvent);
    const term = resolveInvoiceTerm(
      {
        invoiceTermDays: termItem?.item.invoiceTermDays ?? null,
        invoiceDueDate: termItem?.item.invoiceDueDate ?? null,
      },
      settings ? { termDays: settings.termDays } : null,
      now,
    );
    const dueDate = resolveDueDate(term, now);

    const invoiceNumber = await nextInvoiceNumber(settings?.refPrefix || 'PITVA', now);

    await prisma.order.update({
      where: { id: order.id },
      data: {
        invoiceNumber,
        invoiceDueAt: dueDate,
        invoiceAccessTokenExpiresAt: dueDate,
      },
    });

    return { ok: true, invoiceNumber, dueDate, alreadyCreated: false };
  } catch (err) {
    await reportError('Tapahtumalaskun luonti epäonnistui:', err);
    return { ok: false, error: err instanceof Error ? err.message : 'Laskun luonti epäonnistui.' };
  }
}
