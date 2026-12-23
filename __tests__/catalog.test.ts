import { describe, expect, it } from 'vitest';
import {
  groupCatalog,
  listedItemWhere,
  isEventOver,
  formatEventDates,
  priceFromQuestions,
  priceUnknownFromQuestions,
} from '@/lib/catalog';

const NOW = new Date('2026-11-06T12:00:00Z');

describe('isEventOver', () => {
  it('is false for a future or undated event', () => {
    expect(isEventOver(null, NOW)).toBe(false);
    expect(isEventOver(new Date('2026-11-20'), NOW)).toBe(false);
  });
  it('is false within the one-week grace after it ends', () => {
    expect(isEventOver(new Date('2026-11-01'), NOW)).toBe(false); // 5 days ago
  });
  it('is true once more than a week has passed', () => {
    expect(isEventOver(new Date('2026-10-28'), NOW)).toBe(true); // 9 days ago
  });
});

describe('listedItemWhere', () => {
  it('lists active, non-hidden items and events while registration is open', () => {
    const where = listedItemWhere(NOW);
    expect(where.active).toBe(true);
    expect(where.hidden).toBe(false);
    expect(where.OR).toEqual([
      { isEvent: false },
      { isEvent: true, registrationDeadline: { gte: NOW } },
      { isEvent: true, registrationDeadline: null, endsAt: { gte: NOW } },
      { isEvent: true, registrationDeadline: null, endsAt: null },
    ]);
  });
});

describe('formatEventDates', () => {
  it('shows a single day when start equals end', () => {
    expect(formatEventDates(new Date('2026-11-14'), new Date('2026-11-14'))).toBe('14.11.2026');
  });
  it('shows a range across two days', () => {
    expect(formatEventDates(new Date('2026-11-14'), new Date('2026-11-15'))).toBe(
      '14.11.2026 – 15.11.2026',
    );
  });
  it('is empty without dates', () => {
    expect(formatEventDates(null, null)).toBe('');
  });
});

describe('groupCatalog', () => {
  const categories = [
    { id: 'a', name: 'A' },
    { id: 'b', name: 'B' },
    { id: 'c', name: 'C' },
  ];

  it('groups items under their category', () => {
    const items = [
      { id: '1', categoryId: 'a' },
      { id: '2', categoryId: 'b' },
      { id: '3', categoryId: 'a' },
    ];
    const grouped = groupCatalog(categories, items);
    expect(grouped.map((category) => category.id)).toEqual(['a', 'b', 'c']);
    expect(grouped[0].items.map((item) => item.id)).toEqual(['1', '3']);
    expect(grouped[1].items.map((item) => item.id)).toEqual(['2']);
  });

  it('sorts categories containing an event first, stably otherwise', () => {
    const items = [
      { id: '1', categoryId: 'a' },
      { id: '2', categoryId: 'b', isEvent: true },
      { id: '3', categoryId: 'c' },
    ];
    const grouped = groupCatalog(categories, items);
    expect(grouped.map((category) => category.id)).toEqual(['b', 'a', 'c']);
  });

  it('keeps empty categories for callers to filter out', () => {
    const items = [{ id: '1', categoryId: 'a' }];
    const grouped = groupCatalog(categories, items);
    expect(grouped).toHaveLength(3);
    expect(grouped.find((category) => category.id === 'b')?.items).toEqual([]);
    expect(grouped.filter((category) => category.items.length > 0).map((c) => c.id)).toEqual(['a']);
  });

  it('silently drops items whose categoryId matches no category', () => {
    const items = [
      { id: '1', categoryId: 'a' },
      { id: '2', categoryId: 'missing' },
    ];
    const grouped = groupCatalog(categories, items);
    expect(grouped.flatMap((category) => category.items.map((item) => item.id))).toEqual(['1']);
  });

  it('sorts multiple event categories first, preserving their relative order', () => {
    const items = [
      { id: '1', categoryId: 'a', isEvent: true },
      { id: '2', categoryId: 'b' },
      { id: '3', categoryId: 'c', isEvent: true },
    ];
    const grouped = groupCatalog(categories, items);
    expect(grouped.map((category) => category.id)).toEqual(['a', 'c', 'b']);
  });

  it('yields all categories with empty item lists for an empty items array', () => {
    const grouped = groupCatalog(categories, []);
    expect(grouped.map((category) => category.id)).toEqual(['a', 'b', 'c']);
    expect(grouped.every((category) => category.items.length === 0)).toBe(true);
  });
});

describe('priceFromQuestions', () => {
  const pricedQuestion = {
    id: 'q',
    prompt: 'Majoitus',
    type: 'RADIO',
    required: false,
    options: [{ label: 'Kyllä', priceCents: 5000 }],
  };
  const freeQuestion = {
    id: 'q',
    prompt: 'Nimi',
    type: 'TEXT',
    required: true,
    options: [],
  };

  it('is true for a paid event with 0 € variants and price-adding questions', () => {
    expect(
      priceFromQuestions({
        isEvent: true,
        paymentMode: 'INSTANT',
        variants: [{ priceCents: 0 }],
        questions: [pricedQuestion],
      }),
    ).toBe(true);
  });

  it('is false for a non-event even with price-adding questions', () => {
    expect(
      priceFromQuestions({
        isEvent: false,
        paymentMode: 'INSTANT',
        variants: [{ priceCents: 0 }],
        questions: [pricedQuestion],
      }),
    ).toBe(false);
  });

  it('is false for a FREE event', () => {
    expect(
      priceFromQuestions({
        isEvent: true,
        paymentMode: 'FREE',
        variants: [{ priceCents: 0 }],
        questions: [pricedQuestion],
      }),
    ).toBe(false);
  });

  it('is false when a variant has a non-zero price', () => {
    expect(
      priceFromQuestions({
        isEvent: true,
        paymentMode: 'INSTANT',
        variants: [{ priceCents: 0 }, { priceCents: 2500 }],
        questions: [pricedQuestion],
      }),
    ).toBe(false);
  });

  it('is false without variants or without price-adding questions', () => {
    expect(
      priceFromQuestions({
        isEvent: true,
        paymentMode: 'INSTANT',
        variants: [],
        questions: [pricedQuestion],
      }),
    ).toBe(false);
    expect(
      priceFromQuestions({
        isEvent: true,
        paymentMode: 'INSTANT',
        variants: [{ priceCents: 0 }],
        questions: [freeQuestion],
      }),
    ).toBe(false);
  });
});

describe('priceUnknownFromQuestions', () => {
  const pricedQuestion = {
    id: 'q',
    prompt: 'Majoitus',
    type: 'RADIO',
    required: false,
    options: [{ label: 'Kyllä', priceCents: 5000 }],
  };
  const baseItem = {
    isEvent: true,
    paymentMode: 'INVOICE',
    variants: [{ priceCents: 0 }],
    questions: [pricedQuestion],
  };

  it('is true for a price-from-questions item with an unanswered question', () => {
    expect(priceUnknownFromQuestions(baseItem, {}, 1)).toBe(true);
  });

  it('is false once the price question is answered', () => {
    expect(priceUnknownFromQuestions(baseItem, { q: 'Kyllä' }, 1)).toBe(false);
  });

  it('is false for a fixed-price invoice event', () => {
    expect(
      priceUnknownFromQuestions({ ...baseItem, variants: [{ priceCents: 2500 }] }, {}, 1),
    ).toBe(false);
  });

  it('is false for a FREE event', () => {
    expect(priceUnknownFromQuestions({ ...baseItem, paymentMode: 'FREE' }, {}, 1)).toBe(false);
  });

  it('is false for a non-event', () => {
    expect(priceUnknownFromQuestions({ ...baseItem, isEvent: false }, {}, 1)).toBe(false);
  });

  it('ignores a price question gated on another variant', () => {
    const conditional = {
      ...pricedQuestion,
      id: 'cond',
      showIf: {
        questionId: '',
        op: 'equals' as const,
        source: 'variant' as const,
        variantName: 'Pitkä leiri',
      },
    };
    const item = { ...baseItem, questions: [conditional] };
    expect(priceUnknownFromQuestions(item, {}, 1, 'Lyhyt leiri')).toBe(false);
    expect(priceUnknownFromQuestions(item, {}, 1, 'Pitkä leiri')).toBe(true);
  });

  it('is false when the only price question sits in a hidden section', () => {
    const driver = {
      id: 'd',
      prompt: 'Tarvitsetko kyydin?',
      type: 'RADIO',
      required: true,
      options: ['Kyllä', 'Ei'],
    };
    const sectionPrice = {
      ...pricedQuestion,
      id: 'sp',
      sectionShowIf: { questionId: 'd', op: 'equals' as const, value: 'Kyllä' },
    };
    const item = { ...baseItem, questions: [driver, sectionPrice] };
    expect(priceUnknownFromQuestions(item, { d: 'Ei' }, 1)).toBe(false);
    expect(priceUnknownFromQuestions(item, { d: 'Kyllä' }, 1)).toBe(true);
  });
});
