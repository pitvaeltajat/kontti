import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { reportError } from '@/lib/reportError';
import { sendEventCancellationLinkEmail, trySendEmail } from '@/lib/emails';
import { publicUrl } from '@/lib/emails/layout';
import { recordAudit } from '@/lib/audit-record';
import { shortOrderId } from '@/lib/audit';
import { canCancelEventRegistration, registrationDeadlineEnd } from '@/lib/event-registration';
import { isValidEmailAddress } from '@/lib/emailAddress';
import { checkRateLimit, clientIp } from '@/lib/rateLimit';

const COOLDOWN_MS = 60_000;
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const TOKEN_LIMIT = 5;
const IP_LIMIT = 10;
const LIMIT_WINDOW_MS = 15 * 60 * 1000;

function rateLimited(retryAfterSeconds: number) {
  return NextResponse.json(
    { error: 'Liian monta pyyntöä. Yritä myöhemmin uudelleen.' },
    { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } },
  );
}

/**
 * Request a reusable cancellation link for a paid event registration. Keyed by
 * the order-page capability in the body (never the URL). The link is emailed to
 * the order's own address; the token is never returned to the caller.
 */
export async function POST(req: Request) {
  const ipLimit = checkRateLimit(`cancel-link:ip:${clientIp(req)}`, IP_LIMIT, LIMIT_WINDOW_MS);
  if (!ipLimit.ok) return rateLimited(ipLimit.retryAfterSeconds);

  let payload: { orderAccessToken?: unknown };
  try {
    payload = (await req.json()) as { orderAccessToken?: unknown };
  } catch {
    return NextResponse.json({ error: 'Virheellinen pyyntö.' }, { status: 400 });
  }
  const orderAccessToken =
    typeof payload.orderAccessToken === 'string' ? payload.orderAccessToken.trim() : '';
  if (!orderAccessToken || orderAccessToken.length > 100) {
    return NextResponse.json({ error: 'Virheellinen pyyntö.' }, { status: 400 });
  }

  const tokenLimit = checkRateLimit(
    `cancel-link:token:${orderAccessToken}`,
    TOKEN_LIMIT,
    LIMIT_WINDOW_MS,
  );
  if (!tokenLimit.ok) return rateLimited(tokenLimit.retryAfterSeconds);

  const order = await prisma.order.findUnique({
    where: { orderAccessToken },
    select: {
      id: true,
      status: true,
      email: true,
      invoiceNumber: true,
      cancellationToken: true,
      cancellationTokenExpiresAt: true,
      lines: {
        select: {
          item: { select: { isEvent: true, registrationDeadline: true } },
          participants: { select: { id: true, cancelledAt: true } },
        },
      },
    },
  });
  if (!order) return NextResponse.json({ error: 'Tilausta ei löydy.' }, { status: 404 });

  const adminRequired = (error: string) =>
    NextResponse.json({ adminRequired: true, error }, { status: 200 });

  if (order.status !== 'PAID' && order.status !== 'COMPLETED') {
    return adminRequired('Peruutuslinkin voi pyytää vasta maksun jälkeen.');
  }
  const eventLines = order.lines.filter((line) => line.item.isEvent);
  if (eventLines.length === 0) {
    return adminRequired('Tämä ei ole tapahtumailmoittautuminen.');
  }
  const activeParticipants = eventLines
    .flatMap((line) => line.participants)
    .filter((participant) => !participant.cancelledAt);
  if (activeParticipants.length === 0) {
    return adminRequired('Ilmoittautumisessa ei ole peruttavia osallistujia.');
  }
  if (!isValidEmailAddress(order.email)) {
    return adminRequired('Tilauksella ei ole kelvollista sähköpostiosoitetta.');
  }
  const deadlines = eventLines
    .map((line) => line.item.registrationDeadline)
    .filter((deadline): deadline is Date => Boolean(deadline));
  const deadline = deadlines.length
    ? new Date(Math.min(...deadlines.map((value) => value.getTime())))
    : null;
  if (!canCancelEventRegistration(deadline)) {
    return adminRequired('Ilmoittautumisen peruutusaika on päättynyt.');
  }

  const now = new Date();
  const deadlineEnd = registrationDeadlineEnd(deadline);
  const maxExpiry = new Date(now.getTime() + TOKEN_TTL_MS);
  const expiresAt = deadlineEnd && deadlineEnd < maxExpiry ? deadlineEnd : maxExpiry;

  // Reuse a still-valid token; otherwise mint a fresh one.
  const reuse =
    Boolean(order.cancellationToken) &&
    Boolean(order.cancellationTokenExpiresAt) &&
    order.cancellationTokenExpiresAt! > now;
  const token = reuse ? order.cancellationToken! : randomUUID();

  // Durable per-order cooldown: only one request may claim the send window.
  const cutoff = new Date(now.getTime() - COOLDOWN_MS);
  const claimed = await prisma.order.updateMany({
    where: {
      id: order.id,
      status: { in: ['PAID', 'COMPLETED'] },
      OR: [{ cancellationLinkSentAt: null }, { cancellationLinkSentAt: { lt: cutoff } }],
    },
    data: {
      cancellationLinkSentAt: now,
      ...(reuse ? {} : { cancellationToken: token, cancellationTokenExpiresAt: expiresAt }),
    },
  });
  if (claimed.count !== 1) {
    return NextResponse.json(
      { error: 'Peruutuslinkki lähetettiin juuri. Yritä hetken kuluttua uudelleen.' },
      { status: 429, headers: { 'Retry-After': '60' } },
    );
  }

  const mode = order.invoiceNumber ? 'invoice' : 'stripe';
  const cancellationUrl = `${publicUrl()}/event-cancel/${encodeURIComponent(token)}`;
  await trySendEmail(`cancellation link ${order.id}`, () =>
    sendEventCancellationLinkEmail(order.id, cancellationUrl, mode),
  );

  try {
    await recordAudit({
      actor: { type: 'CUSTOMER' },
      action: 'event.cancellation_link_requested',
      entityType: 'order',
      entityId: order.id,
      entityLabel: shortOrderId(order.id),
      summary: `Asiakas pyysi peruutuslinkin (${shortOrderId(order.id)}).`,
      changes: null,
    });
  } catch (err) {
    await reportError('Audit event.cancellation_link_requested epäonnistui:', err);
  }

  return NextResponse.json({ sent: true });
}
