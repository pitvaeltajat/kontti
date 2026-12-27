import type { Metadata } from 'next';
import { prisma } from '@/lib/prisma';
import { formatEventDates } from '@/lib/catalog';
import { resolveCancelPageState } from '@/lib/event-cancel';
import { EventCancel } from '@/components/event-cancel';
import {
  CancelAdminRequired,
  CancelAfterDeadline,
  CancelDone,
  CancelLinkExpired,
} from '@/components/event-cancel-states';

// The token is a bearer capability: never index it and never cache the page.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Peru ilmoittautuminen',
  robots: { index: false, follow: false },
};

export default async function EventCancelPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const order = await prisma.order.findUnique({
    where: { cancellationToken: token },
    select: {
      id: true,
      status: true,
      stripeSessionId: true,
      invoiceNumber: true,
      refundedAt: true,
      cancellationTokenExpiresAt: true,
      totalCents: true,
      lines: {
        select: {
          name: true,
          item: {
            select: { isEvent: true, startsAt: true, endsAt: true, registrationDeadline: true },
          },
          participants: {
            select: { id: true, name: true, priceCents: true, cancelledAt: true },
            orderBy: { createdAt: 'asc' },
          },
        },
      },
    },
  });

  if (!order) return <CancelLinkExpired />;

  const state = resolveCancelPageState(order);
  if (state.kind === 'expired') return <CancelLinkExpired />;
  if (state.kind === 'after-deadline') return <CancelAfterDeadline />;
  if (state.kind === 'admin-required') return <CancelAdminRequired />;

  const eventLines = order.lines.filter((line) => line.item.isEvent);
  const eventName = eventLines.map((line) => line.name).join(', ');
  const dates = formatEventDates(eventLines[0]?.item.startsAt, eventLines[0]?.item.endsAt);

  if (state.kind === 'done') {
    return (
      <CancelDone
        mode={state.mode}
        eventName={eventName}
        dates={dates}
        participants={state.participants}
        refundedCents={state.refundedCents}
      />
    );
  }

  return (
    <EventCancel
      key={state.participants.map((participant) => `${participant.id}:${participant.cancelled}`).join(',')}
      token={token}
      mode={state.mode}
      eventName={eventName}
      dates={dates}
      totalCents={order.totalCents}
      participants={state.participants}
    />
  );
}
