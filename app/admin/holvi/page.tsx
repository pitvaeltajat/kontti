import type { Metadata } from 'next';
import { requireSuperAdmin } from '@/lib/admin-guard';
import { prisma } from '@/lib/prisma';
import { getHolviConnection } from '@/lib/holviConnection';
import {
  HolviConnectionCard,
  type HolviConnectionView,
} from '@/components/admin/holvi-connection';
import { HolviPaymentsTable } from '@/components/admin/holvi-payments-table';

export const metadata: Metadata = { title: 'Holvi' };

const PAYMENT_SELECT = {
  id: true,
  amountCents: true,
  bookingDate: true,
  structuredReference: true,
  unstructuredReference: true,
  counterpartyName: true,
  status: true,
  matchedOrderId: true,
  matchedKammiBookingId: true,
  matchedKammiBooking: { select: { invoiceNumber: true } },
} as const;

export default async function AdminHolviPage() {
  await requireSuperAdmin();

  const [connection, queue, recent, orders, bookingRows] = await Promise.all([
    getHolviConnection(),
    prisma.holviPayment.findMany({
      where: { status: { in: ['UNMATCHED', 'PARTIAL'] } },
      orderBy: { bookingDate: 'desc' },
      select: PAYMENT_SELECT,
    }),
    prisma.holviPayment.findMany({
      where: { status: 'MATCHED' },
      orderBy: { matchedAt: 'desc' },
      take: 5,
      select: PAYMENT_SELECT,
    }),
    prisma.order.findMany({
      where: { status: 'RECEIVED', invoiceNumber: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: { id: true, name: true, email: true, totalCents: true, createdAt: true },
    }),
    prisma.kammiBooking.findMany({
      where: { status: 'PENDING', invoiceNumber: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: {
        id: true,
        invoiceNumber: true,
        name: true,
        email: true,
        totalCents: true,
        startDate: true,
        endDate: true,
      },
    }),
  ]);

  const bookings = bookingRows.flatMap((booking) =>
    booking.invoiceNumber ? [{ ...booking, invoiceNumber: booking.invoiceNumber }] : [],
  );

  const connectionView: HolviConnectionView = connection
    ? {
        status: connection.status,
        companyName: connection.companyName,
        iban: connection.iban,
        lastReconciledAt: connection.lastReconciledAt,
        lastError: connection.lastError,
      }
    : null;

  return (
    <div className="space-y-10">
      <div>
        <h1 className="text-2xl font-bold">Holvi</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Yhdistä yhdistyksen Holvi-tili, niin saapuvat maksut täsmäytetään laskuihin
          automaattisesti viitteen perusteella.
        </p>
      </div>

      <HolviConnectionCard connection={connectionView} />
      <HolviPaymentsTable payments={queue} recent={recent} orders={orders} bookings={bookings} />
    </div>
  );
}
