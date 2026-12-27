import { reportError } from '@/lib/reportError';
import { prisma } from '@/lib/prisma';
import { getStripe } from '@/lib/stripe';

export type CancelParticipantResult =
  | { ok: true; participantName: string; orderCancelled: boolean; refundedCents: number }
  | { ok: false; error: string; status: number };

class CancelError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const CANCELLABLE = ['RECEIVED', 'PAID', 'COMPLETED'] as const;

export type CancellableStatus = (typeof CANCELLABLE)[number];

const participantSelect = {
  id: true,
  name: true,
  priceCents: true,
  cancelledAt: true,
  refundedAt: true,
  orderLine: {
    select: {
      id: true,
      quantity: true,
      itemId: true,
      item: { select: { stock: true } },
      order: {
        select: {
          id: true,
          status: true,
          totalCents: true,
          stripeSessionId: true,
          invoiceNumber: true,
        },
      },
    },
  },
} as const;

type ParticipantForCancel = {
  id: string;
  name: string;
  priceCents: number;
  cancelledAt: Date | null;
  refundedAt: Date | null;
  orderLine: {
    id: string;
    quantity: number;
    itemId: string;
    item: { stock: number | null };
    order: {
      id: string;
      status: string;
      totalCents: number;
      stripeSessionId: string | null;
      invoiceNumber: string | null;
    };
  };
};

function assertCancellable(
  participant: ParticipantForCancel,
  orderId: string | undefined,
  allowedStatuses: readonly CancellableStatus[],
) {
  const order = participant.orderLine.order;
  if (orderId && order.id !== orderId) {
    throw new CancelError('Ilmoittautumista ei löydy.', 404);
  }
  if (!allowedStatuses.includes(order.status as CancellableStatus)) {
    throw new CancelError('Ilmoittautumista ei voi enää perua.', 400);
  }
  if (order.status === 'RECEIVED' && order.invoiceNumber) {
    throw new CancelError('Laskullisen ilmoittautumisen voi perua vain kokonaan.', 400);
  }
  if (participant.cancelledAt) {
    throw new CancelError('Ilmoittautuminen on jo peruttu.', 400);
  }
}

/**
 * Removes one participant from an event order, reducing the line quantity and
 * order total. With `refund` and a paid Stripe checkout, refunds that
 * participant's share first. Callers decide the refund: the admin chooses it
 * explicitly, and customer-initiated cancellations never refund automatically.
 *
 * `allowedStatuses` restricts which order statuses may be cancelled (default:
 * every cancellable status). The public route passes `['RECEIVED']` so a paid
 * order can only be cancelled by the admin; the check is repeated inside the
 * transaction so a concurrent payment cannot slip through.
 */
export async function cancelParticipantRegistration(
  participantId: string,
  options: { refund: boolean; orderId?: string; allowedStatuses?: readonly CancellableStatus[] },
): Promise<CancelParticipantResult> {
  const allowedStatuses = options.allowedStatuses ?? CANCELLABLE;
  let participant: ParticipantForCancel | null;
  try {
    participant = await prisma.participant.findUnique({
      where: { id: participantId },
      select: participantSelect,
    });
    if (!participant) throw new CancelError('Ilmoittautumista ei löydy.', 404);
    assertCancellable(participant, options.orderId, allowedStatuses);
  } catch (error) {
    if (error instanceof CancelError)
      return { ok: false, error: error.message, status: error.status };
    await reportError('Ilmoittautumisen peruminen epäonnistui:', error);
    return { ok: false, error: 'Ilmoittautumisen peruminen epäonnistui.', status: 500 };
  }

  const order = participant.orderLine.order;
  // Capture the price once so the Stripe refund and the order-total decrement
  // can never disagree, even if the participant's price changes concurrently.
  const participantPriceCents = participant.priceCents;
  let refundedCents = 0;
  if (
    options.refund &&
    (order.status === 'PAID' || order.status === 'COMPLETED') &&
    order.totalCents > 0 &&
    participantPriceCents > 0
  ) {
    if (!order.stripeSessionId) {
      return { ok: false, error: 'Maksun palautus pitää käsitellä ylläpidossa.', status: 400 };
    }
    try {
      const session = await getStripe().checkout.sessions.retrieve(order.stripeSessionId, {
        expand: ['payment_intent'],
      });
      const paymentIntent = session.payment_intent;
      const paymentIntentId =
        typeof paymentIntent === 'string' ? paymentIntent : (paymentIntent?.id ?? null);
      if (!paymentIntentId) throw new Error('Maksun tunnistetta ei löytynyt.');
      await getStripe().refunds.create(
        { payment_intent: paymentIntentId, amount: participantPriceCents },
        { idempotencyKey: `event-registration-refund:${order.id}:${participant.id}` },
      );
      refundedCents = participantPriceCents;
    } catch (error) {
      await reportError('Tapahtumamaksun osapalautus epäonnistui:', error);
      return {
        ok: false,
        error: 'Maksua ei voitu palauttaa automaattisesti. Ota yhteyttä ylläpitoon.',
        status: 502,
      };
    }
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      // Serialize concurrent cancellations on the same order. Without this lock
      // two cancellations of different participants both read the same order
      // total and the second write loses the first decrement (and can miss the
      // final CANCELLED transition).
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${order.id} FOR UPDATE`;

      const current = await tx.participant.findUnique({
        where: { id: participant.id },
        select: participantSelect,
      });
      if (!current) throw new CancelError('Ilmoittautumista ei löydy.', 404);
      assertCancellable(current, options.orderId, allowedStatuses);

      const line = current.orderLine;
      const cancelled = await tx.participant.updateMany({
        where: { id: current.id, orderLineId: line.id, cancelledAt: null },
        data: {
          cancelledAt: new Date(),
          ...(refundedCents > 0 ? { refundedAt: new Date() } : {}),
        },
      });
      if (cancelled.count !== 1) throw new CancelError('Ilmoittautuminen on jo peruttu.', 400);

      await tx.orderLine.update({
        where: { id: line.id },
        data: { quantity: Math.max(0, line.quantity - 1) },
      });

      if (
        (line.order.status === 'PAID' || line.order.status === 'COMPLETED') &&
        line.item.stock !== null
      ) {
        await tx.item.update({
          where: { id: line.itemId },
          data: { stock: { increment: 1 } },
        });
      }

      // Re-read the order under the lock so the decrement is applied to the
      // latest committed total, not the value read before the lock.
      const orderRow = await tx.order.findUnique({
        where: { id: line.order.id },
        select: { totalCents: true },
      });
      const remainingLines = await tx.orderLine.findMany({
        where: { orderId: line.order.id },
        select: { quantity: true },
      });
      const orderCancelled = !remainingLines.some((remaining) => remaining.quantity > 0);
      await tx.order.update({
        where: { id: line.order.id },
        data: {
          totalCents: Math.max(
            0,
            (orderRow?.totalCents ?? line.order.totalCents) - participantPriceCents,
          ),
          ...(orderCancelled ? { status: 'CANCELLED' as const } : {}),
        },
      });

      return {
        orderCancelled,
        originalStatus: line.order.status,
        stripeSessionId: line.order.stripeSessionId,
        orderId: line.order.id,
      };
    });

    if (result.originalStatus === 'RECEIVED' && result.stripeSessionId) {
      try {
        const session = await getStripe().checkout.sessions.retrieve(result.stripeSessionId);
        if (session.status === 'open') await getStripe().checkout.sessions.expire(session.id);
      } catch (error) {
        await reportError('Vanhan checkout-istunnon sulkeminen epäonnistui:', error);
      }
      await prisma.order.update({
        where: { id: result.orderId },
        data: { stripeSessionId: null },
      });
    }

    return {
      ok: true,
      participantName: participant.name,
      orderCancelled: result.orderCancelled,
      refundedCents,
    };
  } catch (error) {
    if (error instanceof CancelError)
      return { ok: false, error: error.message, status: error.status };
    await reportError('Ilmoittautumisen peruminen epäonnistui:', error);
    return { ok: false, error: 'Ilmoittautumisen peruminen epäonnistui.', status: 500 };
  }
}

export type RefundPaymentResult =
  { ok: true; refundedCents: number } | { ok: false; error: string; status: number };

function isChargeAlreadyRefunded(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'charge_already_refunded'
  );
}

async function refundStripePayment(
  stripeSessionId: string | null,
  amount: number,
  idempotencyKey: string,
): Promise<RefundPaymentResult> {
  if (!stripeSessionId) {
    return { ok: false, error: 'Maksun palautus pitää käsitellä ylläpidossa.', status: 400 };
  }
  try {
    const session = await getStripe().checkout.sessions.retrieve(stripeSessionId, {
      expand: ['payment_intent.latest_charge'],
    });
    const paymentIntent = session.payment_intent;
    const paymentIntentId =
      typeof paymentIntent === 'string' ? paymentIntent : (paymentIntent?.id ?? null);
    if (!paymentIntentId) throw new Error('Maksun tunnistetta ei löytynyt.');
    if (typeof paymentIntent !== 'string') {
      const latestCharge = paymentIntent?.latest_charge;
      if (
        typeof latestCharge === 'object' &&
        latestCharge !== null &&
        latestCharge.refunded === true
      ) {
        return { ok: true, refundedCents: amount };
      }
    }
    await getStripe().refunds.create(
      { payment_intent: paymentIntentId, amount },
      { idempotencyKey },
    );
    return { ok: true, refundedCents: amount };
  } catch (error) {
    if (isChargeAlreadyRefunded(error)) {
      return { ok: true, refundedCents: amount };
    }
    await reportError('Maksun palautus epäonnistui:', error);
    return {
      ok: false,
      error: 'Maksua ei voitu palauttaa. Yritä uudelleen tai käsittele palautus Stripen kautta.',
      status: 502,
    };
  }
}

/** Refunds one cancelled participant's share; does not change the order. */
export async function refundParticipantPayment(
  participantId: string,
): Promise<RefundPaymentResult> {
  const participant = await prisma.participant.findUnique({
    where: { id: participantId },
    select: {
      priceCents: true,
      cancelledAt: true,
      refundedAt: true,
      orderLine: {
        select: {
          order: {
            select: {
              id: true,
              totalCents: true,
              paidAt: true,
              stripeSessionId: true,
              refundedAt: true,
            },
          },
        },
      },
    },
  });
  if (!participant) return { ok: false, error: 'Ilmoittautumista ei löydy.', status: 404 };
  if (!participant.cancelledAt) {
    return { ok: false, error: 'Ilmoittautumista ei ole peruttu.', status: 400 };
  }
  if (participant.refundedAt) {
    return { ok: false, error: 'Maksu on jo palautettu.', status: 400 };
  }
  const order = participant.orderLine.order;
  if (order.refundedAt) {
    return { ok: false, error: 'Maksu on jo palautettu.', status: 400 };
  }
  if (!order.paidAt || participant.priceCents <= 0) {
    return { ok: false, error: 'Tilauksella ei ole palautettavaa maksua.', status: 400 };
  }
  const result = await refundStripePayment(
    order.stripeSessionId,
    participant.priceCents,
    `event-registration-refund:${order.id}:${participantId}`,
  );
  if (!result.ok) return result;

  try {
    await prisma.participant.update({
      where: { id: participantId },
      data: { refundedAt: new Date() },
    });
  } catch (error) {
    await reportError('Palautuksen kirjaaminen epäonnistui:', error);
    return {
      ok: false,
      error: 'Maksu palautettiin, mutta kirjausta ei voitu tallentaa. Tarkista ilmoittautuminen.',
      status: 500,
    };
  }

  return result;
}

/** Refunds the remaining total of a cancelled order; does not change its status. */
export async function refundOrderPayment(orderId: string): Promise<RefundPaymentResult> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, totalCents: true, paidAt: true, stripeSessionId: true },
  });
  if (!order) return { ok: false, error: 'Tilausta ei löydy.', status: 404 };
  if (!order.paidAt || order.totalCents <= 0) {
    return { ok: false, error: 'Tilauksella ei ole palautettavaa maksua.', status: 400 };
  }
  return refundStripePayment(
    order.stripeSessionId,
    order.totalCents,
    `event-registration-refund:${order.id}:full`,
  );
}
