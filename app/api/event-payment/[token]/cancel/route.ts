import { reportError } from '@/lib/reportError';
import { NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { prisma } from '@/lib/prisma';
import { getStripe } from '@/lib/stripe';
import { sendEventCancellationEmail, trySendEmail } from '@/lib/emails';
import { canCancelEventRegistration } from '@/lib/event-registration';
import { cancelParticipantRegistration } from '@/lib/event-registration-cancel';
import { recordAudit } from '@/lib/audit-record';
import { shortOrderId } from '@/lib/audit';

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let participantId: string | null = null;
  try {
    const body = (await req.json()) as { participantId?: unknown };
    if (typeof body.participantId === 'string' && body.participantId.length <= 100) {
      participantId = body.participantId;
    }
  } catch {
    // No body means cancel the whole registration.
  }

  // Resolve the token by capability: the deferred-payment link (paymentToken)
  // or the customer order page (orderAccessToken). Only a RECEIVED order can be
  // cancelled here; a paid order is handled by the admin (or the part-2
  // cancellation link). No token is created or consumed.
  const order = await prisma.order.findFirst({
    where: { OR: [{ paymentToken: token }, { orderAccessToken: token }] },
    select: {
      id: true,
      status: true,
      stripeSessionId: true,
      lines: { select: { item: { select: { registrationDeadline: true } } } },
    },
  });
  if (!order) return NextResponse.json({ error: 'Maksulinkkiä ei löydy.' }, { status: 404 });
  if (order.status !== 'RECEIVED') {
    return NextResponse.json({ error: 'Ilmoittautumista ei voi enää perua.' }, { status: 400 });
  }

  // A complete/processing session means the payment is in flight; cancelling now
  // would race the webhook that marks the order paid.
  let stripeSession: Stripe.Checkout.Session | null = null;
  if (order.stripeSessionId) {
    try {
      stripeSession = await getStripe().checkout.sessions.retrieve(order.stripeSessionId);
    } catch (error) {
      await reportError('Checkout-istunnon tilan tarkistus epäonnistui:', error);
    }
    if (
      stripeSession &&
      (stripeSession.status === 'complete' || stripeSession.status === 'processing')
    ) {
      return NextResponse.json(
        { error: 'Maksu on jo käynnissä. Ilmoittautumista ei voi enää perua.' },
        { status: 409 },
      );
    }
  }

  const deadlines = order.lines
    .map((line) => line.item.registrationDeadline)
    .filter((deadline): deadline is Date => Boolean(deadline));
  const deadline = deadlines.length
    ? new Date(Math.min(...deadlines.map((value) => value.getTime())))
    : null;
  if (!canCancelEventRegistration(deadline)) {
    return NextResponse.json(
      {
        error:
          'Ilmoittautuminen on päättynyt. Ilmoittautumista ei voi enää perua tämän linkin kautta.',
      },
      { status: 400 },
    );
  }

  if (participantId) {
    const result = await cancelParticipantRegistration(participantId, {
      refund: false,
      orderId: order.id,
      allowedStatuses: ['RECEIVED'],
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    try {
      await recordAudit({
        actor: { type: 'CUSTOMER' },
        action: 'event.registration_cancel',
        entityType: 'order',
        entityId: order.id,
        entityLabel: shortOrderId(order.id),
        summary: `Asiakas perui ilmoittautumisen (${shortOrderId(order.id)}).`,
        changes: null,
      });
    } catch (err) {
      await reportError('Audit event.registration_cancel epäonnistui:', err);
    }
    await trySendEmail(`event participant cancellation ${order.id}`, () =>
      sendEventCancellationEmail(
        order.id,
        result.orderCancelled ? undefined : result.participantName,
      ),
    );
    return NextResponse.json({ cancelled: true, orderCancelled: result.orderCancelled });
  }

  // Whole-registration cancel: expire the open session first, then cancel.
  if (stripeSession?.status === 'open') {
    try {
      await getStripe().checkout.sessions.expire(stripeSession.id);
    } catch (error) {
      await reportError('Vanhan checkout-istunnon sulkeminen epäonnistui:', error);
    }
  }
  const cancelled = await prisma.order.updateMany({
    where: { id: order.id, status: 'RECEIVED' },
    data: { status: 'CANCELLED', stripeSessionId: null },
  });
  if (cancelled.count !== 1) {
    return NextResponse.json({ error: 'Ilmoittautumista ei voi enää perua.' }, { status: 400 });
  }
  try {
    await recordAudit({
      actor: { type: 'CUSTOMER' },
      action: 'order.payment_cancelled',
      entityType: 'order',
      entityId: order.id,
      entityLabel: shortOrderId(order.id),
      summary: 'Asiakas perui tapahtumamaksun.',
      changes: [{ field: 'status', before: order.status, after: 'CANCELLED' }],
    });
  } catch (err) {
    await reportError('Audit order.payment_cancelled epäonnistui:', err);
  }
  await trySendEmail(`event cancellation ${order.id}`, () => sendEventCancellationEmail(order.id));
  return NextResponse.json({ cancelled: true });
}
