import { afterEach, describe, expect, it, vi } from 'vitest';

const { orderFindUnique, getStripe } = vi.hoisted(() => ({
  orderFindUnique: vi.fn(),
  getStripe: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: { order: { findUnique: orderFindUnique } },
}));
vi.mock('@/lib/stripe', () => ({
  getStripe,
  CHECKOUT_PAYMENT_METHOD_TYPES: ['card'],
}));

import { GET } from '@/app/api/orders/[id]/payment/route';

const TOKEN = '11111111-2222-4333-8444-555555555555';

function get(id: string, headers: Record<string, string> = {}) {
  return GET(new Request(`http://localhost/api/orders/${id}/payment`, { headers }), {
    params: Promise.resolve({ id }),
  });
}

const receivedOrder = {
  id: 'order-1',
  status: 'RECEIVED',
  stripeSessionId: 'cs_1',
  totalCents: 1000,
  lines: [
    {
      name: 'Tuote',
      variantName: null,
      priceCents: 1000,
      quantity: 1,
      answers: [],
      participants: [],
    },
  ],
};

describe('GET /api/orders/[id]/payment', () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('returns 404 without data and without calling Stripe when the token header is missing', async () => {
    const retrieve = vi.fn();
    getStripe.mockReturnValue({ checkout: { sessions: { retrieve } } });

    const res = await get('order-1');

    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ error: 'Tilausta ei löydy.' });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(orderFindUnique).not.toHaveBeenCalled();
    expect(retrieve).not.toHaveBeenCalled();
  });

  it('rejects a malformed token without a lookup', async () => {
    const res = await get('order-1', { 'X-Payment-Access-Token': 'not-a-uuid' });

    expect(res.status).toBe(404);
    expect(orderFindUnique).not.toHaveBeenCalled();
  });

  it('rejects a token passed as a query parameter', async () => {
    const res = await GET(
      new Request(`http://localhost/api/orders/order-1/payment?token=${TOKEN}`),
      { params: Promise.resolve({ id: 'order-1' }) },
    );

    expect(res.status).toBe(404);
    expect(orderFindUnique).not.toHaveBeenCalled();
  });

  it('looks up by both id and token and returns 404 on a mismatch', async () => {
    orderFindUnique.mockResolvedValue(null);
    const retrieve = vi.fn();
    getStripe.mockReturnValue({ checkout: { sessions: { retrieve } } });

    const res = await get('order-1', { 'X-Payment-Access-Token': TOKEN });

    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ error: 'Tilausta ei löydy.' });
    expect(orderFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'order-1', paymentAccessToken: TOKEN } }),
    );
    expect(retrieve).not.toHaveBeenCalled();
  });

  it('returns the order summary and client secret for a valid token on a RECEIVED order', async () => {
    orderFindUnique.mockResolvedValue(receivedOrder);
    const retrieve = vi.fn().mockResolvedValue({ client_secret: 'cs_1_secret' });
    getStripe.mockReturnValue({ checkout: { sessions: { retrieve } } });

    const res = await get('order-1', { 'X-Payment-Access-Token': TOKEN });

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    await expect(res.json()).resolves.toEqual({
      lines: receivedOrder.lines,
      totalCents: 1000,
      clientSecret: 'cs_1_secret',
    });
    expect(retrieve).toHaveBeenCalledWith('cs_1');
  });

  it('returns 410 without a client secret once the order is paid', async () => {
    orderFindUnique.mockResolvedValue({ ...receivedOrder, status: 'PAID' });
    const retrieve = vi.fn();
    getStripe.mockReturnValue({ checkout: { sessions: { retrieve } } });

    const res = await get('order-1', { 'X-Payment-Access-Token': TOKEN });

    expect(res.status).toBe(410);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as { clientSecret?: string; alreadyPaid?: boolean };
    expect(body.clientSecret).toBeUndefined();
    expect(body.alreadyPaid).toBe(true);
    expect(retrieve).not.toHaveBeenCalled();
  });

  it('returns 410 for a cancelled order', async () => {
    orderFindUnique.mockResolvedValue({ ...receivedOrder, status: 'CANCELLED' });

    const res = await get('order-1', { 'X-Payment-Access-Token': TOKEN });

    expect(res.status).toBe(410);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as { clientSecret?: string; alreadyPaid?: boolean };
    expect(body.clientSecret).toBeUndefined();
    expect(body.alreadyPaid).toBe(false);
  });

  it('returns 500 without a client secret when Stripe retrieve fails', async () => {
    orderFindUnique.mockResolvedValue(receivedOrder);
    const retrieve = vi.fn().mockRejectedValue(new Error('stripe down'));
    getStripe.mockReturnValue({ checkout: { sessions: { retrieve } } });

    const res = await get('order-1', { 'X-Payment-Access-Token': TOKEN });

    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as { clientSecret?: string };
    expect(body.clientSecret).toBeUndefined();
  });
});
