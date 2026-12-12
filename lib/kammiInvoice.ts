import { reportError } from '@/lib/reportError';
import { prisma } from '@/lib/prisma';
import { getInvoiceSettings } from '@/lib/invoiceSettings';
import { nextInvoiceNumber, resolveDueDate, resolveInvoiceTerm } from '@/lib/invoiceTerm';

export type CreateKammiInvoiceOptions = { now?: Date };

export type CreateKammiInvoiceOutcome =
  | { ok: true; invoiceNumber: string; dueDate: Date | null; alreadyCreated: boolean }
  | { ok: false; error: string };

/**
 * Issues a self-issued invoice for a Kammi booking: allocates the invoice number
 * and persists the number and due date. The troop's own bank details and the RF
 * reference are rendered by the caller from `InvoiceSettings`. Safe to retry: a
 * booking that already has an `invoiceNumber` is returned as-is. Does not email
 * anything - the caller sends the invoice. On failure it returns `{ ok: false }`
 * rather than throwing.
 */
export async function createKammiInvoice(
  bookingId: string,
  options: CreateKammiInvoiceOptions = {},
): Promise<CreateKammiInvoiceOutcome> {
  try {
    const booking = await prisma.kammiBooking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        email: true,
        name: true,
        totalCents: true,
        invoiceNumber: true,
        invoiceDueAt: true,
      },
    });
    if (!booking) return { ok: false, error: 'Varausta ei löydy.' };

    if (booking.invoiceNumber) {
      return {
        ok: true,
        invoiceNumber: booking.invoiceNumber,
        dueDate: booking.invoiceDueAt,
        alreadyCreated: true,
      };
    }

    const settings = await getInvoiceSettings();
    const now = options.now ?? new Date();
    const term = resolveInvoiceTerm(
      { invoiceTermDays: null, invoiceDueDate: null },
      settings,
      now,
    );
    const dueDate = resolveDueDate(term, now);

    const invoiceNumber = await nextInvoiceNumber(settings?.refPrefix || 'PITVA', now);

    await prisma.kammiBooking.update({
      where: { id: booking.id },
      data: {
        invoiceNumber,
        invoiceDueAt: dueDate,
      },
    });

    return { ok: true, invoiceNumber, dueDate, alreadyCreated: false };
  } catch (err) {
    await reportError('Kammi-laskun luonti epäonnistui:', err);
    return { ok: false, error: err instanceof Error ? err.message : 'Laskun luonti epäonnistui.' };
  }
}
