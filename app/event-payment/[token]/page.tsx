import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { formatCents } from '@/lib/money';
import { formatEventDates } from '@/lib/catalog';
import { canCancelEventRegistration } from '@/lib/event-registration';
import { EventPayment } from '@/components/event-payment';
import { PaymentLinkExpired } from '@/components/payment-link-expired';
import { ClearCartOnSuccess } from '@/components/clear-cart-on-success';
import { formatDate } from '@/lib/dates';

export const metadata: Metadata = { title: 'Tapahtumamaksu' };

export default async function EventPaymentPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const order = await prisma.order.findUnique({
    where: { paymentToken: token },
    include: {
      lines: {
        include: {
          item: {
            select: { isEvent: true, startsAt: true, endsAt: true, registrationDeadline: true },
          },
          participants: {
            select: { id: true, name: true, cancelledAt: true },
            orderBy: { createdAt: 'asc' },
          },
        },
      },
    },
  });
  if (!order) return <PaymentLinkExpired />;
  if (!order.lines.length || order.lines.some((line) => !line.item.isEvent)) notFound();

  const event = order.lines[0].item;
  const eventName = order.lines.map((line) => line.name).join(', ');
  const dates = formatEventDates(event.startsAt, event.endsAt);
  const participants = order.lines.flatMap((line) =>
    line.participants.map((participant) => ({
      id: participant.id,
      name: participant.name,
      cancelled: Boolean(participant.cancelledAt) || order.status === 'CANCELLED',
    })),
  );
  const deadlines = order.lines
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
        total={formatCents(order.totalCents)}
        status={order.status}
        registrationDeadline={registrationDeadline ? formatDate(registrationDeadline) : null}
        canCancel={canCancelEventRegistration(registrationDeadline)}
      />
    </>
  );
}
