import { describe, expect, it } from 'vitest';
import {
  CONDITION_OPS,
  DIETARY_REQUIREMENTS_QUESTION,
  PARTICIPANT_NAME_QUESTION,
  clearQuestionPrices,
  evaluateCondition,
  formatAnswer,
  hasUnansweredPriceQuestion,
  normalizeOptions,
  parseQuestionDrafts,
  questionCanAddPrice,
  questionsCanAddPrice,
  PRODUCT_NAME_QUESTION,
  resolveEventQuestions,
  safeRegexTest,
  splitParticipantAnswers,
  validateAndBuildAnswers,
  type ItemQuestionLike,
  type QuestionSchemaDraft,
  type StoredCondition,
} from '@/lib/questions';

const sizeQuestion: ItemQuestionLike = {
  id: 'q1',
  prompt: 'Hupparin koko',
  type: 'RADIO',
  required: true,
  options: ['S', 'M', 'L', 'XL'],
};
const nameQuestion: ItemQuestionLike = {
  id: 'q2',
  prompt: 'Nimikyltin teksti',
  type: 'TEXT',
  required: true,
  options: [],
};
const optionalNumber: ItemQuestionLike = {
  id: 'q3',
  prompt: 'Ikä (vuosina)',
  type: 'NUMBER',
  required: false,
  options: [],
};
const perks: ItemQuestionLike = {
  id: 'q4',
  prompt: 'Lisävarusteet',
  type: 'CHECKBOX',
  required: true,
  options: ['Pipo', 'Kassi'],
};

describe('normalizeOptions', () => {
  it('accepts legacy string[] and trims, drops empties and de-dupes', () => {
    expect(normalizeOptions([' S ', 'M', '', 'S', '  '])).toEqual([
      { label: 'S', priceCents: 0 },
      { label: 'M', priceCents: 0 },
    ]);
  });

  it('accepts { label, description } objects', () => {
    expect(
      normalizeOptions([
        { label: 'S', description: 'Pieni' },
        { label: 'M' },
        { label: 'S', description: 'dup' },
      ]),
    ).toEqual([
      { label: 'S', description: 'Pieni', priceCents: 0 },
      { label: 'M', priceCents: 0 },
    ]);
  });

  it('parses signed option price deltas and defaults missing ones to 0', () => {
    expect(
      normalizeOptions([
        { label: 'S', priceCents: -200 },
        { label: 'M', priceCents: 300 },
        { label: 'L' },
        { label: 'XL', priceCents: 'nope' },
      ]),
    ).toEqual([
      { label: 'S', priceCents: -200 },
      { label: 'M', priceCents: 300 },
      { label: 'L', priceCents: 0 },
      { label: 'XL', priceCents: 0 },
    ]);
  });

  it('returns [] for non-arrays', () => {
    expect(normalizeOptions(null)).toEqual([]);
    expect(normalizeOptions('S')).toEqual([]);
  });
});

describe('questionCanAddPrice / questionsCanAddPrice', () => {
  it('is true for a choice option with a non-zero delta', () => {
    expect(
      questionCanAddPrice({
        type: 'RADIO',
        options: [
          { label: 'Ei', priceCents: 0 },
          { label: 'Kyllä', priceCents: 5000 },
        ],
      }),
    ).toBe(true);
  });

  it('is true for a NUMBER question with a non-zero unit price', () => {
    expect(
      questionCanAddPrice({
        type: 'NUMBER',
        options: [],
        unitPriceCents: 1500,
      }),
    ).toBe(true);
  });

  it('is false when every option and unit price is zero or missing', () => {
    expect(
      questionCanAddPrice({
        type: 'RADIO',
        options: ['S', 'M'],
      }),
    ).toBe(false);
    expect(
      questionCanAddPrice({
        type: 'NUMBER',
        options: [],
        unitPriceCents: 0,
      }),
    ).toBe(false);
  });

  it('is false for TEXT/DIETARY questions even when options carry a price', () => {
    expect(
      questionCanAddPrice({
        type: 'TEXT',
        options: [{ label: 'Lisä', priceCents: 900 }],
      }),
    ).toBe(false);
    expect(
      questionCanAddPrice({
        type: 'DIETARY',
        options: [{ label: 'Vegaaninen', priceCents: 300 }],
      }),
    ).toBe(false);
  });

  it('is true when any question in the list can add a price', () => {
    expect(
      questionsCanAddPrice([
        { type: 'TEXT', options: [] },
        {
          type: 'CHECKBOX',
          options: [{ label: 'Lounas', priceCents: 1200 }],
        },
      ]),
    ).toBe(true);
    expect(questionsCanAddPrice([{ type: 'TEXT', options: [] }])).toBe(false);
  });
});

describe('hasUnansweredPriceQuestion', () => {
  const radioPrice: ItemQuestionLike = {
    id: 'r',
    prompt: 'Majoitus',
    type: 'RADIO',
    required: false,
    options: [
      { label: 'Ei', priceCents: 0 },
      { label: 'Kyllä', priceCents: 5000 },
    ],
  };
  const checkboxPrice: ItemQuestionLike = {
    id: 'c',
    prompt: 'Lisät',
    type: 'CHECKBOX',
    required: false,
    options: [
      { label: 'Ei lisää', priceCents: 0 },
      { label: 'Pipo', priceCents: 900 },
    ],
  };
  const numberPrice: ItemQuestionLike = {
    id: 'n',
    prompt: 'Osallistujat',
    type: 'NUMBER',
    required: false,
    options: [],
    unitPriceCents: 1500,
  };
  const textQuestion: ItemQuestionLike = {
    id: 't',
    prompt: 'Nimi',
    type: 'TEXT',
    required: true,
    options: [],
  };

  it('is true for an unanswered radio/checkbox/number price question', () => {
    expect(hasUnansweredPriceQuestion([radioPrice], {}, 1)).toBe(true);
    expect(hasUnansweredPriceQuestion([checkboxPrice], {}, 1)).toBe(true);
    expect(hasUnansweredPriceQuestion([numberPrice], {}, 1)).toBe(true);
  });

  it('is false once a price question is answered with zero', () => {
    expect(hasUnansweredPriceQuestion([radioPrice], { r: 'Ei' }, 1)).toBe(false);
    expect(hasUnansweredPriceQuestion([checkboxPrice], { c: ['Ei lisää'] }, 1)).toBe(false);
    expect(hasUnansweredPriceQuestion([numberPrice], { n: '0' }, 1)).toBe(false);
  });

  it('is false once a price question is answered with a priced option', () => {
    expect(hasUnansweredPriceQuestion([radioPrice], { r: 'Kyllä' }, 1)).toBe(false);
    expect(hasUnansweredPriceQuestion([checkboxPrice], { c: ['Pipo'] }, 1)).toBe(false);
    expect(hasUnansweredPriceQuestion([numberPrice], { n: '2' }, 1)).toBe(false);
  });

  it('is false for a non-price text question', () => {
    expect(hasUnansweredPriceQuestion([textQuestion], {}, 1)).toBe(false);
  });

  it('ignores a hidden price question and checks a visible one', () => {
    const driver: ItemQuestionLike = {
      id: 'd',
      prompt: 'Tarvitsetko kyydin?',
      type: 'RADIO',
      required: true,
      options: ['Kyllä', 'Ei'],
    };
    const conditional: ItemQuestionLike = {
      ...radioPrice,
      id: 'cond',
      showIf: { questionId: 'd', op: 'equals', value: 'Kyllä' },
    };
    expect(hasUnansweredPriceQuestion([driver, conditional], { d: 'Ei' }, 1)).toBe(false);
    expect(hasUnansweredPriceQuestion([driver, conditional], { d: 'Kyllä' }, 1)).toBe(true);
  });

  it('checks every purchased participant', () => {
    expect(hasUnansweredPriceQuestion([radioPrice], { r: ['Kyllä'] }, 2)).toBe(true);
    expect(hasUnansweredPriceQuestion([radioPrice], { r: ['Kyllä', 'Ei'] }, 2)).toBe(false);
  });

  it('ignores a price question gated on another variant', () => {
    const conditional: ItemQuestionLike = {
      ...radioPrice,
      id: 'cond',
      showIf: {
        questionId: '',
        op: 'equals',
        source: 'variant',
        variantName: 'Pitkä leiri',
      },
    };
    expect(hasUnansweredPriceQuestion([conditional], {}, 1, 'Lyhyt leiri')).toBe(false);
    expect(hasUnansweredPriceQuestion([conditional], {}, 1, 'Pitkä leiri')).toBe(true);
  });

  it('ignores a price question in a hidden section', () => {
    const driver: ItemQuestionLike = {
      id: 'd',
      prompt: 'Tarvitsetko kyydin?',
      type: 'RADIO',
      required: true,
      options: ['Kyllä', 'Ei'],
    };
    const sectionPrice: ItemQuestionLike = {
      ...radioPrice,
      id: 'sp',
      sectionShowIf: { questionId: 'd', op: 'equals', value: 'Kyllä' },
    };
    expect(hasUnansweredPriceQuestion([driver, sectionPrice], { d: 'Ei' }, 1)).toBe(false);
    expect(hasUnansweredPriceQuestion([driver, sectionPrice], { d: 'Kyllä' }, 1)).toBe(true);
  });

  it('treats an omitted optional price question as unknown', () => {
    expect(hasUnansweredPriceQuestion([radioPrice], {}, 1)).toBe(true);
  });

  it('is false for an empty question list', () => {
    expect(hasUnansweredPriceQuestion([], {}, 1)).toBe(false);
  });
});

describe('clearQuestionPrices', () => {
  it('strips NUMBER unit prices and choice option prices, preserving the rest', () => {
    const schema: QuestionSchemaDraft = {
      sections: [{ key: 's1', title: 'Perustiedot', description: 'Kuvaus' }],
      questions: [
        {
          key: 'q1',
          prompt: 'Osallistujien määrä',
          type: 'NUMBER',
          required: true,
          helpText: 'Montako osallistujaa',
          options: [],
          minSelections: 1,
          maxSelections: 10,
          unitPriceCents: 1500,
          showIf: null,
          sectionKey: 's1',
          defaultKey: null,
        },
        {
          key: 'q2',
          prompt: 'Lisävarusteet',
          type: 'CHECKBOX',
          required: false,
          options: [
            { label: 'Pipo', description: 'Lämmin', priceCents: 900 },
            { label: 'Kassi', priceCents: -200 },
          ],
          minSelections: 0,
          maxSelections: 2,
          unitPriceCents: null,
          showIf: null,
          sectionKey: 's1',
          defaultKey: null,
        },
      ],
    };

    const cleared = clearQuestionPrices(schema);

    expect(cleared.questions[0]).toEqual({
      ...schema.questions[0],
      unitPriceCents: null,
    });
    expect(cleared.questions[1]).toEqual({
      ...schema.questions[1],
      options: [
        { label: 'Pipo', description: 'Lämmin', priceCents: 0 },
        { label: 'Kassi', priceCents: 0 },
      ],
    });
    expect(cleared.sections).toEqual(schema.sections);
    expect(cleared.questions[0].prompt).toBe('Osallistujien määrä');
    expect(cleared.questions[1].options[0].label).toBe('Pipo');
  });

  it('strips a TEXT unit price and does not mutate the input schema', () => {
    const schema: QuestionSchemaDraft = {
      sections: [{ key: 's1', title: 'Perustiedot', description: 'Kuvaus' }],
      questions: [
        {
          key: 'q1',
          prompt: 'Nimikyltin teksti',
          type: 'TEXT',
          required: false,
          options: [],
          minSelections: null,
          maxSelections: null,
          unitPriceCents: 700,
          showIf: null,
          sectionKey: 's1',
          defaultKey: null,
        },
        {
          key: 'q2',
          prompt: 'Lisävarusteet',
          type: 'CHECKBOX',
          required: false,
          options: [
            { label: 'Pipo', description: 'Lämmin', priceCents: 900 },
            { label: 'Kassi', priceCents: -200 },
          ],
          minSelections: 0,
          maxSelections: 2,
          unitPriceCents: null,
          showIf: null,
          sectionKey: 's1',
          defaultKey: null,
        },
      ],
    };

    const cleared = clearQuestionPrices(schema);

    expect(cleared.questions[0]).toEqual({
      ...schema.questions[0],
      unitPriceCents: null,
      options: [],
    });
    expect(cleared.questions[1].options).toEqual([
      { label: 'Pipo', description: 'Lämmin', priceCents: 0 },
      { label: 'Kassi', priceCents: 0 },
    ]);
    expect(schema.questions[0].unitPriceCents).toBe(700);
    expect(schema.questions[1].options).toEqual([
      { label: 'Pipo', description: 'Lämmin', priceCents: 900 },
      { label: 'Kassi', priceCents: -200 },
    ]);
  });
});

describe('evaluateCondition', () => {
  it('treats a missing condition as visible', () => {
    expect(evaluateCondition(null, {})).toBe(true);
    expect(evaluateCondition(undefined, {})).toBe(true);
  });

  it('equals/notEquals compare scalars', () => {
    expect(
      evaluateCondition({ questionId: 'q', op: 'equals', value: 'Kyllä' }, { q: 'Kyllä' }),
    ).toBe(true);
    expect(evaluateCondition({ questionId: 'q', op: 'equals', value: 'Kyllä' }, { q: 'Ei' })).toBe(
      false,
    );
    expect(
      evaluateCondition({ questionId: 'q', op: 'notEquals', value: 'Kyllä' }, { q: 'Ei' }),
    ).toBe(true);
  });

  it('equals/notEquals compare array membership', () => {
    expect(
      evaluateCondition({ questionId: 'q', op: 'equals', value: 'Pipo' }, { q: ['Pipo', 'Kassi'] }),
    ).toBe(true);
    expect(
      evaluateCondition({ questionId: 'q', op: 'equals', value: 'Hattu' }, { q: ['Pipo'] }),
    ).toBe(false);
    expect(
      evaluateCondition({ questionId: 'q', op: 'notEquals', value: 'Hattu' }, { q: ['Pipo'] }),
    ).toBe(true);
  });

  it('includes/notIncludes operate on arrays and dietary chips', () => {
    expect(
      evaluateCondition({ questionId: 'q', op: 'includes', value: 'Pipo' }, { q: ['Pipo'] }),
    ).toBe(true);
    expect(
      evaluateCondition({ questionId: 'q', op: 'notIncludes', value: 'Hattu' }, { q: ['Pipo'] }),
    ).toBe(true);
    expect(
      evaluateCondition(
        { questionId: 'q', op: 'includes', value: 'Kasvis' },
        { q: { chips: ['Kasvis'], text: '' } },
      ),
    ).toBe(true);
    expect(
      evaluateCondition(
        { questionId: 'q', op: 'notIncludes', value: 'Kasvis' },
        { q: { chips: ['Vegaaninen'], text: '' } },
      ),
    ).toBe(true);
  });

  it('answered/empty share the non-empty check', () => {
    expect(evaluateCondition({ questionId: 'q', op: 'answered' }, { q: 'x' })).toBe(true);
    expect(evaluateCondition({ questionId: 'q', op: 'answered' }, { q: '' })).toBe(false);
    expect(evaluateCondition({ questionId: 'q', op: 'empty' }, { q: '' })).toBe(true);
    expect(evaluateCondition({ questionId: 'q', op: 'empty' }, { q: ['Pipo'] })).toBe(false);
    expect(
      evaluateCondition({ questionId: 'q', op: 'answered' }, { q: { chips: [], text: 'x' } }),
    ).toBe(true);
    expect(
      evaluateCondition({ questionId: 'q', op: 'empty' }, { q: { chips: [], text: '' } }),
    ).toBe(true);
  });

  it('combines several values with any/all', () => {
    const anyCondition = {
      questionId: 'q',
      op: 'equals' as const,
      values: ['Pipo', 'Kassi'],
      match: 'any' as const,
    };
    expect(evaluateCondition(anyCondition, { q: ['Pipo'] })).toBe(true);
    expect(evaluateCondition(anyCondition, { q: ['Hattu'] })).toBe(false);

    const allCondition = { ...anyCondition, match: 'all' as const };
    expect(evaluateCondition(allCondition, { q: ['Pipo'] })).toBe(false);
    expect(evaluateCondition(allCondition, { q: ['Pipo', 'Kassi'] })).toBe(true);
    expect(evaluateCondition(allCondition, { q: ['Pipo', 'Kassi', 'Hattu'] })).toBe(true);
  });

  it('combines dietary chips with any/all and negates them', () => {
    const anyIncludes = {
      questionId: 'q',
      op: 'includes' as const,
      values: ['Kasvis', 'Vegaaninen'],
      match: 'any' as const,
    };
    expect(evaluateCondition(anyIncludes, { q: { chips: ['Kasvis'], text: '' } })).toBe(true);
    expect(evaluateCondition(anyIncludes, { q: { chips: ['Gluteeniton'], text: '' } })).toBe(false);

    const allIncludes = { ...anyIncludes, match: 'all' as const };
    expect(evaluateCondition(allIncludes, { q: { chips: ['Kasvis'], text: '' } })).toBe(false);
    expect(
      evaluateCondition(allIncludes, { q: { chips: ['Kasvis', 'Vegaaninen'], text: '' } }),
    ).toBe(true);

    const notAll = { ...allIncludes, op: 'notIncludes' as const };
    expect(evaluateCondition(notAll, { q: { chips: ['Kasvis'], text: '' } })).toBe(true);
    expect(
      evaluateCondition(notAll, { q: { chips: ['Kasvis', 'Vegaaninen'], text: '' } }),
    ).toBe(false);
  });

  it('negates multi-value equals with notEquals', () => {
    const notAny = {
      questionId: 'q',
      op: 'notEquals' as const,
      values: ['Pipo', 'Kassi'],
      match: 'any' as const,
    };
    expect(evaluateCondition(notAny, { q: ['Pipo'] })).toBe(false);
    expect(evaluateCondition(notAny, { q: ['Hattu'] })).toBe(true);

    const notAll = { ...notAny, match: 'all' as const };
    expect(evaluateCondition(notAll, { q: ['Pipo'] })).toBe(true);
    expect(evaluateCondition(notAll, { q: ['Pipo', 'Kassi'] })).toBe(false);
  });

  it('matches/notMatches test string answers and never throw', () => {
    expect(
      evaluateCondition({ questionId: 'q', op: 'matches', value: '^[A-Z]' }, { q: 'Aatu' }),
    ).toBe(true);
    expect(
      evaluateCondition({ questionId: 'q', op: 'matches', value: '^[A-Z]' }, { q: 'aatu' }),
    ).toBe(false);
    expect(
      evaluateCondition({ questionId: 'q', op: 'notMatches', value: '^[A-Z]' }, { q: 'aatu' }),
    ).toBe(true);
    expect(evaluateCondition({ questionId: 'q', op: 'matches', value: '(' }, { q: 'Aatu' })).toBe(
      false,
    );
    expect(
      evaluateCondition({ questionId: 'q', op: 'notMatches', value: '(' }, { q: 'Aatu' }),
    ).toBe(true);
    expect(() =>
      evaluateCondition({ questionId: 'q', op: 'matches', value: '(a+)+$' }, { q: 'aaaa' }),
    ).not.toThrow();
    expect(
      evaluateCondition({ questionId: 'q', op: 'matches', value: '^[A-Z]' }, { q: ['Aatu'] }),
    ).toBe(false);
    expect(
      evaluateCondition({ questionId: 'q', op: 'notMatches', value: '^[A-Z]' }, { q: ['Aatu'] }),
    ).toBe(true);
  });

  it('evaluates a variant source against the chosen variant', () => {
    const equals = {
      questionId: '',
      op: 'equals' as const,
      source: 'variant' as const,
      variantName: 'Pitkä leiri',
    };
    expect(evaluateCondition(equals, {}, 'Pitkä leiri')).toBe(true);
    expect(evaluateCondition(equals, {}, 'Lyhyt leiri')).toBe(false);
    expect(evaluateCondition(equals, {})).toBe(false);

    const notEquals = { ...equals, op: 'notEquals' as const };
    expect(evaluateCondition(notEquals, {}, 'Lyhyt leiri')).toBe(true);
    expect(evaluateCondition(notEquals, {}, 'Pitkä leiri')).toBe(false);

    const unnamed = {
      questionId: '',
      op: 'equals' as const,
      source: 'variant' as const,
      variantName: null,
    };
    expect(evaluateCondition(unnamed, {}, null)).toBe(true);
    expect(evaluateCondition(unnamed, {}, 'Pitkä leiri')).toBe(false);
  });

  it('keeps the legacy single-value shape working', () => {
    expect(
      evaluateCondition({ questionId: 'q', op: 'equals', value: 'Pipo' }, { q: ['Pipo'] }),
    ).toBe(true);
    expect(
      evaluateCondition({ questionId: 'q', op: 'notEquals', value: 'Pipo' }, { q: ['Pipo'] }),
    ).toBe(false);
  });

  it('exposes all eight operators', () => {
    expect(CONDITION_OPS).toHaveLength(8);
  });
});

describe('safeRegexTest', () => {
  it('never matches an empty or overlong pattern', () => {
    expect(safeRegexTest('', 'x')).toBe(false);
    expect(safeRegexTest('a'.repeat(201), 'x')).toBe(false);
  });

  it('never matches an overlong answer', () => {
    expect(safeRegexTest('^a+$', 'a'.repeat(1000))).toBe(true);
    expect(safeRegexTest('^a+$', 'a'.repeat(1001))).toBe(false);
  });

  it('returns false for an invalid pattern instead of throwing', () => {
    expect(() => safeRegexTest('(', 'x')).not.toThrow();
    expect(safeRegexTest('(', 'x')).toBe(false);
  });
});

describe('validateAndBuildAnswers', () => {
  const questions = { itemA: [sizeQuestion, nameQuestion, optionalNumber], itemB: [perks] };

  it('builds snapshots for answered questions', () => {
    const result = validateAndBuildAnswers(questions, {
      itemA: { q1: 'L', q2: 'Aatu Vaelta', q3: '12' },
      itemB: { q4: ['Pipo'] },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.snapshotsByItem.itemA).toEqual([
      { questionId: 'q1', prompt: 'Hupparin koko', type: 'RADIO', answer: 'L' },
      { questionId: 'q2', prompt: 'Nimikyltin teksti', type: 'TEXT', answer: 'Aatu Vaelta' },
      { questionId: 'q3', prompt: 'Ikä (vuosina)', type: 'NUMBER', answer: '12' },
    ]);
    expect(result.snapshotsByItem.itemB).toEqual([
      { questionId: 'q4', prompt: 'Lisävarusteet', type: 'CHECKBOX', answer: ['Pipo'] },
    ]);
  });

  it('honours required for choice questions (deliberate change)', () => {
    const optionalRadio: ItemQuestionLike = { ...sizeQuestion, required: false };
    const result = validateAndBuildAnswers({ itemA: [optionalRadio] }, { itemA: {} });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.snapshotsByItem.itemA).toEqual([]);
  });

  it('still requires a required choice answer', () => {
    const result = validateAndBuildAnswers(questions, { itemA: { q2: 'x' }, itemB: {} });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('Hupparin koko');
  });

  it('rejects a choice not in the option list', () => {
    const result = validateAndBuildAnswers(questions, {
      itemA: { q1: 'XXL', q2: 'x' },
      itemB: { q4: ['Hattu'] },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('ei ole kelvollinen');
  });

  it('enforces CHECKBOX min/max selections', () => {
    const bounded: ItemQuestionLike = {
      id: 'q5',
      prompt: 'Iltapala',
      type: 'CHECKBOX',
      required: false,
      options: ['Sämpylä', 'Puuromysli', 'Hedelmä'],
      minSelections: 1,
      maxSelections: 2,
    };
    const tooFew = validateAndBuildAnswers({ itemA: [bounded] }, { itemA: { q5: [] } });
    expect(tooFew.ok).toBe(false);
    if (!tooFew.ok) expect(tooFew.error).toContain('vähintään 1');

    const tooMany = validateAndBuildAnswers(
      { itemA: [bounded] },
      { itemA: { q5: ['Sämpylä', 'Puuromysli', 'Hedelmä'] } },
    );
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) expect(tooMany.error).toContain('enintään 2');

    const ok = validateAndBuildAnswers(
      { itemA: [bounded] },
      { itemA: { q5: ['Sämpylä', 'Hedelmä'] } },
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.snapshotsByItem.itemA[0].answer).toEqual(['Sämpylä', 'Hedelmä']);
  });

  it('skips hidden questions entirely', () => {
    const driver: ItemQuestionLike = {
      id: 'q5',
      prompt: 'Tarvitsetko kyydin?',
      type: 'RADIO',
      required: true,
      options: ['Kyllä', 'Ei'],
    };
    const conditional: ItemQuestionLike = {
      id: 'q6',
      prompt: 'Noutopaikka',
      type: 'TEXT',
      required: true,
      options: [],
      showIf: { questionId: 'q5', op: 'equals', value: 'Kyllä' },
    };
    const hidden = validateAndBuildAnswers(
      { itemA: [driver, conditional] },
      { itemA: { q5: 'Ei' } },
    );
    expect(hidden.ok).toBe(true);
    if (hidden.ok) {
      expect(hidden.snapshotsByItem.itemA).toEqual([
        { questionId: 'q5', prompt: 'Tarvitsetko kyydin?', type: 'RADIO', answer: 'Ei' },
      ]);
    }

    const shown = validateAndBuildAnswers(
      { itemA: [driver, conditional] },
      { itemA: { q5: 'Kyllä', q6: 'Asema' } },
    );
    expect(shown.ok).toBe(true);
    if (shown.ok) expect(shown.snapshotsByItem.itemA).toHaveLength(2);
  });

  it('builds a DIETARY answer with chips and trimmed text', () => {
    const dietary: ItemQuestionLike = {
      id: 'q7',
      prompt: 'Erityisruokavaliot',
      type: 'DIETARY',
      required: false,
      options: [],
    };
    const result = validateAndBuildAnswers(
      { itemA: [dietary] },
      { itemA: { q7: { chips: ['Kasvis', 'Kasvis', ' Gluteeniton '], text: '  Ei pähkinöitä  ' } } },
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.snapshotsByItem.itemA[0].answer).toEqual({
        chips: ['Kasvis', 'Gluteeniton'],
        text: 'Ei pähkinöitä',
      });
    }
  });

  it('caps DIETARY text at 500 characters', () => {
    const dietary: ItemQuestionLike = {
      id: 'q7',
      prompt: 'Erityisruokavaliot',
      type: 'DIETARY',
      required: false,
      options: [],
    };
    const result = validateAndBuildAnswers(
      { itemA: [dietary] },
      { itemA: { q7: { chips: [], text: 'x'.repeat(600) } } },
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      const answer = result.snapshotsByItem.itemA[0].answer;
      expect(typeof answer === 'object' && !Array.isArray(answer) && answer.text.length).toBe(500);
    }
  });

  it('requires a DIETARY answer when required', () => {
    const dietary: ItemQuestionLike = {
      id: 'q7',
      prompt: 'Erityisruokavaliot',
      type: 'DIETARY',
      required: true,
      options: [],
    };
    const result = validateAndBuildAnswers(
      { itemA: [dietary] },
      { itemA: { q7: { chips: [], text: '' } } },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('Erityisruokavaliot');
  });

  it('rejects non-numeric input for NUMBER questions', () => {
    const result = validateAndBuildAnswers(questions, {
      itemA: { q1: 'S', q2: 'x', q3: 'kaksitoista' },
      itemB: { q4: ['Pipo'] },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('numero');
  });

  it('enforces NUMBER value bounds from min/max selections', () => {
    const bounded: ItemQuestionLike = {
      id: 'q9',
      prompt: 'Osallistujien määrä',
      type: 'NUMBER',
      required: false,
      options: [],
      minSelections: 1,
      maxSelections: 5,
    };
    const tooLow = validateAndBuildAnswers({ itemA: [bounded] }, { itemA: { q9: '0' } });
    expect(tooLow.ok).toBe(false);
    if (!tooLow.ok) expect(tooLow.error).toContain('vähintään 1');

    const tooHigh = validateAndBuildAnswers({ itemA: [bounded] }, { itemA: { q9: '6' } });
    expect(tooHigh.ok).toBe(false);
    if (!tooHigh.ok) expect(tooHigh.error).toContain('enintään 5');

    const ok = validateAndBuildAnswers({ itemA: [bounded] }, { itemA: { q9: '3' } });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.snapshotsByItem.itemA[0].answer).toBe('3');
  });

  it('rejects a negative NUMBER value regardless of bounds', () => {
    const unbounded: ItemQuestionLike = {
      id: 'q10',
      prompt: 'Kappalemäärä',
      type: 'NUMBER',
      required: false,
      options: [],
    };
    const result = validateAndBuildAnswers({ itemA: [unbounded] }, { itemA: { q10: '-2' } });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('negatiivinen');

    const bounded: ItemQuestionLike = { ...unbounded, minSelections: -5, maxSelections: 5 };
    const boundedResult = validateAndBuildAnswers(
      { itemA: [bounded] },
      { itemA: { q10: '-1' } },
    );
    expect(boundedResult.ok).toBe(false);
    if (!boundedResult.ok) expect(boundedResult.error).toContain('negatiivinen');
  });

  it('accepts a missing answers map when nothing requires an answer', () => {
    const result = validateAndBuildAnswers({ empty: [] }, undefined);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.snapshotsByItem.empty).toEqual([]);
  });

  it('validates every question once per purchased unit', () => {
    const result = validateAndBuildAnswers(
      { itemA: [nameQuestion, sizeQuestion] },
      { itemA: { q2: ['Aatu', 'Bea'], q1: ['S', 'M'] } },
      { itemA: 2 },
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.snapshotsByItem.itemA).toEqual([
        { questionId: 'q2', prompt: 'Nimikyltin teksti 1', type: 'TEXT', answer: 'Aatu' },
        { questionId: 'q1', prompt: 'Hupparin koko 1', type: 'RADIO', answer: 'S' },
        { questionId: 'q2', prompt: 'Nimikyltin teksti 2', type: 'TEXT', answer: 'Bea' },
        { questionId: 'q1', prompt: 'Hupparin koko 2', type: 'RADIO', answer: 'M' },
      ]);
    }
  });

  it('includes defaultKey and sectionId on the snapshot', () => {
    const seeded: ItemQuestionLike = {
      id: 'q8',
      prompt: 'Osallistujan nimi',
      type: 'TEXT',
      required: true,
      options: [],
      defaultKey: 'participantName',
      sectionId: 's1',
    };
    const result = validateAndBuildAnswers({ itemA: [seeded] }, { itemA: { q8: 'Aatu' } });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.snapshotsByItem.itemA[0]).toEqual({
        questionId: 'q8',
        prompt: 'Osallistujan nimi',
        type: 'TEXT',
        answer: 'Aatu',
        defaultKey: 'participantName',
        sectionId: 's1',
      });
    }
  });

  it('gates a question on the chosen variant', () => {
    const variantOnly: ItemQuestionLike = {
      id: 'v1',
      prompt: 'Pitkän leirin lisä',
      type: 'TEXT',
      required: true,
      options: [],
      showIf: {
        questionId: '',
        op: 'equals',
        source: 'variant',
        variantName: 'Pitkä leiri',
      },
    };
    const hidden = validateAndBuildAnswers(
      { itemA: [variantOnly] },
      { itemA: {} },
      {},
      { itemA: 'Lyhyt leiri' },
    );
    expect(hidden.ok).toBe(true);
    if (hidden.ok) expect(hidden.snapshotsByItem.itemA).toEqual([]);

    const shown = validateAndBuildAnswers(
      { itemA: [variantOnly] },
      { itemA: { v1: 'x' } },
      {},
      { itemA: 'Pitkä leiri' },
    );
    expect(shown.ok).toBe(true);
    if (shown.ok) expect(shown.snapshotsByItem.itemA).toHaveLength(1);
  });

  it('gates a question on a regex answer', () => {
    const name: ItemQuestionLike = {
      id: 'n',
      prompt: 'Nimi',
      type: 'TEXT',
      required: true,
      options: [],
    };
    const conditional: ItemQuestionLike = {
      id: 'c',
      prompt: 'Lisätietoja',
      type: 'TEXT',
      required: true,
      options: [],
      showIf: { questionId: 'n', op: 'matches', value: '^[A-Z]' },
    };
    const hidden = validateAndBuildAnswers(
      { itemA: [name, conditional] },
      { itemA: { n: 'aatu' } },
    );
    expect(hidden.ok).toBe(true);
    if (hidden.ok) expect(hidden.snapshotsByItem.itemA).toHaveLength(1);

    const shown = validateAndBuildAnswers(
      { itemA: [name, conditional] },
      { itemA: { n: 'Aatu', c: 'x' } },
    );
    expect(shown.ok).toBe(true);
    if (shown.ok) expect(shown.snapshotsByItem.itemA).toHaveLength(2);
  });

  it('hides every question in a section whose sectionShowIf is false', () => {
    const driver: ItemQuestionLike = {
      id: 'd',
      prompt: 'Tarvitsetko kyydin?',
      type: 'RADIO',
      required: true,
      options: ['Kyllä', 'Ei'],
    };
    const sectionShowIf: StoredCondition = { questionId: 'd', op: 'equals', value: 'Kyllä' };
    const requiredInSection: ItemQuestionLike = {
      id: 's1',
      prompt: 'Noutopaikka',
      type: 'TEXT',
      required: true,
      options: [],
      sectionShowIf,
    };
    const hidden = validateAndBuildAnswers(
      { itemA: [driver, requiredInSection] },
      { itemA: { d: 'Ei' } },
    );
    expect(hidden.ok).toBe(true);
    if (hidden.ok) {
      expect(hidden.snapshotsByItem.itemA).toEqual([
        { questionId: 'd', prompt: 'Tarvitsetko kyydin?', type: 'RADIO', answer: 'Ei' },
      ]);
    }

    const shown = validateAndBuildAnswers(
      { itemA: [driver, requiredInSection] },
      { itemA: { d: 'Kyllä', s1: 'Asema' } },
    );
    expect(shown.ok).toBe(true);
    if (shown.ok) expect(shown.snapshotsByItem.itemA).toHaveLength(2);
  });
});

describe('resolveEventQuestions', () => {
  it('prepends the defaults for a legacy event', () => {
    const result = resolveEventQuestions(true, false, [nameQuestion]);
    expect(result).toEqual([
      PARTICIPANT_NAME_QUESTION,
      DIETARY_REQUIREMENTS_QUESTION,
      nameQuestion,
    ]);
    expect(result[0].required).toBe(true);
    expect(result[1].type).toBe('DIETARY');
    expect(result[1].defaultKey).toBe('dietary');
  });

  it('leaves an initialized event untouched', () => {
    expect(resolveEventQuestions(true, true, [nameQuestion])).toEqual([nameQuestion]);
  });

  it('prepends the required name question for products', () => {
    expect(resolveEventQuestions(false, false, [nameQuestion])).toEqual([
      PRODUCT_NAME_QUESTION,
      nameQuestion,
    ]);
    expect(PRODUCT_NAME_QUESTION.required).toBe(true);
  });
});

describe('splitParticipantAnswers', () => {
  it('splits the legacy single name snapshot with a string[] answer', () => {
    expect(
      splitParticipantAnswers(2, [
        {
          questionId: 'osallistujan-nimi',
          prompt: 'Osallistujan nimi',
          type: 'TEXT',
          answer: ['Aatu', 'Bea'],
        },
        { questionId: 'q1', prompt: 'Ikä 1', type: 'NUMBER', answer: '12' },
        { questionId: 'q1', prompt: 'Ikä 2', type: 'NUMBER', answer: '13' },
      ]),
    ).toEqual([
      {
        name: 'Aatu',
        answers: [{ questionId: 'q1', prompt: 'Ikä', type: 'NUMBER', answer: '12' }],
      },
      { name: 'Bea', answers: [{ questionId: 'q1', prompt: 'Ikä', type: 'NUMBER', answer: '13' }] },
    ]);
  });

  it('splits new per-participant name snapshots by defaultKey', () => {
    expect(
      splitParticipantAnswers(2, [
        {
          questionId: 'cuid1',
          prompt: 'Osallistujan nimi 1',
          type: 'TEXT',
          answer: 'Aatu',
          defaultKey: 'participantName',
        },
        {
          questionId: 'cuid1',
          prompt: 'Osallistujan nimi 2',
          type: 'TEXT',
          answer: 'Bea',
          defaultKey: 'participantName',
        },
        { questionId: 'q1', prompt: 'Ikä 1', type: 'NUMBER', answer: '12' },
        { questionId: 'q1', prompt: 'Ikä 2', type: 'NUMBER', answer: '13' },
      ]),
    ).toEqual([
      {
        name: 'Aatu',
        answers: [{ questionId: 'q1', prompt: 'Ikä', type: 'NUMBER', answer: '12' }],
      },
      { name: 'Bea', answers: [{ questionId: 'q1', prompt: 'Ikä', type: 'NUMBER', answer: '13' }] },
    ]);
  });

  it('supports the scalar snapshot format used by older orders', () => {
    expect(
      splitParticipantAnswers(1, [
        {
          questionId: 'osallistujan-nimi',
          prompt: 'Osallistujan nimi',
          type: 'TEXT',
          answer: 'Aatu',
        },
      ]),
    ).toEqual([{ name: 'Aatu', answers: [] }]);
  });

  it('falls back to Osallistuja N when a name is missing', () => {
    expect(splitParticipantAnswers(2, [])).toEqual([
      { name: 'Osallistuja 1', answers: [] },
      { name: 'Osallistuja 2', answers: [] },
    ]);
  });
});

describe('formatAnswer', () => {
  it('formats strings, arrays and dietary answers', () => {
    expect(formatAnswer('Aatu')).toBe('Aatu');
    expect(formatAnswer(['Pipo', 'Kassi'])).toBe('Pipo, Kassi');
    expect(formatAnswer({ chips: ['Kasvis', 'Gluteeniton'], text: '' })).toBe(
      'Kasvis, Gluteeniton',
    );
    expect(formatAnswer({ chips: ['Kasvis'], text: 'Ei pähkinöitä' })).toBe(
      'Kasvis — Ei pähkinöitä',
    );
    expect(formatAnswer({ chips: [], text: 'Vain teksti' })).toBe('Vain teksti');
    expect(formatAnswer({ chips: [], text: '' })).toBe('');
  });
});

describe('parseQuestionDrafts', () => {
  it('parses an admin question draft', () => {
    const result = parseQuestionDrafts(
      JSON.stringify([
        { prompt: 'Koko', type: 'RADIO', required: true, optionsText: 'S\nM\nL' },
        { prompt: 'Merkintä', type: 'TEXT', required: false, optionsText: '' },
      ]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.questions).toEqual([
      { prompt: 'Koko', type: 'RADIO', required: true, options: ['S', 'M', 'L'] },
      { prompt: 'Merkintä', type: 'TEXT', required: false, options: [] },
    ]);
  });

  it('rejects a choice question without options', () => {
    const result = parseQuestionDrafts(
      JSON.stringify([{ prompt: 'Koko', type: 'RADIO', required: true, optionsText: '' }]),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('vaihtoehto');
  });

  it('rejects unknown types and empty prompts', () => {
    expect(
      parseQuestionDrafts(
        JSON.stringify([{ prompt: 'X', type: 'DATE', required: false, optionsText: '' }]),
      ).ok,
    ).toBe(false);
    expect(
      parseQuestionDrafts(
        JSON.stringify([{ prompt: '  ', type: 'TEXT', required: false, optionsText: '' }]),
      ).ok,
    ).toBe(false);
  });

  it('rejects malformed JSON', () => {
    const result = parseQuestionDrafts('{{ definitely not json');
    expect(result.ok).toBe(false);
  });
});
