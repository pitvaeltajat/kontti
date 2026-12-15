import { describe, expect, it } from 'vitest';
import { computePace, looksPitva, type PaceBooking } from '@/lib/kammiPace';
import { isAdminNavActive } from '@/components/admin/admin-nav-sections';

const b = (startISO: string, made: string, isPitva = false): PaceBooking => ({
  startISO,
  madeAt: new Date(made),
  isPitva,
});

// "Now" is mid-March 2026 (Helsinki).
const now = new Date('2026-03-15T12:00:00Z');

const bookings = [
  b('2026-05-01', '2025-11-02T10:00:00Z'), // made the year before → Ennakko 2026
  b('2026-06-01', '2026-02-10T10:00:00Z', true), // Feb 2026
  b('2026-08-01', '2026-03-01T10:00:00Z'), // Mar 2026
  b('2025-04-01', '2025-01-10T10:00:00Z'), // Jan 2025
  b('2025-09-01', '2025-08-10T10:00:00Z', true), // Aug 2025
  b('2027-01-10', '2026-03-02T10:00:00Z'), // next year, Ennakko
  b('2025-12-30', '2025-12-31T22:30:00Z'), // 00:30 on 1.1.2026 in Helsinki → entered afterwards
];

describe('computePace', () => {
  const all = computePace(bookings, 'all', now, 2);
  const row = (y: number) => all.years.find((s) => s.year === y)!.points;

  it('accumulates by the month the booking was made, Ennakko first', () => {
    expect(row(2026).slice(0, 4)).toEqual([1, 1, 2, 3]);
  });

  it('stops the current year at the current month', () => {
    expect(row(2026)[4]).toBeNull();
    expect(row(2026)[12]).toBeNull();
  });

  it('shows only Ennakko for next year', () => {
    expect(row(2027)[0]).toBe(1);
    expect(row(2027)[1]).toBeNull();
  });

  it('completes past years and leaves out entries made after the year', () => {
    expect(row(2025)).toEqual([0, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2]);
  });

  it('averages only completed years', () => {
    expect(all.averageYears).toEqual([2025, 2024]);
    expect(all.average[12]).toBe(1); // (2 + 0) / 2
  });

  it('splits PitVa from others', () => {
    const pitva = computePace(bookings, 'pitva', now, 2);
    const other = computePace(bookings, 'other', now, 2);
    const at = (t: typeof pitva, y: number) => t.years.find((s) => s.year === y)!.points[3];
    expect(at(pitva, 2026)).toBe(1);
    expect(at(other, 2026)).toBe(2);
  });

  it('leaves the covid years 2021–2022 out of the table and the average', () => {
    const t = computePace([...bookings, b('2022-06-01', '2022-01-10T10:00:00Z')], 'all', now, 5);
    expect(t.years.map((s) => s.year)).toEqual([2027, 2026, 2025, 2024, 2023]);
    expect(t.averageYears).toEqual([2025, 2024, 2023]);
  });
});

describe('looksPitva', () => {
  it('matches the organisation name case-insensitively', () => {
    expect(looksPitva('PitVa: kotkien retki')).toBe(true);
    expect(looksPitva('Pitkäjärven Vaeltajat ry')).toBe(true);
    expect(looksPitva('Helsingin Siniset')).toBe(false);
    expect(looksPitva(null)).toBe(false);
  });
});

describe('admin nav', () => {
  it('highlights Varaustahti, not Varaukset, on the pace page', () => {
    expect(isAdminNavActive('/admin/kammi/pace', '/admin/kammi/pace')).toBe(true);
    expect(isAdminNavActive('/admin/kammi', '/admin/kammi/pace')).toBe(false);
  });
});
