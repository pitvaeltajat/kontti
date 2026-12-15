import type { Metadata } from 'next';
import Link from 'next/link';
import { CalendarDays } from 'lucide-react';
import { prisma } from '@/lib/prisma';
import { formatCents } from '@/lib/money';
import { toISODate, kammiTierLabel } from '@/lib/kammi';
import { requireSuperAdmin } from '@/lib/admin-guard';
import { cancelKammiBookingAction, confirmKammiBookingAction } from '@/lib/actions/kammi';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { FormButton } from '@/components/admin/form-button';
import { formatDate } from '@/lib/dates';

export const metadata: Metadata = { title: 'Kammi' };

const fi = (d: Date) => formatDate(toISODate(d));

export default async function AdminKammiPage() {
  await requireSuperAdmin();
  const bookings = await prisma.kammiBooking.findMany({
    orderBy: [{ startDate: 'asc' }, { createdAt: 'desc' }],
  });

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-bold">Kammin varauskalenteri</h1>
        <Badge variant="secondary">{bookings.length} varausta</Badge>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        Kaikki varaukset aikajärjestyksessä. Perutut varaukset näkyvät historiassa.
      </p>
      {bookings.length === 0 ? (
        <EmptyState
          icon={<CalendarDays className="size-6" />}
          title="Ei varauksia vielä"
          description="Kun varauksia tulee, ne näkyvät tässä aikajärjestyksessä."
        />
      ) : (
        <div className="space-y-3">
          {bookings.map((b) => (
            <div
              key={b.id}
              className="flex flex-wrap items-start justify-between gap-3 rounded-lg border bg-card p-4 shadow-sm"
            >
              <div className="min-w-0 text-sm">
                <p className="font-semibold">
                  <Link
                    href={`/admin/kammi/${b.id}`}
                    className="underline-offset-4 hover:underline"
                  >
                    {fi(b.startDate)} – {fi(b.endDate)}
                  </Link>
                  <span className="ml-2 font-normal text-muted-foreground">
                    {b.nights} yötä · {kammiTierLabel(b.tier)}
                  </span>
                </p>
                <p className="mt-0.5 text-muted-foreground">
                  {b.name ?? 'Ei nimeä'}
                  {b.organization ? ` · ${b.organization}` : ''}
                  {b.email ? ` · ${b.email}` : ''}
                  {b.phone ? ` · ${b.phone}` : ''}
                </p>
                {b.eventInfo && <p className="mt-1 text-muted-foreground">{b.eventInfo}</p>}
                {b.hostQuestions && (
                  <p className="mt-1 text-muted-foreground">
                    <span className="font-medium text-foreground">Viesti kämppäisännälle:</span>{' '}
                    {b.hostQuestions}
                  </p>
                )}
                {b.billingEmail && (
                  <p className="mt-1 text-xs text-muted-foreground">Laskutus: {b.billingEmail}</p>
                )}
                {b.invoiceNumber && (
                  <a
                    href={`/admin/invoices/kammi/${b.id}`}
                    target="_blank"
                    rel="noopener"
                    className="mt-1 inline-block text-xs font-medium underline underline-offset-4"
                  >
                    Lasku {b.invoiceNumber}
                  </a>
                )}
              </div>
              <div className="flex items-center gap-3">
                <StatusBadge status={b.status} kind="kammi" />
                <span className="font-bold">
                  {b.totalCents === 0 ? 'Maksuton' : formatCents(b.totalCents)}
                </span>
                {(b.status === 'AWAITING_CONFIRMATION' ||
                  (b.status === 'PENDING' && b.invoiceNumber)) && (
                  <form action={confirmKammiBookingAction}>
                    <input type="hidden" name="id" value={b.id} />
                    <FormButton
                      size="sm"
                      variant="cta"
                      confirm={{
                        title: 'Vahvista varaus',
                        description: `Vahvistetaanko varaus ${fi(b.startDate)}–${fi(b.endDate)}? Varaajalle lähetetään vahvistus ja ovikoodi.`,
                        confirmLabel: 'Vahvista varaus',
                        cancelLabel: 'Älä vahvista',
                        tone: 'default',
                      }}
                    >
                      Vahvista
                    </FormButton>
                  </form>
                )}
                {b.status !== 'CANCELLED' && (
                  <form action={cancelKammiBookingAction}>
                    <input type="hidden" name="id" value={b.id} />
                    <FormButton
                      size="sm"
                      variant="ghost"
                      confirm={{
                        title: 'Peru varaus',
                        description: `Perutaanko varaus ${fi(b.startDate)}–${fi(b.endDate)}? Päivät vapautuvat.`,
                        confirmLabel: 'Peru varaus',
                        cancelLabel: 'Älä peru',
                        tone: 'destructive',
                      }}
                    >
                      Peru
                    </FormButton>
                  </form>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
