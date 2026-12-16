import { describe, expect, it } from 'vitest';
import { buildReservationParams, shouldTrackReservation } from '@/lib/analytics';

describe('buildReservationParams', () => {
  it('builds the GA4 reservation payload with euros and ISO dates', () => {
    expect(
      buildReservationParams({
        transactionId: 'bk_123',
        valueCents: 30000,
        nights: 2,
        checkIn: '2027-01-29',
        checkOut: '2027-01-31',
        tier: 'OTHER',
      }),
    ).toEqual({
      transaction_id: 'bk_123',
      currency: 'EUR',
      value: 300,
      nights: 2,
      check_in: '2027-01-29',
      check_out: '2027-01-31',
      tier: 'OTHER',
    });
  });

  it('rounds sub-cent values to the nearest cent', () => {
    // Money is integer cents; this guards the defensive rounding in
    // centsToEuros so a fractional value can never leak sub-cent precision.
    expect(
      buildReservationParams({
        transactionId: 'bk_1',
        valueCents: 1234.6,
        nights: 1,
        checkIn: '2027-02-01',
        checkOut: '2027-02-02',
        tier: 'SCOUT',
      }).value,
    ).toBe(12.35);
  });
});

describe('shouldTrackReservation', () => {
  it('is false for a cancelled booking', () => {
    expect(shouldTrackReservation('CANCELLED')).toBe(false);
  });

  it.each(['CONFIRMED', 'PENDING', 'AWAITING_CONFIRMATION'])(
    'is true for a %s booking',
    (status) => {
      expect(shouldTrackReservation(status)).toBe(true);
    },
  );
});
