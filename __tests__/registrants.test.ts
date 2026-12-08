import { afterEach, describe, expect, it, vi } from 'vitest';

const { findUnique, participantUpdate, refundsCreate, sessionsRetrieve } = vi.hoisted(() => ({
  findUnique: vi.fn(),
  participantUpdate: vi.fn(),
  refundsCreate: vi.fn(),
  sessionsRetrieve: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: { participant: { findUnique, update: participantUpdate } },
}));

vi.mock('@/lib/stripe', () => ({
  getStripe: () => ({
    checkout: { sessions: { retrieve: sessionsRetrieve } },
    refunds: { create: refundsCreate },
  }),
}));

import { registrantStatus, type RegistrantRow } from '@/components/admin/registrants-table';
import { formatAnswer } from '@/lib/questions';
import { refundParticipantPayment } from '@/lib/event-registration-cancel';

function row(overrides: Partial<RegistrantRow> = {}): RegistrantRow {
  return {
    id: 'r1',
    participantId: null,
    orderId: 'o1',
    name: 'Testi',
    email: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    status: 'PAID',
    answers: {},
    orderPaidAt: null,
    orderStripeSessionId: null,
    orderTotalCents: 0,
    participantCancelled: false,
    participantCancelledAt: null,
    participantPriceCents: 0,
    participantRefundedAt: null,
    ...overrides,
  };
}

describe('registrantStatus', () => {
  it('marks a refunded participant as REFUNDED', () => {
    expect(registrantStatus(row({ participantRefundedAt: '2026-01-02T00:00:00.000Z' }))).toBe(
      'REFUNDED',
    );
  });

  it('passes through RECEIVED and CANCELLED', () => {
    expect(registrantStatus(row({ status: 'RECEIVED' }))).toBe('RECEIVED');
    expect(registrantStatus(row({ status: 'CANCELLED' }))).toBe('CANCELLED');
  });

  it('defaults to PAID for paid and legacy completed orders', () => {
    expect(registrantStatus(row({ status: 'PAID' }))).toBe('PAID');
    expect(registrantStatus(row({ status: 'COMPLETED' }))).toBe('PAID');
  });

  it('prefers REFUNDED over the order status', () => {
    expect(
      registrantStatus(
        row({ status: 'CANCELLED', participantRefundedAt: '2026-01-02T00:00:00.000Z' }),
      ),
    ).toBe('REFUNDED');
  });
});

describe('formatAnswer', () => {
  it('formats the answer shapes shown in the registrants table', () => {
    expect(formatAnswer('Aatu')).toBe('Aatu');
    expect(formatAnswer(['Pipo', 'Kassi'])).toBe('Pipo, Kassi');
    expect(formatAnswer({ chips: ['Kasvis'], text: 'Ei pähkinöitä' })).toBe(
      'Kasvis — Ei pähkinöitä',
    );
  });
});

describe('refundParticipantPayment', () => {
  afterEach(() => {
    findUnique.mockReset();
    participantUpdate.mockReset();
    refundsCreate.mockReset();
    sessionsRetrieve.mockReset();
  });

  it('refunds exactly the participant price, not the order total', async () => {
    findUnique.mockResolvedValue({
      priceCents: 1500,
      cancelledAt: new Date('2026-01-01T00:00:00.000Z'),
      refundedAt: null,
      orderLine: {
        order: {
          id: 'o1',
          totalCents: 3000,
          paidAt: new Date('2026-01-01T00:00:00.000Z'),
          stripeSessionId: 'cs_123',
          refundedAt: null,
        },
      },
    });
    sessionsRetrieve.mockResolvedValue({
      payment_intent: { id: 'pi_123', latest_charge: { refunded: false } },
    });
    refundsCreate.mockResolvedValue({ id: 're_123' });
    participantUpdate.mockResolvedValue({});

    const result = await refundParticipantPayment('p1');

    expect(result).toEqual({ ok: true, refundedCents: 1500 });
    expect(refundsCreate).toHaveBeenCalledWith(
      { payment_intent: 'pi_123', amount: 1500 },
      { idempotencyKey: 'event-registration-refund:o1:p1' },
    );
    expect(participantUpdate).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { refundedAt: expect.any(Date) },
    });
  });
});
