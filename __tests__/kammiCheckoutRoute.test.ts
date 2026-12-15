import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  bookingFindUnique,
  bookingUpdate,
  auth,
  getUserRole,
  isEventAdmin,
  createKammiHold,
  createKammiInvoice,
  getInvoiceSettings,
  getStripe,
  trySendEmail,
  sendKammiConfirmationEmail,
  sendKammiHostNotificationEmail,
  sendKammiInvoiceEmail,
  recordAudit,
} = vi.hoisted(() => ({
  bookingFindUnique: vi.fn(),
  bookingUpdate: vi.fn(),
  auth: vi.fn(),
  getUserRole: vi.fn(),
  isEventAdmin: vi.fn(),
  createKammiHold: vi.fn(),
  createKammiInvoice: vi.fn(),
  getInvoiceSettings: vi.fn(),
  getStripe: vi.fn(),
  trySendEmail: vi.fn(),
  sendKammiConfirmationEmail: vi.fn(),
  sendKammiHostNotificationEmail: vi.fn(),
  sendKammiInvoiceEmail: vi.fn(),
  recordAudit: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: { kammiBooking: { findUnique: bookingFindUnique, update: bookingUpdate } },
}));
vi.mock('@/lib/auth', () => ({ auth }));
vi.mock('@/lib/admin', () => ({ getUserRole, isEventAdmin }));
vi.mock('@/lib/kammiBookings', () => ({ createKammiHold, cancelKammiBooking: vi.fn() }));
vi.mock('@/lib/kammiInvoice', () => ({ createKammiInvoice }));
vi.mock('@/lib/invoiceSettings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/invoiceSettings')>();
  return { ...actual, getInvoiceSettings };
});
vi.mock('@/lib/stripe', () => ({ getStripe, CHECKOUT_PAYMENT_METHOD_TYPES: ['card'] }));
vi.mock('@/lib/emails', () => ({
  trySendEmail,
  sendKammiConfirmationEmail,
  sendKammiHostNotificationEmail,
  sendKammiInvoiceEmail,
}));
vi.mock('@/lib/audit-record', () => ({ recordAudit }));

import { POST } from '@/app/api/kammi/checkout/route';

function post(body: unknown) {
  return POST(
    new Request('http://localhost/api/kammi/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

const baseBooking = {
  startDate: '2027-01-29',
  endDate: '2027-01-31',
  tier: 'OTHER',
  email: 'varaaja@example.com',
  name: 'Testi Varaaja',
};

describe('POST /api/kammi/checkout', () => {
  beforeEach(() => {
    auth.mockResolvedValue(null);
    getUserRole.mockResolvedValue(null);
    isEventAdmin.mockReturnValue(false);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('rejects a booking without accepted terms', async () => {
    const res = await post(baseBooking);

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: 'Hyväksy varausehdot ennen varausta.',
    });
    expect(createKammiHold).not.toHaveBeenCalled();
  });

  it('rejects invoice mode when invoice settings are not configured', async () => {
    getInvoiceSettings.mockResolvedValue(null);

    const res = await post({ ...baseBooking, acceptTerms: true, paymentMode: 'invoice' });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: 'Laskutus ei ole käytössä. Ota yhteyttä ylläpitoon.',
    });
    expect(createKammiHold).not.toHaveBeenCalled();
    expect(createKammiInvoice).not.toHaveBeenCalled();
  });

  it('rejects invoice mode when no bank IBAN is configured', async () => {
    getInvoiceSettings.mockResolvedValue({
      legalName: 'Pitkäjärven Vaeltajat ry',
      businessId: '1234567-8',
      iban: '',
    });

    const res = await post({ ...baseBooking, acceptTerms: true, paymentMode: 'invoice' });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: 'Laskutus ei ole käytössä. Ota yhteyttä ylläpitoon.',
    });
    expect(createKammiHold).not.toHaveBeenCalled();
    expect(createKammiInvoice).not.toHaveBeenCalled();
  });

  it('emails the invoice and notifies the host when an invoice booking is made', async () => {
    getInvoiceSettings.mockResolvedValue({
      legalName: 'Pitkäjärven Vaeltajat ry',
      businessId: '1234567-8',
      iban: 'FI2112345600000785',
    });
    bookingFindUnique.mockResolvedValue(null);
    createKammiHold.mockResolvedValue({
      ok: true,
      booking: {
        id: 'b1',
        startDate: new Date('2027-01-29'),
        endDate: new Date('2027-01-31'),
        totalCents: 30000,
      },
    });
    createKammiInvoice.mockResolvedValue({ ok: true });
    trySendEmail.mockImplementation((_label: string, send: () => Promise<void>) => send());

    const res = await post({ ...baseBooking, acceptTerms: true, paymentMode: 'invoice' });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ url: '/kammi/kiitos?status=invoice' });
    expect(sendKammiInvoiceEmail).toHaveBeenCalledWith('b1');
    expect(sendKammiHostNotificationEmail).toHaveBeenCalledWith('b1');
  });

  it('replays an existing invoice booking even when invoice settings are unconfigured', async () => {
    getInvoiceSettings.mockResolvedValue(null);
    bookingFindUnique.mockResolvedValue({
      status: 'PENDING',
      stripeSessionId: null,
      invoiceNumber: '2026-0001',
      totalCents: 20000,
    });

    const res = await post({
      ...baseBooking,
      acceptTerms: true,
      paymentMode: 'invoice',
      requestKey: 'test-request-key-1234',
    });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ url: '/kammi/kiitos?status=invoice' });
    expect(createKammiHold).not.toHaveBeenCalled();
    expect(createKammiInvoice).not.toHaveBeenCalled();
  });
});
