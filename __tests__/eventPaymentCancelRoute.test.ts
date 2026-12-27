import { afterEach, describe, expect, it, vi } from 'vitest';

const {
  orderFindFirst,
  orderUpdateMany,
  getStripe,
  cancelParticipantRegistration,
  sendEventCancellationEmail,
  trySendEmail,
  recordAudit,
  reportError,
} = vi.hoisted(() => ({
  orderFindFirst: vi.fn(),
  orderUpdateMany: vi.fn(),
  getStripe: vi.fn(),
  cancelParticipantRegistration: vi.fn(),
  sendEventCancellationEmail: vi.fn(),
  trySendEmail: vi.fn(),
  recordAudit: vi.fn(),
  reportError: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: { order: { findFirst: orderFindFirst, updateMany: orderUpdateMany } },
}));
vi.mock('@/lib/stripe', () => ({ getStripe }));
vi.mock('@/lib/emails', () => ({ sendEventCancellationEmail, trySendEmail }));
vi.mock('@/lib/event-registration-cancel', () => ({ cancelParticipantRegistration }));
vi.mock('@/lib/audit-record', () => ({ recordAudit }));
vi.mock('@/lib/reportError', () => ({ reportError }));

import { POST } from '@/app/api/event-payment/[token]/cancel/route';

function post(token: string, body: unknown = {}) {
  return POST(
    new Request(`http://localhost/api/event-payment/${token}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ token }) },
  );
}

const receivedOrder = {
  id: 'order-1',
  status: 'RECEIVED',
  stripeSessionId: null,
  lines: [{ item: { registrationDeadline: null } }],
};

function primeEmail() {
  trySendEmail.mockImplementation((_label: string, send: () => Promise<void>) => send());
  sendEventCancellationEmail.mockResolvedValue(undefined);
  recordAudit.mockResolvedValue(undefined);
}

describe('POST /api/event-payment/[token]/cancel', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('rejects a PAID order without any side effects', async () => {
    orderFindFirst.mockResolvedValue({ ...receivedOrder, status: 'PAID' });

    const res = await post('tok-1', { participantId: 'p1' });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: 'Ilmoittautumista ei voi enää perua.' });
    expect(cancelParticipantRegistration).not.toHaveBeenCalled();
    expect(orderUpdateMany).not.toHaveBeenCalled();
    expect(sendEventCancellationEmail).not.toHaveBeenCalled();
    expect(recordAudit).not.toHaveBeenCalled();
  });

  it('rejects a COMPLETED order without any side effects', async () => {
    orderFindFirst.mockResolvedValue({ ...receivedOrder, status: 'COMPLETED' });

    const res = await post('tok-1');

    expect(res.status).toBe(400);
    expect(cancelParticipantRegistration).not.toHaveBeenCalled();
    expect(orderUpdateMany).not.toHaveBeenCalled();
    expect(recordAudit).not.toHaveBeenCalled();
  });

  it('resolves the token by paymentToken or orderAccessToken', async () => {
    orderFindFirst.mockResolvedValue(receivedOrder);
    orderUpdateMany.mockResolvedValue({ count: 1 });
    primeEmail();

    await post('tok-1');

    expect(orderFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { OR: [{ paymentToken: 'tok-1' }, { orderAccessToken: 'tok-1' }] },
      }),
    );
  });

  it('rejects a complete Stripe session before cancelling', async () => {
    orderFindFirst.mockResolvedValue({ ...receivedOrder, stripeSessionId: 'cs_1' });
    getStripe.mockReturnValue({
      checkout: { sessions: { retrieve: vi.fn().mockResolvedValue({ status: 'complete' }) } },
    });

    const res = await post('tok-1');

    expect(res.status).toBe(409);
    expect(orderUpdateMany).not.toHaveBeenCalled();
    expect(cancelParticipantRegistration).not.toHaveBeenCalled();
  });

  it('cancels the whole RECEIVED registration and expires the open session', async () => {
    orderFindFirst.mockResolvedValue({ ...receivedOrder, stripeSessionId: 'cs_1' });
    const expire = vi.fn().mockResolvedValue({});
    getStripe.mockReturnValue({
      checkout: {
        sessions: {
          retrieve: vi.fn().mockResolvedValue({ status: 'open', id: 'cs_1' }),
          expire,
        },
      },
    });
    orderUpdateMany.mockResolvedValue({ count: 1 });
    primeEmail();

    const res = await post('tok-1');

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ cancelled: true });
    expect(expire).toHaveBeenCalledWith('cs_1');
    expect(orderUpdateMany).toHaveBeenCalledWith({
      where: { id: 'order-1', status: 'RECEIVED' },
      data: { status: 'CANCELLED', stripeSessionId: null },
    });
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'order.payment_cancelled' }),
    );
  });

  it('restricts a participant cancellation to RECEIVED', async () => {
    orderFindFirst.mockResolvedValue(receivedOrder);
    cancelParticipantRegistration.mockResolvedValue({
      ok: true,
      participantName: 'Aatu',
      orderCancelled: false,
      refundedCents: 0,
    });
    primeEmail();

    const res = await post('tok-1', { participantId: 'p1' });

    expect(res.status).toBe(200);
    expect(cancelParticipantRegistration).toHaveBeenCalledWith('p1', {
      refund: false,
      orderId: 'order-1',
      allowedStatuses: ['RECEIVED'],
    });
  });
});
