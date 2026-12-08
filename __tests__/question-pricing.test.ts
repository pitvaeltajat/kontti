import { describe, expect, it } from 'vitest';
import { orderLineTotalCents } from '@/lib/checkout';
import { optionPriceCents, priceEventLine, priceParticipant } from '@/lib/question-pricing';
import type { AnswerSnapshot, AnswerValue, ItemQuestionLike } from '@/lib/questions';

const radio: ItemQuestionLike = {
  id: 'q-radio',
  prompt: 'Koko',
  type: 'RADIO',
  required: true,
  options: [
    { label: 'S', priceCents: -200 },
    { label: 'M', priceCents: 0 },
    { label: 'L', priceCents: 500 },
  ],
};

const checkbox: ItemQuestionLike = {
  id: 'q-checkbox',
  prompt: 'Lisävarusteet',
  type: 'CHECKBOX',
  required: false,
  options: [
    { label: 'Pipo', priceCents: 300 },
    { label: 'Kassi', priceCents: 200 },
    { label: 'Huivi', priceCents: 0 },
  ],
};

const number: ItemQuestionLike = {
  id: 'q-number',
  prompt: 'Määrä',
  type: 'NUMBER',
  required: false,
  options: [],
  unitPriceCents: 150,
  minSelections: 1,
  maxSelections: 10,
};

const text: ItemQuestionLike = {
  id: 'q-text',
  prompt: 'Nimi',
  type: 'TEXT',
  required: false,
  options: [],
};

function snapshot(
  questionId: string,
  prompt: string,
  type: string,
  answer: AnswerValue,
): AnswerSnapshot {
  return { questionId, prompt, type, answer };
}

describe('optionPriceCents', () => {
  it('returns the signed delta for a label and 0 for unknown labels', () => {
    expect(optionPriceCents(radio, 'S')).toBe(-200);
    expect(optionPriceCents(radio, 'L')).toBe(500);
    expect(optionPriceCents(radio, 'XXL')).toBe(0);
    expect(optionPriceCents(number, 'anything')).toBe(0);
  });

  it('treats legacy string options as 0', () => {
    expect(optionPriceCents({ ...radio, options: ['S', 'L'] }, 'L')).toBe(0);
  });
});

describe('priceEventLine', () => {
  it('adds a RADIO option delta to the base price', () => {
    const result = priceEventLine({
      basePriceCents: 1000,
      questions: [radio],
      snapshots: [snapshot('q-radio', 'Koko', 'RADIO', 'L')],
      quantity: 1,
    });
    expect(result.participants).toHaveLength(1);
    expect(result.participants[0].baseCents).toBe(1000);
    expect(result.participants[0].modifierCents).toBe(500);
    expect(result.participants[0].priceCents).toBe(1500);
    expect(result.participants[0].snapshots[0].priceCents).toBe(500);
    expect(result.participants[0].contributions).toEqual([
      { questionId: 'q-radio', prompt: 'Koko', label: 'L', priceCents: 500 },
    ]);
    expect(result.lineTotalCents).toBe(1500);
  });

  it('sums CHECKBOX option deltas', () => {
    const result = priceEventLine({
      basePriceCents: 1000,
      questions: [checkbox],
      snapshots: [snapshot('q-checkbox', 'Lisävarusteet', 'CHECKBOX', ['Pipo', 'Kassi'])],
      quantity: 1,
    });
    expect(result.participants[0].modifierCents).toBe(500);
    expect(result.participants[0].priceCents).toBe(1500);
    expect(result.participants[0].contributions).toEqual([
      { questionId: 'q-checkbox', prompt: 'Lisävarusteet', label: 'Pipo', priceCents: 300 },
      { questionId: 'q-checkbox', prompt: 'Lisävarusteet', label: 'Kassi', priceCents: 200 },
    ]);
  });

  it('multiplies a NUMBER unit price by the parsed value (comma or dot)', () => {
    const dot = priceEventLine({
      basePriceCents: 1000,
      questions: [number],
      snapshots: [snapshot('q-number', 'Määrä', 'NUMBER', '3')],
      quantity: 1,
    });
    expect(dot.participants[0].modifierCents).toBe(450);
    expect(dot.participants[0].priceCents).toBe(1450);

    const comma = priceEventLine({
      basePriceCents: 1000,
      questions: [number],
      snapshots: [snapshot('q-number', 'Määrä', 'NUMBER', '2,5')],
      quantity: 1,
    });
    expect(comma.participants[0].modifierCents).toBe(375);
    expect(comma.participants[0].priceCents).toBe(1375);
  });

  it('prices a NUMBER question that carries min/max bounds by its value', () => {
    const result = priceEventLine({
      basePriceCents: 0,
      questions: [number],
      snapshots: [snapshot('q-number', 'Määrä', 'NUMBER', '10')],
      quantity: 1,
    });
    expect(result.participants[0].modifierCents).toBe(1500);
    expect(result.participants[0].priceCents).toBe(1500);
  });

  it('gives hidden/optional-empty questions no snapshot and no price', () => {
    const result = priceEventLine({
      basePriceCents: 1000,
      questions: [text, radio],
      snapshots: [snapshot('q-text', 'Nimi', 'TEXT', 'Aatu')],
      quantity: 1,
    });
    expect(result.participants[0].modifierCents).toBe(0);
    expect(result.participants[0].priceCents).toBe(1000);
    expect(result.participants[0].contributions).toEqual([]);
  });

  it('applies a negative delta and clamps the participant at 0', () => {
    const discount: ItemQuestionLike = {
      id: 'q-discount',
      prompt: 'Alennus',
      type: 'RADIO',
      required: false,
      options: [{ label: 'Kyllä', priceCents: -1500 }],
    };
    const result = priceEventLine({
      basePriceCents: 1000,
      questions: [discount],
      snapshots: [snapshot('q-discount', 'Alennus', 'RADIO', 'Kyllä')],
      quantity: 1,
    });
    expect(result.participants[0].modifierCents).toBe(-1500);
    expect(result.participants[0].priceCents).toBe(0);
    expect(result.participants[0].discountCents).toBe(0);
  });

  it('keeps zero-priced participants in the result but out of the line total', () => {
    const free: ItemQuestionLike = {
      id: 'q-free',
      prompt: 'Alennus',
      type: 'RADIO',
      required: false,
      options: [
        { label: 'Ilmainen', priceCents: -1000 },
        { label: 'Normaali', priceCents: 0 },
      ],
    };
    const result = priceEventLine({
      basePriceCents: 1000,
      questions: [free],
      snapshots: [
        snapshot('q-free', 'Alennus 1', 'RADIO', 'Ilmainen'),
        snapshot('q-free', 'Alennus 2', 'RADIO', 'Normaali'),
      ],
      quantity: 2,
    });
    // The route stores both participants but omits the 0,00 € one from the
    // Stripe payload, so the line total only counts the paid participant.
    expect(result.participants.map((participant) => participant.priceCents)).toEqual([0, 1000]);
    expect(result.lineTotalCents).toBe(1000);
  });

  it('applies the discount to the full participant line', () => {
    const result = priceEventLine({
      basePriceCents: 1000,
      questions: [radio],
      snapshots: [snapshot('q-radio', 'Koko', 'RADIO', 'L')],
      quantity: 1,
      discountPercent: 50,
    });
    expect(result.participants[0].priceCents).toBe(750);
    expect(result.participants[0].discountCents).toBe(750);
    expect(result.discountCents).toBe(750);
    expect(result.lineTotalCents).toBe(750);
  });

  it('skips the discount when the gross is already ≤ 0', () => {
    const discount: ItemQuestionLike = {
      id: 'q-discount',
      prompt: 'Alennus',
      type: 'RADIO',
      required: false,
      options: [{ label: 'Kyllä', priceCents: -1500 }],
    };
    const result = priceEventLine({
      basePriceCents: 1000,
      questions: [discount],
      snapshots: [snapshot('q-discount', 'Alennus', 'RADIO', 'Kyllä')],
      quantity: 1,
      discountPercent: 50,
    });
    expect(result.participants[0].priceCents).toBe(0);
    expect(result.participants[0].discountCents).toBe(0);
  });

  it('prices each participant separately', () => {
    const result = priceEventLine({
      basePriceCents: 1000,
      questions: [radio],
      snapshots: [
        snapshot('q-radio', 'Koko 1', 'RADIO', 'S'),
        snapshot('q-radio', 'Koko 2', 'RADIO', 'L'),
      ],
      quantity: 2,
    });
    expect(result.participants).toHaveLength(2);
    expect(result.participants[0].priceCents).toBe(800);
    expect(result.participants[1].priceCents).toBe(1500);
    expect(result.lineTotalCents).toBe(2300);
  });
});

describe('priceParticipant', () => {
  it('adds the question deltas to the base price', () => {
    const result = priceParticipant({
      basePriceCents: 1000,
      questions: [radio, checkbox, number],
      answers: { 'q-radio': 'L', 'q-checkbox': ['Pipo', 'Kassi'], 'q-number': '2' },
    });
    expect(result.baseCents).toBe(1000);
    expect(result.modifierCents).toBe(500 + 500 + 300);
    expect(result.priceCents).toBe(2300);
    expect(result.discountCents).toBe(0);
    expect(result.contributions).toEqual([
      { questionId: 'q-radio', prompt: 'Koko', label: 'L', priceCents: 500 },
      { questionId: 'q-checkbox', prompt: 'Lisävarusteet', label: 'Pipo', priceCents: 300 },
      { questionId: 'q-checkbox', prompt: 'Lisävarusteet', label: 'Kassi', priceCents: 200 },
      { questionId: 'q-number', prompt: 'Määrä', label: '2', priceCents: 300 },
    ]);
  });

  it('applies the discount to the full participant line', () => {
    const result = priceParticipant({
      basePriceCents: 1000,
      questions: [radio],
      answers: { 'q-radio': 'L' },
      discountPercent: 50,
    });
    expect(result.priceCents).toBe(750);
    expect(result.discountCents).toBe(750);
  });

  it('clamps at 0 and skips the discount when the gross is ≤ 0', () => {
    const result = priceParticipant({
      basePriceCents: 1000,
      questions: [radio],
      answers: { 'q-radio': 'S' },
      discountPercent: 50,
    });
    expect(result.modifierCents).toBe(-200);
    expect(result.priceCents).toBe(400);
    expect(result.discountCents).toBe(400);

    const clamped = priceParticipant({
      basePriceCents: 100,
      questions: [radio],
      answers: { 'q-radio': 'S' },
      discountPercent: 50,
    });
    expect(clamped.priceCents).toBe(0);
    expect(clamped.discountCents).toBe(0);
  });
});

describe('orderLineTotalCents', () => {
  it('sums participant prices when present', () => {
    expect(
      orderLineTotalCents({
        priceCents: 1000,
        quantity: 2,
        participants: [{ priceCents: 800 }, { priceCents: 1500 }],
      }),
    ).toBe(2300);
  });

  it('falls back to unit price × quantity without participants', () => {
    expect(orderLineTotalCents({ priceCents: 1000, quantity: 3 })).toBe(3000);
    expect(orderLineTotalCents({ priceCents: 1000, quantity: 3, participants: [] })).toBe(3000);
  });

  it('ignores cancelled participants', () => {
    expect(
      orderLineTotalCents({
        priceCents: 1000,
        quantity: 2,
        participants: [
          { priceCents: 800, cancelledAt: null },
          { priceCents: 1500, cancelledAt: new Date('2026-12-08T12:00:00.000Z') },
        ],
      }),
    ).toBe(800);
  });

  it('returns 0 when every participant is cancelled (no unit-price fallback)', () => {
    expect(
      orderLineTotalCents({
        priceCents: 1000,
        quantity: 2,
        participants: [
          { priceCents: 800, cancelledAt: new Date('2026-12-08T12:00:00.000Z') },
          { priceCents: 1500, cancelledAt: new Date('2026-12-08T12:00:00.000Z') },
        ],
      }),
    ).toBe(0);
  });
});
