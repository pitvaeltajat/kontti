import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  orderFindMany: vi.fn(),
  orderUpdateMany: vi.fn(),
  kammiFindMany: vi.fn(),
  kammiUpdateMany: vi.fn(),
  getUserRole: vi.fn(),
  reconcile: vi.fn(),
  sendEmail: vi.fn(),
  recordAudit: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    order: { findMany: m.orderFindMany, updateMany: m.orderUpdateMany },
    kammiBooking: { findMany: m.kammiFindMany, updateMany: m.kammiUpdateMany },
  },
}));
vi.mock('@/lib/auth', () => ({ auth: async () => ({ user: { email: 'a@example.com' } }) }));
vi.mock('@/lib/admin', () => ({
  getUserRole: m.getUserRole,
  isSuperAdmin: (role: string) => role === 'SUPERADMIN',
}));
vi.mock('@/lib/audit-record', () => ({
  recordAudit: m.recordAudit,
  currentActor: async () => ({ type: 'USER', email: 'a@example.com' }),
}));
vi.mock('@/lib/invoiceSettings', () => ({
  getInvoiceSettings: async () => ({}),
  isInvoicePaymentConfigured: () => true,
}));
vi.mock('@/lib/holviReconcile', () => ({ reconcileHolviPayments: m.reconcile }));
vi.mock('@/lib/emails', () => ({ sendPaymentReminderEmail: m.sendEmail }));
vi.mock('@/lib/reportError', () => ({ reportError: vi.fn() }));

import { sendPaymentReminders } from '@/lib/actions/paymentReminders';
import { isReminderDue, nextReminderFeeCents } from '@/lib/paymentReminders';
import { invoiceInterestTerm, reminderInterestTerm } from '@/lib/lateInterest';

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const order = (extra = {}) => ({
  id: 'o1',
  invoiceNumber: '2026-0001',
  name: 'Maija',
  email: 'maija@example.com',
  totalCents: 2500,
  invoiceDueAt: ago(5),
  reminderCount: 0,
  reminderSentAt: null,
  holviPayments: [],
  lines: [{ name: 'Liittymismaksu' }],
  ...extra,
});
const booking = {
  ...order({ id: 'k1', invoiceNumber: '2026-0002', billingEmail: 'laskut@example.com' }),
  startDate: new Date('2026-12-01'),
  endDate: new Date('2026-12-03'),
};
function form(...keys: string[]) {
  const data = new FormData();
  for (const key of keys) data.append('invoice', key);
  return data;
}

beforeEach(() => {
  vi.resetAllMocks();
  m.getUserRole.mockResolvedValue('SUPERADMIN');
  m.reconcile.mockResolvedValue({ skipped: false });
  m.orderFindMany.mockResolvedValue([order()]);
  m.kammiFindMany.mockResolvedValue([booking]);
  m.orderUpdateMany.mockResolvedValue({ count: 1 });
  m.kammiUpdateMany.mockResolvedValue({ count: 1 });
});

describe('isReminderDue', () => {
  const now = new Date('2027-01-20T12:00:00Z');
  const dueAt = (days: number) => new Date(now.getTime() - days * DAY);
  it('waits 3 days after the due date and 14 after the first reminder, then stops', () => {
    const none = { reminderCount: 0, reminderSentAt: null };
    expect(isReminderDue({ dueAt: dueAt(2.9), ...none }, now)).toBe(false);
    expect(isReminderDue({ dueAt: dueAt(3), ...none }, now)).toBe(true);
    const once = (days: number) => ({
      dueAt: dueAt(40),
      reminderCount: 1,
      reminderSentAt: dueAt(days),
    });
    expect(isReminderDue(once(13.9), now)).toBe(false);
    expect(isReminderDue(once(14), now)).toBe(true);
    expect(isReminderDue({ ...once(30), reminderCount: 2 }, now)).toBe(false);
  });
});

describe('sendPaymentReminders', () => {
  it('sends only the ticked invoices, to the Kammi billing address', async () => {
    expect(await sendPaymentReminders({}, form('kammi:k1'))).toEqual({
      ok: true,
      message: '1 muistutus lähetetty',
    });
    expect(m.sendEmail).toHaveBeenCalledTimes(1);
    expect(m.sendEmail.mock.calls[0][0]).toMatchObject({
      kind: 'kammi',
      email: 'laskut@example.com',
    });
    expect(m.orderUpdateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['Holvi is not connected', () => m.reconcile.mockResolvedValue({ skipped: true })],
    ['Holvi fails', () => m.reconcile.mockRejectedValue(new Error('down'))],
    ['the user is not a superadmin', () => m.getUserRole.mockResolvedValue('EVENT_ADMIN')],
  ])('sends nothing when %s', async (_name, arrange) => {
    arrange();
    expect((await sendPaymentReminders({}, form('order:o1'))).error).toBeTruthy();
    expect(m.sendEmail).not.toHaveBeenCalled();
    expect(m.orderUpdateMany).not.toHaveBeenCalled();
  });

  it('reads Holvi before the list, and skips an invoice that turned out paid', async () => {
    m.reconcile.mockImplementation(async () => {
      m.orderFindMany.mockResolvedValue([]);
      return { skipped: false };
    });
    const result = await sendPaymentReminders({}, form('order:o1'));
    expect(result.message).toContain('1 ohitettu');
    expect(m.sendEmail).not.toHaveBeenCalled();
  });

  it('never sends a part-paid invoice or one another admin just claimed', async () => {
    m.orderFindMany.mockResolvedValue([order({ holviPayments: [{ amountCents: 500 }] })]);
    await sendPaymentReminders({}, form('order:o1'));
    m.orderFindMany.mockResolvedValue([order()]);
    m.orderUpdateMany.mockResolvedValue({ count: 0 });
    await sendPaymentReminders({}, form('order:o1'));
    expect(m.sendEmail).not.toHaveBeenCalled();
  });

  it('adds the 5 € fee to the second reminder only', async () => {
    expect(nextReminderFeeCents(0)).toBe(0);
    expect(nextReminderFeeCents(1)).toBe(500);
    m.orderFindMany.mockResolvedValue([order({ reminderCount: 1, reminderSentAt: ago(14) })]);
    await sendPaymentReminders({}, form('order:o1', 'kammi:k1'));
    const summaries = m.recordAudit.mock.calls.map(([row]) => row.summary);
    expect(summaries.filter((text) => text.includes('muistutusmaksu 5,00'))).toHaveLength(1);
  });

  it('gives the claim back when the email fails', async () => {
    m.sendEmail.mockRejectedValue(new Error('SES'));
    expect((await sendPaymentReminders({}, form('order:o1'))).error).toContain('1 epäonnistui');
    expect(m.orderUpdateMany).toHaveBeenCalledTimes(2);
    expect(m.orderUpdateMany.mock.calls[1][0].data).toEqual({
      reminderCount: 0,
      reminderSentAt: null,
    });
    expect(m.recordAudit).not.toHaveBeenCalled();
  });
});

describe('late interest term', () => {
  const issued = new Date('2026-12-23T10:00:00Z');
  const due = new Date('2027-01-06T10:00:00Z');
  it('starts 30 days after the invoice, or on a later due date', () => {
    expect(invoiceInterestTerm(issued, due)).toBe('9,5 % vuodessa 22.01.2027 alkaen (korkolaki)');
    expect(invoiceInterestTerm(issued, new Date('2027-03-01T10:00:00Z'))).toContain('01.03.2027');
  });
  it('uses the rate in force on the day of the reminder', () => {
    expect(reminderInterestTerm(issued, due, new Date('2027-01-10T10:00:00Z'))).toBe(
      '10 % vuodessa 22.01.2027 alkaen (korkolaki)',
    );
  });
  it('names no percentage for a half-year without a published rate', () => {
    expect(invoiceInterestTerm(new Date('2099-01-01'), new Date('2099-01-15'))).toBe(
      '31.01.2099 alkaen (korkolaki)',
    );
  });
  it('adds nothing to an older invoice and starts its interest from the reminder', () => {
    const old = new Date('2026-11-01T10:00:00Z');
    const oldDue = new Date('2026-11-15T10:00:00Z');
    expect(invoiceInterestTerm(old, oldDue)).toBeNull();
    expect(reminderInterestTerm(old, oldDue, new Date('2026-12-28T10:00:00Z'))).toContain(
      '28.12.2026 alkaen',
    );
  });
});
