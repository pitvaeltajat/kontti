import type { Metadata } from 'next';
import type { KammiBooking } from '@prisma/client';
import Link from 'next/link';
import { CalendarDays } from 'lucide-react';
import { prisma } from '@/lib/prisma';
import { formatCents } from '@/lib/money';
import {
  addDays,
  toISODate,
  todayISO,
  kammiTierLabel,
  kammiConfirmCopy,
  monthWeeks,
} from '@/lib/kammi';
import { fetchKammiCalendarEvents, kammiCalendarConfigured } from '@/lib/googleCalendar';
import { reportError } from '@/lib/reportError';
import { requireSuperAdmin } from '@/lib/admin-guard';
import { cancelKammiBookingAction, confirmKammiBookingAction } from '@/lib/actions/kammi';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { FormButton } from '@/components/admin/form-button';
import { formatDate } from '@/lib/dates';
import {
  EXTERNAL_META,
  KammiCalendar,
  isHold,
  type ExternalEvent,
} from '@/components/admin/kammi-calendar';
import { cn } from '@/lib/cn';

export const metadata: Metadata = { title: 'Kammi' };

const fi = (d: Date) => formatDate(toISODate(d));

/** Status filter; the chips double as the calendar's colour legend. */
const FILTERS = [
  { value: 'active', label: 'Voimassa', variant: 'outline' },
  { value: 'CONFIRMED', label: 'Vahvistettu', variant: 'success' },
  { value: 'PENDING', label: 'Maksu odottaa', variant: 'warning' },
  { value: 'HOLD', label: 'Maksu kesken (pito)', variant: 'warning' },
  { value: 'AWAITING_CONFIRMATION', label: 'Odottaa vahvistusta', variant: 'outline' },
  { value: 'CALENDAR', ...EXTERNAL_META },
  { value: 'CANCELLED', label: 'Peruutettu', variant: 'secondary' },
  { value: 'all', label: 'Kaikki', variant: 'outline' },
] as const;
type Filter = (typeof FILTERS)[number]['value'];

function matches(filter: Filter, b: Pick<KammiBooking, 'status' | 'holdExpiresAt'>) {
  if (filter === 'all') return true;
  if (filter === 'active') return b.status !== 'CANCELLED';
  if (filter === 'HOLD') return isHold(b);
  if (filter === 'PENDING') return b.status === 'PENDING' && !isHold(b);
  return b.status === filter;
}

/**
 * Events in [fromISO, toISO) that were entered straight into the Google
 * calendar, or null when it could not be read. Kontti's own bookings are left
 * out: they are already shown from the database.
 */
async function loadExternalEvents(
  fromISO: string,
  toISO: string,
  bookings: Pick<KammiBooking, 'status' | 'googleEventId'>[],
): Promise<ExternalEvent[] | null> {
  if (!kammiCalendarConfigured()) return [];
  // A cancelled booking's event should be gone; if one lingers it still blocks
  // the dates, so let it show.
  const own = new Set(bookings.filter((b) => b.status !== 'CANCELLED').map((b) => b.googleEventId));
  try {
    return (await fetchKammiCalendarEvents(fromISO, toISO)).filter((e) => !own.has(e.id));
  } catch (error) {
    await reportError('Kammi-kalenterin haku ylläpitoon epäonnistui:', error);
    return null;
  }
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function AdminKammiPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSuperAdmin();
  const params = await searchParams;
  const today = todayISO();
  const monthParam = first(params.month);
  const month =
    monthParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam) ? monthParam : today.slice(0, 7);
  const statusParam = first(params.status);
  const filter: Filter = FILTERS.some((f) => f.value === statusParam)
    ? (statusParam as Filter)
    : 'active';
  const href = (next: { month?: string; status?: Filter }) => {
    const q = new URLSearchParams({ month: next.month ?? month, status: next.status ?? filter });
    return `/admin/kammi?${q}`;
  };

  const allBookings = await prisma.kammiBooking.findMany({
    orderBy: [{ startDate: 'asc' }, { createdAt: 'desc' }],
  });
  const bookings = allBookings.filter((b) => matches(filter, b));
  const days = monthWeeks(month).flat();
  const showEvents = filter === 'active' || filter === 'all' || filter === 'CALENDAR';
  const events = showEvents
    ? await loadExternalEvents(days[0], addDays(days[days.length - 1], 1), allBookings)
    : [];

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-bold">Kammin varauskalenteri</h1>
        {filter !== 'CALENDAR' && (
          <Badge variant="secondary">{bookings.length} varausta Kontissa</Badge>
        )}
      </div>
      <nav aria-label="Suodata tilan mukaan" className="mb-4">
        <ul className="flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <li key={f.value}>
              <Link
                href={href({ status: f.value })}
                aria-current={filter === f.value ? 'true' : undefined}
                className={cn(
                  'inline-block rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  filter === f.value && 'ring-2 ring-primary ring-offset-1',
                )}
              >
                <Badge
                  variant={f.variant}
                  className={cn(f.value === 'HOLD' && 'border-dashed border-warning-foreground/40')}
                >
                  {f.label}
                </Badge>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {events === null && (
        <p
          role="alert"
          className="mb-4 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning"
        >
          Google-kalenterin tapahtumia ei voitu hakea. Kalenterista voi puuttua varauksia.
        </p>
      )}
      <KammiCalendar
        month={month}
        today={today}
        bookings={bookings}
        events={events ?? []}
        hrefFor={(m) => href({ month: m })}
      />
      {filter !== 'CALENDAR' && (
        <h2 className="mb-3 text-lg font-semibold">Kontin varaukset aikajärjestyksessä</h2>
      )}
      {filter === 'CALENDAR' ? null : bookings.length === 0 ? (
        <EmptyState
          icon={<CalendarDays className="size-6" />}
          title="Ei varauksia"
          description="Valitulla suodattimella ei löydy varauksia."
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
                <StatusBadge
                  status={b.status}
                  kind="kammi"
                  label={isHold(b) ? 'Maksu kesken (pito)' : undefined}
                />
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
                      confirm={kammiConfirmCopy(b, `${fi(b.startDate)}–${fi(b.endDate)}`).confirm}
                    >
                      {kammiConfirmCopy(b, '').button}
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
