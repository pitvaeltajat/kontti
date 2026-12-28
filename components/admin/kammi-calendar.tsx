import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { KammiBooking } from '@prisma/client';
import { Badge } from '@/components/ui/badge';
import { STATUS_REGISTRY } from '@/components/ui/status-badge';
import { monthWeeks, shiftMonth, toISODate } from '@/lib/kammi';
import { formatDate, formatDateRange } from '@/lib/dates';
import { cn } from '@/lib/cn';

export type CalendarBooking = Pick<
  KammiBooking,
  'id' | 'startDate' | 'endDate' | 'status' | 'name' | 'organization' | 'holdExpiresAt'
>;

/** A PENDING booking with a hold window is a Stripe checkout still in progress. */
export const isHold = (b: Pick<KammiBooking, 'status' | 'holdExpiresAt'>) =>
  b.status === 'PENDING' && b.holdExpiresAt !== null;

const WEEKDAYS = [
  ['ma', 'maanantai'],
  ['ti', 'tiistai'],
  ['ke', 'keskiviikko'],
  ['to', 'torstai'],
  ['pe', 'perjantai'],
  ['la', 'lauantai'],
  ['su', 'sunnuntai'],
] as const;

const MONTHS = [
  'Tammikuu',
  'Helmikuu',
  'Maaliskuu',
  'Huhtikuu',
  'Toukokuu',
  'Kesäkuu',
  'Heinäkuu',
  'Elokuu',
  'Syyskuu',
  'Lokakuu',
  'Marraskuu',
  'Joulukuu',
];

function monthLabel(month: string) {
  const [y, m] = month.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

function statusMeta(b: CalendarBooking) {
  if (isHold(b)) return { label: 'Maksu kesken (pito)', variant: 'warning' as const };
  return STATUS_REGISTRY.kammi[b.status];
}

const who = (b: CalendarBooking) => b.organization || b.name || 'Varaus';

function BookingChip({ b, day }: { b: CalendarBooking; day: string }) {
  const start = toISODate(b.startDate);
  const end = toISODate(b.endDate);
  const meta = statusMeta(b);
  const marker = day === start ? 'tulo' : day === end ? 'lähtö' : null;
  return (
    <Link
      href={`/admin/kammi/${b.id}`}
      className="block rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      aria-label={`${who(b)}, ${formatDateRange(start, end)}, ${meta.label}${marker ? `, ${marker}` : ''}`}
    >
      <Badge
        variant={meta.variant}
        className={cn(
          'w-full truncate',
          isHold(b) && 'border-dashed border-warning-foreground/40',
          b.status === 'CANCELLED' && 'line-through',
          day === end && 'opacity-60',
        )}
      >
        <span className="truncate">
          {marker === 'lähtö' ? '← ' : ''}
          {who(b)}
        </span>
      </Badge>
    </Link>
  );
}

/** An event entered straight into the Google calendar; Kontti has no booking for it. */
export type ExternalEvent = { id: string; startISO: string; endISO: string; summary: string };

export const EXTERNAL_META = { label: 'Google-kalenteri', variant: 'default' } as const;

const eventTitle = (e: ExternalEvent) => e.summary || 'Varaus';

function EventChip({ e, day }: { e: ExternalEvent; day: string }) {
  const marker = day === e.startISO ? 'tulo' : day === e.endISO ? 'lähtö' : null;
  return (
    <Badge
      variant={EXTERNAL_META.variant}
      title={eventTitle(e)}
      className={cn('w-full truncate', day === e.endISO && 'opacity-60')}
    >
      <span className="truncate" aria-hidden="true">
        {marker === 'lähtö' ? '← ' : ''}
        {eventTitle(e)}
      </span>
      <span className="sr-only">
        {`${eventTitle(e)}, ${formatDateRange(e.startISO, e.endISO)}, ${EXTERNAL_META.label}${marker ? `, ${marker}` : ''}`}
      </span>
    </Badge>
  );
}

/**
 * Month grid of Kammi bookings and external calendar events. A booking shows on each night it holds and,
 * faded, on its departure morning, so changeover days read at a glance.
 */
export function KammiCalendar({
  month,
  today,
  bookings,
  events,
  hrefFor,
}: {
  month: string;
  today: string;
  bookings: CalendarBooking[];
  events: ExternalEvent[];
  hrefFor: (month: string) => string;
}) {
  const weeks = monthWeeks(month);
  const onDay = (day: string) =>
    bookings.filter((b) => {
      const start = toISODate(b.startDate);
      const end = toISODate(b.endDate);
      return start <= day && day <= end;
    });
  const inMonth = bookings
    .filter((b) => toISODate(b.startDate) <= `${month}-31` && toISODate(b.endDate) > `${month}-01`)
    .map((b) => ({ start: toISODate(b.startDate), booking: b, event: null }));
  const eventsInMonth = events
    .filter((e) => e.startISO <= `${month}-31` && e.endISO > `${month}-01`)
    .map((e) => ({ start: e.startISO, booking: null, event: e }));
  const monthItems = [...inMonth, ...eventsInMonth].sort((a, b) => a.start.localeCompare(b.start));

  return (
    <section aria-labelledby="kammi-calendar-heading" className="mb-8">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="kammi-calendar-heading" className="text-lg font-semibold" aria-live="polite">
          {monthLabel(month)}
        </h2>
        <nav aria-label="Kuukausi" className="flex items-center gap-1">
          <Link
            href={hrefFor(shiftMonth(month, -1))}
            className="rounded-md border p-1.5 hover:bg-muted"
            aria-label={`Edellinen kuukausi (${monthLabel(shiftMonth(month, -1))})`}
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </Link>
          <Link
            href={hrefFor(today.slice(0, 7))}
            className="rounded-md border px-2.5 py-1 text-sm hover:bg-muted"
          >
            Tänään
          </Link>
          <Link
            href={hrefFor(shiftMonth(month, 1))}
            className="rounded-md border p-1.5 hover:bg-muted"
            aria-label={`Seuraava kuukausi (${monthLabel(shiftMonth(month, 1))})`}
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </Link>
        </nav>
      </div>

      {/* Wide screens: the month grid. */}
      <table className="hidden w-full table-fixed border-collapse text-sm sm:table">
        <caption className="sr-only">Kammin varaukset, {monthLabel(month)}</caption>
        <thead>
          <tr>
            {WEEKDAYS.map(([short, long]) => (
              <th
                key={short}
                scope="col"
                className="pb-1 text-xs font-medium text-muted-foreground"
              >
                <abbr title={long} className="no-underline">
                  {short}
                </abbr>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0]}>
              {week.map((day) => {
                const dayBookings = onDay(day);
                const dayEvents = events.filter((e) => e.startISO <= day && day <= e.endISO);
                const outside = !day.startsWith(month);
                return (
                  <td
                    key={day}
                    className={cn(
                      'h-24 border p-1 align-top',
                      outside && 'bg-muted/40 text-muted-foreground',
                    )}
                    aria-current={day === today ? 'date' : undefined}
                  >
                    <div
                      className={cn(
                        'mb-1 text-xs',
                        day === today &&
                          'inline-flex size-5 items-center justify-center rounded-full bg-primary font-semibold text-primary-foreground',
                      )}
                    >
                      <span aria-hidden="true">{Number(day.slice(8))}</span>
                      <span className="sr-only">{formatDate(day)}</span>
                    </div>
                    {dayBookings.length + dayEvents.length > 0 && (
                      <ul className="space-y-0.5">
                        {dayBookings.map((b) => (
                          <li key={b.id}>
                            <BookingChip b={b} day={day} />
                          </li>
                        ))}
                        {dayEvents.map((e) => (
                          <li key={e.id}>
                            <EventChip e={e} day={day} />
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      {/* Phones: the month's bookings as a list. */}
      <div className="sm:hidden">
        {monthItems.length === 0 ? (
          <p className="text-sm text-muted-foreground">Ei varauksia tässä kuussa.</p>
        ) : (
          <ul className="space-y-2">
            {monthItems.map(({ booking: b, event: e }) => {
              if (e) {
                return (
                  <li
                    key={e.id}
                    className="flex items-center justify-between gap-2 rounded-md border p-3 text-sm"
                  >
                    <span className="min-w-0">
                      <span className="block font-medium">
                        {formatDateRange(e.startISO, e.endISO)}
                      </span>
                      <span className="block truncate text-muted-foreground">{eventTitle(e)}</span>
                    </span>
                    <Badge variant={EXTERNAL_META.variant}>{EXTERNAL_META.label}</Badge>
                  </li>
                );
              }
              const meta = statusMeta(b);
              return (
                <li key={b.id}>
                  <Link
                    href={`/admin/kammi/${b.id}`}
                    className="flex items-center justify-between gap-2 rounded-md border p-3 text-sm hover:bg-muted"
                  >
                    <span className="min-w-0">
                      <span className="block font-medium">
                        {formatDateRange(toISODate(b.startDate), toISODate(b.endDate))}
                      </span>
                      <span className="block truncate text-muted-foreground">{who(b)}</span>
                    </span>
                    <Badge variant={meta.variant}>{meta.label}</Badge>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
