import { afterEach, describe, expect, it, vi } from 'vitest';

const { itemFindMany, loadValidDiscount } = vi.hoisted(() => ({
  itemFindMany: vi.fn(),
  loadValidDiscount: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: { item: { findMany: itemFindMany } },
}));
vi.mock('@/lib/discountCodes', () => ({ loadValidDiscount }));

import { GET } from '@/app/api/discount/route';
import { leaderDiscountUnusableMessage } from '@/lib/discount';

function get(query: string) {
  return GET(new Request(`http://localhost/api/discount?${query}`));
}

const leaderDiscount = { code: 'JOHTAJA', percentOff: 50, leaderOnly: true };

describe('GET /api/discount', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('returns 404 for an unknown code', async () => {
    loadValidDiscount.mockResolvedValue(null);

    const res = await get('code=UNKNOWN');

    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ error: 'Alennuskoodi ei kelpaa.' });
    expect(itemFindMany).not.toHaveBeenCalled();
  });

  it('rejects a leader-only code when no cart item is eligible', async () => {
    loadValidDiscount.mockResolvedValue(leaderDiscount);
    itemFindMany.mockResolvedValue([{ leaderDiscount: false }]);

    const res = await get('code=JOHTAJA&ids=a,b');

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: leaderDiscountUnusableMessage('JOHTAJA'),
    });
    expect(itemFindMany).toHaveBeenCalledWith({
      where: { id: { in: ['a', 'b'] }, active: true },
      select: { leaderDiscount: true },
    });
  });

  it('accepts a leader-only code when one cart item is eligible', async () => {
    loadValidDiscount.mockResolvedValue(leaderDiscount);
    itemFindMany.mockResolvedValue([{ leaderDiscount: true }]);

    const res = await get('code=JOHTAJA&ids=a,b');

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ discount: leaderDiscount });
  });

  it('rejects a leader-only code with no ids without querying items', async () => {
    loadValidDiscount.mockResolvedValue(leaderDiscount);

    const res = await get('code=JOHTAJA');

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: leaderDiscountUnusableMessage('JOHTAJA'),
    });
    expect(itemFindMany).not.toHaveBeenCalled();
  });

  it('accepts a non-leader code without querying items', async () => {
    const discount = { code: 'ALE10', percentOff: 10, leaderOnly: false };
    loadValidDiscount.mockResolvedValue(discount);

    const res = await get('code=ALE10');

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ discount });
    expect(itemFindMany).not.toHaveBeenCalled();
  });

  it('rejects a leader-only code with more than 200 ids', async () => {
    loadValidDiscount.mockResolvedValue(leaderDiscount);
    const ids = Array.from({ length: 201 }, (_, index) => `id-${index}`).join(',');

    const res = await get(`code=JOHTAJA&ids=${ids}`);

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: 'Liian monta tuotetta.' });
    expect(itemFindMany).not.toHaveBeenCalled();
  });
});
