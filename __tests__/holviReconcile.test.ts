import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  orderFindMany: vi.fn(),
  paymentUpsert: vi.fn(),
  paymentUpdate: vi.fn(),
  paymentUpdateMany: vi.fn(),
  paymentFindMany: vi.fn(),
  listTransactions: vi.fn(),
  withAuth: vi.fn(),
  getHolviConnection: vi.fn(),
  markReconciled: vi.fn(),
  markOrderPaid: vi.fn(),
  recordAudit: vi.fn(),
  reportError: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    order: { findMany: mocks.orderFindMany },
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
}));
vi.mock('@/lib/holviConnection', () => ({
  getHolviConnection: mocks.getHolviConnection,
  markReconciled: mocks.markReconciled,
}));
vi.mock('@/lib/orders', () => ({ markOrderPaid: mocks.markOrderPaid }));
vi.mock('@/lib/audit-record', () => ({ recordAudit: mocks.recordAudit }));
vi.mock('@/lib/reportError', () => ({ reportError: mocks.reportError }));

import type { HolviTransaction } from '@/lib/holviMcp';
import { referenceForInvoice } from '@/lib/rfReference';
import {
  isKonttiReference,
  matchTransaction,
  normalizeReference,
  reconcileHolviPayments,
  toCents,
} from '@/lib/holviReconcile';

function tx(overrides: Partial<HolviTransaction> = {}): HolviTransaction {
  return {
    uuid: 'tx-1',
    amountCents: 0,
    currency: 'EUR',
    direction: 'in',
    bookingDate: '2026-12-01',
    valueDate: null,
    structuredReference: null,
    unstructuredReference: null,
    counterpartyName: null,
    raw: {},
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.withAuth.mockImplementation((fn: (token: string) => Promise<unknown>) => fn('token'));
  mocks.getHolviConnection.mockResolvedValue({
    id: 'singleton',
    status: 'CONNECTED',
    accountUuid: 'acct-1',
  });
  mocks.orderFindMany.mockResolvedValue([]);
  mocks.listTransactions.mockResolvedValue({ transactions: [], nextCursor: null });
  mocks.paymentUpsert.mockResolvedValue({ id: 'p1', status: 'UNMATCHED' });
  mocks.paymentUpdate.mockResolvedValue({});
  mocks.paymentUpdateMany.mockResolvedValue({ count: 0 });
  mocks.paymentFindMany.mockResolvedValue([]);
  mocks.markOrderPaid.mockResolvedValue(true);
  mocks.recordAudit.mockResolvedValue(undefined);
  mocks.reportError.mockResolvedValue(undefined);
  mocks.markReconciled.mockResolvedValue(undefined);
});

describe('toCents', () => {
  it('converts a decimal amount string to integer cents', () => {
    expect(toCents('26385.57')).toBe(2638557);
    expect(toCents('100')).toBe(10000);
    expect(toCents('0.5')).toBe(50);
    expect(toCents('0.05')).toBe(5);
    expect(toCents('12.345')).toBe(1235);
    expect(toCents('-5.00')).toBe(-500);
    expect(toCents('')).toBe(0);
  });
});

describe('normalizeReference / isKonttiReference', () => {
  it('normalizes separators and case', () => {
    expect(normalizeReference('rf18 5390 0754 7034')).toBe('RF18539007547034');
  });

  it('accepts a valid RF reference whose base is a Kontti invoice number', () => {
    expect(isKonttiReference(referenceForInvoice('2026-0001'))).toBe(true);
  });

  it('rejects a valid RF reference with a different base', () => {
    expect(isKonttiReference('RF18539007547034')).toBe(false);
  });

  it('rejects a non-RF reference', () => {
    expect(isKonttiReference('123456789')).toBe(false);
  });
});

describe('matchTransaction', () => {
  const reference = referenceForInvoice('2026-0001');
  const orders = new Map([[reference, { id: 'o1', totalCents: 10000 }]]);

  it('ignores a reference that is not in Kontti format', () => {
    expect(
      matchTransaction(
        { structuredReference: '123456789', unstructuredReference: null, amountCents: 10000 },
        orders,
      ),
    ).toEqual({ kind: 'ignored' });
  });

  it('matches a full payment', () => {
    expect(
      matchTransaction(
        { structuredReference: reference, unstructuredReference: null, amountCents: 10000 },
        orders,
      ),
    ).toEqual({ kind: 'matched', orderId: 'o1' });
  });

  it('flags a short payment as partial', () => {
    expect(
      matchTransaction(
        { structuredReference: reference, unstructuredReference: null, amountCents: 4000 },
        orders,
      ),
    ).toEqual({ kind: 'partial', orderId: 'o1' });
  });

  it('queues a Kontti reference with no open order', () => {
    expect(
      matchTransaction(
        {
          structuredReference: referenceForInvoice('2026-9999'),
          unstructuredReference: null,
          amountCents: 10000,
        },
        orders,
      ),
    ).toEqual({ kind: 'unmatched' });
  });
});

describe('reconcileHolviPayments', () => {
  it('matches an incoming payment by its RF reference and marks the order paid', async () => {
    const invoiceNumber = '2026-0001';
    const reference = referenceForInvoice(invoiceNumber);
    mocks.orderFindMany.mockResolvedValue([{ id: 'o1', invoiceNumber, totalCents: 10000 }]);
    mocks.listTransactions.mockResolvedValue({
      transactions: [tx({ structuredReference: reference, amountCents: 10000 })],
      nextCursor: null,
    });
    mocks.paymentUpsert.mockResolvedValue({ id: 'p1', status: 'UNMATCHED' });

    const result = await reconcileHolviPayments();

    expect(mocks.markOrderPaid).toHaveBeenCalledWith('o1', null);
    expect(mocks.paymentUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'MATCHED', matchedOrderId: 'o1' }),
      }),
    );
    expect(result.matched).toBe(1);
    expect(result.paidOrderIds).toEqual(['o1']);
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'order.paid', entityId: 'o1' }),
    );
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'holvi.reconcile' }),
    );
    expect(mocks.markReconciled).toHaveBeenCalledTimes(1);
  });

  it('accumulates partial payments until the order total is reached', async () => {
    const invoiceNumber = '2026-0002';
    const reference = referenceForInvoice(invoiceNumber);
    mocks.orderFindMany.mockResolvedValue([{ id: 'o2', invoiceNumber, totalCents: 10000 }]);

    mocks.listTransactions.mockResolvedValue({
      transactions: [tx({ uuid: 't1', structuredReference: reference, amountCents: 4000 })],
      nextCursor: null,
    });
    mocks.paymentUpsert.mockResolvedValue({ id: 'p1', status: 'UNMATCHED' });
    mocks.paymentFindMany.mockResolvedValue([{ id: 'p1', amountCents: 4000 }]);

    const first = await reconcileHolviPayments();
    expect(first.partial).toBe(1);
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();

    mocks.listTransactions.mockResolvedValue({
      transactions: [tx({ uuid: 't2', structuredReference: reference, amountCents: 6000 })],
      nextCursor: null,
    });
    mocks.paymentUpsert.mockResolvedValue({ id: 'p2', status: 'UNMATCHED' });
    mocks.paymentFindMany.mockResolvedValue([
      { id: 'p1', amountCents: 4000 },
      { id: 'p2', amountCents: 6000 },
    ]);

    const second = await reconcileHolviPayments();
    expect(second.partial).toBe(1);
    expect(mocks.markOrderPaid).toHaveBeenCalledWith('o2', null);
    expect(mocks.paymentUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'MATCHED' }) }),
    );
  });

  it('queues a Kontti-format reference that matches no open order', async () => {
    mocks.listTransactions.mockResolvedValue({
      transactions: [
        tx({ structuredReference: referenceForInvoice('2026-9999'), amountCents: 5000 }),
      ],
      nextCursor: null,
    });

    const result = await reconcileHolviPayments();

    expect(mocks.paymentUpsert).toHaveBeenCalledTimes(1);
    expect(result.unmatched).toBe(1);
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it('ignores and never stores a non-Kontti reference', async () => {
    mocks.listTransactions.mockResolvedValue({
      transactions: [
        tx({ uuid: 't1', structuredReference: 'RF18539007547034', amountCents: 5000 }),
        tx({ uuid: 't2', structuredReference: '123456789', amountCents: 5000 }),
      ],
      nextCursor: null,
    });

    const result = await reconcileHolviPayments();

    expect(mocks.paymentUpsert).not.toHaveBeenCalled();
    expect(result.ignored).toBe(2);
  });

  it('does not apply the same transaction twice', async () => {
    const invoiceNumber = '2026-0003';
    const reference = referenceForInvoice(invoiceNumber);
    mocks.orderFindMany.mockResolvedValue([{ id: 'o3', invoiceNumber, totalCents: 10000 }]);
    mocks.listTransactions.mockResolvedValue({
      transactions: [tx({ uuid: 't1', structuredReference: reference, amountCents: 10000 })],
      nextCursor: null,
    });

    mocks.paymentUpsert.mockResolvedValueOnce({ id: 'p1', status: 'UNMATCHED' });
    await reconcileHolviPayments();
    expect(mocks.markOrderPaid).toHaveBeenCalledTimes(1);

    mocks.paymentUpsert.mockResolvedValueOnce({ id: 'p1', status: 'MATCHED' });
    await reconcileHolviPayments();
    expect(mocks.markOrderPaid).toHaveBeenCalledTimes(1);
  });

  it('writes nothing on a dry run', async () => {
    const invoiceNumber = '2026-0004';
    const reference = referenceForInvoice(invoiceNumber);
    mocks.orderFindMany.mockResolvedValue([{ id: 'o4', invoiceNumber, totalCents: 10000 }]);
    mocks.listTransactions.mockResolvedValue({
      transactions: [tx({ structuredReference: reference, amountCents: 10000 })],
      nextCursor: null,
    });

    const result = await reconcileHolviPayments({ dryRun: true });

    expect(result.matched).toBe(1);
    expect(mocks.paymentUpsert).not.toHaveBeenCalled();
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
    expect(mocks.recordAudit).not.toHaveBeenCalled();
    expect(mocks.markReconciled).not.toHaveBeenCalled();
  });

  it('bails when there is no connection', async () => {
    mocks.getHolviConnection.mockResolvedValue(null);

    const result = await reconcileHolviPayments();

    expect(result.skipped).toBe(true);
    expect(result.reason).toBe('no-connection');
    expect(mocks.listTransactions).not.toHaveBeenCalled();
  });

  it('bails when the connection needs reauth', async () => {
    mocks.getHolviConnection.mockResolvedValue({
      id: 'singleton',
      status: 'NEEDS_REAUTH',
      accountUuid: 'acct-1',
    });

    const result = await reconcileHolviPayments();

    expect(result.skipped).toBe(true);
    expect(result.reason).toBe('needs-reauth');
    expect(mocks.listTransactions).not.toHaveBeenCalled();
  });
});
