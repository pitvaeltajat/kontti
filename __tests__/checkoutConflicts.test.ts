import { afterEach, describe, expect, it, vi } from 'vitest';

const {
  itemFindMany,
  itemQuestionFindMany,
  questionSectionFindMany,
  orderFindUnique,
  orderCreate,
  orderUpdateMany,
  orderUpdate,
  orderDelete,
  getStripe,
} = vi.hoisted(() => ({
  itemFindMany: vi.fn(),
  itemQuestionFindMany: vi.fn(),
  questionSectionFindMany: vi.fn(),
  orderFindUnique: vi.fn(),
  orderCreate: vi.fn(),
  orderUpdateMany: vi.fn(),
  orderUpdate: vi.fn(),
  orderDelete: vi.fn(),
  getStripe: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    item: { findMany: itemFindMany },
    itemQuestion: { findMany: itemQuestionFindMany },
    questionSection: { findMany: questionSectionFindMany },
    order: {
      findUnique: orderFindUnique,
      create: orderCreate,
      updateMany: orderUpdateMany,
      update: orderUpdate,
      delete: orderDelete,
    },
  },
}));
vi.mock('@/lib/stripe', () => ({
  getStripe,
  CHECKOUT_PAYMENT_METHOD_TYPES: ['card'],
}));
vi.mock('@/lib/emails', () => ({
  sendNewOrderAdminEmail: vi.fn(),
  sendOrderReceiptEmail: vi.fn(),
  sendEventInvoiceEmail: vi.fn(),
  trySendEmail: vi.fn(),
}));
vi.mock('@/lib/eventInvoice', () => ({ createEventInvoice: vi.fn() }));
vi.mock('@/lib/invoiceSettings', () => ({
  getInvoiceSettings: vi.fn(),
  isInvoicePaymentConfigured: vi.fn(),
}));
vi.mock('@/lib/audit-record', () => ({ recordAudit: vi.fn() }));
vi.mock('@/lib/reportError', () => ({ reportError: vi.fn() }));
vi.mock('@/lib/discountCodes', () => ({ loadValidDiscount: vi.fn() }));

import { POST } from '@/app/api/checkout/route';

function post(body: unknown) {
  return POST(
    new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

const item = {
  id: 'plain-1',
  name: 'Tuote',
  stock: null,
  active: true,
  isEvent: false,
  leaderDiscount: false,
  variants: [{ id: 'v1', name: null, priceCents: 1000, active: true }],
};

const requestKey = 'test-request-key-1234';
const cart = {
  items: [{ id: 'plain-1', quantity: 1 }],
  answers: { 'plain-1': { 'tilaajan-nimi': 'Testi' } },
  requestKey,
};

function primeCart() {
  itemFindMany.mockResolvedValue([item]);
  itemQuestionFindMany.mockResolvedValue([]);
  questionSectionFindMany.mockResolvedValue([]);
}

describe('POST /api/checkout concurrent submits', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('replays the existing order when the checkout key insert races', async () => {
    primeCart();
    orderFindUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'order-1',
      status: 'RECEIVED',
      paymentToken: null,
      paymentAccessToken: 'tok-1',
      stripeSessionId: 'cs_1',
      totalCents: 1000,
      invoiceUrl: null,
      invoiceAccessToken: null,
      invoicePdfUrl: null,
      lines: [{ item: { isEvent: false } }],
    });
    orderCreate.mockRejectedValue(Object.assign(new Error('dup'), { code: 'P2002' }));
    const retrieve = vi.fn().mockResolvedValue({ id: 'cs_1', client_secret: 'cs_1_secret' });
    getStripe.mockReturnValue({ checkout: { sessions: { retrieve } } });

    const res = await post(cart);

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      paymentMethod: 'elements',
      orderId: 'order-1',
      clientSecret: 'cs_1_secret',
      checkoutSessionId: 'cs_1',
      paymentAccessToken: 'tok-1',
    });
    expect(orderDelete).not.toHaveBeenCalled();
  });

  it('returns a friendly conflict when the checkout key insert races but no order is found', async () => {
    primeCart();
    orderFindUnique.mockResolvedValue(null);
    orderCreate.mockRejectedValue(Object.assign(new Error('dup'), { code: 'P2002' }));

    const res = await post(cart);

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      error: 'Maksu on jo käynnistymässä. Yritä hetken kuluttua uudelleen.',
    });
  });

  it('keeps the order and returns a conflict when Stripe reports the idempotency key is in use', async () => {
    primeCart();
    orderFindUnique.mockResolvedValue(null);
    orderCreate.mockResolvedValue({ id: 'order-2', paymentToken: null, invoiceAccessToken: null });
    const create = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('idempotency'), { code: 'idempotency_key_in_use' }),
      );
    getStripe.mockReturnValue({ checkout: { sessions: { create } } });

    const res = await post(cart);

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      error: 'Maksu on jo käynnistymässä. Yritä hetken kuluttua uudelleen.',
    });
    expect(orderDelete).not.toHaveBeenCalled();
  });

  it('replays the stored session when Stripe reports the idempotency key is in use', async () => {
    primeCart();
    orderFindUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'order-3', stripeSessionId: 'cs_3', paymentAccessToken: 'tok-3' });
    orderCreate.mockResolvedValue({ id: 'order-3', paymentToken: null, invoiceAccessToken: null });
    const create = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('idempotency'), { code: 'idempotency_key_in_use' }),
      );
    const retrieve = vi.fn().mockResolvedValue({ id: 'cs_3', client_secret: 'cs_3_secret' });
    getStripe.mockReturnValue({ checkout: { sessions: { create, retrieve } } });

    const res = await post(cart);

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      paymentMethod: 'elements',
      orderId: 'order-3',
      clientSecret: 'cs_3_secret',
      checkoutSessionId: 'cs_3',
      paymentAccessToken: 'tok-3',
    });
    expect(retrieve).toHaveBeenCalledWith('cs_3');
    expect(orderDelete).not.toHaveBeenCalled();
  });

  it('refuses to resume a RECEIVED order whose payment access token is missing', async () => {
    primeCart();
    orderFindUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'order-4',
      status: 'RECEIVED',
      paymentToken: null,
      paymentAccessToken: null,
      stripeSessionId: 'cs_4',
      totalCents: 1000,
      invoiceUrl: null,
      invoiceAccessToken: null,
      invoicePdfUrl: null,
      lines: [{ item: { isEvent: false } }],
    });
    orderCreate.mockRejectedValue(Object.assign(new Error('dup'), { code: 'P2002' }));
    const retrieve = vi.fn();
    getStripe.mockReturnValue({ checkout: { sessions: { retrieve } } });

    const res = await post(cart);

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      error: 'Maksulinkki on vanhentunut. Aloita maksu uudelleen.',
    });
    expect(retrieve).not.toHaveBeenCalled();
  });

  it('refuses to resume a paid order whose payment access token is missing', async () => {
    primeCart();
    orderFindUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'order-5',
      status: 'PAID',
      paymentToken: null,
      paymentAccessToken: null,
      stripeSessionId: 'cs_5',
      totalCents: 1000,
      invoiceUrl: null,
      invoiceAccessToken: null,
      invoicePdfUrl: null,
      lines: [{ item: { isEvent: false } }],
    });
    orderCreate.mockRejectedValue(Object.assign(new Error('dup'), { code: 'P2002' }));
    const retrieve = vi.fn();
    getStripe.mockReturnValue({ checkout: { sessions: { retrieve } } });

    const res = await post(cart);

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({ error: 'Tilaus on jo maksettu.' });
    expect(retrieve).not.toHaveBeenCalled();
  });
});
