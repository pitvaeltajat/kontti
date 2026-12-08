// Prices an event order line from its checkout answers. Pure and
// dependency-free (no Prisma): the checkout route and the cart preview both
// call it, and the database stays the source of truth for the base price.
//
// An option's `priceCents` is a signed delta added to the base price: RADIO
// adds the one chosen delta, CHECKBOX the sum of the chosen deltas, and NUMBER
// multiplies its `unitPriceCents` by the parsed value. A discount applies to
// the full participant line, each line clamps at ≥ 0, and a line whose gross is
// already ≤ 0 skips the discount.

import { discountedUnitCents } from '@/lib/discount';
import {
  normalizeOptions,
  splitParticipantAnswers,
  type AnswerSnapshot,
  type AnswerValue,
  type ItemQuestionLike,
} from '@/lib/questions';

export type PriceContribution = {
  questionId: string;
  prompt: string;
  label: string;
  priceCents: number;
};

export type PricedParticipant = {
  name: string;
  /** The participant's snapshots, each enriched with its `priceCents`. */
  snapshots: AnswerSnapshot[];
  baseCents: number;
  modifierCents: number;
  discountCents: number;
  priceCents: number;
  contributions: PriceContribution[];
};

export type PricedEventLine = {
  participants: PricedParticipant[];
  lineTotalCents: number;
  discountCents: number;
};

/** The signed delta an option label carries on a question (0 when unknown). */
export function optionPriceCents(question: ItemQuestionLike, label: string): number {
  const option = normalizeOptions(question.options).find((candidate) => candidate.label === label);
  return option?.priceCents ?? 0;
}

function priceAnswer(
  question: ItemQuestionLike,
  answer: AnswerValue | undefined,
): { priceCents: number; contributions: PriceContribution[] } {
  if (answer === undefined) return { priceCents: 0, contributions: [] };
  const base = { questionId: question.id, prompt: question.prompt };

  if (question.type === 'RADIO') {
    const label = typeof answer === 'string' ? answer : '';
    const priceCents = optionPriceCents(question, label);
    return {
      priceCents,
      contributions: priceCents !== 0 ? [{ ...base, label, priceCents }] : [],
    };
  }

  if (question.type === 'CHECKBOX') {
    const labels = Array.isArray(answer) ? answer : [];
    let priceCents = 0;
    const contributions: PriceContribution[] = [];
    for (const label of labels) {
      const delta = optionPriceCents(question, label);
      if (delta === 0) continue;
      priceCents += delta;
      contributions.push({ ...base, label, priceCents: delta });
    }
    return { priceCents, contributions };
  }

  if (question.type === 'NUMBER') {
    const raw = typeof answer === 'string' ? answer : '';
    const value = Number(raw.replace(',', '.'));
    if (!Number.isFinite(value)) return { priceCents: 0, contributions: [] };
    const priceCents = Math.round((question.unitPriceCents ?? 0) * value);
    return {
      priceCents,
      contributions: priceCents !== 0 ? [{ ...base, label: raw, priceCents }] : [],
    };
  }

  return { priceCents: 0, contributions: [] };
}

/**
 * Prices one participant: adds the question deltas for their answers to the base
 * price, applies the discount to the full participant line and clamps it at ≥ 0.
 * `discountPercent` is optional (0 = no discount). A line whose gross is already
 * ≤ 0 skips the discount.
 */
export function priceParticipant(input: {
  basePriceCents: number;
  questions: ItemQuestionLike[];
  answers: Record<string, AnswerValue>;
  discountPercent?: number;
}): {
  baseCents: number;
  modifierCents: number;
  discountCents: number;
  priceCents: number;
  contributions: PriceContribution[];
} {
  const { basePriceCents, questions, answers, discountPercent } = input;
  const percentOff = discountPercent ?? 0;

  let modifierCents = 0;
  const contributions: PriceContribution[] = [];
  for (const question of questions) {
    const priced = priceAnswer(question, answers[question.id]);
    modifierCents += priced.priceCents;
    contributions.push(...priced.contributions);
  }

  const gross = basePriceCents + modifierCents;
  let priceCents: number;
  let discountCents: number;
  if (gross <= 0) {
    priceCents = Math.max(0, gross);
    discountCents = 0;
  } else {
    priceCents = discountedUnitCents(gross, percentOff);
    discountCents = gross - priceCents;
  }
  priceCents = Math.max(0, priceCents);

  return {
    baseCents: basePriceCents,
    modifierCents,
    discountCents,
    priceCents,
    contributions,
  };
}

/**
 * Prices one event order line: splits the snapshots into participants, prices
 * each with `priceParticipant`, and enriches every snapshot with the delta its
 * answer contributed. `discountPercent` is optional (0 = no discount).
 */
export function priceEventLine(input: {
  basePriceCents: number;
  questions: ItemQuestionLike[];
  snapshots: AnswerSnapshot[];
  quantity: number;
  discountPercent?: number;
}): PricedEventLine {
  const { basePriceCents, questions, snapshots, quantity, discountPercent } = input;

  const participants: PricedParticipant[] = splitParticipantAnswers(quantity, snapshots).map(
    (row) => {
      const answers: Record<string, AnswerValue> = {};
      for (const snapshot of row.answers) answers[snapshot.questionId] = snapshot.answer;

      const priced = priceParticipant({ basePriceCents, questions, answers, discountPercent });

      const priceByQuestion = new Map<string, number>();
      for (const contribution of priced.contributions) {
        priceByQuestion.set(
          contribution.questionId,
          (priceByQuestion.get(contribution.questionId) ?? 0) + contribution.priceCents,
        );
      }
      const enriched = row.answers.map((snapshot) => ({
        ...snapshot,
        priceCents: priceByQuestion.get(snapshot.questionId) ?? 0,
      }));

      return {
        name: row.name,
        snapshots: enriched,
        baseCents: priced.baseCents,
        modifierCents: priced.modifierCents,
        discountCents: priced.discountCents,
        priceCents: priced.priceCents,
        contributions: priced.contributions,
      };
    },
  );

  return {
    participants,
    lineTotalCents: participants.reduce((sum, participant) => sum + participant.priceCents, 0),
    discountCents: participants.reduce((sum, participant) => sum + participant.discountCents, 0),
  };
}
