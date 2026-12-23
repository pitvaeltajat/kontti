import { describe, expect, it } from 'vitest';
import {
  buildInitialQuestionSchema,
  orderQuestionsBySection,
  parseQuestionSchema,
  remapTemplatePayload,
  validateQuestionSchema,
  type ConditionOp,
  type ItemQuestionLike,
  type QuestionSchemaDraft,
} from '@/lib/questions';

const validSchema = {
  sections: [
    { key: 's1', title: 'Perustiedot' },
    { key: 's2', title: 'Lisätiedot', description: 'Tarkennukset' },
  ],
  questions: [
    { key: 'q1', prompt: 'Nimi', type: 'TEXT', required: true, sectionKey: 's1' },
    {
      key: 'q2',
      prompt: 'Kyyti',
      type: 'RADIO',
      required: true,
      sectionKey: 's2',
      options: [{ label: 'Kyllä' }, { label: 'Ei' }],
    },
    {
      key: 'q3',
      prompt: 'Noutopaikka',
      type: 'TEXT',
      required: true,
      sectionKey: 's2',
      showIf: { questionKey: 'q2', op: 'equals', value: 'Kyllä' },
    },
  ],
};

describe('parseQuestionSchema', () => {
  it('parses a valid schema', () => {
    const result = parseQuestionSchema(JSON.stringify(validSchema));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.schema.sections).toHaveLength(2);
    expect(result.schema.questions).toHaveLength(3);
    expect(result.schema.questions[2].showIf).toEqual({
      questionKey: 'q2',
      op: 'equals',
      value: 'Kyllä',
      match: 'any',
    });
  });

  it('parses option price deltas and a NUMBER unit price', () => {
    const result = parseQuestionSchema(
      JSON.stringify({
        sections: [{ key: 's1', title: 'A' }],
        questions: [
          {
            key: 'q1',
            prompt: 'Koko',
            type: 'RADIO',
            required: false,
            sectionKey: 's1',
            options: [
              { label: 'S', priceCents: -200 },
              { label: 'L', priceCents: 500 },
            ],
          },
          {
            key: 'q2',
            prompt: 'Määrä',
            type: 'NUMBER',
            required: false,
            sectionKey: 's1',
            unitPriceCents: 150,
            minSelections: 1,
            maxSelections: 10,
          },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.schema.questions[0].options).toEqual([
      { label: 'S', priceCents: -200 },
      { label: 'L', priceCents: 500 },
    ]);
    expect(result.schema.questions[1].unitPriceCents).toBe(150);
    expect(result.schema.questions[1].minSelections).toBe(1);
    expect(result.schema.questions[1].maxSelections).toBe(10);
  });

  it('rejects a non-integer option price or unit price', () => {
    const badOption = parseQuestionSchema(
      JSON.stringify({
        sections: [{ key: 's1', title: 'A' }],
        questions: [
          {
            key: 'q1',
            prompt: 'Koko',
            type: 'RADIO',
            required: false,
            sectionKey: 's1',
            options: [{ label: 'S', priceCents: 1.5 }],
          },
        ],
      }),
    );
    expect(badOption.ok).toBe(false);
    if (!badOption.ok) expect(badOption.error).toContain('kokonaisluku');

    const badUnit = parseQuestionSchema(
      JSON.stringify({
        sections: [{ key: 's1', title: 'A' }],
        questions: [
          {
            key: 'q1',
            prompt: 'Määrä',
            type: 'NUMBER',
            required: false,
            sectionKey: 's1',
            unitPriceCents: 1.5,
          },
        ],
      }),
    );
    expect(badUnit.ok).toBe(false);
    if (!badUnit.ok) expect(badUnit.error).toContain('kokonaisluku');
  });

  it('rejects a negative NUMBER unit price', () => {
    const result = parseQuestionSchema(
      JSON.stringify({
        sections: [{ key: 's1', title: 'A' }],
        questions: [
          {
            key: 'q1',
            prompt: 'Määrä',
            type: 'NUMBER',
            required: false,
            sectionKey: 's1',
            unitPriceCents: -100,
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('negatiivinen');
  });

  it('rejects NUMBER value bounds where min > max', () => {
    const result = parseQuestionSchema(
      JSON.stringify({
        sections: [{ key: 's1', title: 'A' }],
        questions: [
          {
            key: 'q1',
            prompt: 'Määrä',
            type: 'NUMBER',
            required: false,
            sectionKey: 's1',
            minSelections: 5,
            maxSelections: 1,
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('suurempi');
  });

  it('rejects duplicate question keys', () => {
    const result = parseQuestionSchema(
      JSON.stringify({
        sections: [{ key: 's1', title: 'A' }],
        questions: [
          { key: 'q1', prompt: 'A', type: 'TEXT', required: false, sectionKey: 's1' },
          { key: 'q1', prompt: 'B', type: 'TEXT', required: false, sectionKey: 's1' },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('kahdesti');
  });

  it('rejects duplicate section keys', () => {
    const result = parseQuestionSchema(
      JSON.stringify({
        sections: [
          { key: 's1', title: 'A' },
          { key: 's1', title: 'B' },
        ],
        questions: [],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('kahdesti');
  });

  it('rejects min > max', () => {
    const result = parseQuestionSchema(
      JSON.stringify({
        sections: [{ key: 's1', title: 'A' }],
        questions: [
          {
            key: 'q1',
            prompt: 'Valitse',
            type: 'CHECKBOX',
            required: false,
            sectionKey: 's1',
            options: [{ label: 'A' }, { label: 'B' }],
            minSelections: 2,
            maxSelections: 1,
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('suurempi');
  });

  it('rejects a CHECKBOX min greater than the option count', () => {
    const result = parseQuestionSchema(
      JSON.stringify({
        sections: [{ key: 's1', title: 'A' }],
        questions: [
          {
            key: 'q1',
            prompt: 'Valitse',
            type: 'CHECKBOX',
            required: false,
            sectionKey: 's1',
            options: [{ label: 'A' }, { label: 'B' }],
            minSelections: 3,
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('vaihtoehtojen määrä');
  });

  it('rejects a question without a section', () => {
    const result = parseQuestionSchema(
      JSON.stringify({
        sections: [{ key: 's1', title: 'A' }],
        questions: [{ key: 'q1', prompt: 'A', type: 'TEXT', required: false }],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('osio');
  });

  it('rejects questions when there are no sections', () => {
    const result = parseQuestionSchema(
      JSON.stringify({
        sections: [],
        questions: [{ key: 'q1', prompt: 'A', type: 'TEXT', required: false, sectionKey: 's1' }],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('osio');
  });

  it('rejects a showIf that references a later question (cycle)', () => {
    const result = parseQuestionSchema(
      JSON.stringify({
        sections: [{ key: 's1', title: 'A' }],
        questions: [
          {
            key: 'q1',
            prompt: 'A',
            type: 'TEXT',
            required: false,
            sectionKey: 's1',
            showIf: { questionKey: 'q2', op: 'answered' },
          },
          { key: 'q2', prompt: 'B', type: 'TEXT', required: false, sectionKey: 's1' },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('myöhempään');
  });

  it('rejects a choice question without options', () => {
    const result = parseQuestionSchema(
      JSON.stringify({
        sections: [{ key: 's1', title: 'A' }],
        questions: [
          {
            key: 'q1',
            prompt: 'Koko',
            type: 'RADIO',
            required: true,
            sectionKey: 's1',
            options: [],
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('vaihtoehto');
  });

  it('rejects a question pointing at a missing section', () => {
    const result = parseQuestionSchema(
      JSON.stringify({
        sections: [{ key: 's1', title: 'A' }],
        questions: [
          { key: 'q1', prompt: 'A', type: 'TEXT', required: false, sectionKey: 'missing' },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('osiota');
  });

  it('parses multiple values, match and a variant source', () => {
    const result = parseQuestionSchema(
      JSON.stringify({
        sections: [{ key: 's1', title: 'A' }],
        questions: [
          {
            key: 'q1',
            prompt: 'Lisät',
            type: 'CHECKBOX',
            required: false,
            sectionKey: 's1',
            options: [{ label: 'Pipo' }, { label: 'Kassi' }],
          },
          {
            key: 'q2',
            prompt: 'Lisätietoja',
            type: 'TEXT',
            required: false,
            sectionKey: 's1',
            showIf: {
              questionKey: 'q1',
              op: 'equals',
              values: ['Pipo', 'Kassi'],
              match: 'all',
            },
          },
          {
            key: 'q3',
            prompt: 'Varianttikysymys',
            type: 'TEXT',
            required: false,
            sectionKey: 's1',
            showIf: {
              questionKey: '',
              op: 'equals',
              source: 'variant',
              variantName: 'Pitkä leiri',
            },
          },
        ],
      }),
      [{ name: 'Pitkä leiri' }, { name: 'Lyhyt leiri' }],
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.schema.questions[1].showIf).toEqual({
      questionKey: 'q1',
      op: 'equals',
      values: ['Pipo', 'Kassi'],
      match: 'all',
    });
    expect(result.schema.questions[2].showIf).toEqual({
      questionKey: '',
      op: 'equals',
      match: 'any',
      source: 'variant',
      variantName: 'Pitkä leiri',
    });
  });

  it('parses a section showIf (question and variant source)', () => {
    const result = parseQuestionSchema(
      JSON.stringify({
        sections: [
          { key: 's1', title: 'Perustiedot' },
          {
            key: 's2',
            title: 'Lisätiedot',
            showIf: { questionKey: 'q1', op: 'equals', value: 'Kyllä' },
          },
          {
            key: 's3',
            title: 'Varianttiosio',
            showIf: {
              questionKey: '',
              op: 'equals',
              source: 'variant',
              variantName: 'Pitkä leiri',
            },
          },
        ],
        questions: [
          {
            key: 'q1',
            prompt: 'Kyyti',
            type: 'RADIO',
            required: true,
            sectionKey: 's1',
            options: [{ label: 'Kyllä' }, { label: 'Ei' }],
          },
        ],
      }),
      [{ name: 'Pitkä leiri' }],
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.schema.sections[1].showIf).toEqual({
      questionKey: 'q1',
      op: 'equals',
      value: 'Kyllä',
      match: 'any',
    });
    expect(result.schema.sections[2].showIf).toEqual({
      questionKey: '',
      op: 'equals',
      match: 'any',
      source: 'variant',
      variantName: 'Pitkä leiri',
    });
  });

  it('keeps the legacy single value shape', () => {
    const result = parseQuestionSchema(JSON.stringify(validSchema));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.schema.questions[2].showIf).toMatchObject({
      questionKey: 'q2',
      op: 'equals',
      value: 'Kyllä',
    });
    expect(result.schema.questions[2].showIf?.values).toBeUndefined();
  });

  it('rejects a variant reference not in the provided variants', () => {
    const result = parseQuestionSchema(
      JSON.stringify({
        sections: [{ key: 's1', title: 'A' }],
        questions: [
          {
            key: 'q1',
            prompt: 'A',
            type: 'TEXT',
            required: false,
            sectionKey: 's1',
            showIf: {
              questionKey: '',
              op: 'equals',
              source: 'variant',
              variantName: 'Tuntematon',
            },
          },
        ],
      }),
      [{ name: 'Pitkä leiri' }],
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('variaatioon');
  });

  it('rejects matches on a non-TEXT/NUMBER reference', () => {
    const result = parseQuestionSchema(
      JSON.stringify({
        sections: [{ key: 's1', title: 'A' }],
        questions: [
          {
            key: 'q1',
            prompt: 'Koko',
            type: 'RADIO',
            required: false,
            sectionKey: 's1',
            options: [{ label: 'S' }],
          },
          {
            key: 'q2',
            prompt: 'A',
            type: 'TEXT',
            required: false,
            sectionKey: 's1',
            showIf: { questionKey: 'q1', op: 'matches', value: '^S' },
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('teksti- tai numerokysymyksen');
  });

  it('rejects an invalid regular expression', () => {
    const result = parseQuestionSchema(
      JSON.stringify({
        sections: [{ key: 's1', title: 'A' }],
        questions: [
          { key: 'q1', prompt: 'Nimi', type: 'TEXT', required: false, sectionKey: 's1' },
          {
            key: 'q2',
            prompt: 'A',
            type: 'TEXT',
            required: false,
            sectionKey: 's1',
            showIf: { questionKey: 'q1', op: 'matches', value: '(' },
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('virheellinen');
  });

  it('rejects malformed JSON', () => {
    expect(parseQuestionSchema('not json').ok).toBe(false);
  });
});

describe('buildInitialQuestionSchema', () => {
  it('gives a new event the two editable defaults in Perustiedot', () => {
    const schema = buildInitialQuestionSchema({
      isEvent: true,
      questionsInitialized: false,
      sections: [],
      questions: [],
    });
    expect(schema.sections).toEqual([
      { key: 'default-basics', title: 'Perustiedot', description: '', defaultKey: 'basics' },
    ]);
    expect(schema.questions.map((question) => question.defaultKey)).toEqual([
      'participantName',
      'dietary',
    ]);
    expect(schema.questions[0]).toMatchObject({
      key: 'default-participantName',
      prompt: 'Osallistujan nimi',
      type: 'TEXT',
      required: true,
      sectionKey: 'default-basics',
    });
    expect(schema.questions[1]).toMatchObject({
      key: 'default-dietary',
      prompt: 'Erityisruokavaliot ja allergiat',
      type: 'DIETARY',
      required: false,
      sectionKey: 'default-basics',
    });
  });

  it('keeps an initialized event exactly as-is (removals persist)', () => {
    const schema = buildInitialQuestionSchema({
      isEvent: true,
      questionsInitialized: true,
      sections: [{ id: 's1', title: 'Perustiedot', description: '', sortOrder: 0 }],
      questions: [],
    });
    expect(schema.sections).toHaveLength(1);
    expect(schema.questions).toHaveLength(0);
  });

  it('adds missing defaults to a legacy event without duplicating existing ones', () => {
    const existing: ItemQuestionLike = {
      id: 'q1',
      prompt: 'Osallistujan nimi',
      type: 'TEXT',
      required: true,
      options: [],
      defaultKey: 'participantName',
      sectionId: 's1',
    };
    const schema = buildInitialQuestionSchema({
      isEvent: true,
      questionsInitialized: false,
      sections: [{ id: 's1', title: 'Perustiedot', description: '', sortOrder: 0 }],
      questions: [existing],
    });
    expect(schema.questions.filter((q) => q.defaultKey === 'participantName')).toHaveLength(1);
    expect(schema.questions.filter((q) => q.defaultKey === 'dietary')).toHaveLength(1);
    expect(schema.questions.find((q) => q.defaultKey === 'participantName')?.key).toBe('q-q1');
  });

  it('gives a product no defaults', () => {
    const schema = buildInitialQuestionSchema({
      isEvent: false,
      questionsInitialized: false,
      sections: [],
      questions: [],
    });
    expect(schema.questions).toHaveLength(0);
    expect(schema.sections).toHaveLength(0);
  });

  it('groups unsectioned rows into Muut tiedot', () => {
    const schema = buildInitialQuestionSchema({
      isEvent: false,
      questionsInitialized: true,
      sections: [{ id: 's1', title: 'Koko', description: '', sortOrder: 0 }],
      questions: [
        {
          id: 'q1',
          prompt: 'Koko',
          type: 'RADIO',
          required: true,
          options: ['S'],
          sectionId: 's1',
        },
        { id: 'q2', prompt: 'Merkintä', type: 'TEXT', required: false, options: [], sectionId: null },
      ],
    });
    expect(schema.sections.map((section) => section.title)).toEqual(['Koko', 'Muut tiedot']);
    expect(schema.questions.find((question) => question.key === 'q-q2')?.sectionKey).toBe(
      'sec-other',
    );
  });

  it('uses a single Kysymykset section when there are no sections at all', () => {
    const schema = buildInitialQuestionSchema({
      isEvent: false,
      questionsInitialized: true,
      sections: [],
      questions: [
        { id: 'q1', prompt: 'Merkintä', type: 'TEXT', required: false, options: [], sectionId: null },
      ],
    });
    expect(schema.sections).toEqual([
      { key: 'sec-other', title: 'Kysymykset', description: '', defaultKey: null },
    ]);
    expect(schema.questions[0].sectionKey).toBe('sec-other');
  });

  it('carries option price deltas and a NUMBER unit price into drafts', () => {
    const schema = buildInitialQuestionSchema({
      isEvent: false,
      questionsInitialized: true,
      sections: [{ id: 's1', title: 'Koko', description: '', sortOrder: 0 }],
      questions: [
        {
          id: 'q1',
          prompt: 'Koko',
          type: 'RADIO',
          required: true,
          options: [
            { label: 'S', priceCents: -200 },
            { label: 'L', priceCents: 500 },
          ],
          sectionId: 's1',
        },
        {
          id: 'q2',
          prompt: 'Määrä',
          type: 'NUMBER',
          required: false,
          options: [],
          unitPriceCents: 150,
          minSelections: 1,
          maxSelections: 10,
          sectionId: 's1',
        },
      ],
    });
    const radio = schema.questions.find((question) => question.key === 'q-q1');
    expect(radio?.options).toEqual([
      { label: 'S', priceCents: -200 },
      { label: 'L', priceCents: 500 },
    ]);
    const number = schema.questions.find((question) => question.key === 'q-q2');
    expect(number?.unitPriceCents).toBe(150);
    expect(number?.minSelections).toBe(1);
    expect(number?.maxSelections).toBe(10);
  });

  it('reconstructs multi-value and variant conditions', () => {
    const schema = buildInitialQuestionSchema({
      isEvent: false,
      questionsInitialized: true,
      sections: [{ id: 's1', title: 'Koko', description: '', sortOrder: 0 }],
      questions: [
        {
          id: 'q1',
          prompt: 'Lisät',
          type: 'CHECKBOX',
          required: false,
          options: ['Pipo', 'Kassi'],
          sectionId: 's1',
        },
        {
          id: 'q2',
          prompt: 'Lisätietoja',
          type: 'TEXT',
          required: false,
          options: [],
          sectionId: 's1',
          showIf: {
            questionId: 'q1',
            op: 'equals',
            values: ['Pipo', 'Kassi'],
            match: 'all',
          },
        },
        {
          id: 'q3',
          prompt: 'Varianttikysymys',
          type: 'TEXT',
          required: false,
          options: [],
          sectionId: 's1',
          showIf: {
            questionId: '',
            op: 'equals',
            source: 'variant',
            variantName: 'Pitkä leiri',
          },
        },
      ],
    });
    expect(schema.questions.find((question) => question.key === 'q-q2')?.showIf).toEqual({
      questionKey: 'q-q1',
      op: 'equals',
      values: ['Pipo', 'Kassi'],
      match: 'all',
    });
    expect(schema.questions.find((question) => question.key === 'q-q3')?.showIf).toEqual({
      questionKey: '',
      op: 'equals',
      source: 'variant',
      variantName: 'Pitkä leiri',
    });
  });

  it('reconstructs a section showIf and drops it when the reference is missing', () => {
    const schema = buildInitialQuestionSchema({
      isEvent: false,
      questionsInitialized: true,
      sections: [
        { id: 's1', title: 'A', description: '', sortOrder: 0 },
        {
          id: 's2',
          title: 'B',
          description: '',
          sortOrder: 1,
          showIf: { questionId: 'q1', op: 'equals', value: 'Kyllä' },
        },
        {
          id: 's3',
          title: 'C',
          description: '',
          sortOrder: 2,
          showIf: { questionId: 'missing', op: 'answered' },
        },
        {
          id: 's4',
          title: 'D',
          description: '',
          sortOrder: 3,
          showIf: { questionId: '', op: 'equals', source: 'variant', variantName: 'Pitkä leiri' },
        },
      ],
      questions: [
        {
          id: 'q1',
          prompt: 'Kyyti',
          type: 'RADIO',
          required: true,
          options: ['Kyllä', 'Ei'],
          sectionId: 's1',
        },
      ],
    });
    expect(schema.sections.find((section) => section.key === 'sec-s2')?.showIf).toEqual({
      questionKey: 'q-q1',
      op: 'equals',
      value: 'Kyllä',
    });
    expect(schema.sections.find((section) => section.key === 'sec-s3')?.showIf).toBeUndefined();
    expect(schema.sections.find((section) => section.key === 'sec-s4')?.showIf).toEqual({
      questionKey: '',
      op: 'equals',
      source: 'variant',
      variantName: 'Pitkä leiri',
    });
  });
});

describe('validateQuestionSchema', () => {
  it('accepts a valid schema', () => {
    const parsed = parseQuestionSchema(JSON.stringify(validSchema));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(validateQuestionSchema(parsed.schema)).toEqual({ ok: true });
  });

  it('collects every problem', () => {
    const result = validateQuestionSchema({
      sections: [{ key: 's1', title: '' }],
      questions: [
        { key: 'q1', prompt: '', type: 'TEXT', required: false, options: [] },
        { key: 'q2', prompt: 'Valinta', type: 'RADIO', required: false, options: [] },
      ],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems.length).toBeGreaterThanOrEqual(3);
  });

  it('flags an explicitly empty values list', () => {
    const result = validateQuestionSchema({
      sections: [{ key: 's1', title: 'A' }],
      questions: [
        {
          key: 'q1',
          prompt: 'Lisät',
          type: 'CHECKBOX',
          required: false,
          options: [{ label: 'Pipo' }],
          sectionKey: 's1',
        },
        {
          key: 'q2',
          prompt: 'A',
          type: 'TEXT',
          required: false,
          options: [],
          sectionKey: 's1',
          showIf: { questionKey: 'q1', op: 'equals', values: [] },
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems.some((problem) => problem.includes('vähintään yksi arvo'))).toBe(true);
  });

  it('flags a variant condition with an unknown variant', () => {
    const result = validateQuestionSchema(
      {
        sections: [{ key: 's1', title: 'A' }],
        questions: [
          {
            key: 'q1',
            prompt: 'A',
            type: 'TEXT',
            required: false,
            options: [],
            sectionKey: 's1',
            showIf: {
              questionKey: '',
              op: 'equals',
              source: 'variant',
              variantName: 'Tuntematon',
            },
          },
        ],
      },
      [{ name: 'Pitkä leiri' }],
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems.some((problem) => problem.includes('variaatioon'))).toBe(true);
  });

  it('flags a regex condition on a non-text question and an invalid pattern', () => {
    const nonText = validateQuestionSchema({
      sections: [{ key: 's1', title: 'A' }],
      questions: [
        {
          key: 'q1',
          prompt: 'Koko',
          type: 'RADIO',
          required: false,
          options: [{ label: 'S' }],
          sectionKey: 's1',
        },
        {
          key: 'q2',
          prompt: 'A',
          type: 'TEXT',
          required: false,
          options: [],
          sectionKey: 's1',
          showIf: { questionKey: 'q1', op: 'matches', value: '^S' },
        },
      ],
    });
    expect(nonText.ok).toBe(false);
    if (!nonText.ok) {
      expect(
        nonText.problems.some((problem) => problem.includes('teksti- tai numerokysymyksen')),
      ).toBe(true);
    }

    const invalid = validateQuestionSchema({
      sections: [{ key: 's1', title: 'A' }],
      questions: [
        { key: 'q1', prompt: 'Nimi', type: 'TEXT', required: false, options: [], sectionKey: 's1' },
        {
          key: 'q2',
          prompt: 'A',
          type: 'TEXT',
          required: false,
          options: [],
          sectionKey: 's1',
          showIf: { questionKey: 'q1', op: 'matches', value: '(' },
        },
      ],
    });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.problems.some((problem) => problem.includes('virheellinen'))).toBe(true);
    }
  });

  it('rejects an empty regex pattern', () => {
    const result = validateQuestionSchema({
      sections: [{ key: 's1', title: 'A' }],
      questions: [
        { key: 'q1', prompt: 'Nimi', type: 'TEXT', required: false, options: [], sectionKey: 's1' },
        {
          key: 'q2',
          prompt: 'A',
          type: 'TEXT',
          required: false,
          options: [],
          sectionKey: 's1',
          showIf: { questionKey: 'q1', op: 'matches', value: '' },
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problems.some((problem) => problem.includes('ei voi olla tyhjä'))).toBe(true);
    }
  });

  it('rejects an overlong regex pattern', () => {
    const result = validateQuestionSchema({
      sections: [{ key: 's1', title: 'A' }],
      questions: [
        { key: 'q1', prompt: 'Nimi', type: 'TEXT', required: false, options: [], sectionKey: 's1' },
        {
          key: 'q2',
          prompt: 'A',
          type: 'TEXT',
          required: false,
          options: [],
          sectionKey: 's1',
          showIf: { questionKey: 'q1', op: 'matches', value: 'a'.repeat(201) },
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problems.some((problem) => problem.includes('liian pitkä'))).toBe(true);
    }
  });

  it('rejects an unsafe regex pattern', () => {
    const result = validateQuestionSchema({
      sections: [{ key: 's1', title: 'A' }],
      questions: [
        { key: 'q1', prompt: 'Nimi', type: 'TEXT', required: false, options: [], sectionKey: 's1' },
        {
          key: 'q2',
          prompt: 'A',
          type: 'TEXT',
          required: false,
          options: [],
          sectionKey: 's1',
          showIf: { questionKey: 'q1', op: 'matches', value: '(a+)+' },
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problems.some((problem) => problem.includes('liian raskas'))).toBe(true);
    }
  });

  it('accepts a section condition referencing an earlier section', () => {
    const result = validateQuestionSchema({
      sections: [
        { key: 's1', title: 'A' },
        { key: 's2', title: 'B', showIf: { questionKey: 'q1', op: 'answered' } },
      ],
      questions: [
        { key: 'q1', prompt: 'Nimi', type: 'TEXT', required: false, options: [], sectionKey: 's1' },
      ],
    });
    expect(result).toEqual({ ok: true });
  });

  it('rejects a section condition referencing its own or a later section', () => {
    const sameSection = validateQuestionSchema({
      sections: [{ key: 's1', title: 'A', showIf: { questionKey: 'q1', op: 'answered' } }],
      questions: [
        { key: 'q1', prompt: 'Nimi', type: 'TEXT', required: false, options: [], sectionKey: 's1' },
      ],
    });
    expect(sameSection.ok).toBe(false);
    if (!sameSection.ok) {
      expect(
        sameSection.problems.some((problem) => problem.includes('aiemman osion kysymykseen')),
      ).toBe(true);
    }

    const laterSection = validateQuestionSchema({
      sections: [
        { key: 's1', title: 'A', showIf: { questionKey: 'q1', op: 'answered' } },
        { key: 's2', title: 'B' },
      ],
      questions: [
        { key: 'q1', prompt: 'Nimi', type: 'TEXT', required: false, options: [], sectionKey: 's2' },
      ],
    });
    expect(laterSection.ok).toBe(false);
    if (!laterSection.ok) {
      expect(
        laterSection.problems.some((problem) => problem.includes('aiemman osion kysymykseen')),
      ).toBe(true);
    }
  });

  it('rejects a section condition referencing an unknown question', () => {
    const result = validateQuestionSchema({
      sections: [{ key: 's1', title: 'A', showIf: { questionKey: 'missing', op: 'answered' } }],
      questions: [],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problems.some((problem) => problem.includes('aiemman osion kysymykseen'))).toBe(
        true,
      );
    }
  });

  it('rejects a section condition with an unknown op', () => {
    const result = validateQuestionSchema({
      sections: [
        { key: 's1', title: 'A' },
        { key: 's2', title: 'B', showIf: { questionKey: 'q1', op: 'bogus' as ConditionOp } },
      ],
      questions: [
        { key: 'q1', prompt: 'Nimi', type: 'TEXT', required: false, options: [], sectionKey: 's1' },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problems.some((problem) => problem.includes('Tuntematon ehto'))).toBe(true);
    }
  });

  it('rejects a section condition with an empty values list', () => {
    const result = validateQuestionSchema({
      sections: [
        { key: 's1', title: 'A' },
        { key: 's2', title: 'B', showIf: { questionKey: 'q1', op: 'equals', values: [] } },
      ],
      questions: [
        {
          key: 'q1',
          prompt: 'Lisät',
          type: 'CHECKBOX',
          required: false,
          options: [{ label: 'Pipo' }],
          sectionKey: 's1',
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problems.some((problem) => problem.includes('vähintään yksi arvo'))).toBe(true);
    }
  });

  it('rejects a section regex condition on a non-text reference', () => {
    const result = validateQuestionSchema({
      sections: [
        { key: 's1', title: 'A' },
        { key: 's2', title: 'B', showIf: { questionKey: 'q1', op: 'matches', value: '^S' } },
      ],
      questions: [
        {
          key: 'q1',
          prompt: 'Koko',
          type: 'RADIO',
          required: false,
          options: [{ label: 'S' }],
          sectionKey: 's1',
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(
        result.problems.some((problem) => problem.includes('teksti- tai numerokysymyksen')),
      ).toBe(true);
    }
  });

  it('rejects section regex conditions that are empty, overlong, unsafe or invalid', () => {
    const build = (value: string) => ({
      sections: [
        { key: 's1', title: 'A' },
        { key: 's2', title: 'B', showIf: { questionKey: 'q1', op: 'matches' as const, value } },
      ],
      questions: [
        {
          key: 'q1',
          prompt: 'Nimi',
          type: 'TEXT' as const,
          required: false,
          options: [],
          sectionKey: 's1',
        },
      ],
    });

    const empty = validateQuestionSchema(build(''));
    expect(empty.ok).toBe(false);
    if (!empty.ok) {
      expect(empty.problems.some((problem) => problem.includes('ei voi olla tyhjä'))).toBe(true);
    }

    const overlong = validateQuestionSchema(build('a'.repeat(201)));
    expect(overlong.ok).toBe(false);
    if (!overlong.ok) {
      expect(overlong.problems.some((problem) => problem.includes('liian pitkä'))).toBe(true);
    }

    const unsafe = validateQuestionSchema(build('(a+)+'));
    expect(unsafe.ok).toBe(false);
    if (!unsafe.ok) {
      expect(unsafe.problems.some((problem) => problem.includes('liian raskas'))).toBe(true);
    }

    const invalid = validateQuestionSchema(build('('));
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.problems.some((problem) => problem.includes('virheellinen'))).toBe(true);
    }
  });

  it('rejects a section variant condition with an unknown variant', () => {
    const result = validateQuestionSchema(
      {
        sections: [
          {
            key: 's1',
            title: 'A',
            showIf: {
              questionKey: '',
              op: 'equals',
              source: 'variant',
              variantName: 'Tuntematon',
            },
          },
        ],
        questions: [],
      },
      [{ name: 'Pitkä leiri' }],
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problems.some((problem) => problem.includes('variaatioon'))).toBe(true);
    }
  });
});

describe('orderQuestionsBySection', () => {
  it('orders by section and preserves within-section order', () => {
    const schema: QuestionSchemaDraft = {
      sections: [
        { key: 's2', title: 'B' },
        { key: 's1', title: 'A' },
      ],
      questions: [
        { key: 'q1', prompt: 'A1', type: 'TEXT', required: false, options: [], sectionKey: 's1' },
        { key: 'q2', prompt: 'B1', type: 'TEXT', required: false, options: [], sectionKey: 's2' },
        { key: 'q3', prompt: 'A2', type: 'TEXT', required: false, options: [], sectionKey: 's1' },
        { key: 'q4', prompt: 'B2', type: 'TEXT', required: false, options: [], sectionKey: 's2' },
      ],
    };
    const ordered = orderQuestionsBySection(schema);
    expect(ordered.questions.map((question) => question.key)).toEqual(['q2', 'q4', 'q1', 'q3']);
  });
});

describe('remapTemplatePayload', () => {
  it('clones with fresh keys and remaps showIf references', () => {
    const parsed = parseQuestionSchema(JSON.stringify(validSchema));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    let counter = 0;
    const remapped = remapTemplatePayload(parsed.schema, () => `new-${++counter}`);
    expect(remapped.sections.map((section) => section.key)).toEqual(['new-1', 'new-2']);
    expect(remapped.questions.map((question) => question.key)).toEqual([
      'new-3',
      'new-4',
      'new-5',
    ]);
    expect(remapped.questions[0].sectionKey).toBe('new-1');
    expect(remapped.questions[1].sectionKey).toBe('new-2');
    expect(remapped.questions[2].showIf).toEqual({
      questionKey: 'new-4',
      op: 'equals',
      value: 'Kyllä',
      match: 'any',
    });
    // The original payload is untouched.
    expect(parsed.schema.questions[2].showIf?.questionKey).toBe('q2');
  });

  it('carries option price deltas and unit prices through a remap', () => {
    const schema: QuestionSchemaDraft = {
      sections: [{ key: 's1', title: 'A' }],
      questions: [
        {
          key: 'q1',
          prompt: 'Koko',
          type: 'RADIO',
          required: false,
          options: [{ label: 'S', priceCents: -200 }],
          sectionKey: 's1',
        },
        {
          key: 'q2',
          prompt: 'Määrä',
          type: 'NUMBER',
          required: false,
          options: [],
          unitPriceCents: 150,
          sectionKey: 's1',
        },
      ],
    };
    let counter = 0;
    const remapped = remapTemplatePayload(schema, () => `new-${++counter}`);
    expect(remapped.questions[0].options).toEqual([{ label: 'S', priceCents: -200 }]);
    expect(remapped.questions[1].unitPriceCents).toBe(150);
  });

  it('remaps a section showIf reference and keeps a variant source empty', () => {
    const schema: QuestionSchemaDraft = {
      sections: [
        { key: 's1', title: 'A' },
        { key: 's2', title: 'B', showIf: { questionKey: 'q1', op: 'answered' } },
        {
          key: 's3',
          title: 'C',
          showIf: { questionKey: '', op: 'equals', source: 'variant', variantName: 'Pitkä leiri' },
        },
      ],
      questions: [
        { key: 'q1', prompt: 'Nimi', type: 'TEXT', required: false, options: [], sectionKey: 's1' },
      ],
    };
    let counter = 0;
    const remapped = remapTemplatePayload(schema, () => `new-${++counter}`);
    expect(remapped.sections[1].showIf).toEqual({ questionKey: 'new-4', op: 'answered' });
    expect(remapped.sections[2].showIf).toEqual({
      questionKey: '',
      op: 'equals',
      source: 'variant',
      variantName: 'Pitkä leiri',
    });
    // The original payload is untouched.
    expect(schema.sections[1].showIf?.questionKey).toBe('q1');
  });
});
