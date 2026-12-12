import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { discountUsableForItems, leaderDiscountUnusableMessage } from '@/lib/discount';
import { loadValidDiscount } from '@/lib/discountCodes';

/**
 * Validate a discount code for the cart preview. Returns the code's terms so
 * the cart can show the discounted total before checkout. A leader-only code
 * (JOHTAJA) is rejected unless at least one cart line opted into the leaders'
 * discount. Checkout re-validates authoritatively - this is UX only.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get('code') ?? '';
  const discount = await loadValidDiscount(code);
  if (!discount) {
    return NextResponse.json({ error: 'Alennuskoodi ei kelpaa.' }, { status: 404 });
  }
  if (discount.leaderOnly) {
    const ids = Array.from(
      new Set(
        (url.searchParams.get('ids') ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    );
    if (ids.length > 200) {
      return NextResponse.json({ error: 'Liian monta tuotetta.' }, { status: 400 });
    }
    const items = ids.length
      ? await prisma.item.findMany({
          where: { id: { in: ids }, active: true },
          select: { leaderDiscount: true },
        })
      : [];
    if (!discountUsableForItems(discount, items)) {
      return NextResponse.json(
        { error: leaderDiscountUnusableMessage(discount.code) },
        { status: 400 },
      );
    }
  }
  return NextResponse.json({ discount });
}
