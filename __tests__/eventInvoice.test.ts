import { afterEach, describe, expect, it, vi } from 'vitest';

const {
  orderFindUnique,
  orderUpdate,
  queryRaw,
  getStripe,
  getInvoiceSettings,
  customersCreate,
  customersDel,
  createFundingInstructions,
  invoiceItemsCreate,
  invoicesCreate,
  invoicesFinalizeInvoice,
  invoicesVoidInvoice,
  invoicesDel,
} = vi.hoisted(() => ({
  orderFindUnique: vi.fn(),
  orderUpdate: vi.fn(),
  queryRaw: vi.fn(),
  getStripe: vi.fn(),
  getInvoiceSettings: vi.fn(),
  customersCreate: vi.fn(),
  customersDel: vi.fn(),
  createFundingInstructions: vi.fn(),
  invoiceItemsCreate: vi.fn(),
  invoicesCreate: vi.fn(),
  invoicesFinalizeInvoice: vi.fn(),
  invoicesVoidInvoice: vi.fn(),
  invoicesDel: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    order: { findUnique: orderFindUnique, update: orderUpdate },
    $queryRaw: queryRaw,
  },
}));

vi.mock('@/lib/stripe', () => ({ getStripe }));

vi.mock('@/lib/invoiceSettings', () => ({ getInvoiceSettings }));

import { createAndFinalizeEventInvoice, isInvoicePending } from '@/lib/eventInvoice';

describe('isInvoicePending', () => {
  it('is pending for a RECEIVED order with a token and no sent timestamp', () => {
    expect(
      isInvoicePending({
        status: 'RECEIVED',
        invoiceAccessToken: 'tok_1',
        stripeInvoiceId: null,
        invoiceSentAt: null,
      }),
    ).toBe(true);
  });

  it('is not pending once the invoice has been emailed', () => {
    expect(
      isInvoicePending({
        status: 'RECEIVED',
        invoiceAccessToken: 'tok_1',
        stripeInvoiceId: 'in_123',
        invoiceSentAt: new Date('2026-12-08T12:00:00.000Z'),
      }),
    ).toBe(false);
  });

  it('is not pending without an access token', () => {
    expect(
      isInvoicePending({
        status: 'RECEIVED',
        invoiceAccessToken: null,
        stripeInvoiceId: 'in_123',
        invoiceSentAt: null,
      }),
    ).toBe(false);
  });

  it('is not pending for PAID or CANCELLED orders', () => {
    expect(
      isInvoicePending({
        status: 'PAID',
        invoiceAccessToken: 'tok_1',
        stripeInvoiceId: null,
        invoiceSentAt: null,
      }),
    ).toBe(false);
    expect(
      isInvoicePending({
        status: 'CANCELLED',
        invoiceAccessToken: 'tok_1',
        stripeInvoiceId: null,
        invoiceSentAt: null,
      }),
    ).toBe(false);
  });
});

describe('createAndFinalizeEventInvoice', () => {
  const stripe = {
    customers: { create: customersCreate, del: customersDel, createFundingInstructions },
    invoiceItems: { create: invoiceItemsCreate },
    invoices: {
      create: invoicesCreate,
      finalizeInvoice: invoicesFinalizeInvoice,
      voidInvoice: invoicesVoidInvoice,
      del: invoicesDel,
    },
  };

  afterEach(() => {
    orderFindUnique.mockReset();
    orderUpdate.mockReset();
    queryRaw.mockReset();
    getStripe.mockReset();
    getInvoiceSettings.mockReset();
    customersCreate.mockReset();
    customersDel.mockReset();
    createFundingInstructions.mockReset();
    invoiceItemsCreate.mockReset();
    invoicesCreate.mockReset();
    invoicesFinalizeInvoice.mockReset();
    invoicesVoidInvoice.mockReset();
    invoicesDel.mockReset();
  });

  it('returns alreadyCreated without calling Stripe when the order has an invoice', async () => {
    const dueDate = new Date('2026-01-15T00:00:00.000Z');
    orderFindUnique.mockResolvedValue({
      id: 'o1',
      email: 'a@b.fi',
      name: 'Testi',
      totalCents: 1500,
      checkoutKey: 'ck_1',
      stripeCustomerId: 'cus_1',
      stripeInvoiceId: 'in_existing',
      invoiceNumber: 'PITVA-2026-0001',
      invoiceDueAt: dueDate,
      lines: [],
    });

    const result = await createAndFinalizeEventInvoice('o1');

    expect(result).toEqual({
      ok: true,
      stripeInvoiceId: 'in_existing',
      dueDate,
      alreadyCreated: true,
    });
    expect(getStripe).not.toHaveBeenCalled();
    expect(invoiceItemsCreate).not.toHaveBeenCalled();
    expect(invoicesCreate).not.toHaveBeenCalled();
  });

  it('excludes cancelled participants from the invoice items', async () => {
    const participants = [
      { name: 'Aatu', priceCents: 1500, cancelledAt: null },
      { name: 'Bertta', priceCents: 1500, cancelledAt: new Date('2026-01-01T00:00:00.000Z') },
    ];
    orderFindUnique.mockImplementation(async ({ select }) => {
      const where = select.lines.select.participants.where;
      return {
        id: 'o1',
        email: 'a@b.fi',
        name: 'Testi',
        totalCents: 3000,
        checkoutKey: 'ck_1',
        stripeCustomerId: 'cus_1',
        stripeInvoiceId: null,
        invoiceNumber: null,
        invoiceDueAt: null,
        lines: [
          {
            itemId: 'item_1',
            name: 'Retki',
            priceCents: 0,
            quantity: 2,
            variantId: null,
            item: { isEvent: true, invoiceTermDays: 14, invoiceDueDate: null },
            participants: participants
              .filter((p) => (where.cancelledAt === null ? p.cancelledAt === null : true))
              .map(({ name, priceCents }) => ({ name, priceCents })),
          },
        ],
      };
    });
    getStripe.mockReturnValue(stripe);
    getInvoiceSettings.mockResolvedValue(null);
    invoiceItemsCreate.mockResolvedValue({ id: 'ii_1' });
    invoicesCreate.mockResolvedValue({ id: 'in_1', status: 'draft' });
    invoicesFinalizeInvoice.mockResolvedValue({
      id: 'in_1',
      due_date: 1768435200,
      hosted_invoice_url: 'https://stripe.test/in_1',
      invoice_pdf: 'https://stripe.test/in_1.pdf',
    });
    createFundingInstructions.mockResolvedValue({
      bank_transfer: { financial_addresses: [{ iban: 'NL00TEST' }] },
    });
    queryRaw.mockResolvedValue([{ nextval: 1n }]);
    orderUpdate.mockResolvedValue({});

    const result = await createAndFinalizeEventInvoice('o1');

    expect(result.ok).toBe(true);

    const query = orderFindUnique.mock.calls[0][0];
    expect(query.select.lines.select.participants.where).toEqual({ cancelledAt: null });

    expect(invoiceItemsCreate).toHaveBeenCalledTimes(1);
    expect(invoiceItemsCreate).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 1500, description: 'Retki — Aatu' }),
      expect.anything(),
    );
    expect(invoicesCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        payment_settings: expect.objectContaining({
          payment_method_types: ['customer_balance'],
        }),
      }),
      expect.anything(),
    );
  });

  it('returns ok:false and leaves Stripe objects in place when invoice creation fails', async () => {
    orderFindUnique.mockResolvedValue({
      id: 'o1',
      email: 'a@b.fi',
      name: 'Testi',
      totalCents: 1500,
      checkoutKey: 'ck_1',
      stripeCustomerId: null,
      stripeInvoiceId: null,
      invoiceNumber: null,
      invoiceDueAt: null,
      lines: [],
    });
    getStripe.mockReturnValue(stripe);
    getInvoiceSettings.mockResolvedValue(null);
    customersCreate.mockResolvedValue({ id: 'cus_new' });
    invoicesCreate.mockRejectedValue(new Error('Stripe kaatui'));

    const result = await createAndFinalizeEventInvoice('o1');

    expect(result).toEqual({ ok: false, error: 'Stripe kaatui' });
    expect(customersDel).not.toHaveBeenCalled();
    expect(invoicesVoidInvoice).not.toHaveBeenCalled();
    expect(invoicesDel).not.toHaveBeenCalled();
  });

  it('reuses a cached finalized invoice without calling finalizeInvoice again', async () => {
    orderFindUnique.mockResolvedValue({
      id: 'o1',
      email: 'a@b.fi',
      name: 'Testi',
      totalCents: 1500,
      checkoutKey: 'ck_1',
      stripeCustomerId: 'cus_1',
      stripeInvoiceId: null,
      invoiceNumber: null,
      invoiceDueAt: null,
      lines: [],
    });
    getStripe.mockReturnValue(stripe);
    getInvoiceSettings.mockResolvedValue(null);
    invoicesCreate.mockResolvedValue({
      id: 'in_1',
      status: 'open',
      due_date: 1768435200,
      hosted_invoice_url: 'https://stripe.test/in_1',
      invoice_pdf: 'https://stripe.test/in_1.pdf',
    });
    createFundingInstructions.mockResolvedValue({
      bank_transfer: { financial_addresses: [{ iban: 'NL00TEST' }] },
    });
    queryRaw.mockResolvedValue([{ nextval: 1n }]);
    orderUpdate.mockResolvedValue({});

    const result = await createAndFinalizeEventInvoice('o1');

    expect(result.ok).toBe(true);
    expect(invoicesFinalizeInvoice).not.toHaveBeenCalled();
  });
});
