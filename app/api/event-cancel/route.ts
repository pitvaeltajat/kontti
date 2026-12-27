import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { reportError } from '@/lib/reportError';
import { cancelParticipantRegistration } from '@/lib/event-registration-cancel';
import { canCancelEventRegistration } from '@/lib/event-registration';
import { recordAudit } from '@/lib/audit-record';
import { shortOrderId } from '@/lib/audit';
import { sendInvoiceCreditRequestAdminEmail, trySendEmail } from '@/lib/emails';
import { checkRateLimit, clientIp } from '@/lib/rateLimit';

const TOKEN_LIMIT = 10;
const IP_LIMIT = 20;
const LIMIT_WINDOW_MS = 15 * 60 * 1000;

function rateLimited(retryAfterSeconds: number) {
  return NextResponse.json(
    { error: 'Liian monta pyyntöä. Yritä myöhemmin uudelleen.' },
    { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } },
  );
}

async function audit(action: string, orderId: string, summary: string) {
  try {
    await recordAudit({
      actor: { type: 'CUSTOMER' },
      action,
      entityType: 'order',
      entityId: orderId,
      entityLabel: shortOrderId(orderId),
      summary,
      changes: null,
    });
  } catch (err) {
    await reportError(`Audit ${action} epäonnistui:`, err);
  }
}

/**
 * Consume a reusable cancellation link: cancel the selected participants of a
 * paid event order. The token is not consumed, so the link keeps working until
 * it expires or the order reaches a terminal state.
 */
export async function POST(req: Request) {
  const ipLimit = checkRateLimit(`event-cancel:ip:${clientIp(req)}`, IP_LIMIT, LIMIT_WINDOW_MS);
  if (!ipLimit.ok) return rateLimited(ipLimit.retryAfterSeconds);

  let payload: { token?: unknown; participantIds?: unknown };
  try {
    payload = (await req.json()) as { token?: unknown; participantIds?: unknown };
  } catch {
    return NextResponse.json({ error: 'Virheellinen pyyntö.' }, { status: 400 });
  }
  const token = typeof payload.token === 'string' ? payload.token.trim() : '';
  if (!token || token.length > 100) {
    return NextResponse.json({ error: 'Virheellinen pyyntö.' }, { status: 400 });
  }
  const tokenLimit = checkRateLimit(`event-cancel:token:${token}`, TOKEN_LIMIT, LIMIT_WINDOW_MS);
  if (!tokenLimit.ok) return rateLimited(tokenLimit.retryAfterSeconds);

  const rawIds = Array.isArray(payload.participantIds) ? payload.participantIds : [];
  const requested = [
    ...new Set(
      rawIds.filter(
        (id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 100,
      ),
    ),
  ];
  if (requested.length === 0) {
    return NextResponse.json({ error: 'Valitse vähintään yksi osallistuja.' }, { status: 400 });
  }

  const order = await prisma.order.findUnique({
    where: { cancellationToken: token },
    select: {
      id: true,
      status: true,
      stripeSessionId: true,
      invoiceNumber: true,
      refundedAt: true,
      cancellationTokenExpiresAt: true,
      lines: {
        select: {
          item: { select: { isEvent: true, registrationDeadline: true } },
          participants: {
            select: {
              id: true,
              name: true,
              priceCents: true,
              cancelledAt: true,
              refundedAt: true,
            },
            orderBy: { createdAt: 'asc' },
          },
        },
      },
    },
  });
  if (!order) return NextResponse.json({ error: 'Peruutuslinkkiä ei löydy.' }, { status: 404 });

  const now = new Date();
  if (!order.cancellationTokenExpiresAt || order.cancellationTokenExpiresAt <= now) {
    return NextResponse.json({ error: 'Peruutuslinkki on vanhentunut.' }, { status: 400 });
  }
  if (order.status !== 'PAID' && order.status !== 'COMPLETED') {
    return NextResponse.json({ error: 'Ilmoittautumista ei voi enää perua.' }, { status: 400 });
  }
  if (order.refundedAt) {
    return NextResponse.json({ error: 'Maksu on jo palautettu.' }, { status: 400 });
  }
  const eventLines = order.lines.filter((line) => line.item.isEvent);
  const deadlines = eventLines
    .map((line) => line.item.registrationDeadline)
    .filter((deadline): deadline is Date => Boolean(deadline));
  const deadline = deadlines.length
    ? new Date(Math.min(...deadlines.map((value) => value.getTime())))
    : null;
  if (!canCancelEventRegistration(deadline)) {
    return NextResponse.json(
      { error: 'Ilmoittautumisen peruutusaika on päättynyt.' },
      { status: 400 },
    );
  }

  // Every supplied id must belong to this order, checked before any mutation.
  const allParticipants = order.lines.flatMap((line) => line.participants);
  const byId = new Map(allParticipants.map((participant) => [participant.id, participant]));
  if (requested.some((id) => !byId.has(id))) {
    return NextResponse.json({ error: 'Tuntematon osallistuja.' }, { status: 400 });
  }

  const toCancel = requested.filter((id) => !byId.get(id)!.cancelledAt);
  const skipped = requested.filter((id) => Boolean(byId.get(id)!.cancelledAt));

  // Recompute the payment mode at consume time. An invoiceNumber means the order
  // is settled as an admin credit, even if it also carries a Stripe session.
  const mode = order.invoiceNumber ? 'invoice' : order.stripeSessionId ? 'stripe' : 'other';
  if (mode === 'other') {
    return NextResponse.json(
      { adminRequired: true, error: 'Peruutus ja mahdollinen hyvitys hoidetaan ylläpidossa.' },
      { status: 200 },
    );
  }

  const cancelled: string[] = [];
  const failed: { id: string; error: string }[] = [];
  const invoiceNames: string[] = [];
  let refundedCents = 0;
  let orderCancelled = false;

  for (const id of toCancel) {
    const result = await cancelParticipantRegistration(id, {
      refund: mode === 'stripe',
      orderId: order.id,
    });
    if (!result.ok) {
      failed.push({ id, error: result.error });
      if (mode === 'stripe' && result.status === 502) {
        await audit(
          'event.self_service_refund_failed',
          order.id,
          `Itsepalvelupalautus epäonnistui (${shortOrderId(order.id)}).`,
        );
      }
      continue;
    }
    cancelled.push(id);
    refundedCents += result.refundedCents;
    if (result.orderCancelled) orderCancelled = true;
    await audit(
      'event.self_service_cancel',
      order.id,
      `Asiakas perui ilmoittautumisen itse (${shortOrderId(order.id)}).`,
    );
    if (result.refundedCents > 0) {
      await audit(
        'event.self_service_refund',
        order.id,
        `Asiakas sai palautuksen (${shortOrderId(order.id)}).`,
      );
    }
    if (mode === 'invoice') {
      const participant = byId.get(id);
      if (participant) invoiceNames.push(participant.name);
    }
  }

  if (mode === 'invoice' && cancelled.length > 0) {
    await audit(
      'event.self_service_invoice_credit_requested',
      order.id,
      `Asiakas pyysi laskun hyvitystä (${shortOrderId(order.id)}).`,
    );
    await trySendEmail(`invoice credit request ${order.id}`, () =>
      sendInvoiceCreditRequestAdminEmail(order.id, invoiceNames),
    );
  }
  if (orderCancelled) {
    await audit(
      'event.self_service_order_cancelled',
      order.id,
      `Tilaus peruttiin itsepalveluna (${shortOrderId(order.id)}).`,
    );
  }

  const state = await prisma.order.findUnique({
    where: { id: order.id },
    select: {
      status: true,
      lines: {
        select: {
          item: { select: { isEvent: true } },
          participants: {
            select: { id: true, name: true, cancelledAt: true, refundedAt: true },
            orderBy: { createdAt: 'asc' },
          },
        },
      },
    },
  });

  // Success only when at least one cancellation landed, or nothing needed
  // cancelling (all requested were already cancelled). If every attempt failed —
  // for example a refund error — the caller must not report success.
  const ok = failed.length === 0 || cancelled.length > 0;

  return NextResponse.json({
    ok,
    cancelled,
    skipped,
    failed,
    refundedCents,
    orderCancelled,
    ...(ok ? {} : { error: failed[0]?.error ?? 'Ilmoittautumista ei voitu perua.' }),
    state: {
      status: state?.status ?? order.status,
      participants: (state?.lines ?? [])
        .filter((line) => line.item.isEvent)
        .flatMap((line) =>
          line.participants.map((participant) => ({
            id: participant.id,
            name: participant.name,
            cancelled: Boolean(participant.cancelledAt),
            refunded: Boolean(participant.refundedAt),
          })),
        ),
    },
  });
}
