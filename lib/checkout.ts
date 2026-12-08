// Checkout payload validation. Pure: takes the cart sent from the browser
// and the items looked up from the database, and either returns the line-item
// snapshot to charge or a Finnish error message the storefront can show.

import {
  type DiscountCodeLike,
  discountApplies,
  discountedUnitCents,
  discountLabel,
} from '@/lib/discount';

export type CheckoutRequestItem = { id: string; quantity: number; variantId?: string };

export type BuildableItem = {
  id: string;
  name: string;
  stock: number | null;
  active: boolean;
  /** Event registrations are priced per participant by the checkout route. */
  isEvent?: boolean;
  /** Event opted into the leaders' discount (ignored by non-leader codes). */
  leaderDiscount?: boolean;
  variants?: { id: string; name: string | null; priceCents: number; active: boolean }[];
};

export type ComputedLine = {
  itemId: string;
  variantId: string | null;
  variantName: string | null;
  name: string;
  priceCents: number;
  quantity: number;
  isEvent: boolean;
};

export type BuildResult =
  | {
      ok: true;
      lines: ComputedLine[];
      totalCents: number;
      /** Cents saved by the discount, 0 when none applied. */
      discountCents: number;
      /** The code that actually discounted a line, else null. */
      appliedCode: string | null;
    }
  | { ok: false; error: string };

const MAX_QUANTITY = 99;

export function buildCheckout(
  requested: CheckoutRequestItem[],
  items: BuildableItem[],
  discount?: DiscountCodeLike | null,
): BuildResult {
  // Collapse duplicate ids and drop invalid quantities.
  const wanted = new Map<string, { id: string; variantId?: string; quantity: number }>();
  for (const r of requested) {
    const quantity = Math.trunc(r.quantity);
    if (!Number.isFinite(quantity) || quantity < 1) continue;
    if (quantity > MAX_QUANTITY) {
      return { ok: false, error: 'Yhtä tuotetta voi olla korissa enintään 99 kappaletta.' };
    }
    const key = `${r.id}:${r.variantId ?? ''}`;
    const previous = wanted.get(key);
    wanted.set(key, {
      id: r.id,
      variantId: r.variantId,
      quantity: (previous?.quantity ?? 0) + quantity,
    });
  }
  if (wanted.size === 0) {
    return { ok: false, error: 'Ostoskori on tyhjä.' };
  }

  const byId = new Map(items.map((i) => [i.id, i]));
  const lines: ComputedLine[] = [];
  let discountCents = 0;
  let appliedCode: string | null = null;
  for (const { id, variantId, quantity } of wanted.values()) {
    const item = byId.get(id);
    if (!item) {
      return { ok: false, error: 'Jokin tuotteista ei ole enää myynnissä.' };
    }
    if (!item.active) {
      return { ok: false, error: `"${item.name}" ei ole enää myynnissä.` };
    }
    if (item.stock !== null && item.stock < quantity) {
      return {
        ok: false,
        error: `Tuote "${item.name}" on loppunut varastosta tässä määrässä (jäljellä ${item.stock} kpl).`,
      };
    }

    const variants = item.variants ?? [];
    if (variants.length === 0) {
      return { ok: false, error: `Tuotteella "${item.name}" ei ole hintaa.` };
    }
    if (variants.length > 1 && !variantId) {
      return { ok: false, error: `Valitse tuotteelle "${item.name}" vaihtoehto.` };
    }
    const variant =
      variants.find((candidate) => candidate.id === variantId) ??
      (variants.length === 1 ? variants[0] : null);
    if (!variant || !variant.active) {
      return {
        ok: false,
        error: `Valittu vaihtoehto tuotteelle "${item.name}" ei ole saatavilla.`,
      };
    }

    // Apply the discount per unit so Stripe line items and the order snapshot
    // stay in integer cents. A leaderOnly code skips lines that didn't opt in.
    // Event lines keep the base price here: the checkout route prices them per
    // participant (question deltas + discount) from the database.
    const isEvent = item.isEvent === true;
    const basePriceCents = variant.priceCents;
    let priceCents = basePriceCents;
    const variantName = variant?.name ?? null;
    let name = variantName ? `${item.name} - ${variantName}` : item.name;
    if (!isEvent && discount && discount.percentOff > 0 && discountApplies(discount, item)) {
      const discounted = discountedUnitCents(basePriceCents, discount.percentOff);
      if (discounted < basePriceCents) {
        discountCents += (basePriceCents - discounted) * quantity;
        appliedCode = discount.code;
        priceCents = discounted;
        name = `${item.name} (${discountLabel(discount.code, discount.percentOff)})`;
        if (variantName)
          name = `${item.name} - ${variantName} (${discountLabel(discount.code, discount.percentOff)})`;
      }
    }
    lines.push({
      itemId: item.id,
      variantId: variant?.id ?? null,
      variantName,
      name,
      priceCents,
      quantity,
      isEvent,
    });
  }

  // The database is the source of truth for prices; the total is recomputed
  // here rather than trusting whatever the browser sent.
  const totalCents = lines.reduce((sum, l) => sum + l.priceCents * l.quantity, 0);
  return { ok: true, lines, totalCents, discountCents, appliedCode };
}

/**
 * The total for one order line: the sum of its participants' prices when it has
 * participants (event registrations), otherwise the unit price × quantity.
 * Cancelled participants are excluded, so a line whose participants are all
 * cancelled totals 0 rather than falling back to the unit price.
 */
export function orderLineTotalCents(line: {
  priceCents: number;
  quantity: number;
  participants?: { priceCents: number; cancelledAt?: Date | null }[];
}): number {
  if (line.participants?.length) {
    return line.participants
      .filter((participant) => !participant.cancelledAt)
      .reduce((sum, participant) => sum + participant.priceCents, 0);
  }
  return line.priceCents * line.quantity;
}

/**
 * The order total: event lines use their per-participant total, other lines
 * their unit price × quantity. `eventLineTotals` is parallel to `lines`; a
 * null/undefined entry means the line is not an event line.
 */
export function orderTotalCents(
  lines: { priceCents: number; quantity: number }[],
  eventLineTotals: (number | null | undefined)[] = [],
): number {
  return lines.reduce((sum, line, index) => {
    const eventTotal = eventLineTotals[index];
    return sum + (eventTotal != null ? eventTotal : line.priceCents * line.quantity);
  }, 0);
}
