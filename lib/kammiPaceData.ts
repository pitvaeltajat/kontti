import { prisma } from '@/lib/prisma';
import { toISODate } from '@/lib/kammi';
import { fetchKammiCalendarEvents } from '@/lib/googleCalendar';
import { looksPitva, type PaceBooking } from '@/lib/kammiPace';

/** First year of the kammi calendar's booking history. */
const HISTORY_FROM = '2013-01-01';

/**
 * All kammi bookings for the pace report. The kammi calendar is the source of
 * truth: it holds every booking, old form-era ones and Kontti's own. A calendar
 * event that Kontti wrote is replaced by its DB booking, which knows the tier
 * and organisation; a confirmed DB booking whose calendar write failed still
 * counts. An event's creation time is when the booking was made.
 */
export async function loadKammiPaceBookings(now: Date): Promise<PaceBooking[]> {
  const toISO = `${now.getUTCFullYear() + 2}-01-01`;
  const [events, dbBookings] = await Promise.all([
    fetchKammiCalendarEvents(HISTORY_FROM, toISO),
    prisma.kammiBooking.findMany({
      where: { status: { in: ['CONFIRMED', 'AWAITING_CONFIRMATION'] } },
      select: {
        startDate: true,
        createdAt: true,
        tier: true,
        organization: true,
        googleEventId: true,
      },
    }),
  ]);
  const ownEventIds = new Set(dbBookings.map((b) => b.googleEventId).filter(Boolean));

  return [
    ...events
      .filter((e) => !ownEventIds.has(e.id))
      .map((e) => ({
        startISO: e.startISO,
        madeAt: e.created,
        isPitva: looksPitva(e.summary) || looksPitva(e.description),
      })),
    ...dbBookings.map((b) => ({
      startISO: toISODate(b.startDate),
      madeAt: b.createdAt,
      isPitva: b.tier === 'PITVA' || looksPitva(b.organization),
    })),
  ];
}
