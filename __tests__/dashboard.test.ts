import { describe, expect, it } from 'vitest';
import {
  DASHBOARD_PERIODS,
  DASHBOARD_PERIOD_LABEL,
  participantCount,
  periodWindow,
  refundForOrder,
} from '@/lib/dashboard';

const NOW = new Date('2026-11-06T12:00:00Z');

describe('periodWindow', () => {
  it('month starts at the first of the current month', () => {
    const window = periodWindow('month', NOW);
    expect(window.gte?.getTime()).toBe(new Date(2026, 10, 1).getTime());
    expect(window.lt).toBeUndefined();
  });

  it('year starts at Jan 1 of the current year', () => {
    const window = periodWindow('year', NOW);
    expect(window.gte?.getTime()).toBe(new Date(2026, 0, 1).getTime());
    expect(window.lt).toBeUndefined();
  });

  it('all has no bounds', () => {
    expect(periodWindow('all', NOW)).toEqual({});
  });

  it('prev-year is the previous calendar year', () => {
    const window = periodWindow('prev-year', NOW);
    expect(window.gte?.getTime()).toBe(new Date(2025, 0, 1).getTime());
    expect(window.lt?.getTime()).toBe(new Date(2026, 0, 1).getTime());
  });
});

describe('refundForOrder', () => {
  it('returns the full total for an order-level refund and ignores participants', () => {
    expect(
      refundForOrder({
        totalCents: 5000,
        refundedAt: new Date('2026-11-01'),
        lines: [{ participants: [{ refundedAt: new Date('2026-11-01'), priceCents: 1000 }] }],
      }),
    ).toBe(5000);
  });

  it('sums each refunded participant price for participant-level refunds', () => {
    expect(
      refundForOrder({
        totalCents: 5000,
        refundedAt: null,
        lines: [
          {
            participants: [
              { refundedAt: new Date('2026-11-01'), priceCents: 800 },
              { refundedAt: null, priceCents: 1200 },
            ],
          },
          { participants: [{ refundedAt: new Date('2026-11-02'), priceCents: 2000 }] },
        ],
      }),
    ).toBe(2800);
  });

  it('is zero without refunds', () => {
    expect(
      refundForOrder({
        totalCents: 5000,
        refundedAt: null,
        lines: [{ participants: [{ refundedAt: null, priceCents: 1000 }] }],
      }),
    ).toBe(0);
  });
});

describe('participantCount', () => {
  it('counts participants when present', () => {
    expect(participantCount({ quantity: 3, participants: [{ id: 'a' }, { id: 'b' }] })).toBe(2);
  });

  it('falls back to quantity when there are no participants', () => {
    expect(participantCount({ quantity: 3, participants: [] })).toBe(3);
  });

  it('falls back to zero', () => {
    expect(participantCount({ quantity: 0, participants: [] })).toBe(0);
  });
});

describe('dashboard period metadata', () => {
  it('lists the three periods with Finnish labels', () => {
    expect(DASHBOARD_PERIODS).toEqual(['month', 'year', 'all']);
    expect(DASHBOARD_PERIOD_LABEL.month).toBe('Kuluva kuukausi');
    expect(DASHBOARD_PERIOD_LABEL.year).toBe('Kuluva vuosi');
    expect(DASHBOARD_PERIOD_LABEL.all).toBe('Kaikki');
  });
});
