import { describe, expect, it } from 'vitest';
import {
  cancelMode,
  eventDeadline,
  resolveCancelPageState,
  resolveOrderCancelState,
  type CancelOrderView,
} from '@/lib/event-cancel';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T12:00:00.000Z');

function order(overrides: Partial<CancelOrderView> = {}): CancelOrderView {
  return {
    status: 'PAID',
    stripeSessionId: 'cs_1',
    invoiceNumber: null,
    refundedAt: null,
    cancellationTokenExpiresAt: new Date(NOW.getTime() + DAY_MS),
    lines: [
      {
        item: { isEvent: true, registrationDeadline: null },
        participants: [
          { id: 'p1', name: 'Aatu', priceCents: 1000, cancelledAt: null },
          { id: 'p2', name: 'Bertta', priceCents: 1500, cancelledAt: null },
        ],
      },
    ],
    ...overrides,
  };
}

describe('cancelMode', () => {
  it('returns stripe when only a Stripe session is present', () => {
    expect(cancelMode({ stripeSessionId: 'cs_1', invoiceNumber: null })).toBe('stripe');
  });
  it('returns invoice when only an invoiceNumber is present', () => {
    expect(cancelMode({ stripeSessionId: null, invoiceNumber: '2026-0001' })).toBe('invoice');
  });
  it('prefers the invoice over a Stripe session when both are present', () => {
    expect(cancelMode({ stripeSessionId: 'cs_1', invoiceNumber: '2026-0001' })).toBe('invoice');
  });
  it('returns null when neither is present', () => {
    expect(cancelMode({ stripeSessionId: null, invoiceNumber: null })).toBeNull();
  });
});

describe('eventDeadline', () => {
  it('returns the earliest deadline across the event lines', () => {
    const deadline = eventDeadline({
      lines: [
        {
          item: { isEvent: true, registrationDeadline: new Date('2026-06-10') },
          participants: [],
        },
        {
          item: { isEvent: true, registrationDeadline: new Date('2026-06-05') },
          participants: [],
        },
      ],
    });
    expect(deadline).toEqual(new Date('2026-06-05'));
  });
  it('ignores non-event lines and missing deadlines', () => {
    const deadline = eventDeadline({
      lines: [
        {
          item: { isEvent: false, registrationDeadline: new Date('2026-01-01') },
          participants: [],
        },
        { item: { isEvent: true, registrationDeadline: null }, participants: [] },
      ],
    });
    expect(deadline).toBeNull();
  });
});

describe('resolveCancelPageState', () => {
  it('expires a missing order', () => {
    expect(resolveCancelPageState(null, NOW)).toEqual({ kind: 'expired' });
  });

  it('expires an order without a valid token expiry', () => {
    expect(resolveCancelPageState(order({ cancellationTokenExpiresAt: null }), NOW)).toEqual({
      kind: 'expired',
    });
    expect(
      resolveCancelPageState(
        order({ cancellationTokenExpiresAt: new Date(NOW.getTime() - 1) }),
        NOW,
      ),
    ).toEqual({ kind: 'expired' });
  });

  it('expires a RECEIVED order', () => {
    expect(resolveCancelPageState(order({ status: 'RECEIVED' }), NOW)).toEqual({ kind: 'expired' });
  });

  it('expires an order whose payment was already refunded', () => {
    expect(resolveCancelPageState(order({ refundedAt: new Date() }), NOW)).toEqual({
      kind: 'expired',
    });
  });

  it('returns the form state for a paid order before the deadline', () => {
    expect(resolveCancelPageState(order(), NOW)).toEqual({
      kind: 'form',
      mode: 'stripe',
      participants: [
        { id: 'p1', name: 'Aatu', priceCents: 1000, cancelled: false },
        { id: 'p2', name: 'Bertta', priceCents: 1500, cancelled: false },
      ],
    });
  });

  it('returns done for a cancelled order and sums the refunded participants', () => {
    const state = resolveCancelPageState(
      order({
        status: 'CANCELLED',
        lines: [
          {
            item: { isEvent: true, registrationDeadline: null },
            participants: [
              { id: 'p1', name: 'Aatu', priceCents: 1000, cancelledAt: new Date() },
              { id: 'p2', name: 'Bertta', priceCents: 1500, cancelledAt: null },
            ],
          },
        ],
      }),
      NOW,
    );
    expect(state).toEqual({
      kind: 'done',
      mode: 'stripe',
      participants: [
        { id: 'p1', name: 'Aatu', priceCents: 1000, cancelled: true },
        { id: 'p2', name: 'Bertta', priceCents: 1500, cancelled: false },
      ],
      refundedCents: 1000,
    });
  });

  it('returns after-deadline once the registration window has closed', () => {
    const state = resolveCancelPageState(
      order({
        lines: [
          {
            item: { isEvent: true, registrationDeadline: new Date('2020-01-01') },
            participants: [],
          },
        ],
      }),
      NOW,
    );
    expect(state).toEqual({ kind: 'after-deadline', mode: 'stripe', participants: [] });
  });

  it('returns admin-required when the order has no payment path', () => {
    const state = resolveCancelPageState(
      order({ stripeSessionId: null, invoiceNumber: null }),
      NOW,
    );
    expect(state).toEqual({ kind: 'admin-required' });
  });
});

describe('resolveOrderCancelState', () => {
  const lines = [
    {
      item: { isEvent: true, registrationDeadline: null },
      participants: [
        { id: 'p1', name: 'Aatu', priceCents: 1000, cancelledAt: null },
      ],
    },
  ];

  it('offers the direct cancel for a RECEIVED order', () => {
    expect(
      resolveOrderCancelState(
        { status: 'RECEIVED', stripeSessionId: 'cs_1', invoiceNumber: null, lines },
        NOW,
      ),
    ).toEqual({ kind: 'received' });
  });

  it('offers nothing for a non-paid order', () => {
    expect(
      resolveOrderCancelState(
        { status: 'CANCELLED', stripeSessionId: 'cs_1', invoiceNumber: null, lines },
        NOW,
      ),
    ).toEqual({ kind: 'none' });
  });

  it('requests a link for a paid order before the deadline', () => {
    expect(
      resolveOrderCancelState(
        { status: 'PAID', stripeSessionId: 'cs_1', invoiceNumber: null, lines },
        NOW,
      ),
    ).toEqual({ kind: 'request', mode: 'stripe' });
  });

  it('uses the invoice mode when the order was invoice-paid', () => {
    expect(
      resolveOrderCancelState(
        { status: 'COMPLETED', stripeSessionId: null, invoiceNumber: '2026-0001', lines },
        NOW,
      ),
    ).toEqual({ kind: 'request', mode: 'invoice' });
  });

  it('points to the admin after the deadline', () => {
    expect(
      resolveOrderCancelState(
        {
          status: 'PAID',
          stripeSessionId: 'cs_1',
          invoiceNumber: null,
          lines: [
            {
              item: { isEvent: true, registrationDeadline: new Date('2020-01-01') },
              participants: [],
            },
          ],
        },
        NOW,
      ),
    ).toEqual({ kind: 'after-deadline' });
  });
});
