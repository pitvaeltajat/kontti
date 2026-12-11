// Kammi booking pace: how many bookings each year had accumulated by each
// month, compared with earlier years. Pure - the data loader feeds it.
//
// A booking counts for the year its stay STARTS in, from the moment it was
// MADE. Point 0 ("Ennakko") is everything made before that year began; point m
// (1-12) is everything made by the end of month m. Mirrors the old
// "Varaustahti" sheet.

export type PaceBooking = {
  /** Stay start date, 'YYYY-MM-DD'. */
  startISO: string;
  /** When the booking was made. */
  madeAt: Date;
  isPitva: boolean;
};

export type PaceGroup = 'all' | 'pitva' | 'other';

export type PaceSeries = {
  year: number;
  /** 13 points: [Ennakko, Jan..Dec]; null past "now" (the line stops there). */
  points: (number | null)[];
};

export type PaceTable = {
  years: PaceSeries[];
  /** Mean of the completed years shown, per point. */
  average: number[];
  averageYears: number[];
};

export type YearTotal = { year: number; pitva: number; other: number };

export const PACE_MONTHS = [
  'Ennakko',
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

/** Helsinki calendar year and month (1-12) of an instant. */
function helsinkiYearMonth(d: Date): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Helsinki',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { year: get('year'), month: get('month') };
}

function inGroup(b: PaceBooking, group: PaceGroup): boolean {
  return group === 'all' || (group === 'pitva') === b.isPitva;
}

/**
 * Pace table for one group. Shows next year plus `pastYears` back from the
 * current one; the average covers the completed years among them.
 */
export function computePace(
  bookings: PaceBooking[],
  group: PaceGroup,
  now: Date,
  pastYears = 5,
): PaceTable {
  const nowYM = helsinkiYearMonth(now);
  const firstYear = nowYM.year - pastYears;
  const lastYear = nowYM.year + 1;

  // counts[year][point] = bookings made exactly at that point (not cumulative).
  const counts = new Map<number, number[]>();
  for (let y = firstYear; y <= lastYear; y++) counts.set(y, new Array(13).fill(0));

  for (const b of bookings) {
    if (!inGroup(b, group)) continue;
    const year = Number(b.startISO.slice(0, 4));
    const row = counts.get(year);
    if (!row) continue;
    const made = helsinkiYearMonth(b.madeAt);
    // Entered after the year ended = a record added afterwards, not a booking
    // made in advance: it says nothing about pace (yearTotals still counts it).
    if (made.year > year) continue;
    row[made.year < year ? 0 : made.month] += 1;
  }

  const years: PaceSeries[] = [];
  for (let y = lastYear; y >= firstYear; y--) {
    const row = counts.get(y)!;
    let sum = 0;
    const points = row.map((n, point) => {
      sum += n;
      // A point exists once its month has started: Ennakko is "now" for next
      // year, month m of the current year exists once we are in month m.
      const reached = point === 0 || y < nowYM.year || (y === nowYM.year && point <= nowYM.month);
      return reached ? sum : null;
    });
    years.push({ year: y, points });
  }

  const completed = years.filter((s) => s.year < nowYM.year);
  const average = Array.from({ length: 13 }, (_, i) =>
    completed.length
      ? Math.round(
          (completed.reduce((acc, s) => acc + (s.points[i] ?? 0), 0) / completed.length) * 10,
        ) / 10
      : 0,
  );

  return { years, average, averageYears: completed.map((s) => s.year) };
}

/** Bookings per stay-start year, split PitVa / others, oldest first. */
export function yearTotals(bookings: PaceBooking[]): YearTotal[] {
  const map = new Map<number, YearTotal>();
  for (const b of bookings) {
    const year = Number(b.startISO.slice(0, 4));
    const row = map.get(year) ?? { year, pitva: 0, other: 0 };
    if (b.isPitva) row.pitva += 1;
    else row.other += 1;
    map.set(year, row);
  }
  return [...map.values()].sort((a, b) => a.year - b.year);
}

/** The old sheet's rule: the organisation mentions PitVa. */
export function looksPitva(text: string | null | undefined): boolean {
  return !!text && /pitva|pitkäjärven vaeltajat/i.test(text);
}
