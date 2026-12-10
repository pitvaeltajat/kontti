import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';

const {
  orderFindUnique,
  orderUpdateMany,
  kammiBookingFindUnique,
  kammiBookingUpdate,
  getStripe,
  constructEventAsync,
  confirmKammiBooking,
  cancelKammiBooking,
  markOrderPaid,
  trySendEmail,
  sendOrderReceiptEmail,
  sendNewOrderAdminEmail,
  sendKammiConfirmationEmail,
  sendKammiCancellationEmail,
  sendKammiHostNotificationEmail,
  recordAudit,
  shortOrderId,
} = vi.hoisted(() => ({
  orderFindUnique: vi.fn(),
  orderUpdateMany: vi.fn(),
  kammiBookingFindUnique: vi.fn(),
  kammiBookingUpdate: vi.fn(),
  getStripe: vi.fn(),
  constructEventAsync: vi.fn(),
  confirmKammiBooking: vi.fn(),
  cancelKammiBooking: vi.fn(),
  markOrderPaid: vi.fn(),
  trySendEmail: vi.fn(),
  sendOrderReceiptEmail: vi.fn(),
  sendNewOrderAdminEmail: vi.fn(),
  sendKammiConfirmationEmail: vi.fn(),
  sendKammiCancellationEmail: vi.fn(),
  sendKammiHostNotificationEmail: vi.fn(),
  recordAudit: vi.fn(),
  shortOrderId: vi.fn((id: string) => id.slice(-8)),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    order: { findUnique: orderFindUnique, updateMany: orderUpdateMany },
    kammiBooking: { findUnique: kammiBookingFindUnique, update: kammiBookingUpdate },
  },
}));
vi.mock('@/lib/stripe', () => ({ getStripe }));
vi.mock('@/lib/kammiBookings', () => ({ confirmKammiBooking, cancelKammiBooking }));
vi.mock('@/lib/orders', () => ({ markOrderPaid }));
vi.mock('@/lib/emails', () => ({
  trySendEmail,
  sendOrderReceiptEmail,
  sendNewOrderAdminEmail,
  sendKammiConfirmationEmail,
  sendKammiCancellationEmail,
  sendKammiHostNotificationEmail,
}));
vi.mock('@/lib/audit-record', () => ({ recordAudit }));
vi.mock('@/lib/audit', () => ({ shortOrderId }));

import { POST } from '@/app/api/webhooks/stripe/route';

function invoicePaidEvent(metadata: Record<string, string>): Stripe.Event {
  return {
    type: 'invoice.paid',
    data: { object: { id: 'in_1', metadata } },
  } as unknown as Stripe.Event;
}

function post() {
  return POST(
    new Request('http://localhost/api/webhooks/stripe', {
      method: 'POST',
      headers: { 'stripe-signature': 'sig_test' },
      body: '{}',
    }),
  );
}

describe('POST /api/webhooks/stripe (invoice.paid)', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
    getStripe.mockReturnValue({ webhooks: { constructEventAsync } });
    trySendEmail.mockImplementation(async (_label: string, send: () => Promise<void>) => {
      await send();
    });
  });

  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    vi.clearAllMocks();
  });

  it('confirms a kammi booking and sends the confirmation email on a real transition', async () => {
    constructEventAsync.mockResolvedValue(invoicePaidEvent({ kammiBookingId: 'b1' }));
    orderFindUnique.mockResolvedValue(null);
    confirmKammiBooking.mockResolvedValue(true);

    const res = await post();

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ received: true });
    expect(confirmKammiBooking).toHaveBeenCalledWith('b1', null);
    expect(sendKammiConfirmationEmail).toHaveBeenCalledWith('b1');
    expect(sendKammiHostNotificationEmail).toHaveBeenCalledWith('b1');
  });

  it('does not throw when the invoice matches neither an order nor a booking', async () => {
    constructEventAsync.mockResolvedValue(invoicePaidEvent({}));
    orderFindUnique.mockResolvedValue(null);
    kammiBookingFindUnique.mockResolvedValue(null);

    const res = await post();

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ received: true });
    expect(confirmKammiBooking).not.toHaveBeenCalled();
    expect(sendKammiConfirmationEmail).not.toHaveBeenCalled();
  });
});
