import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  orderFindUnique,
  cancelParticipantRegistration,
  sendInvoiceCreditRequestAdminEmail,
  trySendEmail,
  recordAudit,
  reportError,
  checkRateLimit,
  clientIp,
} = vi.hoisted(() => ({
  orderFindUnique: vi.fn(),
  cancelParticipantRegistration: vi.fn(),
  sendInvoiceCreditRequestAdminEmail: vi.fn(),
  trySendEmail: vi.fn(),
  recordAudit: vi.fn(),
  reportError: vi.fn(),
  checkRateLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: { order: { findUnique: orderFindUnique } },
}));
vi.mock('@/lib/event-registration-cancel', () => ({ cancelParticipantRegistration }));
vi.mock('@/lib/emails', () => ({ sendInvoiceCreditRequestAdminEmail, trySendEmail }));
vi.mock('@/lib/audit-record', () => ({ recordAudit }));
vi.mock('@/lib/reportError', () => ({ reportError }));
vi.mock('@/lib/rateLimit', () => ({ checkRateLimit, clientIp }));

import { POST } from '@/app/api/event-cancel/route';

function post(body: unknown) {
  return POST(
    new Request('http://localhost/api/event-cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: 'order-1',
    status: 'PAID',
    stripeSessionId: 'cs_1',
    invoiceNumber: null,
    refundedAt: null,
    cancellationTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
    lines: [
      {
        item: { isEvent: true, registrationDeadline: null },
        participants: [
          { id: 'p1', name: 'Aatu', priceCents: 1000, cancelledAt: null, refundedAt: null },
          { id: 'p2', name: 'Bertta', priceCents: 1000, cancelledAt: null, refundedAt: null },
        ],
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  checkRateLimit.mockReturnValue({ ok: true });
  clientIp.mockReturnValue('1.2.3.4');
  trySendEmail.mockImplementation((_label: string, send: () => Promise<void>) => send());
  sendInvoiceCreditRequestAdminEmail.mockResolvedValue(undefined);
  recordAudit.mockResolvedValue(undefined);
  reportError.mockResolvedValue(undefined);
  cancelParticipantRegistration.mockResolvedValue({
    ok: true,
    participantName: 'Aatu',
    orderCancelled: false,
    refundedCents: 0,
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/event-cancel', () => {
  it('rejects an unknown token', async () => {
    orderFindUnique.mockResolvedValue(null);

    const res = await post({ token: 'nope', participantIds: ['p1'] });

    expect(res.status).toBe(404);
    expect(cancelParticipantRegistration).not.toHaveBeenCalled();
  });

  it('rejects an expired token', async () => {
    orderFindUnique.mockResolvedValue(
      order({ cancellationTokenExpiresAt: new Date(Date.now() - 1000) }),
    );

    const res = await post({ token: 'tok', participantIds: ['p1'] });

    expect(res.status).toBe(400);
    expect(cancelParticipantRegistration).not.toHaveBeenCalled();
  });

  it('rejects a terminal (CANCELLED) order', async () => {
    orderFindUnique.mockResolvedValue(order({ status: 'CANCELLED' }));

    const res = await post({ token: 'tok', participantIds: ['p1'] });

    expect(res.status).toBe(400);
    expect(cancelParticipantRegistration).not.toHaveBeenCalled();
  });

  it('rejects a fully refunded order', async () => {
    orderFindUnique.mockResolvedValue(order({ refundedAt: new Date() }));

    const res = await post({ token: 'tok', participantIds: ['p1'] });

    expect(res.status).toBe(400);
    expect(cancelParticipantRegistration).not.toHaveBeenCalled();
  });

  it('rejects after the registration deadline', async () => {
    orderFindUnique.mockResolvedValue(
      order({
        lines: [
          {
            item: { isEvent: true, registrationDeadline: new Date('2020-01-01') },
            participants: [
              { id: 'p1', name: 'Aatu', priceCents: 1000, cancelledAt: null, refundedAt: null },
            ],
          },
        ],
      }),
    );

    const res = await post({ token: 'tok', participantIds: ['p1'] });

    expect(res.status).toBe(400);
    expect(cancelParticipantRegistration).not.toHaveBeenCalled();
  });

  it('rejects the whole request when an id does not belong to the order', async () => {
    orderFindUnique.mockResolvedValue(order());

    const res = await post({ token: 'tok', participantIds: ['p1', 'other'] });

    expect(res.status).toBe(400);
    expect(cancelParticipantRegistration).not.toHaveBeenCalled();
    expect(recordAudit).not.toHaveBeenCalled();
  });

  it('rejects an empty selection', async () => {
    orderFindUnique.mockResolvedValue(order());

    const res = await post({ token: 'tok', participantIds: [] });

    expect(res.status).toBe(400);
    expect(cancelParticipantRegistration).not.toHaveBeenCalled();
  });

  it('cancels via the Stripe path with a refund', async () => {
    orderFindUnique.mockResolvedValue(order());
    cancelParticipantRegistration.mockResolvedValue({
      ok: true,
      participantName: 'Aatu',
      orderCancelled: false,
      refundedCents: 1000,
    });

    const res = await post({ token: 'tok', participantIds: ['p1'] });

    expect(res.status).toBe(200);
    expect(cancelParticipantRegistration).toHaveBeenCalledWith('p1', {
      refund: true,
      orderId: 'order-1',
    });
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'event.self_service_cancel' }),
    );
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'event.self_service_refund' }),
    );
    const body = (await res.json()) as { refundedCents: number };
    expect(body.refundedCents).toBe(1000);
  });

  it('cancels via the invoice path without a refund and notifies the admin', async () => {
    orderFindUnique.mockResolvedValue(order({ stripeSessionId: null, invoiceNumber: '2026-0001' }));

    const res = await post({ token: 'tok', participantIds: ['p1'] });

    expect(res.status).toBe(200);
    expect(cancelParticipantRegistration).toHaveBeenCalledWith('p1', {
      refund: false,
      orderId: 'order-1',
    });
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'event.self_service_invoice_credit_requested' }),
    );
    expect(sendInvoiceCreditRequestAdminEmail).toHaveBeenCalledWith('order-1', ['Aatu']);
  });

  it('treats an order with both an invoice and a Stripe session as invoice-paid', async () => {
    orderFindUnique.mockResolvedValue(order({ stripeSessionId: 'cs_1', invoiceNumber: '2026-0001' }));

    const res = await post({ token: 'tok', participantIds: ['p1'] });

    expect(res.status).toBe(200);
    expect(cancelParticipantRegistration).toHaveBeenCalledWith('p1', {
      refund: false,
      orderId: 'order-1',
    });
    expect(sendInvoiceCreditRequestAdminEmail).toHaveBeenCalledWith('order-1', ['Aatu']);
  });

  it('returns admin-required for an order with no payment path', async () => {
    orderFindUnique.mockResolvedValue(order({ stripeSessionId: null, invoiceNumber: null }));

    const res = await post({ token: 'tok', participantIds: ['p1'] });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual(
      expect.objectContaining({ adminRequired: true }),
    );
    expect(cancelParticipantRegistration).not.toHaveBeenCalled();
  });

  it('skips already-cancelled participants and stays reusable', async () => {
    orderFindUnique.mockResolvedValue(
      order({
        lines: [
          {
            item: { isEvent: true, registrationDeadline: null },
            participants: [
              {
                id: 'p1',
                name: 'Aatu',
                priceCents: 1000,
                cancelledAt: new Date(),
                refundedAt: null,
              },
              { id: 'p2', name: 'Bertta', priceCents: 1000, cancelledAt: null, refundedAt: null },
            ],
          },
        ],
      }),
    );

    const res = await post({ token: 'tok', participantIds: ['p1', 'p2'] });

    expect(res.status).toBe(200);
    expect(cancelParticipantRegistration).toHaveBeenCalledTimes(1);
    expect(cancelParticipantRegistration).toHaveBeenCalledWith('p2', {
      refund: true,
      orderId: 'order-1',
    });
    const body = (await res.json()) as { cancelled: string[]; skipped: string[] };
    expect(body.cancelled).toEqual(['p2']);
    expect(body.skipped).toEqual(['p1']);
  });

  it('records a failed refund without cancelling the participant', async () => {
    orderFindUnique.mockResolvedValue(order());
    cancelParticipantRegistration.mockResolvedValue({
      ok: false,
      error: 'Maksua ei voitu palauttaa automaattisesti. Ota yhteyttä ylläpitoon.',
      status: 502,
    });

    const res = await post({ token: 'tok', participantIds: ['p1'] });

    expect(res.status).toBe(200);
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'event.self_service_refund_failed' }),
    );
    const body = (await res.json()) as {
      ok: boolean;
      error: string;
      cancelled: string[];
      failed: { id: string; error: string }[];
    };
    expect(body.ok).toBe(false);
    expect(body.error).toBe('Maksua ei voitu palauttaa automaattisesti. Ota yhteyttä ylläpitoon.');
    expect(body.cancelled).toEqual([]);
    expect(body.failed).toEqual([{ id: 'p1', error: expect.any(String) }]);
  });

  it('reports success when at least one cancellation landed', async () => {
    orderFindUnique.mockResolvedValue(order());
    cancelParticipantRegistration.mockResolvedValueOnce({
      ok: true,
      participantName: 'Aatu',
      orderCancelled: false,
      refundedCents: 1000,
    });
    cancelParticipantRegistration.mockResolvedValueOnce({
      ok: false,
      error: 'Maksua ei voitu palauttaa automaattisesti. Ota yhteyttä ylläpitoon.',
      status: 502,
    });

    const res = await post({ token: 'tok', participantIds: ['p1', 'p2'] });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      cancelled: string[];
      failed: { id: string }[];
    };
    expect(body.ok).toBe(true);
    expect(body.cancelled).toEqual(['p1']);
    expect(body.failed).toEqual([{ id: 'p2', error: expect.any(String) }]);
  });

  it('records the order-cancelled audit when the last participant goes', async () => {
    orderFindUnique.mockResolvedValue(order());
    cancelParticipantRegistration.mockResolvedValue({
      ok: true,
      participantName: 'Aatu',
      orderCancelled: true,
      refundedCents: 1000,
    });

    await post({ token: 'tok', participantIds: ['p1'] });

    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'event.self_service_order_cancelled' }),
    );
  });

  it('stays reusable after a partial cancellation', async () => {
    orderFindUnique.mockResolvedValue(order());
    cancelParticipantRegistration.mockResolvedValue({
      ok: true,
      participantName: 'Aatu',
      orderCancelled: false,
      refundedCents: 1000,
    });

    const first = await post({ token: 'tok', participantIds: ['p1'] });
    const second = await post({ token: 'tok', participantIds: ['p2'] });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(cancelParticipantRegistration).toHaveBeenNthCalledWith(1, 'p1', {
      refund: true,
      orderId: 'order-1',
    });
    expect(cancelParticipantRegistration).toHaveBeenNthCalledWith(2, 'p2', {
      refund: true,
      orderId: 'order-1',
    });
  });
});
