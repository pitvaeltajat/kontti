import { describe, expect, it } from 'vitest';
import { buildCheckout, orderTotalCents, type BuildableItem } from '@/lib/checkout';

const pipo: BuildableItem = {
  id: 'a',
  name: 'PitVa-pipo',
  stock: 5,
  active: true,
  variants: [{ id: 'default-a', name: null, priceCents: 1600, active: true }],
};
const unlimited: BuildableItem = {
  id: 'b',
  name: 'Setin hinta',
  stock: null,
  active: true,
  variants: [{ id: 'default-b', name: null, priceCents: 1200, active: true }],
};
const hidden: BuildableItem = { ...pipo, id: 'c', name: 'Hylätty', active: false };

describe('buildCheckout', () => {
  it('computes line items and total from the database prices', () => {
    const result = buildCheckout(
      [
        { id: 'a', quantity: 2 },
        { id: 'b', quantity: 1 },
      ],
      [pipo, unlimited],
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lines).toEqual([
      {
        itemId: 'a',
        variantId: 'default-a',
        variantName: null,
        name: 'PitVa-pipo',
        priceCents: 1600,
        quantity: 2,
        isEvent: false,
      },
      {
        itemId: 'b',
        variantId: 'default-b',
        variantName: null,
        name: 'Setin hinta',
        priceCents: 1200,
        quantity: 1,
        isEvent: false,
      },
    ]);
    expect(result.totalCents).toBe(4400);
  });

  it('collapses duplicate ids and drops invalid quantities', () => {
    const result = buildCheckout(
      [
        { id: 'a', quantity: 1 },
        { id: 'a', quantity: 2 },
        { id: 'b', quantity: -4 },
      ],
      [pipo, unlimited],
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.lines).toEqual([
        {
          itemId: 'a',
          variantId: 'default-a',
          variantName: null,
          name: 'PitVa-pipo',
          priceCents: 1600,
          quantity: 3,
          isEvent: false,
        },
      ]);
      expect(result.totalCents).toBe(4800);
    }
  });

  it('rejects an empty cart', () => {
    const result = buildCheckout([], [pipo]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('tyhjä');
  });

  it('rejects quantities over the cap', () => {
    const result = buildCheckout([{ id: 'a', quantity: 100 }], [pipo]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('99');
  });

  it('rejects unknown and inactive items', () => {
    expect(buildCheckout([{ id: 'zzz', quantity: 1 }], [pipo]).ok).toBe(false);
    const inactive = buildCheckout([{ id: 'c', quantity: 1 }], [pipo, hidden]);
    expect(inactive.ok).toBe(false);
    if (!inactive.ok) expect(inactive.error).toContain('ei ole enää myynnissä');
  });

  it('rejects when stock is insufficient', () => {
    const result = buildCheckout([{ id: 'a', quantity: 6 }], [pipo]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('loppunut');
  });

  it('allows unlimited stock items in any quantity', () => {
    const result = buildCheckout([{ id: 'b', quantity: 50 }], [unlimited]);
    expect(result.ok).toBe(true);
  });

  it('uses the selected variant price and snapshots its name', () => {
    const item: BuildableItem = {
      ...pipo,
      variants: [
        { id: 'short', name: 'Lyhyt leiri', priceCents: 2500, active: true },
        { id: 'long', name: 'Pitkä leiri', priceCents: 4000, active: true },
      ],
    };
    const result = buildCheckout([{ id: 'a', variantId: 'long', quantity: 2 }], [item]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lines).toEqual([
      {
        itemId: 'a',
        variantId: 'long',
        variantName: 'Pitkä leiri',
        name: 'PitVa-pipo - Pitkä leiri',
        priceCents: 4000,
        quantity: 2,
        isEvent: false,
      },
    ]);
    expect(result.totalCents).toBe(8000);
  });

  it('requires a valid variant when an item has multiple variants', () => {
    const item: BuildableItem = {
      ...pipo,
      variants: [
        { id: 'short', name: 'Lyhyt leiri', priceCents: 2500, active: true },
        { id: 'long', name: 'Pitkä leiri', priceCents: 4000, active: true },
      ],
    };
    expect(buildCheckout([{ id: 'a', quantity: 1 }], [item]).ok).toBe(false);
    expect(buildCheckout([{ id: 'a', variantId: 'missing', quantity: 1 }], [item]).ok).toBe(false);
  });

  it('returns the base price and no discount for event lines', () => {
    const event: BuildableItem = {
      id: 'e',
      name: 'Kesäleiri',
      stock: null,
      active: true,
      isEvent: true,
      leaderDiscount: true,
      variants: [{ id: 'default-e', name: null, priceCents: 5000, active: true }],
    };
    const result = buildCheckout([{ id: 'e', quantity: 2 }], [event], {
      code: 'JOHTAJA',
      percentOff: 50,
      leaderOnly: true,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lines).toEqual([
      {
        itemId: 'e',
        variantId: 'default-e',
        variantName: null,
        name: 'Kesäleiri',
        priceCents: 5000,
        quantity: 2,
        isEvent: true,
      },
    ]);
    expect(result.totalCents).toBe(10000);
    expect(result.discountCents).toBe(0);
    expect(result.appliedCode).toBe(null);
  });
});

describe('orderTotalCents', () => {
  it('mixes an event participant total with a product unit price', () => {
    const event: BuildableItem = {
      id: 'e',
      name: 'Kesäleiri',
      stock: null,
      active: true,
      isEvent: true,
      variants: [{ id: 'default-e', name: null, priceCents: 5000, active: true }],
    };
    const product: BuildableItem = {
      id: 'p',
      name: 'Pipo',
      stock: null,
      active: true,
      variants: [{ id: 'default-p', name: null, priceCents: 1600, active: true }],
    };
    const result = buildCheckout(
      [
        { id: 'e', quantity: 2 },
        { id: 'p', quantity: 3 },
      ],
      [event, product],
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The event line is priced per participant (2 × 4500 = 9000); the product
    // line keeps its unit price × quantity (3 × 1600 = 4800).
    expect(orderTotalCents(result.lines, [9000, null])).toBe(13800);
  });

  it('falls back to unit price × quantity without event totals', () => {
    expect(orderTotalCents([{ priceCents: 1600, quantity: 3 }])).toBe(4800);
  });
});
