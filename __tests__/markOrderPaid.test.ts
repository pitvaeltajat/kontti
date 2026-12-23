import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { orderFindUnique, orderUpdateMany, itemFindMany, itemUpdateMany, transaction } =
  vi.hoisted(() => ({
    orderFindUnique: vi.fn(),
    orderUpdateMany: vi.fn(),
    itemFindMany: vi.fn(),
    itemUpdateMany: vi.fn(),
    transaction: vi.fn(),
  }));

vi.mock('@/lib/prisma', () => ({
  prisma: { $transaction: transaction },
}));

import { markOrderPaid } from '@/lib/orders';

const tx = {
  order: { findUnique: orderFindUnique, updateMany: orderUpdateMany },
  item: { findMany: itemFindMany, updateMany: itemUpdateMany },
};

beforeEach(() => {
  transaction.mockImplementation((fn: (client: typeof tx) => Promise<unknown>) => fn(tx));
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('markOrderPaid with a null payment (manual mark paid)', () => {
  it('is a no-op when the order is already paid', async () => {
    orderFindUnique.mockResolvedValue({ id: 'o1', status: 'PAID', lines: [] });
    orderUpdateMany.mockResolvedValue({ count: 0 });

    const result = await markOrderPaid('o1', null);

    expect(result).toBe(false);
    expect(orderUpdateMany).toHaveBeenCalledWith({
      where: { id: 'o1', status: 'RECEIVED' },
      data: expect.objectContaining({ status: 'PAID' }),
    });
    expect(itemUpdateMany).not.toHaveBeenCalled();
  });

  it('is a no-op for a cancelled order', async () => {
    orderFindUnique.mockResolvedValue({ id: 'o1', status: 'CANCELLED', lines: [] });
    orderUpdateMany.mockResolvedValue({ count: 0 });

    const result = await markOrderPaid('o1', null);

    expect(result).toBe(false);
    expect(itemUpdateMany).not.toHaveBeenCalled();
  });

  it('marks a RECEIVED order paid and decrements finite stock', async () => {
    orderFindUnique.mockResolvedValue({
      id: 'o1',
      status: 'RECEIVED',
      email: null,
      name: null,
      stripeSessionId: null,
      stripeInvoiceId: null,
      lines: [
        { itemId: 'i1', quantity: 2 },
        { itemId: 'i2', quantity: 1 },
      ],
    });
    itemFindMany.mockResolvedValue([
      { id: 'i1', stock: 5 },
      { id: 'i2', stock: null },
    ]);
    itemUpdateMany.mockResolvedValue({ count: 1 });
    orderUpdateMany.mockResolvedValue({ count: 1 });

    const result = await markOrderPaid('o1', null);

    expect(result).toBe(true);
    // Only the finite-stock line is decremented; the unlimited one is skipped.
    expect(itemUpdateMany).toHaveBeenCalledTimes(1);
    expect(itemUpdateMany).toHaveBeenCalledWith({
      where: { id: 'i1', stock: { gte: 2 } },
      data: { stock: { decrement: 2 } },
    });
    expect(orderUpdateMany).toHaveBeenCalledWith({
      where: { id: 'o1', status: 'RECEIVED' },
      data: expect.objectContaining({
        status: 'PAID',
        stripeSessionId: null,
        stripeInvoiceId: null,
        email: null,
        name: null,
      }),
    });
  });

  it('keeps existing Stripe ids and contact details on a null payment', async () => {
    orderFindUnique.mockResolvedValue({
      id: 'o1',
      status: 'RECEIVED',
      email: 'buyer@example.com',
      name: 'Buyer',
      stripeSessionId: 'cs_1',
      stripeInvoiceId: 'in_1',
      lines: [],
    });
    itemFindMany.mockResolvedValue([]);
    orderUpdateMany.mockResolvedValue({ count: 1 });

    await markOrderPaid('o1', null);

    expect(orderUpdateMany).toHaveBeenCalledWith({
      where: { id: 'o1', status: 'RECEIVED' },
      data: expect.objectContaining({
        stripeSessionId: 'cs_1',
        stripeInvoiceId: 'in_1',
        email: 'buyer@example.com',
        name: 'Buyer',
      }),
    });
  });
});

describe('markOrderPaid compare-and-set', () => {
  it('returns false and does not decrement stock when the claim loses the race', async () => {
    orderFindUnique.mockResolvedValue({
      id: 'o1',
      status: 'RECEIVED',
      email: null,
      name: null,
      stripeSessionId: null,
      stripeInvoiceId: null,
      lines: [{ itemId: 'i1', quantity: 2 }],
    });
    orderUpdateMany.mockResolvedValue({ count: 0 });

    const result = await markOrderPaid('o1', null);

    expect(result).toBe(false);
    expect(itemFindMany).not.toHaveBeenCalled();
    expect(itemUpdateMany).not.toHaveBeenCalled();
  });

  it('decrements stock and returns true when the claim wins the race', async () => {
    orderFindUnique.mockResolvedValue({
      id: 'o1',
      status: 'RECEIVED',
      email: null,
      name: null,
      stripeSessionId: null,
      stripeInvoiceId: null,
      lines: [{ itemId: 'i1', quantity: 2 }],
    });
    orderUpdateMany.mockResolvedValue({ count: 1 });
    itemFindMany.mockResolvedValue([{ id: 'i1', stock: 5 }]);
    itemUpdateMany.mockResolvedValue({ count: 1 });

    const result = await markOrderPaid('o1', null);

    expect(result).toBe(true);
    expect(itemUpdateMany).toHaveBeenCalledTimes(1);
    expect(itemUpdateMany).toHaveBeenCalledWith({
      where: { id: 'i1', stock: { gte: 2 } },
      data: { stock: { decrement: 2 } },
    });
  });

  it('throws when the claim wins but the stock guard fails', async () => {
    orderFindUnique.mockResolvedValue({
      id: 'o1',
      status: 'RECEIVED',
      email: null,
      name: null,
      stripeSessionId: null,
      stripeInvoiceId: null,
      lines: [{ itemId: 'i1', quantity: 2 }],
    });
    orderUpdateMany.mockResolvedValue({ count: 1 });
    itemFindMany.mockResolvedValue([{ id: 'i1', stock: 5 }]);
    itemUpdateMany.mockResolvedValue({ count: 0 });

    await expect(markOrderPaid('o1', null)).rejects.toThrow();
  });

  it('returns false and does not claim when the order is missing', async () => {
    orderFindUnique.mockResolvedValue(null);

    const result = await markOrderPaid('o1', null);

    expect(result).toBe(false);
    expect(orderUpdateMany).not.toHaveBeenCalled();
  });
});
