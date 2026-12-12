import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  orderFindUnique,
  auth,
  getUserRole,
  isSuperAdmin,
  isEventAdmin,
  currentActor,
  recordAudit,
  markOrderPaid,
  trySendEmail,
  sendOrderReceiptEmail,
  sendNewOrderAdminEmail,
  revalidatePath,
  reportError,
} = vi.hoisted(() => ({
  orderFindUnique: vi.fn(),
  auth: vi.fn(),
  getUserRole: vi.fn(),
  isSuperAdmin: vi.fn(),
  isEventAdmin: vi.fn(),
  currentActor: vi.fn(),
  recordAudit: vi.fn(),
  markOrderPaid: vi.fn(),
  trySendEmail: vi.fn(),
  sendOrderReceiptEmail: vi.fn(),
  sendNewOrderAdminEmail: vi.fn(),
  revalidatePath: vi.fn(),
  reportError: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: { order: { findUnique: orderFindUnique } },
}));
vi.mock('@/lib/auth', () => ({ auth }));
vi.mock('@/lib/admin', () => ({ getUserRole, isSuperAdmin, isEventAdmin }));
vi.mock('@/lib/audit-record', () => ({ recordAudit, currentActor }));
vi.mock('@/lib/orders', () => ({ markOrderPaid }));
vi.mock('@/lib/emails', () => ({ trySendEmail }));
vi.mock('@/lib/emails/orderEmails', () => ({
  sendOrderReceiptEmail,
  sendNewOrderAdminEmail,
  sendOrderCancellationEmail: vi.fn(),
  sendEventInvoiceEmail: vi.fn(),
}));
vi.mock('@/lib/invoiceSettings', () => ({
  getInvoiceSettings: vi.fn(),
  isInvoicePaymentConfigured: vi.fn(),
}));
vi.mock('@/lib/eventInvoice', () => ({
  createEventInvoice: vi.fn(),
  isInvoicePending: vi.fn(),
}));
vi.mock('@/lib/event-registration-cancel', () => ({
  cancelParticipantRegistration: vi.fn(),
  refundOrderPayment: vi.fn(),
  refundParticipantPayment: vi.fn(),
}));
vi.mock('@/lib/reportError', () => ({ reportError }));
vi.mock('next/cache', () => ({ revalidatePath }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));

import { markOrderPaidAction } from '@/lib/actions/admin';

function formData(id: string): FormData {
  const data = new FormData();
  data.set('id', id);
  return data;
}

const ADMIN_ACTOR = { type: 'USER' as const, email: 'admin@example.com' };

beforeEach(() => {
  auth.mockResolvedValue({ user: { email: 'admin@example.com' } });
  getUserRole.mockResolvedValue('SUPERADMIN');
  isSuperAdmin.mockReturnValue(true);
  currentActor.mockResolvedValue(ADMIN_ACTOR);
  recordAudit.mockResolvedValue(undefined);
  trySendEmail.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('markOrderPaidAction', () => {
  it('rejects a non-superadmin', async () => {
    isSuperAdmin.mockReturnValue(false);

    const result = await markOrderPaidAction({}, formData('o1'));

    expect(result).toEqual({ error: 'Ei oikeuksia.' });
    expect(orderFindUnique).not.toHaveBeenCalled();
    expect(markOrderPaid).not.toHaveBeenCalled();
  });

  it('rejects a non-invoice order without an access token', async () => {
    orderFindUnique.mockResolvedValue({
      status: 'RECEIVED',
      invoiceAccessToken: null,
      invoiceNumber: null,
    });

    const result = await markOrderPaidAction({}, formData('o1'));

    expect(result).toEqual({ error: 'Ei laskullinen tilaus.' });
    expect(markOrderPaid).not.toHaveBeenCalled();
  });

  it('reports a missing order distinctly from an already-paid one', async () => {
    orderFindUnique.mockResolvedValue(null);

    const result = await markOrderPaidAction({}, formData('missing'));

    expect(result).toEqual({ error: 'Tilausta ei löytynyt.' });
    expect(markOrderPaid).not.toHaveBeenCalled();
  });

  it('reports an already-paid invoice order without marking it again', async () => {
    orderFindUnique.mockResolvedValue({
      status: 'PAID',
      invoiceAccessToken: 'tok_1',
      invoiceNumber: 'PITVA-2026-0001',
    });

    const result = await markOrderPaidAction({}, formData('o1'));

    expect(result).toEqual({ ok: true, message: 'Tilaus on jo maksettu.' });
    expect(markOrderPaid).not.toHaveBeenCalled();
  });

  it('marks a valid invoice RECEIVED order paid and writes the audit row', async () => {
    orderFindUnique.mockResolvedValue({
      status: 'RECEIVED',
      invoiceAccessToken: 'tok_1',
      invoiceNumber: 'PITVA-2026-0001',
    });
    markOrderPaid.mockResolvedValue(true);

    const result = await markOrderPaidAction({}, formData('o1'));

    expect(result).toEqual({ ok: true, message: 'Tilaus merkitty maksetuksi.' });
    expect(markOrderPaid).toHaveBeenCalledWith('o1', null);
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: ADMIN_ACTOR,
        action: 'order.paid',
        entityType: 'order',
        entityId: 'o1',
      }),
    );
    expect(revalidatePath).toHaveBeenCalledWith('/admin');
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders');
  });

  it('returns a Finnish error when the stock race throws', async () => {
    orderFindUnique.mockResolvedValue({
      status: 'RECEIVED',
      invoiceAccessToken: 'tok_1',
      invoiceNumber: 'PITVA-2026-0001',
    });
    markOrderPaid.mockRejectedValue(new Error('Varasto muuttui maksun aikana'));

    const result = await markOrderPaidAction({}, formData('o1'));

    expect(result).toEqual({ error: 'Tilausta ei voitu merkitä maksetuksi. Yritä uudelleen.' });
    expect(recordAudit).not.toHaveBeenCalled();
  });
});
