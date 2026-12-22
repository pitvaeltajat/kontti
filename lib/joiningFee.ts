import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';

/** The catalog item behind joining-fee invoices; its price and accounting class
 * are edited like any other item under /admin/items. */
export const JOINING_FEE_SLUG = 'liittymismaksu';
const DEFAULT_PRICE_CENTS = 2500;

/** One live invoice per member and billing address; the unique `checkoutKey` enforces it. */
export function joiningFeeKey(name: string, email: string): string {
  return `joining-fee:${email.trim().toLowerCase()}:${name.trim().replace(/\s+/g, ' ').toLowerCase()}`;
}

/** Find-or-create the item. Inactive and hidden, so the shop never lists or sells it. */
export async function getJoiningFeeItem() {
  const include = { variants: { where: { active: true }, orderBy: { sortOrder: 'asc' as const } } };
  const existing = await prisma.item.findUnique({ where: { slug: JOINING_FEE_SLUG }, include });
  if (existing) return existing;
  const category = await prisma.category.findFirstOrThrow({
    where: { slug: { not: 'tapahtumat' } },
    orderBy: { sortOrder: 'asc' },
  });
  return prisma.item.upsert({
    where: { slug: JOINING_FEE_SLUG },
    update: {},
    create: {
      name: 'Liittymismaksu',
      slug: JOINING_FEE_SLUG,
      description: 'Uuden jäsenen liittymismaksu. Laskutetaan hallinnan Liittymismaksut-sivulta.',
      active: false,
      hidden: true,
      categoryId: category.id,
      variants: { create: { priceCents: DEFAULT_PRICE_CENTS } },
    },
    include,
  });
}

/**
 * Create the joining-fee order that the invoice is issued for. Returns null when
 * the same member already has a live (not cancelled) invoice for this address.
 */
export async function createJoiningFeeOrder(name: string, email: string): Promise<string | null> {
  const item = await getJoiningFeeItem();
  const priceCents = item.variants[0]?.priceCents ?? DEFAULT_PRICE_CENTS;
  const checkoutKey = joiningFeeKey(name, email);

  // A cancelled invoice gives up its key so the member can be invoiced again.
  await prisma.order.updateMany({
    where: { checkoutKey, status: 'CANCELLED' },
    data: { checkoutKey: null },
  });

  try {
    const order = await prisma.order.create({
      data: {
        name,
        email,
        totalCents: priceCents,
        checkoutKey,
        invoiceAccessToken: randomUUID(),
        lines: {
          create: {
            itemId: item.id,
            variantId: item.variants[0]?.id,
            name: item.name,
            priceCents,
            quantity: 1,
          },
        },
      },
      select: { id: true },
    });
    return order.id;
  } catch (err) {
    if ((err as { code?: string }).code === 'P2002') return null;
    throw err;
  }
}
