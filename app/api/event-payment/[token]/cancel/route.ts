import { reportError } from '@/lib/reportError';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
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
  const order = await prisma.order.findUnique({
    where: { paymentToken: token },
    select: {
      id: true,
      status: true,
      lines: { select: { item: { select: { registrationDeadline: true } } } },
    },
  });
  if (!order) return NextResponse.json({ error: 'Maksulinkkiä ei löydy.' }, { status: 404 });
  if (!['RECEIVED', 'PAID', 'COMPLETED'].includes(order.status)) {
    return NextResponse.json({ error: 'Ilmoittautumista ei voi enää perua.' }, { status: 400 });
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

  await prisma.order.updateMany({
    where: { id: order.id, status: { in: ['RECEIVED', 'PAID', 'COMPLETED'] } },
    data: { status: 'CANCELLED' },
  });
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
