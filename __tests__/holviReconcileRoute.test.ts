import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  orderFindMany: vi.fn(),
  kammiBookingFindMany: vi.fn(),
  paymentUpsert: vi.fn(),
  paymentUpdate: vi.fn(),
  paymentUpdateMany: vi.fn(),
  paymentFindMany: vi.fn(),
  listTransactions: vi.fn(),
  withAuth: vi.fn(),
  getMe: vi.fn(),
  listAccounts: vi.fn(),
  getHolviConnection: vi.fn(),
  markReconciled: vi.fn(),
  updateHolviMetadata: vi.fn(),
  markOrderPaid: vi.fn(),
  confirmKammiBooking: vi.fn(),
  trySendEmail: vi.fn(),
  sendKammiConfirmationEmail: vi.fn(),
  sendOrderReceiptEmail: vi.fn(),
  recordAudit: vi.fn(),
  reportError: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    order: { findMany: mocks.orderFindMany },
    kammiBooking: { findMany: mocks.kammiBookingFindMany },
    holviPayment: {
      upsert: mocks.paymentUpsert,
      update: mocks.paymentUpdate,
      updateMany: mocks.paymentUpdateMany,
      findMany: mocks.paymentFindMany,
    },
  },
}));
vi.mock('@/lib/holviMcp', () => ({
  listTransactions: mocks.listTransactions,
  withAuth: mocks.withAuth,
  getMe: mocks.getMe,
  listAccounts: mocks.listAccounts,
}));
vi.mock('@/lib/holviConnection', () => ({
  getHolviConnection: mocks.getHolviConnection,
  markReconciled: mocks.markReconciled,
  updateHolviMetadata: mocks.updateHolviMetadata,
}));
vi.mock('@/lib/orders', () => ({ markOrderPaid: mocks.markOrderPaid }));
vi.mock('@/lib/kammiBookings', () => ({ confirmKammiBooking: mocks.confirmKammiBooking }));
vi.mock('@/lib/emails', () => ({
  trySendEmail: mocks.trySendEmail,
  sendKammiConfirmationEmail: mocks.sendKammiConfirmationEmail,
  sendOrderReceiptEmail: mocks.sendOrderReceiptEmail,
}));
vi.mock('@/lib/audit-record', () => ({ recordAudit: mocks.recordAudit }));
vi.mock('@/lib/reportError', () => ({ reportError: mocks.reportError }));

import { referenceForInvoice } from '@/lib/reference';
import { GET } from '@/app/api/cron/holviReconcile/route';

function request(query = '', auth?: string) {
  return new Request(`http://localhost/api/cron/holviReconcile${query}`, {
    headers: auth ? { authorization: auth } : undefined,
  });
}

function setupMatched() {
  const invoiceNumber = '2026-0001';
  mocks.orderFindMany.mockResolvedValue([{ id: 'o1', invoiceNumber, totalCents: 10000 }]);
  mocks.listTransactions.mockResolvedValue({
    transactions: [
      {
        uuid: 't1',
        amountCents: 10000,
        currency: 'EUR',
        direction: 'in',
        bookingDate: '2026-12-01',
        valueDate: null,
        structuredReference: referenceForInvoice(invoiceNumber),
        unstructuredReference: null,
        counterpartyName: null,
        raw: {},
      },
    ],
    nextCursor: null,
  });
  mocks.paymentUpsert.mockResolvedValue({ id: 'p1', status: 'UNMATCHED' });
}

beforeEach(() => {
  process.env.CRON_SECRET = 'secret';
  vi.clearAllMocks();
  mocks.withAuth.mockImplementation((fn: (token: string) => Promise<unknown>) => fn('token'));
  mocks.getHolviConnection.mockResolvedValue({
    id: 'singleton',
    status: 'CONNECTED',
    accountUuid: 'acct-1',
    companyName: 'Kontti ry',
    iban: 'FI21 1234 5600 0007 85',
  });
  mocks.getMe.mockResolvedValue({
    companyUuid: 'company-1',
    companyName: 'Kontti ry',
    workspaceHandle: 'kontti',
  });
  mocks.listAccounts.mockResolvedValue([
    { uuid: 'acct-1', name: 'Kontti', iban: 'FI21 1234 5600 0007 85', currency: 'EUR' },
  ]);
  mocks.updateHolviMetadata.mockResolvedValue(undefined);
  mocks.orderFindMany.mockResolvedValue([]);
  mocks.kammiBookingFindMany.mockResolvedValue([]);
  mocks.listTransactions.mockResolvedValue({ transactions: [], nextCursor: null });
  mocks.paymentUpsert.mockResolvedValue({ id: 'p1', status: 'UNMATCHED' });
  mocks.paymentUpdate.mockResolvedValue({});
  mocks.paymentUpdateMany.mockResolvedValue({ count: 0 });
  mocks.paymentFindMany.mockResolvedValue([]);
  mocks.markOrderPaid.mockResolvedValue(true);
  mocks.confirmKammiBooking.mockResolvedValue(true);
  mocks.trySendEmail.mockImplementation((_label: string, send: () => Promise<void>) => send());
  mocks.sendKammiConfirmationEmail.mockResolvedValue(undefined);
  mocks.sendOrderReceiptEmail.mockResolvedValue(undefined);
  mocks.recordAudit.mockResolvedValue(undefined);
  mocks.reportError.mockResolvedValue(undefined);
  mocks.markReconciled.mockResolvedValue(undefined);
});

afterEach(() => {
  delete process.env.CRON_SECRET;
});

describe('GET /api/cron/holviReconcile', () => {
  it('returns 401 without the cron secret', async () => {
    const res = await GET(request());

    expect(res.status).toBe(401);
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it('writes nothing on a dry run', async () => {
    setupMatched();

    const res = await GET(request('?dryRun=1', 'Bearer secret'));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual(
      expect.objectContaining({ dryRun: true, matched: 1 }),
    );
    expect(mocks.paymentUpsert).not.toHaveBeenCalled();
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it('marks a matched transaction paid', async () => {
    setupMatched();

    const res = await GET(request('', 'Bearer secret'));

    expect(res.status).toBe(200);
    expect(mocks.markOrderPaid).toHaveBeenCalledWith('o1', null);
  });
});
