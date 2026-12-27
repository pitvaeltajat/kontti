import { NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { prisma } from '@/lib/prisma';
import { getStripe } from '@/lib/stripe';
import { isPaymentAccessToken } from '@/lib/payment-access';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/** The same generic 404 for an unknown order, a missing token and a mismatch. */
function notFound() {
  return NextResponse.json({ error: 'Tilausta ei löydy.' }, { status: 404, headers: NO_STORE });
}

/**
 * Public order summary for the payment page. Exposes only product lines and
 * prices, never the buyer's contact details. Requires the order-scoped bearer
 * token in the X-Payment-Access-Token header; the order id alone is not enough.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const token = req.headers.get('x-payment-access-token');
  if (!id || id.length >= 50 || !isPaymentAccessToken(token)) {
    return notFound();
  }

  // One lookup matching both the id and the token: a wrong token is
  // indistinguishable from an unknown order.
  const order = await prisma.order.findUnique({
    where: { id, paymentAccessToken: token },
    include: {
      lines: {
        select: {
          name: true,
          variantName: true,
          priceCents: true,
          quantity: true,
          answers: true,
          participants: { select: { name: true, priceCents: true, cancelledAt: true } },
        },
      },
    },
  });
  if (!order || !order.stripeSessionId) {
    return notFound();
  }

  if (order.status !== 'RECEIVED') {
    return NextResponse.json(
      {
        error:
          order.status === 'CANCELLED' ? 'Tilaus on peruutettu.' : 'Tilaus on jo maksettu.',
        status: order.status,
        alreadyPaid: order.status === 'PAID' || order.status === 'COMPLETED',
      },
      { status: 410, headers: NO_STORE },
    );
  }

  let session: Stripe.Checkout.Session;
  try {
    session = await getStripe().checkout.sessions.retrieve(order.stripeSessionId);
  } catch {
    return NextResponse.json(
      { error: 'Maksua ei voitu aloittaa. Yritä uudelleen.' },
      { status: 500, headers: NO_STORE },
    );
  }
  if (!session.client_secret) {
    return NextResponse.json(
      { error: 'Maksua ei voitu aloittaa. Yritä uudelleen.' },
      { status: 500, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    {
      lines: order.lines.map((line) => ({
        ...line,
        participants: line.participants
          .filter((participant) => !participant.cancelledAt)
          .map((participant) => ({ name: participant.name, priceCents: participant.priceCents })),
      })),
      totalCents: order.totalCents,
      clientSecret: session.client_secret,
    },
    { headers: NO_STORE },
  );
}
