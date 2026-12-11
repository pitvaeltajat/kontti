import { afterEach, describe, expect, it, vi } from 'vitest';

const {
  bookingFindUnique,
  bookingUpdate,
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
  bookingFindUnique: vi.fn(),
  bookingUpdate: vi.fn(),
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
    kammiBooking: { findUnique: bookingFindUnique, update: bookingUpdate },
    $queryRaw: queryRaw,
  },
}));

vi.mock('@/lib/stripe', () => ({ getStripe }));

vi.mock('@/lib/invoiceSettings', () => ({ getInvoiceSettings }));

import { createAndFinalizeKammiInvoice } from '@/lib/kammiInvoice';

describe('createAndFinalizeKammiInvoice', () => {
  const stripe = {
    customers: {
      create: customersCreate,
      del: customersDel,
      createFundingInstructions,
    },
    invoiceItems: { create: invoiceItemsCreate },
    invoices: {
      create: invoicesCreate,
      finalizeInvoice: invoicesFinalizeInvoice,
      voidInvoice: invoicesVoidInvoice,
      del: invoicesDel,
    },
  };

  afterEach(() => {
    bookingFindUnique.mockReset();
    bookingUpdate.mockReset();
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

  it('returns alreadyCreated without calling Stripe when the booking has an invoice', async () => {
    const dueDate = new Date('2026-01-15T00:00:00.000Z');
    bookingFindUnique.mockResolvedValue({
      id: 'b1',
      email: 'a@b.fi',
      name: 'Testi',
      startDate: new Date('2027-01-29T00:00:00.000Z'),
      endDate: new Date('2027-01-31T00:00:00.000Z'),
      nights: 2,
      totalCents: 20000,
      requestKey: 'rk_1',
      stripeCustomerId: 'cus_1',
      stripeInvoiceId: 'in_existing',
      invoiceNumber: 'PITVA-2026-0001',
      invoiceDueAt: dueDate,
    });

    const result = await createAndFinalizeKammiInvoice('b1');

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

  it('creates a customer, one invoice item, finalizes a send_invoice and persists the fields', async () => {
    const dueDate = new Date('2026-01-15T00:00:00.000Z');
    bookingFindUnique.mockResolvedValue({
      id: 'b1',
      email: 'a@b.fi',
      name: 'Testi',
      startDate: new Date('2027-01-29T00:00:00.000Z'),
      endDate: new Date('2027-01-31T00:00:00.000Z'),
      nights: 2,
      totalCents: 20000,
      requestKey: 'rk_1',
      stripeCustomerId: null,
      stripeInvoiceId: null,
      invoiceNumber: null,
      invoiceDueAt: null,
    });
    getStripe.mockReturnValue(stripe);
    getInvoiceSettings.mockResolvedValue(null);
    customersCreate.mockResolvedValue({ id: 'cus_new' });
    invoiceItemsCreate.mockResolvedValue({ id: 'ii_1' });
    invoicesCreate.mockResolvedValue({ id: 'in_1' });
    invoicesFinalizeInvoice.mockResolvedValue({ id: 'in_1', due_date: Math.floor(dueDate.getTime() / 1000) });
    createFundingInstructions.mockResolvedValue({
      bank_transfer: { financial_addresses: [{ iban: 'NL00TEST' }] },
    });
    queryRaw.mockResolvedValue([{ nextval: 1n }]);
    bookingUpdate.mockResolvedValue({});

    const result = await createAndFinalizeKammiInvoice('b1');

    expect(result).toEqual({
      ok: true,
      stripeInvoiceId: 'in_1',
      dueDate,
      alreadyCreated: false,
    });

    expect(customersCreate).toHaveBeenCalledTimes(1);
    expect(invoiceItemsCreate).toHaveBeenCalledTimes(1);
    expect(invoiceItemsCreate).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 20000 }),
      expect.anything(),
    );
    expect(invoicesCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        collection_method: 'send_invoice',
        payment_settings: expect.objectContaining({
          payment_method_types: ['customer_balance'],
        }),
      }),
      expect.anything(),
    );
    expect(invoicesFinalizeInvoice).toHaveBeenCalledWith('in_1');

    expect(bookingUpdate).toHaveBeenCalledTimes(1);
    expect(bookingUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'b1' },
        data: expect.objectContaining({
          stripeCustomerId: 'cus_new',
          stripeInvoiceId: 'in_1',
          invoiceNumber: `PITVA-${new Date().getFullYear()}-0001`,
          invoiceDueAt: dueDate,
        }),
      }),
    );
  });

  it('skips the invoice item for a free booking but still finalizes', async () => {
    bookingFindUnique.mockResolvedValue({
      id: 'b1',
      email: 'a@b.fi',
      name: 'Testi',
      startDate: new Date('2027-01-29T00:00:00.000Z'),
      endDate: new Date('2027-01-31T00:00:00.000Z'),
      nights: 2,
      totalCents: 0,
      requestKey: 'rk_1',
      stripeCustomerId: 'cus_1',
      stripeInvoiceId: null,
      invoiceNumber: null,
      invoiceDueAt: null,
    });
    getStripe.mockReturnValue(stripe);
    getInvoiceSettings.mockResolvedValue(null);
    invoicesCreate.mockResolvedValue({ id: 'in_1' });
    invoicesFinalizeInvoice.mockResolvedValue({ id: 'in_1', due_date: null });
    createFundingInstructions.mockResolvedValue({
      bank_transfer: { financial_addresses: [{ iban: 'NL00TEST' }] },
    });
    queryRaw.mockResolvedValue([{ nextval: 1n }]);
    bookingUpdate.mockResolvedValue({});

    const result = await createAndFinalizeKammiInvoice('b1');

    expect(result.ok).toBe(true);
    expect(customersCreate).not.toHaveBeenCalled();
    expect(invoiceItemsCreate).not.toHaveBeenCalled();
    expect(invoicesFinalizeInvoice).toHaveBeenCalledWith('in_1');
  });

  it('returns an error and cleans up the created customer when Stripe fails', async () => {
    bookingFindUnique.mockResolvedValue({
      id: 'b1',
      email: 'a@b.fi',
      name: 'Testi',
      startDate: new Date('2027-01-29T00:00:00.000Z'),
      endDate: new Date('2027-01-31T00:00:00.000Z'),
      nights: 2,
      totalCents: 20000,
      requestKey: 'rk_1',
      stripeCustomerId: null,
      stripeInvoiceId: null,
      invoiceNumber: null,
      invoiceDueAt: null,
    });
    getStripe.mockReturnValue(stripe);
    getInvoiceSettings.mockResolvedValue(null);
    customersCreate.mockResolvedValue({ id: 'cus_new' });
    invoiceItemsCreate.mockRejectedValue(new Error('Stripe kaatui'));
    customersDel.mockResolvedValue({});

    const result = await createAndFinalizeKammiInvoice('b1');

    expect(result).toEqual({ ok: false, error: 'Stripe kaatui' });
    expect(customersDel).toHaveBeenCalledWith('cus_new');
    expect(bookingUpdate).not.toHaveBeenCalled();
  });
});
