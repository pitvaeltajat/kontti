import { afterEach, describe, expect, it, vi } from 'vitest';

const { bookingFindUnique, bookingUpdate, queryRaw, getStripe, getInvoiceSettings } = vi.hoisted(
  () => ({
    bookingFindUnique: vi.fn(),
    bookingUpdate: vi.fn(),
    queryRaw: vi.fn(),
    getStripe: vi.fn(),
    getInvoiceSettings: vi.fn(),
  }),
);

vi.mock('@/lib/prisma', () => ({
  prisma: {
    kammiBooking: { findUnique: bookingFindUnique, update: bookingUpdate },
    $queryRaw: queryRaw,
  },
}));

vi.mock('@/lib/stripe', () => ({ getStripe }));

vi.mock('@/lib/invoiceSettings', () => ({ getInvoiceSettings }));

import { createKammiInvoice } from '@/lib/kammiInvoice';

describe('createKammiInvoice', () => {
  afterEach(() => {
    bookingFindUnique.mockReset();
    bookingUpdate.mockReset();
    queryRaw.mockReset();
    getStripe.mockReset();
    getInvoiceSettings.mockReset();
  });

  it('returns alreadyCreated without allocating a number when the booking has an invoice', async () => {
    const dueDate = new Date('2026-01-15T00:00:00.000Z');
    bookingFindUnique.mockResolvedValue({
      id: 'b1',
      email: 'a@b.fi',
      name: 'Testi',
      totalCents: 20000,
      invoiceNumber: 'PITVA-2026-0001',
      invoiceDueAt: dueDate,
    });

    const result = await createKammiInvoice('b1');

    expect(result).toEqual({
      ok: true,
      invoiceNumber: 'PITVA-2026-0001',
      dueDate,
      alreadyCreated: true,
    });
    expect(queryRaw).not.toHaveBeenCalled();
    expect(bookingUpdate).not.toHaveBeenCalled();
    expect(getStripe).not.toHaveBeenCalled();
  });

  it('allocates a number, resolves the due date and persists them without Stripe', async () => {
    const now = new Date('2026-11-30T12:00:00.000Z');
    bookingFindUnique.mockResolvedValue({
      id: 'b1',
      email: 'a@b.fi',
      name: 'Testi',
      totalCents: 20000,
      invoiceNumber: null,
      invoiceDueAt: null,
    });
    getInvoiceSettings.mockResolvedValue({ refPrefix: 'PITVA', termDays: 14 });
    queryRaw.mockResolvedValue([{ nextval: 1n }]);
    bookingUpdate.mockResolvedValue({});

    const result = await createKammiInvoice('b1', { now });

    const expectedDueDate = new Date(now.getTime() + 14 * 86_400_000);
    expect(result).toEqual({
      ok: true,
      invoiceNumber: `PITVA-${now.getFullYear()}-0001`,
      dueDate: expectedDueDate,
      alreadyCreated: false,
    });
    expect(getStripe).not.toHaveBeenCalled();
    expect(bookingUpdate).toHaveBeenCalledWith({
      where: { id: 'b1' },
      data: {
        invoiceNumber: `PITVA-${now.getFullYear()}-0001`,
        invoiceDueAt: expectedDueDate,
      },
    });
  });

  it('returns ok:false when the booking is missing', async () => {
    bookingFindUnique.mockResolvedValue(null);

    const result = await createKammiInvoice('missing');

    expect(result).toEqual({ ok: false, error: 'Varausta ei löydy.' });
    expect(getStripe).not.toHaveBeenCalled();
  });
});
