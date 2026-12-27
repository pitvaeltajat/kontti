import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  paymentFindUnique: vi.fn(),
  paymentUpdate: vi.fn(),
  orderFindUnique: vi.fn(),
  kammiBookingFindUnique: vi.fn(),
  auth: vi.fn(),
  getUserRole: vi.fn(),
  isSuperAdmin: vi.fn(),
  recordAudit: vi.fn(),
  markOrderPaid: vi.fn(),
  confirmKammiBooking: vi.fn(),
  trySendEmail: vi.fn(),
  sendKammiConfirmationEmail: vi.fn(),
  sendKammiHostNotificationEmail: vi.fn(),
  sendOrderReceiptEmail: vi.fn(),
  disconnectHolvi: vi.fn(),
  reconcileHolviPayments: vi.fn(),
  reportError: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    holviPayment: { findUnique: mocks.paymentFindUnique, update: mocks.paymentUpdate },
    order: { findUnique: mocks.orderFindUnique },
    kammiBooking: { findUnique: mocks.kammiBookingFindUnique },
  },
}));
vi.mock('@/lib/auth', () => ({ auth: mocks.auth }));
vi.mock('@/lib/admin', () => ({
  getUserRole: mocks.getUserRole,
  isSuperAdmin: mocks.isSuperAdmin,
}));
vi.mock('@/lib/audit-record', () => ({ recordAudit: mocks.recordAudit }));
vi.mock('@/lib/orders', () => ({ markOrderPaid: mocks.markOrderPaid }));
vi.mock('@/lib/kammiBookings', () => ({ confirmKammiBooking: mocks.confirmKammiBooking }));
vi.mock('@/lib/emails', () => ({
  trySendEmail: mocks.trySendEmail,
  sendKammiConfirmationEmail: mocks.sendKammiConfirmationEmail,
  sendKammiHostNotificationEmail: mocks.sendKammiHostNotificationEmail,
  sendOrderReceiptEmail: mocks.sendOrderReceiptEmail,
}));
vi.mock('@/lib/holviConnection', () => ({ disconnectHolvi: mocks.disconnectHolvi }));
vi.mock('@/lib/holviReconcile', () => ({ reconcileHolviPayments: mocks.reconcileHolviPayments }));
vi.mock('@/lib/reportError', () => ({ reportError: mocks.reportError }));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));

import {
  disconnectHolviAction,
  dismissHolviPaymentAction,
  matchHolviPaymentAction,
  syncHolviNowAction,
} from '@/lib/actions/holvi';

function formData(entries: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
}

const ADMIN_ACTOR = { type: 'USER' as const, email: 'admin@example.com' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { email: 'admin@example.com' } });
  mocks.getUserRole.mockResolvedValue('SUPERADMIN');
  mocks.isSuperAdmin.mockReturnValue(true);
  mocks.recordAudit.mockResolvedValue(undefined);
  mocks.markOrderPaid.mockResolvedValue(true);
  mocks.confirmKammiBooking.mockResolvedValue(true);
  mocks.trySendEmail.mockImplementation((_label: string, send: () => Promise<void>) => send());
  mocks.sendKammiConfirmationEmail.mockResolvedValue(undefined);
  mocks.sendKammiHostNotificationEmail.mockResolvedValue(undefined);
  mocks.sendOrderReceiptEmail.mockResolvedValue(undefined);
  mocks.paymentUpdate.mockResolvedValue({});
  mocks.disconnectHolvi.mockResolvedValue(undefined);
  mocks.reportError.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('matchHolviPaymentAction', () => {
  it('rejects a non-superadmin', async () => {
    mocks.isSuperAdmin.mockReturnValue(false);

    const result = await matchHolviPaymentAction(
      {},
      formData({ paymentId: 'p1', targetId: 'o1', targetKind: 'order' }),
    );

    expect(result.error).toBeTruthy();
    expect(mocks.paymentFindUnique).not.toHaveBeenCalled();
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
  });

  it('writes the audit row and marks the order paid on a valid match', async () => {
    mocks.paymentFindUnique.mockResolvedValue({
      id: 'p1',
      status: 'UNMATCHED',
      matchedOrderId: null,
    });
    mocks.orderFindUnique.mockResolvedValue({ id: 'o1', status: 'RECEIVED' });

    const result = await matchHolviPaymentAction(
      {},
      formData({ paymentId: 'p1', targetId: 'o1', targetKind: 'order' }),
    );

    expect(result.ok).toBe(true);
    expect(mocks.markOrderPaid).toHaveBeenCalledWith('o1', null);
    expect(mocks.sendOrderReceiptEmail).toHaveBeenCalledWith('o1');
    expect(mocks.paymentUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'p1' },
        data: expect.objectContaining({
          status: 'MATCHED',
          matchedOrderId: 'o1',
          matchedByEmail: 'admin@example.com',
        }),
      }),
    );
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: ADMIN_ACTOR,
        action: 'holvi.payment_match',
        entityType: 'holvi_payment',
        entityId: 'p1',
      }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/admin/holvi');
  });

  it('confirms a Kammi booking and sends the confirmation email on a valid match', async () => {
    mocks.paymentFindUnique.mockResolvedValue({
      id: 'p1',
      status: 'UNMATCHED',
      matchedKammiBookingId: null,
    });
    mocks.kammiBookingFindUnique.mockResolvedValue({
      id: 'b1',
      status: 'PENDING',
      invoiceNumber: '2026-1001',
    });

    const result = await matchHolviPaymentAction(
      {},
      formData({ paymentId: 'p1', targetId: 'b1', targetKind: 'kammi' }),
    );

    expect(result.ok).toBe(true);
    expect(mocks.confirmKammiBooking).toHaveBeenCalledWith('b1', null);
    expect(mocks.sendKammiConfirmationEmail).toHaveBeenCalledWith('b1');
    expect(mocks.sendKammiHostNotificationEmail).toHaveBeenCalledWith('b1');
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
    expect(mocks.paymentUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'p1' },
        data: expect.objectContaining({
          status: 'MATCHED',
          matchedKammiBookingId: 'b1',
          matchedByEmail: 'admin@example.com',
        }),
      }),
    );
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: ADMIN_ACTOR,
        action: 'holvi.payment_match',
        entityType: 'holvi_payment',
        entityId: 'p1',
      }),
    );
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: ADMIN_ACTOR,
        action: 'kammi.booking_confirmed',
        entityType: 'kammi_booking',
        entityId: 'b1',
      }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/admin/holvi');
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/admin/kammi');
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/kammi');
  });

  it('refuses to match an order that is no longer open', async () => {
    mocks.paymentFindUnique.mockResolvedValue({ id: 'p1', status: 'UNMATCHED' });
    mocks.orderFindUnique.mockResolvedValue({ id: 'o1', status: 'CANCELLED' });

    const result = await matchHolviPaymentAction(
      {},
      formData({ paymentId: 'p1', targetId: 'o1', targetKind: 'order' }),
    );

    expect(result.error).toBeTruthy();
    expect(mocks.markOrderPaid).not.toHaveBeenCalled();
    expect(mocks.paymentUpdate).not.toHaveBeenCalled();
  });

  it('refuses to match a booking that is no longer open', async () => {
    mocks.paymentFindUnique.mockResolvedValue({ id: 'p1', status: 'UNMATCHED' });
    mocks.kammiBookingFindUnique.mockResolvedValue({
      id: 'b1',
      status: 'CONFIRMED',
      invoiceNumber: '2026-1001',
    });

    const result = await matchHolviPaymentAction(
      {},
      formData({ paymentId: 'p1', targetId: 'b1', targetKind: 'kammi' }),
    );

    expect(result.error).toBeTruthy();
    expect(mocks.confirmKammiBooking).not.toHaveBeenCalled();
    expect(mocks.paymentUpdate).not.toHaveBeenCalled();
  });
});

describe('dismissHolviPaymentAction', () => {
  it('rejects a non-superadmin', async () => {
    mocks.isSuperAdmin.mockReturnValue(false);

    const result = await dismissHolviPaymentAction({}, formData({ paymentId: 'p1' }));

    expect(result.error).toBeTruthy();
    expect(mocks.paymentUpdate).not.toHaveBeenCalled();
  });

  it('dismisses the payment and writes the audit row', async () => {
    mocks.paymentFindUnique.mockResolvedValue({ id: 'p1', status: 'UNMATCHED' });

    const result = await dismissHolviPaymentAction({}, formData({ paymentId: 'p1' }));

    expect(result.ok).toBe(true);
    expect(mocks.paymentUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'p1' },
        data: expect.objectContaining({
          status: 'DISMISSED',
          dismissedByEmail: 'admin@example.com',
        }),
      }),
    );
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'holvi.payment_dismiss', entityId: 'p1' }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/admin/holvi');
  });
});

describe('disconnectHolviAction', () => {
  it('rejects a non-superadmin', async () => {
    mocks.isSuperAdmin.mockReturnValue(false);

    const result = await disconnectHolviAction({}, formData({}));

    expect(result.error).toBeTruthy();
    expect(mocks.disconnectHolvi).not.toHaveBeenCalled();
  });

  it('disconnects and writes the audit row', async () => {
    const result = await disconnectHolviAction({}, formData({}));

    expect(result.ok).toBe(true);
    expect(mocks.disconnectHolvi).toHaveBeenCalledTimes(1);
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'holvi.disconnect', entityType: 'holvi_connection' }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/admin/holvi');
  });
});

describe('syncHolviNowAction', () => {
  it('rejects a non-superadmin', async () => {
    mocks.isSuperAdmin.mockReturnValue(false);

    const result = await syncHolviNowAction({}, formData({}));

    expect(result.error).toBeTruthy();
    expect(mocks.reconcileHolviPayments).not.toHaveBeenCalled();
  });

  it('returns a summary message after a successful run', async () => {
    mocks.reconcileHolviPayments.mockResolvedValue({
      skipped: false,
      reason: null,
      scanned: 3,
      ignored: 0,
      matched: 1,
      partial: 1,
      unmatched: 1,
      paidOrderIds: ['o1'],
      dryRun: false,
    });

    const result = await syncHolviNowAction({}, formData({}));

    expect(result.ok).toBe(true);
    expect(result.message).toContain('3');
    expect(mocks.reconcileHolviPayments).toHaveBeenCalledWith({});
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/admin/holvi');
  });
});
