import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  orderFindUnique,
  orderUpdateMany,
  sendEventCancellationLinkEmail,
  trySendEmail,
  recordAudit,
  reportError,
  checkRateLimit,
  clientIp,
} = vi.hoisted(() => ({
  orderFindUnique: vi.fn(),
  orderUpdateMany: vi.fn(),
  sendEventCancellationLinkEmail: vi.fn(),
  trySendEmail: vi.fn(),
  recordAudit: vi.fn(),
  reportError: vi.fn(),
  checkRateLimit: vi.fn(),
  clientIp: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: { order: { findUnique: orderFindUnique, updateMany: orderUpdateMany } },
}));
vi.mock('@/lib/emails', () => ({ sendEventCancellationLinkEmail, trySendEmail }));
vi.mock('@/lib/emails/layout', () => ({ publicUrl: () => 'https://kontti.example' }));
vi.mock('@/lib/audit-record', () => ({ recordAudit }));
vi.mock('@/lib/reportError', () => ({ reportError }));
vi.mock('@/lib/rateLimit', () => ({ checkRateLimit, clientIp }));

import { POST } from '@/app/api/event-payment/cancellation-link/route';

function post(body: unknown) {
  return POST(
    new Request('http://localhost/api/event-payment/cancellation-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

function paidOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 'order-1',
    status: 'PAID',
    email: 'buyer@example.com',
    invoiceNumber: null,
    cancellationToken: null,
    cancellationTokenExpiresAt: null,
    lines: [
      {
        item: { isEvent: true, registrationDeadline: null },
        participants: [{ id: 'p1', cancelledAt: null }],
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
  sendEventCancellationLinkEmail.mockResolvedValue(undefined);
  recordAudit.mockResolvedValue(undefined);
  reportError.mockResolvedValue(undefined);
  orderUpdateMany.mockResolvedValue({ count: 1 });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/event-payment/cancellation-link', () => {
  it('returns admin-required for a RECEIVED order', async () => {
    orderFindUnique.mockResolvedValue(paidOrder({ status: 'RECEIVED' }));

    const res = await post({ orderAccessToken: 'tok-1' });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual(
      expect.objectContaining({ adminRequired: true }),
    );
    expect(orderUpdateMany).not.toHaveBeenCalled();
    expect(sendEventCancellationLinkEmail).not.toHaveBeenCalled();
  });

  it('returns admin-required when the order has no valid email', async () => {
    orderFindUnique.mockResolvedValue(paidOrder({ email: 'not-an-email' }));

    const res = await post({ orderAccessToken: 'tok-1' });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual(
      expect.objectContaining({ adminRequired: true }),
    );
    expect(orderUpdateMany).not.toHaveBeenCalled();
  });

  it('returns admin-required when there is no active participant', async () => {
    orderFindUnique.mockResolvedValue(
      paidOrder({
        lines: [
          {
            item: { isEvent: true, registrationDeadline: null },
            participants: [{ id: 'p1', cancelledAt: new Date() }],
          },
        ],
      }),
    );

    const res = await post({ orderAccessToken: 'tok-1' });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual(
      expect.objectContaining({ adminRequired: true }),
    );
  });

  it('returns admin-required after the registration deadline', async () => {
    orderFindUnique.mockResolvedValue(
      paidOrder({
        lines: [
          {
            item: { isEvent: true, registrationDeadline: new Date('2020-01-01') },
            participants: [{ id: 'p1', cancelledAt: null }],
          },
        ],
      }),
    );

    const res = await post({ orderAccessToken: 'tok-1' });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual(
      expect.objectContaining({ adminRequired: true }),
    );
  });

  it('rate-limits by IP before touching the database', async () => {
    checkRateLimit.mockReturnValueOnce({ ok: false, retryAfterSeconds: 42 });

    const res = await post({ orderAccessToken: 'tok-1' });

    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('42');
    expect(orderFindUnique).not.toHaveBeenCalled();
  });

  it('returns 429 when the durable cooldown claim loses', async () => {
    orderFindUnique.mockResolvedValue(paidOrder());
    orderUpdateMany.mockResolvedValue({ count: 0 });

    const res = await post({ orderAccessToken: 'tok-1' });

    expect(res.status).toBe(429);
    expect(sendEventCancellationLinkEmail).not.toHaveBeenCalled();
  });

  it('reuses an unexpired token and emails the same link', async () => {
    orderFindUnique.mockResolvedValue(
      paidOrder({
        cancellationToken: 'tok-old',
        cancellationTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
      }),
    );

    const res = await post({ orderAccessToken: 'tok-1' });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ sent: true });
    const claim = orderUpdateMany.mock.calls[0][0];
    expect(claim.data).not.toHaveProperty('cancellationToken');
    expect(sendEventCancellationLinkEmail).toHaveBeenCalledWith(
      'order-1',
      'https://kontti.example/event-cancel/tok-old',
      'stripe',
    );
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'event.cancellation_link_requested' }),
    );
  });

  it('mints a new token when the stored one is expired', async () => {
    orderFindUnique.mockResolvedValue(
      paidOrder({
        cancellationToken: 'tok-old',
        cancellationTokenExpiresAt: new Date(Date.now() - 60 * 60 * 1000),
      }),
    );

    const res = await post({ orderAccessToken: 'tok-1' });

    expect(res.status).toBe(200);
    const claim = orderUpdateMany.mock.calls[0][0];
    expect(claim.data.cancellationToken).toEqual(expect.any(String));
    expect(claim.data.cancellationToken).not.toBe('tok-old');
    expect(claim.data.cancellationTokenExpiresAt).toBeInstanceOf(Date);
    expect(sendEventCancellationLinkEmail).toHaveBeenCalledWith(
      'order-1',
      expect.stringContaining('/event-cancel/'),
      'stripe',
    );
  });

  it('uses invoice wording for an invoice-paid order', async () => {
    orderFindUnique.mockResolvedValue(paidOrder({ invoiceNumber: '2026-0001' }));

    await post({ orderAccessToken: 'tok-1' });

    expect(sendEventCancellationLinkEmail).toHaveBeenCalledWith(
      'order-1',
      expect.any(String),
      'invoice',
    );
  });

  it('never returns the token', async () => {
    orderFindUnique.mockResolvedValue(paidOrder());

    const res = await post({ orderAccessToken: 'tok-1' });

    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ sent: true });
    expect(JSON.stringify(body)).not.toContain('cancellationToken');
  });
});
