import { afterEach, describe, expect, it, vi } from 'vitest';

const { orderFindUnique, orderUpdate, queryRaw, getStripe, getInvoiceSettings } = vi.hoisted(
  () => ({
    orderFindUnique: vi.fn(),
    orderUpdate: vi.fn(),
    queryRaw: vi.fn(),
    getStripe: vi.fn(),
    getInvoiceSettings: vi.fn(),
  }),
);

vi.mock('@/lib/prisma', () => ({
  prisma: {
    order: { findUnique: orderFindUnique, update: orderUpdate },
    $queryRaw: queryRaw,
  },
}));

vi.mock('@/lib/stripe', () => ({ getStripe }));

vi.mock('@/lib/invoiceSettings', () => ({ getInvoiceSettings }));

import { createEventInvoice, isInvoicePending } from '@/lib/eventInvoice';

describe('isInvoicePending', () => {
  it('is pending for a RECEIVED order with a token and no sent timestamp', () => {
    expect(
      isInvoicePending({
        status: 'RECEIVED',
        invoiceAccessToken: 'tok_1',
        invoiceSentAt: null,
      }),
    ).toBe(true);
  });

  it('is not pending once the invoice has been emailed', () => {
    expect(
      isInvoicePending({
        status: 'RECEIVED',
        invoiceAccessToken: 'tok_1',
        invoiceSentAt: new Date('2026-12-08T12:00:00.000Z'),
      }),
    ).toBe(false);
  });

  it('is not pending without an access token', () => {
    expect(
      isInvoicePending({
        status: 'RECEIVED',
        invoiceAccessToken: null,
        invoiceSentAt: null,
      }),
    ).toBe(false);
  });

  it('is not pending for PAID or CANCELLED orders', () => {
    expect(
      isInvoicePending({
        status: 'PAID',
        invoiceAccessToken: 'tok_1',
        invoiceSentAt: null,
      }),
    ).toBe(false);
    expect(
      isInvoicePending({
        status: 'CANCELLED',
        invoiceAccessToken: 'tok_1',
        invoiceSentAt: null,
      }),
    ).toBe(false);
  });
});

describe('createEventInvoice', () => {
  afterEach(() => {
    orderFindUnique.mockReset();
    orderUpdate.mockReset();
    queryRaw.mockReset();
    getStripe.mockReset();
    getInvoiceSettings.mockReset();
  });

  it('returns alreadyCreated without allocating a number when the order has an invoice', async () => {
    const dueDate = new Date('2026-01-15T00:00:00.000Z');
    orderFindUnique.mockResolvedValue({
      id: 'o1',
      email: 'a@b.fi',
      name: 'Testi',
      totalCents: 1500,
      invoiceNumber: 'PITVA-2026-0001',
      invoiceDueAt: dueDate,
      lines: [],
    });

    const result = await createEventInvoice('o1');

    expect(result).toEqual({
      ok: true,
      invoiceNumber: 'PITVA-2026-0001',
      dueDate,
      alreadyCreated: true,
    });
    expect(queryRaw).not.toHaveBeenCalled();
    expect(orderUpdate).not.toHaveBeenCalled();
    expect(getStripe).not.toHaveBeenCalled();
  });

  it('allocates a number, resolves the due date and persists them without Stripe', async () => {
    const now = new Date('2026-11-30T12:00:00.000Z');
    orderFindUnique.mockResolvedValue({
      id: 'o1',
      email: 'a@b.fi',
      name: 'Testi',
      totalCents: 1500,
      invoiceNumber: null,
      invoiceDueAt: null,
      lines: [{ item: { isEvent: true, invoiceTermDays: 7, invoiceDueDate: null } }],
    });
    getInvoiceSettings.mockResolvedValue({ refPrefix: 'PITVA', termDays: 14 });
    queryRaw.mockResolvedValue([{ nextval: 1n }]);
    orderUpdate.mockResolvedValue({});

    const result = await createEventInvoice('o1', { now });

    const expectedDueDate = new Date(now.getTime() + 7 * 86_400_000);
    expect(result).toEqual({
      ok: true,
      invoiceNumber: `PITVA-${now.getFullYear()}-0001`,
      dueDate: expectedDueDate,
      alreadyCreated: false,
    });
    expect(getStripe).not.toHaveBeenCalled();
    expect(orderUpdate).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: {
        invoiceNumber: `PITVA-${now.getFullYear()}-0001`,
        invoiceDueAt: expectedDueDate,
        invoiceAccessTokenExpiresAt: expectedDueDate,
      },
    });
  });

  it('uses the settings refPrefix and falls back to 14 days', async () => {
    const now = new Date('2026-11-30T12:00:00.000Z');
    orderFindUnique.mockResolvedValue({
      id: 'o1',
      email: 'a@b.fi',
      name: 'Testi',
      totalCents: 1500,
      invoiceNumber: null,
      invoiceDueAt: null,
      lines: [],
    });
    getInvoiceSettings.mockResolvedValue({ refPrefix: 'KONTTI', termDays: 14 });
    queryRaw.mockResolvedValue([{ nextval: 42n }]);
    orderUpdate.mockResolvedValue({});

    const result = await createEventInvoice('o1', { now });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.invoiceNumber).toBe(`KONTTI-${now.getFullYear()}-0042`);
      expect(result.dueDate?.getTime()).toBe(now.getTime() + 14 * 86_400_000);
    }
  });

  it('returns ok:false when the order is missing', async () => {
    orderFindUnique.mockResolvedValue(null);

    const result = await createEventInvoice('missing');

    expect(result).toEqual({ ok: false, error: 'Tilausta ei löydy.' });
    expect(getStripe).not.toHaveBeenCalled();
  });
});
