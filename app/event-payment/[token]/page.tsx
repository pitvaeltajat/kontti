import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { formatCents } from '@/lib/money';
import { formatEventDates } from '@/lib/catalog';
import { canCancelEventRegistration } from '@/lib/event-registration';
import { resolveOrderCancelState } from '@/lib/event-cancel';
import { EventPayment } from '@/components/event-payment';
import { OrderPage } from '@/components/order-page';
import { PaymentLinkExpired } from '@/components/payment-link-expired';
import { ClearCartOnSuccess } from '@/components/clear-cart-on-success';
import { formatDate } from '@/lib/dates';

// The token is a bearer capability: never index it and never cache the page.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Tapahtumamaksu',
  robots: { index: false, follow: false },
};

const orderInclude = {
  lines: {
    include: {
      item: {
        select: { isEvent: true, startsAt: true, endsAt: true, registrationDeadline: true },
      },
      participants: {
        select: { id: true, name: true, priceCents: true, cancelledAt: true },
        orderBy: { createdAt: 'asc' },
      },
    },
  },
} as const;

export default async function EventPaymentPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  // Resolve the token by capability. An orderAccessToken opens the customer
  // order page; a paymentToken opens the deferred-payment page. There is no
  // fallback between the two kinds.
  const byOrderAccess = await prisma.order.findUnique({
    where: { orderAccessToken: token },
    include: orderInclude,
  });
  if (byOrderAccess) {
    const deadlines = byOrderAccess.lines
      .filter((line) => line.item.isEvent)
      .map((line) => line.item.registrationDeadline)
      .filter((deadline): deadline is Date => Boolean(deadline));
    const registrationDeadline = deadlines.length
      ? new Date(Math.min(...deadlines.map((value) => value.getTime())))
      : null;
    return (
      <OrderPage
        token={token}
        status={byOrderAccess.status}
        email={byOrderAccess.email}
        cancelState={resolveOrderCancelState(byOrderAccess)}
        lines={byOrderAccess.lines.map((line) => ({
          id: line.id,
          name: line.name,
          quantity: line.quantity,
          priceCents: line.priceCents,
          isEvent: line.item.isEvent,
          participants: line.participants.map((participant) => ({
            id: participant.id,
            name: participant.name,
            priceCents: participant.priceCents,
            cancelled:
              Boolean(participant.cancelledAt) || byOrderAccess.status === 'CANCELLED',
          })),
        }))}
        totalCents={byOrderAccess.totalCents}
        registrationDeadline={registrationDeadline ? formatDate(registrationDeadline) : null}
        canCancel={canCancelEventRegistration(registrationDeadline)}
      />
    );
  }

  const byPayment = await prisma.order.findUnique({
    where: { paymentToken: token },
    include: orderInclude,
  });
  if (!byPayment) return <PaymentLinkExpired />;

  // A paid deferred order has no payment left to make: send the buyer to the
  // canonical order page.
  if (
    (byPayment.status === 'PAID' || byPayment.status === 'COMPLETED') &&
    byPayment.orderAccessToken
  ) {
    redirect(`/event-payment/${encodeURIComponent(byPayment.orderAccessToken)}`);
  }

  if (!byPayment.lines.length || byPayment.lines.some((line) => !line.item.isEvent)) notFound();

  const event = byPayment.lines[0].item;
  const eventName = byPayment.lines.map((line) => line.name).join(', ');
  const dates = formatEventDates(event.startsAt, event.endsAt);
  const participants = byPayment.lines.flatMap((line) =>
    line.participants.map((participant) => ({
      id: participant.id,
      name: participant.name,
      cancelled: Boolean(participant.cancelledAt) || byPayment.status === 'CANCELLED',
    })),
  );
  const deadlines = byPayment.lines
    .map((line) => line.item.registrationDeadline)
    .filter((deadline): deadline is Date => Boolean(deadline));
  const registrationDeadline = deadlines.length
    ? new Date(Math.min(...deadlines.map((value) => value.getTime())))
    : null;

  return (
    <>
      <ClearCartOnSuccess />
      <EventPayment
        token={token}
        eventName={eventName}
        dates={dates}
        participants={participants}
        total={formatCents(byPayment.totalCents)}
        status={byPayment.status}
        registrationDeadline={registrationDeadline ? formatDate(registrationDeadline) : null}
        canCancel={canCancelEventRegistration(registrationDeadline)}
      />
    </>
  );
}
