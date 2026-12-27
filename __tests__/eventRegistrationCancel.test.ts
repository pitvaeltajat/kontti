import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { participantFindUnique, transaction, orderUpdate, getStripe, reportError } = vi.hoisted(
  () => ({
    participantFindUnique: vi.fn(),
    transaction: vi.fn(),
    orderUpdate: vi.fn(),
    getStripe: vi.fn(),
    reportError: vi.fn(),
  }),
);

vi.mock('@/lib/prisma', () => ({
  prisma: {
    participant: { findUnique: participantFindUnique },
    order: { update: orderUpdate },
    $transaction: transaction,
  },
}));
vi.mock('@/lib/stripe', () => ({ getStripe }));
vi.mock('@/lib/reportError', () => ({ reportError }));

import { cancelParticipantRegistration } from '@/lib/event-registration-cancel';

const tx = {
  $queryRaw: vi.fn(),
  participant: { findUnique: vi.fn(), updateMany: vi.fn() },
  orderLine: { update: vi.fn(), findMany: vi.fn() },
  item: { update: vi.fn() },
  order: { findUnique: vi.fn(), update: vi.fn() },
};

function participant(overrides: Record<string, unknown> = {}) {
  return {
    id: 'p1',
    name: 'Aatu',
    priceCents: 1000,
    cancelledAt: null,
    refundedAt: null,
    orderLine: {
      id: 'line-1',
      quantity: 2,
      itemId: 'item-1',
      item: { stock: null },
      order: {
        id: 'order-1',
        status: 'RECEIVED',
        totalCents: 3000,
        stripeSessionId: null,
        invoiceNumber: null,
      },
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  transaction.mockImplementation((fn: (client: typeof tx) => Promise<unknown>) => fn(tx));
  tx.$queryRaw.mockResolvedValue([]);
  tx.participant.updateMany.mockResolvedValue({ count: 1 });
  tx.orderLine.update.mockResolvedValue({});
  tx.item.update.mockResolvedValue({});
  tx.order.update.mockResolvedValue({});
  orderUpdate.mockResolvedValue({});
  reportError.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('cancelParticipantRegistration', () => {
  it('locks the order and decrements the total from the value re-read under the lock', async () => {
    participantFindUnique.mockResolvedValue(participant());
    tx.participant.findUnique.mockResolvedValue(participant());
    // A concurrent cancellation already reduced the total to 2000; the lock
    // makes this transaction read that value instead of the stale 3000.
    tx.order.findUnique.mockResolvedValue({ totalCents: 2000 });
    tx.orderLine.findMany.mockResolvedValue([{ quantity: 1 }]);

    const result = await cancelParticipantRegistration('p1', { refund: false });

    expect(result.ok).toBe(true);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'order-1' },
      data: { totalCents: 1000 },
    });
  });

  it('marks the order CANCELLED when the last participant is removed', async () => {
    participantFindUnique.mockResolvedValue(participant());
    tx.participant.findUnique.mockResolvedValue(participant());
    tx.order.findUnique.mockResolvedValue({ totalCents: 1000 });
    tx.orderLine.findMany.mockResolvedValue([{ quantity: 0 }]);

    const result = await cancelParticipantRegistration('p1', { refund: false });

    expect(result.ok).toBe(true);
    expect(result.ok && result.orderCancelled).toBe(true);
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'order-1' },
      data: { totalCents: 0, status: 'CANCELLED' },
    });
  });

  it('rejects a PAID order when allowedStatuses is restricted to RECEIVED', async () => {
    participantFindUnique.mockResolvedValue(
      participant({
        orderLine: {
          ...participant().orderLine,
          order: { ...participant().orderLine.order, status: 'PAID' },
        },
      }),
    );

    const result = await cancelParticipantRegistration('p1', {
      refund: false,
      allowedStatuses: ['RECEIVED'],
    });

    expect(result).toEqual({ ok: false, error: 'Ilmoittautumista ei voi enää perua.', status: 400 });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('allows a PAID order by default (admin behaviour unchanged)', async () => {
    participantFindUnique.mockResolvedValue(
      participant({
        orderLine: {
          ...participant().orderLine,
          order: { ...participant().orderLine.order, status: 'PAID' },
        },
      }),
    );
    tx.participant.findUnique.mockResolvedValue(
      participant({
        orderLine: {
          ...participant().orderLine,
          order: { ...participant().orderLine.order, status: 'PAID' },
        },
      }),
    );
    tx.order.findUnique.mockResolvedValue({ totalCents: 2000 });
    tx.orderLine.findMany.mockResolvedValue([{ quantity: 1 }]);

    const result = await cancelParticipantRegistration('p1', { refund: false });

    expect(result.ok).toBe(true);
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
