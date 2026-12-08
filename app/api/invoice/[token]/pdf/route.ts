import { prisma } from '@/lib/prisma';
import { getStripe } from '@/lib/stripe';
import { renderInvoicePdf } from '@/lib/invoicePdf';
import { resolveInvoiceTerm } from '@/lib/invoiceTerm';
import { formatRfReference, referenceForInvoice } from '@/lib/rfReference';

export const runtime = 'nodejs';

/**
 * Regenerate the invoice PDF on demand from the order's access token. The
 * virtual-account details are fetched from Stripe per request and never stored
 * in plain text; a Stripe failure just leaves the payment block blank.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const order = await prisma.order.findFirst({
    where: {
      invoiceAccessToken: token,
      invoiceAccessTokenExpiresAt: { gt: new Date() },
      status: { in: ['RECEIVED', 'PAID', 'COMPLETED'] },
    },
    select: {
      id: true,
      email: true,
      name: true,
      totalCents: true,
      invoiceNumber: true,
      invoiceDueAt: true,
      stripeCustomerId: true,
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
  if (!order) {
    return new Response('Laskua ei löytynyt.', { status: 404 });
  }

  const settings = await prisma.invoiceSettings.findUnique({ where: { id: 'singleton' } });

  let iban: { iban: string; bic: string; account_holder_name: string } | null = null;
  if (order.stripeCustomerId) {
    try {
      const funding = await getStripe().customers.createFundingInstructions(
        order.stripeCustomerId,
        {
          funding_type: 'bank_transfer',
          bank_transfer: { type: 'eu_bank_transfer', eu_bank_transfer: { country: 'NL' } },
          currency: 'eur',
        },
      );
      iban =
        funding.bank_transfer.financial_addresses.find((address) => address.iban)?.iban ?? null;
    } catch {
      iban = null;
    }
  }

  const now = new Date();
  const term = resolveInvoiceTerm(
    { invoiceTermDays: null, invoiceDueDate: null },
    settings ? { termDays: settings.termDays } : null,
    now,
  );
  const dueDate =
    order.invoiceDueAt ?? new Date(now.getTime() + (term.daysUntilDue ?? 14) * 24 * 60 * 60 * 1000);

  const invoiceNumber = order.invoiceNumber ?? order.id;
  const referenceBase = order.invoiceNumber?.trim() || order.id;
  const seller = {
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
  const payment = {
    accountHolder: iban?.account_holder_name ?? seller.legalName,
    iban: iban?.iban ?? '',
    bic: iban?.bic ?? '',
    reference: formatRfReference(referenceForInvoice(referenceBase)),
    amountCents: order.totalCents,
    dueDate,
  };

  const pdf = await renderInvoicePdf({
    seller,
    invoiceNumber,
    issuedAt: now,
    dueDate,
    billTo: { name: order.name, email: order.email },
    lines,
    totalCents: order.totalCents,
    payment,
  });

  return new Response(Buffer.from(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="lasku-${invoiceNumber}.pdf"`,
    },
  });
}
