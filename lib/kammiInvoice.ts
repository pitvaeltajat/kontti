import { reportError } from '@/lib/reportError';
import { prisma } from '@/lib/prisma';
import { getStripe } from '@/lib/stripe';
import { getInvoiceSettings } from '@/lib/invoiceSettings';
import { nextInvoiceNumber, resolveInvoiceTerm } from '@/lib/invoiceTerm';
import { toISODate } from '@/lib/kammi';

export type CreateKammiInvoiceOptions = { now?: Date; idempotencyKey?: string };

export type CreateKammiInvoiceOutcome =
  | { ok: true; stripeInvoiceId: string; dueDate: Date | null; alreadyCreated: boolean }
  | { ok: false; error: string };

/**
 * Creates and finalizes a Stripe invoice for a Kammi booking, then persists the
 * invoice fields on the booking. Safe to retry: a booking that already has a
 * `stripeInvoiceId` is returned as-is without calling Stripe. Does not email
 * anything - the caller sends the invoice. On failure it cleans up only the
 * Stripe objects this call created and returns `{ ok: false }` rather than
 * throwing.
 */
export async function createAndFinalizeKammiInvoice(
  bookingId: string,
  options: CreateKammiInvoiceOptions = {},
): Promise<CreateKammiInvoiceOutcome> {
  let createdCustomerId: string | null = null;
  let createdInvoiceId: string | null = null;

  try {
    const booking = await prisma.kammiBooking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        email: true,
        name: true,
        startDate: true,
        endDate: true,
        nights: true,
        totalCents: true,
        requestKey: true,
        stripeCustomerId: true,
        stripeInvoiceId: true,
        invoiceNumber: true,
        invoiceDueAt: true,
      },
    });
    if (!booking) return { ok: false, error: 'Varausta ei löydy.' };

    if (booking.stripeInvoiceId) {
      return {
        ok: true,
        stripeInvoiceId: booking.stripeInvoiceId,
        dueDate: booking.invoiceDueAt,
        alreadyCreated: true,
      };
    }

    const key = options.idempotencyKey ?? booking.requestKey ?? booking.id;
    const stripe = getStripe();

    let customerId = booking.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create(
        {
          email: booking.email ?? undefined,
          name: booking.name ?? undefined,
          metadata: { kammiBookingId: booking.id },
        },
        { idempotencyKey: `${key}:customer` },
      );
      customerId = customer.id;
      createdCustomerId = customer.id;
    }

    const startISO = toISODate(booking.startDate);
    const endISO = toISODate(booking.endDate);
    // Stripe rejects a zero amount, so a free booking gets no invoice item.
    if (booking.totalCents > 0) {
      await stripe.invoiceItems.create(
        {
          customer: customerId,
          amount: booking.totalCents,
          currency: 'eur',
          description: `Kammi ${startISO}–${endISO} (${booking.nights} yötä)`,
          metadata: { kammiBookingId: booking.id },
        },
        { idempotencyKey: `${key}:item` },
      );
    }

    const settings = await getInvoiceSettings();
    const term = resolveInvoiceTerm(
      { invoiceTermDays: null, invoiceDueDate: null },
      settings,
      options.now ?? new Date(),
    );

    const invoice = await stripe.invoices.create(
      {
        customer: customerId,
        collection_method: 'send_invoice',
        auto_advance: false,
        pending_invoice_items_behavior: 'include',
        ...(term.dueDate
          ? { due_date: Math.floor(term.dueDate.getTime() / 1000) }
          : { days_until_due: term.daysUntilDue }),
        payment_settings: {
          payment_method_types: ['customer_balance'],
          payment_method_options: {
            customer_balance: {
              funding_type: 'bank_transfer',
              bank_transfer: {
                type: 'eu_bank_transfer',
                eu_bank_transfer: { country: 'NL' },
              },
            },
          },
        },
        description: `Kammi-varaus ${booking.id.slice(-8).toUpperCase()}`,
        footer: 'Varaus vahvistuu, kun lasku on maksettu.',
        metadata: { kammiBookingId: booking.id },
      },
      { idempotencyKey: `${key}:invoice` },
    );
    createdInvoiceId = invoice.id;
    const finalized = await stripe.invoices.finalizeInvoice(invoice.id);

    // Stripe creates a per-invoice virtual account; the app renders and emails
    // the PDF itself instead of letting Stripe send the invoice.
    const funding = await stripe.customers.createFundingInstructions(customerId, {
      funding_type: 'bank_transfer',
      bank_transfer: { type: 'eu_bank_transfer', eu_bank_transfer: { country: 'NL' } },
      currency: 'eur',
    });
    const iban = funding.bank_transfer.financial_addresses.find((address) => address.iban)?.iban;
    if (!iban) throw new Error('Stripe ei palauttanut laskun virtuaalitilin tietoja.');

    // Allocate the number only after funding succeeds so a failure does not
    // burn a sequence value.
    const invoiceNumber =
      booking.invoiceNumber ?? (await nextInvoiceNumber(settings?.refPrefix || 'PITVA'));

    const dueDate = finalized.due_date ? new Date(finalized.due_date * 1000) : null;
    await prisma.kammiBooking.update({
      where: { id: booking.id },
      data: {
        stripeCustomerId: customerId,
        stripeInvoiceId: finalized.id,
        invoiceDueAt: dueDate,
        invoiceNumber,
      },
    });

    return { ok: true, stripeInvoiceId: finalized.id, dueDate, alreadyCreated: false };
  } catch (err) {
    // Clean up only what this call created, each best-effort so a cleanup
    // failure never masks the original error.
    if (createdInvoiceId) {
      try {
        await getStripe().invoices.voidInvoice(createdInvoiceId);
      } catch {
        try {
          await getStripe().invoices.del(createdInvoiceId);
        } catch {}
      }
    }
    if (createdCustomerId) {
      try {
        await getStripe().customers.del(createdCustomerId);
      } catch {}
    }
    await reportError('Kammi-laskun luonti epäonnistui:', err);
    return { ok: false, error: err instanceof Error ? err.message : 'Laskun luonti epäonnistui.' };
  }
}
