import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  itemFindUnique: vi.fn(),
  orderCreate: vi.fn(),
  orderUpdate: vi.fn(),
  orderUpdateMany: vi.fn(),
  orderFindFirst: vi.fn(),
  getUserRole: vi.fn(),
  createEventInvoice: vi.fn(),
  sendEventInvoiceEmail: vi.fn(),
  recordAudit: vi.fn(),
  configured: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    item: { findUnique: m.itemFindUnique },
    order: {
      create: m.orderCreate,
      update: m.orderUpdate,
      updateMany: m.orderUpdateMany,
      findFirst: m.orderFindFirst,
    },
  },
}));
vi.mock('@/lib/auth', () => ({ auth: async () => ({ user: { email: 'a@example.com' } }) }));
vi.mock('@/lib/admin', () => ({
  getUserRole: m.getUserRole,
  isEventAdmin: (role: string) => role === 'EVENT_ADMIN' || role === 'SUPERADMIN',
}));
vi.mock('@/lib/audit-record', () => ({
  recordAudit: m.recordAudit,
  currentActor: async () => ({ type: 'USER', email: 'a@example.com' }),
}));
vi.mock('@/lib/eventInvoice', async (original) => ({
  ...(await original<typeof import('@/lib/eventInvoice')>()),
  createEventInvoice: m.createEventInvoice,
}));
vi.mock('@/lib/invoiceSettings', () => ({
  getInvoiceSettings: async () => ({}),
  isInvoicePaymentConfigured: m.configured,
}));
vi.mock('@/lib/emails', () => ({ sendEventInvoiceEmail: m.sendEventInvoiceEmail }));
vi.mock('@/lib/reportError', () => ({ reportError: vi.fn() }));

import { retryJoiningFeeInvoice, sendJoiningFeeInvoice } from '@/lib/actions/joiningFee';

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}
const member = () => form({ name: ' Maija  Meikäläinen ', email: 'Huoltaja@Example.com ' });

beforeEach(() => {
  vi.resetAllMocks();
  m.getUserRole.mockResolvedValue('EVENT_ADMIN');
  m.configured.mockReturnValue(true);
  m.itemFindUnique.mockResolvedValue({
    id: 'item1',
    name: 'Liittymismaksu',
    variants: [{ id: 'v1', priceCents: 2500 }],
  });
  m.orderCreate.mockResolvedValue({ id: 'order1' });
  m.createEventInvoice.mockResolvedValue({ ok: true });
});

describe('sendJoiningFeeInvoice', () => {
  it('creates a 25 € order, emails the invoice and marks it sent', async () => {
    expect(await sendJoiningFeeInvoice({}, member())).toMatchObject({ ok: true });
    expect(m.orderCreate.mock.calls[0][0].data).toMatchObject({
      name: 'Maija Meikäläinen',
      email: 'huoltaja@example.com',
      totalCents: 2500,
      checkoutKey: 'joining-fee:huoltaja@example.com:maija meikäläinen',
    });
    expect(m.sendEventInvoiceEmail).toHaveBeenCalledTimes(1);
    expect(m.orderUpdate.mock.calls[0][0].data.invoiceSentAt).toBeInstanceOf(Date);
  });

  it('never invoices the same member twice', async () => {
    m.orderCreate.mockRejectedValue(Object.assign(new Error('dup'), { code: 'P2002' }));
    expect((await sendJoiningFeeInvoice({}, member())).error).toContain('jo laskutettu');
    expect(m.sendEventInvoiceEmail).not.toHaveBeenCalled();
  });

  it('only frees the key of a cancelled invoice', async () => {
    await sendJoiningFeeInvoice({}, member());
    expect(m.orderUpdateMany.mock.calls[0][0].where.status).toBe('CANCELLED');
  });

  it('leaves the invoice unsent when the email fails', async () => {
    m.sendEventInvoiceEmail.mockRejectedValue(new Error('SES'));
    expect((await sendJoiningFeeInvoice({}, member())).error).toContain('ei lähtenyt');
    expect(m.orderUpdate).not.toHaveBeenCalled();
  });

  it.each([
    ['', 'a@b.fi'],
    ['Maija', 'ei-osoite'],
    ['Maija', 'a@b.fi,c@d.fi'],
  ])('rejects bad input (%s, %s)', async (name, email) => {
    expect((await sendJoiningFeeInvoice({}, form({ name, email }))).error).toBeTruthy();
    expect(m.orderCreate).not.toHaveBeenCalled();
  });

  it('refuses ordinary users and missing invoice settings', async () => {
    m.configured.mockReturnValue(false);
    expect((await sendJoiningFeeInvoice({}, member())).error).toContain('Laskutusasetukset');
    m.getUserRole.mockResolvedValue('USER');
    expect((await sendJoiningFeeInvoice({}, member())).error).toContain('käyttöoikeutta');
    expect(m.orderCreate).not.toHaveBeenCalled();
  });
});

describe('retryJoiningFeeInvoice', () => {
  it('does not resend an invoice that already went out', async () => {
    m.orderFindFirst.mockResolvedValue({
      id: 'order1',
      status: 'RECEIVED',
      invoiceAccessToken: 't',
      invoiceSentAt: new Date(),
    });
    expect((await retryJoiningFeeInvoice({}, form({ id: 'order1' }))).error).toBeTruthy();
    expect(m.sendEventInvoiceEmail).not.toHaveBeenCalled();
  });
});
