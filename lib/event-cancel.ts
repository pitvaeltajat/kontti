import type { OrderStatus } from '@prisma/client';
import { canCancelEventRegistration } from '@/lib/event-registration';

/** How a paid event order was settled, which decides the refund wording. */
export type CancelMode = 'stripe' | 'invoice';

export type CancelParticipantView = {
  id: string;
  name: string;
  priceCents: number;
  cancelled: boolean;
};

type CancelLineView = {
  item: { isEvent: boolean; registrationDeadline: Date | null };
  participants: { id: string; name: string; priceCents: number; cancelledAt: Date | null }[];
};

export type CancelOrderView = {
  status: OrderStatus;
  stripeSessionId: string | null;
  invoiceNumber: string | null;
  refundedAt: Date | null;
  cancellationTokenExpiresAt: Date | null;
  lines: CancelLineView[];
};

export type CancelPageState =
  | { kind: 'expired' }
  | { kind: 'done'; mode: CancelMode; participants: CancelParticipantView[]; refundedCents: number }
  | { kind: 'after-deadline'; mode: CancelMode; participants: CancelParticipantView[] }
  | { kind: 'admin-required' }
  | { kind: 'form'; mode: CancelMode; participants: CancelParticipantView[] };

/**
 * The self-issued invoice wins over a Stripe session: an order that carries an
 * invoiceNumber is settled as an admin credit, never a Stripe refund. This
 * resolves the ambiguity of an order that has both.
 */
export function cancelMode(order: {
  stripeSessionId: string | null;
  invoiceNumber: string | null;
}): CancelMode | null {
  if (order.invoiceNumber) return 'invoice';
  if (order.stripeSessionId) return 'stripe';
  return null;
}

function eventParticipants(order: { lines: CancelLineView[] }): CancelParticipantView[] {
  return order.lines
    .filter((line) => line.item.isEvent)
    .flatMap((line) =>
      line.participants.map((participant) => ({
        id: participant.id,
        name: participant.name,
        priceCents: participant.priceCents,
        cancelled: Boolean(participant.cancelledAt),
      })),
    );
}

/** The earliest registration deadline across the order's event lines. */
export function eventDeadline(order: { lines: CancelLineView[] }): Date | null {
  const deadlines = order.lines
    .filter((line) => line.item.isEvent)
    .map((line) => line.item.registrationDeadline)
    .filter((deadline): deadline is Date => Boolean(deadline));
  return deadlines.length
    ? new Date(Math.min(...deadlines.map((value) => value.getTime())))
    : null;
}

/**
 * Resolve the confirmation page state for a cancellation token. Pure so the
 * page and its tests share one source of truth; the GET never mutates.
 */
export function resolveCancelPageState(
  order: CancelOrderView | null,
  now = new Date(),
): CancelPageState {
  if (!order) return { kind: 'expired' };
  if (!order.cancellationTokenExpiresAt || order.cancellationTokenExpiresAt <= now) {
    return { kind: 'expired' };
  }
  const mode = cancelMode(order);
  const participants = eventParticipants(order);
  if (order.status === 'CANCELLED') {
    if (!mode) return { kind: 'expired' };
    return {
      kind: 'done',
      mode,
      participants,
      refundedCents: participants
        .filter((participant) => participant.cancelled)
        .reduce((sum, participant) => sum + participant.priceCents, 0),
    };
  }
  if (order.status !== 'PAID' && order.status !== 'COMPLETED') return { kind: 'expired' };
  if (order.refundedAt) return { kind: 'expired' };
  if (!canCancelEventRegistration(eventDeadline(order), now)) {
    if (!mode) return { kind: 'expired' };
    return { kind: 'after-deadline', mode, participants };
  }
  if (!mode) return { kind: 'admin-required' };
  return { kind: 'form', mode, participants };
}

export type OrderCancelState =
  | { kind: 'received' }
  | { kind: 'request'; mode: CancelMode }
  | { kind: 'after-deadline' }
  | { kind: 'none' };

/**
 * What the paid order page offers: the RECEIVED direct cancel, the
 * "request a cancellation link" button, the after-deadline admin contact, or
 * nothing (cancelled / not an event order).
 */
export function resolveOrderCancelState(
  order: {
    status: OrderStatus;
    stripeSessionId: string | null;
    invoiceNumber: string | null;
    lines: CancelLineView[];
  },
  now = new Date(),
): OrderCancelState {
  if (order.status === 'RECEIVED') return { kind: 'received' };
  if (order.status !== 'PAID' && order.status !== 'COMPLETED') return { kind: 'none' };
  if (!canCancelEventRegistration(eventDeadline(order), now)) return { kind: 'after-deadline' };
  return { kind: 'request', mode: cancelMode(order) ?? 'stripe' };
}

export type CancellationLinkRequestResult =
  | { ok: true }
  | { ok: false; adminRequired: boolean; error: string };

/** Ask the server to email a reusable cancellation link. Never returns the token. */
export async function requestCancellationLink(
  orderAccessToken: string,
): Promise<CancellationLinkRequestResult> {
  try {
    const response = await fetch('/api/event-payment/cancellation-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderAccessToken }),
    });
    const data = (await response.json()) as {
      sent?: boolean;
      adminRequired?: boolean;
      error?: string;
    };
    if (response.ok && data.sent) return { ok: true };
    return {
      ok: false,
      adminRequired: Boolean(data.adminRequired),
      error: data.error ?? 'Peruutuslinkkiä ei voitu lähettää.',
    };
  } catch {
    return {
      ok: false,
      adminRequired: false,
      error: 'Peruutuslinkkiä ei voitu lähettää. Tarkista yhteys ja yritä uudelleen.',
    };
  }
}
