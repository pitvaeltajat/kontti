import { reportError } from '@/lib/reportError';
import { prisma } from '@/lib/prisma';
import { getStripe } from '@/lib/stripe';
import { getInvoiceSettings } from '@/lib/invoiceSettings';
import { nextInvoiceNumber, resolveInvoiceTerm } from '@/lib/invoiceTerm';

export type CreateEventInvoiceOptions = { now?: Date; idempotencyKey?: string };

export type CreateEventInvoiceOutcome =
  | { ok: true; stripeInvoiceId: string; dueDate: Date | null; alreadyCreated: boolean }
  | { ok: false; error: string };

/**
 * True when an event order still needs its invoice emailed. A RECEIVED order
 * with an access token is pending until it has been sent; PAID/CANCELLED
 * orders and orders without a token are never pending.
 */
export function isInvoicePending(order: {
  status: string;
  invoiceAccessToken: string | null;
  stripeInvoiceId: string | null;
  invoiceSentAt: Date | null;
}): boolean {
  return (
    order.status === 'RECEIVED' && order.invoiceAccessToken !== null && order.invoiceSentAt === null
  );
}

/**
 * Creates and finalizes a Stripe event invoice for an order, then persists the
 * invoice fields on the order. Safe to retry: an order that already has a
 * `stripeInvoiceId` is returned as-is without calling Stripe. Does not email
 * anything - the caller sends the invoice. On failure it cleans up only the
 * Stripe objects this call created and returns `{ ok: false }` rather than
 * throwing.
 */
export async function createAndFinalizeEventInvoice(
  orderId: string,
  options: CreateEventInvoiceOptions = {},
): Promise<CreateEventInvoiceOutcome> {
  let createdCustomerId: string | null = null;
  let createdInvoiceId: string | null = null;

  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        email: true,
        name: true,
        totalCents: true,
        checkoutKey: true,
        stripeCustomerId: true,
        stripeInvoiceId: true,
        invoiceNumber: true,
        invoiceDueAt: true,
        lines: {
          select: {
            itemId: true,
            name: true,
            priceCents: true,
            quantity: true,
            variantId: true,
            item: { select: { isEvent: true, invoiceTermDays: true, invoiceDueDate: true } },
            participants: {
              where: { cancelledAt: null },
              select: { name: true, priceCents: true },
              orderBy: { createdAt: 'asc' },
            },
          },
        },
      },
    });
    if (!order) return { ok: false, error: 'Tilausta ei löydy.' };

    if (order.stripeInvoiceId) {
      return {
        ok: true,
        stripeInvoiceId: order.stripeInvoiceId,
        dueDate: order.invoiceDueAt,
        alreadyCreated: true,
      };
    }

    const key = options.idempotencyKey ?? order.checkoutKey ?? order.id;
    const stripe = getStripe();

    let customerId = order.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create(
        {
          email: order.email ?? undefined,
          name: order.name ?? undefined,
          metadata: { orderId: order.id },
        },
        { idempotencyKey: `${key}:customer` },
      );
      customerId = customer.id;
      createdCustomerId = customer.id;
    }

    for (const [index, line] of order.lines.entries()) {
      if (line.item.isEvent) {
        for (const [participantIndex, participant] of line.participants.entries()) {
          // Stripe rejects a zero amount; the participant row still stores it.
          if (participant.priceCents <= 0) continue;
          await stripe.invoiceItems.create(
            {
              customer: customerId,
              amount: participant.priceCents,
              currency: 'eur',
              description: `${line.name} — ${participant.name}`,
              metadata: {
                orderId: order.id,
                itemId: line.itemId,
                ...(line.variantId ? { variantId: line.variantId } : {}),
              },
            },
            { idempotencyKey: `${key}:item:${index}:${participantIndex}` },
          );
        }
        continue;
      }
      const amount = line.priceCents * line.quantity;
      if (amount <= 0) continue;
      await stripe.invoiceItems.create(
        {
          customer: customerId,
          amount,
          currency: 'eur',
          description: `${line.name} × ${line.quantity}`,
          metadata: {
            orderId: order.id,
            itemId: line.itemId,
            ...(line.variantId ? { variantId: line.variantId } : {}),
          },
        },
        { idempotencyKey: `${key}:item:${index}` },
      );
    }

    // The payment term comes from the event item; when several event lines
    // disagree, the first one wins.
    const settings = await getInvoiceSettings();
    const termItem = order.lines.find((line) => line.item.isEvent);
    const term = resolveInvoiceTerm(
      {
        invoiceTermDays: termItem?.item.invoiceTermDays ?? null,
        invoiceDueDate: termItem?.item.invoiceDueDate ?? null,
      },
      settings ? { termDays: settings.termDays } : null,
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
        description: `Pitkäjärven Vaeltajat -tapahtumailmoittautuminen ${order.id.slice(-8).toUpperCase()}`,
        footer: 'Ilmoittautuminen vahvistuu, kun lasku on maksettu.',
        metadata: { orderId: order.id },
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
      order.invoiceNumber ?? (await nextInvoiceNumber(settings?.refPrefix || 'PITVA'));

    const dueDate = finalized.due_date ? new Date(finalized.due_date * 1000) : null;
    await prisma.order.update({
      where: { id: order.id },
      data: {
        stripeCustomerId: customerId,
        stripeInvoiceId: finalized.id,
        invoiceUrl: finalized.hosted_invoice_url,
        invoicePdfUrl: finalized.invoice_pdf,
        invoiceDueAt: dueDate,
        invoiceAccessTokenExpiresAt: dueDate,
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
    await reportError('Tapahtumalaskun luonti epäonnistui:', err);
    return { ok: false, error: err instanceof Error ? err.message : 'Laskun luonti epäonnistui.' };
  }
}
