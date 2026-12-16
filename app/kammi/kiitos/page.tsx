import type { Metadata } from 'next';
import { CheckCircle2, Clock } from 'lucide-react';
import { prisma } from '@/lib/prisma';
import { toISODate } from '@/lib/kammi';
import { reportError } from '@/lib/reportError';
import { shouldTrackReservation } from '@/lib/analytics';
import { ButtonLink } from '@/components/ui/button-link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ReservationEvent } from '@/components/analytics/reservation-event';

export const metadata: Metadata = { title: 'Kiitos varauksesta' };

async function loadBooking(id: string) {
  try {
    return await prisma.kammiBooking.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        totalCents: true,
        nights: true,
        startDate: true,
        endDate: true,
        tier: true,
      },
    });
  } catch (err) {
    await reportError('Kammi kiitos -sivun varaushaku epäonnistui:', err);
    return null;
  }
}

export default async function KammiThanksPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string | string[]; booking?: string | string[] }>;
}) {
  const params = await searchParams;
  const status = Array.isArray(params.status) ? params.status[0] : params.status;
  const bookingId = Array.isArray(params.booking) ? params.booking[0] : params.booking;
  const free = status === 'free';
  const pending = status === 'pending';
  const invoice = status === 'invoice';

  const booking = bookingId ? await loadBooking(bookingId) : null;

  const title = free
    ? 'Varaus vahvistettu'
    : pending || invoice
      ? 'Varaus vastaanotettu'
      : 'Maksu onnistui';

  const copy = free
    ? 'PitVan käyttöön -varaus on vahvistettu. Avainkaapin koodi ja ohjeet on lähetetty sähköpostiisi.'
    : pending
      ? 'Kämppäisäntä vahvistaa varauksen pian. Saat vahvistuksen ja avainkaapin koodin sähköpostiisi.'
      : invoice
        ? 'Lasku on lähetetty sähköpostiisi. Varaus vahvistuu, kun lasku on maksettu.'
        : 'Varaus on vahvistettu. Avainkaapin koodi ja ohjeet on lähetetty sähköpostiisi.';

  return (
    <div className="container flex justify-center py-12">
      <Card className="w-full max-w-xl">
        <CardHeader className="items-center text-center">
          {pending || invoice ? (
            <Clock className="size-12 text-primary" />
          ) : (
            <CheckCircle2 className="size-12 text-success" />
          )}
          <CardTitle>{title}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col items-center gap-4 text-center">
          {/* GA4 `reservation` fires for every non-cancelled booking (paid, free,
              invoice and pending), because the reservation itself is the conversion
              even when payment or host confirmation happens later. */}
          {booking && shouldTrackReservation(booking.status) && (
            <ReservationEvent
              transactionId={booking.id}
              valueCents={booking.totalCents}
              nights={booking.nights}
              checkIn={toISODate(booking.startDate)}
              checkOut={toISODate(booking.endDate)}
              tier={booking.tier}
            />
          )}
          <p className="text-sm text-muted-foreground">{copy}</p>
          <ButtonLink href="/kammi" variant="cta">
            Takaisin varauskalenteriin
          </ButtonLink>
        </CardContent>
      </Card>
    </div>
  );
}
