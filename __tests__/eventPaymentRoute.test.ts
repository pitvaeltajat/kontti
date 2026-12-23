import { afterEach, describe, expect, it, vi } from 'vitest';

const { orderFindUnique, orderUpdate, getStripe } = vi.hoisted(() => ({
  orderFindUnique: vi.fn(),
  orderUpdate: vi.fn(),
  getStripe: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: { order: { findUnique: orderFindUnique, update: orderUpdate } },
}));
vi.mock('@/lib/stripe', () => ({
  getStripe,
  CHECKOUT_PAYMENT_METHOD_TYPES: ['card'],
}));

import { POST } from '@/app/api/event-payment/[token]/route';

function post(token: string, body: unknown = {}) {
  return POST(
    new Request(`http://localhost/api/event-payment/${token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ token }) },
  );
}

const order = {
  id: 'order-1',
  status: 'RECEIVED',
  stripeSessionId: null,
  email: 'ostaja@example.com',
  lines: [{ quantity: 1, priceCents: 1000, name: 'Tapahtuma', item: { isEvent: true } }],
};

describe('POST /api/event-payment/[token]', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('replays the stored session when Stripe reports the idempotency key is in use', async () => {
    orderFindUnique
      .mockResolvedValueOnce(order)
      .mockResolvedValueOnce({ ...order, stripeSessionId: 'cs_1' });
    const create = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('idempotency'), { code: 'idempotency_key_in_use' }),
      );
    const retrieve = vi.fn().mockResolvedValue({ id: 'cs_1', client_secret: 'cs_1_secret' });
    getStripe.mockReturnValue({ checkout: { sessions: { create, retrieve } } });

    const res = await post('tok-1');

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      clientSecret: 'cs_1_secret',
      checkoutSessionId: 'cs_1',
    });
    expect(retrieve).toHaveBeenCalledWith('cs_1');
  });

  it('returns a friendly conflict when the idempotency key is in use but no session is stored', async () => {
    orderFindUnique.mockResolvedValue(order);
    const create = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('idempotency'), { code: 'idempotency_key_in_use' }),
      );
    getStripe.mockReturnValue({ checkout: { sessions: { create } } });

    const res = await post('tok-1');

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      error: 'Maksu on jo käynnistymässä. Yritä hetken kuluttua uudelleen.',
    });
  });

  it('rethrows a non-idempotency Stripe error', async () => {
    orderFindUnique.mockResolvedValue(order);
    const create = vi.fn().mockRejectedValue(new Error('stripe down'));
    getStripe.mockReturnValue({ checkout: { sessions: { create } } });

    await expect(post('tok-1')).rejects.toThrow('stripe down');
  });
});
