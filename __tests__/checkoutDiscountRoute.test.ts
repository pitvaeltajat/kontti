import { afterEach, describe, expect, it, vi } from 'vitest';

const { itemFindMany, loadValidDiscount } = vi.hoisted(() => ({
  itemFindMany: vi.fn(),
  loadValidDiscount: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: { item: { findMany: itemFindMany } },
}));
vi.mock('@/lib/discountCodes', () => ({ loadValidDiscount }));
vi.mock('@/lib/stripe', () => ({
  getStripe: vi.fn(),
  CHECKOUT_PAYMENT_METHOD_TYPES: ['card'],
}));
vi.mock('@/lib/emails', () => ({
  sendNewOrderAdminEmail: vi.fn(),
  sendOrderReceiptEmail: vi.fn(),
  sendEventInvoiceEmail: vi.fn(),
  trySendEmail: vi.fn(),
}));
vi.mock('@/lib/eventInvoice', () => ({ createAndFinalizeEventInvoice: vi.fn() }));
vi.mock('@/lib/audit-record', () => ({ recordAudit: vi.fn() }));
vi.mock('@/lib/reportError', () => ({ reportError: vi.fn() }));

import { POST } from '@/app/api/checkout/route';
import { leaderDiscountUnusableMessage } from '@/lib/discount';

function post(body: unknown) {
  return POST(
    new Request('http://localhost/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

const eligibleItem = {
  id: 'evt-1',
  name: 'Tapahtuma',
  stock: null,
  active: true,
  isEvent: false,
  leaderDiscount: true,
  variants: [{ id: 'v1', name: null, priceCents: 1000, active: true }],
};
const plainItem = {
  id: 'plain-1',
  name: 'Tuote',
  stock: null,
  active: true,
  isEvent: false,
  leaderDiscount: false,
  variants: [{ id: 'v2', name: null, priceCents: 1000, active: true }],
};

describe('POST /api/checkout leader discount', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('rejects a leader-only code when only a plain item is ordered', async () => {
    loadValidDiscount.mockResolvedValue({ code: 'JOHTAJA', percentOff: 50, leaderOnly: true });
    itemFindMany.mockResolvedValue([eligibleItem, plainItem]);

    const res = await post({
      items: [{ id: 'plain-1', quantity: 1 }],
      discountCode: 'JOHTAJA',
    });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: leaderDiscountUnusableMessage('JOHTAJA'),
    });
    expect(itemFindMany).toHaveBeenCalledTimes(1);
  });

  it('derives eligibility from ordered lines, not every requested id', async () => {
    loadValidDiscount.mockResolvedValue({ code: 'JOHTAJA', percentOff: 50, leaderOnly: true });
    itemFindMany.mockResolvedValue([eligibleItem, plainItem]);

    const res = await post({
      items: [
        { id: 'evt-1', quantity: 0 },
        { id: 'plain-1', quantity: 1 },
      ],
      discountCode: 'JOHTAJA',
    });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: leaderDiscountUnusableMessage('JOHTAJA'),
    });
    expect(itemFindMany).toHaveBeenCalledTimes(1);
  });
});
