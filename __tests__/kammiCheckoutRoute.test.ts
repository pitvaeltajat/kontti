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

const originalAppUrl = process.env.NEXT_PUBLIC_APP_URL;

describe('POST /api/kammi/checkout', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://kontti.test';
    auth.mockResolvedValue(null);
    getUserRole.mockResolvedValue(null);
    isEventAdmin.mockReturnValue(false);
  });

  afterEach(() => {
    vi.clearAllMocks();
    if (originalAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = originalAppUrl;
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
    await expect(res.json()).resolves.toEqual({
      url: '/kammi/kiitos?status=invoice&booking=b1',
    });
    expect(sendKammiInvoiceEmail).toHaveBeenCalledWith('b1');
    expect(sendKammiHostNotificationEmail).toHaveBeenCalledWith('b1');
  });

  it('replays an existing invoice booking even when invoice settings are unconfigured', async () => {
    getInvoiceSettings.mockResolvedValue(null);
    bookingFindUnique.mockResolvedValue({
      id: 'b2',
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
    await expect(res.json()).resolves.toEqual({
      url: '/kammi/kiitos?status=invoice&booking=b2',
    });
    expect(createKammiHold).not.toHaveBeenCalled();
    expect(createKammiInvoice).not.toHaveBeenCalled();
  });

  it('replays a confirmed paid booking to the paid confirmation URL', async () => {
    bookingFindUnique.mockResolvedValue({
      id: 'b6',
      status: 'CONFIRMED',
      totalCents: 30000,
    });

    const res = await post({
      ...baseBooking,
      acceptTerms: true,
      requestKey: 'test-request-key-1234',
    });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      url: '/kammi/kiitos?status=paid&booking=b6',
    });
    expect(createKammiHold).not.toHaveBeenCalled();
  });

  it('replays a confirmed free booking to the free confirmation URL', async () => {
    bookingFindUnique.mockResolvedValue({
      id: 'b7',
      status: 'CONFIRMED',
      totalCents: 0,
    });

    const res = await post({
      ...baseBooking,
      acceptTerms: true,
      requestKey: 'test-request-key-1234',
    });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      url: '/kammi/kiitos?status=free&booking=b7',
    });
    expect(createKammiHold).not.toHaveBeenCalled();
  });

  it('returns the free confirmation URL carrying the booking id', async () => {
    isEventAdmin.mockReturnValue(true);
    createKammiHold.mockResolvedValue({
      ok: true,
      booking: {
        id: 'b3',
        startDate: new Date('2027-01-29'),
        endDate: new Date('2027-01-31'),
        totalCents: 0,
      },
    });
    trySendEmail.mockImplementation((_label: string, send: () => Promise<void>) => send());

    const res = await post({ ...baseBooking, tier: 'PITVA', acceptTerms: true });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      url: '/kammi/kiitos?status=free&booking=b3',
    });
  });

  it('returns the pending confirmation URL carrying the booking id', async () => {
    isEventAdmin.mockReturnValue(false);
    createKammiHold.mockResolvedValue({
      ok: true,
      booking: {
        id: 'b4',
        startDate: new Date('2027-01-29'),
        endDate: new Date('2027-01-31'),
        totalCents: 0,
      },
    });
    trySendEmail.mockImplementation((_label: string, send: () => Promise<void>) => send());

    const res = await post({ ...baseBooking, tier: 'PITVA', acceptTerms: true });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      url: '/kammi/kiitos?status=pending&booking=b4',
    });
  });

  it('puts the booking id in the Stripe success_url for a paid booking', async () => {
    createKammiHold.mockResolvedValue({
      ok: true,
      booking: {
        id: 'b5',
        startDate: new Date('2027-01-29'),
        endDate: new Date('2027-01-31'),
        totalCents: 30000,
        nights: 2,
      },
    });
    const createSession = vi.fn().mockResolvedValue({
      id: 'cs_1',
      url: 'https://stripe.test/cs_1',
    });
    getStripe.mockReturnValueOnce({ checkout: { sessions: { create: createSession } } });

    const res = await post({ ...baseBooking, acceptTerms: true });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ url: 'https://stripe.test/cs_1' });
    const sessionArgs = createSession.mock.calls[0][0] as { success_url: string };
    expect(sessionArgs.success_url).toBe(
      'https://kontti.test/kammi/kiitos?status=paid&booking=b5',
    );
  });
});
