// Discount codes. Pure helpers shared by the checkout route (authoritative)
// and the cart preview (client). A code is a percentage off; `leaderOnly`
// restricts it to lines whose item opted into the leaders' discount.

export type DiscountCodeLike = {
  code: string;
  percentOff: number;
  leaderOnly: boolean;
};

/** The built-in leaders' discount configured by the seed data. */
export const LEADER_DISCOUNT_CODE = 'JOHTAJA';
export const LEADER_DISCOUNT_PERCENT = 50;

/** Normalise a typed code for lookup/compare: trimmed, uppercased. */
export function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase();
}

/** True when this code may discount a line (unrestricted, or a leader line). */
export function discountApplies(
  discount: Pick<DiscountCodeLike, 'leaderOnly'>,
  line: { leaderDiscount?: boolean },
): boolean {
  return !discount.leaderOnly || line.leaderDiscount === true;
}

/**
 * True when the code can discount at least one of the given lines. A
 * leader-only code needs a line whose item opted in; any other code applies to
 * the whole cart.
 */
export function discountUsableForItems(
  discount: Pick<DiscountCodeLike, 'leaderOnly'>,
  items: { leaderDiscount?: boolean }[],
): boolean {
  return !discount.leaderOnly || items.some((item) => item.leaderDiscount === true);
}

/** Finnish error shown when a leader-only code can't apply to any cart line. */
export function leaderDiscountUnusableMessage(code: string): string {
  return `Alennuskoodi ${code} toimii vain tapahtumissa, joissa johtajien alennus on käytössä.`;
}

/** Finnish notice shown when an applied leader-only code is auto-removed. */
export function leaderDiscountRemovedMessage(code: string): string {
  return `Alennuskoodi ${code} poistettiin, koska ostoskorissa ei enää ole tapahtumaa, jossa johtajien alennus on käytössä.`;
}

/** Discounted unit price in cents, rounded. Clamped to a sane 1..100 %. */
export function discountedUnitCents(priceCents: number, percentOff: number): number {
  const pct = Math.min(100, Math.max(0, percentOff));
  return Math.round((priceCents * (100 - pct)) / 100);
}

/** Short label appended to a discounted line, e.g. "JOHTAJA −50 %". */
export function discountLabel(code: string, percentOff: number): string {
  return `${code} −${percentOff} %`;
}
