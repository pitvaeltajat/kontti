import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  itemFindMany,
  itemQuestionFindMany,
  questionSectionFindMany,
  orderFindUnique,
  orderCreate,
  orderUpdate,
  orderUpdateMany,
  orderDelete,
  transaction,
  getStripe,
  isInvoicePaymentConfigured,
} = vi.hoisted(() => ({
  itemFindMany: vi.fn(),
  itemQuestionFindMany: vi.fn(),
  questionSectionFindMany: vi.fn(),
  orderFindUnique: vi.fn(),
  orderCreate: vi.fn(),
  orderUpdate: vi.fn(),
  orderUpdateMany: vi.fn(),
  orderDelete: vi.fn(),
  transaction: vi.fn(),
  getStripe: vi.fn(),
  isInvoicePaymentConfigured: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    item: { findMany: itemFindMany },
    itemQuestion: { findMany: itemQuestionFindMany },
    questionSection: { findMany: questionSectionFindMany },
    order: {
      findUnique: orderFindUnique,
      create: orderCreate,
      update: orderUpdate,
      updateMany: orderUpdateMany,
      delete: orderDelete,
    },
    $transaction: transaction,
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
  isInvoicePaymentConfigured,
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

const plainItem = {
  id: 'plain-1',
  name: 'Tuote',
  stock: null,
  active: true,
  isEvent: false,
  leaderDiscount: false,
  variants: [{ id: 'v1', name: null, priceCents: 1000, active: true }],
};

function eventItem(overrides: Record<string, unknown>) {
  return {
    id: 'evt-1',
    name: 'Tapahtuma',
    stock: null,
    active: true,
    isEvent: true,
    leaderDiscount: false,
    paymentMode: 'INSTANT',
    invoiceSendMode: 'IMMEDIATE',
    questionsInitialized: true,
    variants: [{ id: 'v1', name: null, priceCents: 1000, active: true }],
    ...overrides,
  };
}

function primeCatalog(items: unknown[]) {
  itemFindMany.mockResolvedValue(items);
  itemQuestionFindMany.mockResolvedValue([]);
  questionSectionFindMany.mockResolvedValue([]);
}

const tx = {
  orderLine: { findMany: vi.fn() },
  item: { findMany: vi.fn(), updateMany: vi.fn() },
  order: { update: vi.fn() },
};

beforeEach(() => {
  transaction.mockImplementation((fn: (client: typeof tx) => Promise<unknown>) => fn(tx));
});

afterEach(() => {
  vi.resetAllMocks();
});

describe('POST /api/checkout payment access token', () => {
  it('includes the payment access token in a fresh Elements response', async () => {
    primeCatalog([plainItem]);
    orderCreate.mockResolvedValue({
      id: 'order-1',
      paymentToken: null,
      invoiceAccessToken: null,
      paymentAccessToken: 'tok-1',
    });
    const create = vi.fn().mockResolvedValue({ id: 'cs_1', client_secret: 'cs_1_secret' });
    getStripe.mockReturnValue({ checkout: { sessions: { create } } });
    orderUpdate.mockResolvedValue({});

    const res = await post({
      items: [{ id: 'plain-1', quantity: 1 }],
      answers: { 'plain-1': { 'tilaajan-nimi': 'Testi' } },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    await expect(res.json()).resolves.toEqual({
      paymentMethod: 'elements',
      orderId: 'order-1',
      clientSecret: 'cs_1_secret',
      checkoutSessionId: 'cs_1',
      paymentAccessToken: 'tok-1',
    });
  });

  it('omits the payment access token from a deferred event response', async () => {
    primeCatalog([eventItem({ paymentMode: 'INSTANT' })]);
    orderCreate.mockResolvedValue({
      id: 'order-2',
      paymentToken: 'ptok-2',
      invoiceAccessToken: null,
      paymentAccessToken: 'tok-2',
    });

    const res = await post({
      items: [{ id: 'evt-1', quantity: 1 }],
      paymentMethod: 'deferred_event',
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      paymentMethod: 'deferred_event',
      orderId: 'order-2',
      paymentToken: 'ptok-2',
    });
    expect(body).not.toHaveProperty('paymentAccessToken');
  });

  it('omits the payment access token from an invoice response', async () => {
    primeCatalog([eventItem({ paymentMode: 'INVOICE', invoiceSendMode: 'BATCH' })]);
    isInvoicePaymentConfigured.mockReturnValue(true);
    orderCreate.mockResolvedValue({
      id: 'order-3',
      paymentToken: null,
      invoiceAccessToken: 'itok-3',
      paymentAccessToken: 'tok-3',
    });

    const res = await post({
      items: [{ id: 'evt-1', quantity: 1 }],
      paymentMethod: 'invoice',
      email: 'buyer@example.com',
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      paymentMethod: 'invoice',
      orderId: 'order-3',
      invoiceAccessToken: 'itok-3',
    });
    expect(body).not.toHaveProperty('paymentAccessToken');
  });

  it('omits the payment access token from a free registration response', async () => {
    primeCatalog([eventItem({ paymentMode: 'FREE' })]);
    orderCreate.mockResolvedValue({
      id: 'order-4',
      paymentToken: null,
      invoiceAccessToken: null,
      paymentAccessToken: 'tok-4',
    });
    tx.orderLine.findMany.mockResolvedValue([{ itemId: 'evt-1', quantity: 1 }]);
    tx.item.findMany.mockResolvedValue([{ id: 'evt-1', stock: null }]);
    tx.order.update.mockResolvedValue({});

    const res = await post({ items: [{ id: 'evt-1', quantity: 1 }] });

    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ paymentMethod: 'free', orderId: 'order-4' });
    expect(body).not.toHaveProperty('paymentAccessToken');
  });
});
