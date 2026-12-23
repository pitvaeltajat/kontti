// Item checkout questions. Both halves are pure and unit-tested:
//
//  - validateAndBuildAnswers → buyer answers from the cart against the item's
//    questions, producing the snapshot stored on the order line.
//  - parseQuestionDrafts → the JSON the legacy admin item form sends, into rows
//    that can be written to the database (deprecated; Phase 3 replaces it).
//  - parseQuestionSchema / remapTemplatePayload → the sectioned question schema
//    the Phase 3 admin builder and template library use.

export const QUESTION_TYPES = ['TEXT', 'NUMBER', 'RADIO', 'CHECKBOX', 'DIETARY'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export type QuestionOption = { label: string; description?: string; priceCents?: number };

export type ConditionOp =
  | 'equals'
  | 'notEquals'
  | 'includes'
  | 'notIncludes'
  | 'matches'
  | 'notMatches'
  | 'answered'
  | 'empty';

export const CONDITION_OPS: readonly ConditionOp[] = [
  'equals',
  'notEquals',
  'includes',
  'notIncludes',
  'matches',
  'notMatches',
  'answered',
  'empty',
];

export type ConditionMatch = 'any' | 'all';
export type ConditionSource = 'question' | 'variant';

export type StoredCondition = {
  questionId: string;
  op: ConditionOp;
  value?: string;
  values?: string[];
  match?: ConditionMatch;
  source?: ConditionSource;
  variantName?: string | null;
};

/** The option values a condition compares against, tolerating the legacy
 * single `value` shape. */
export function conditionValues(condition: { value?: string; values?: string[] }): string[] {
  if (Array.isArray(condition.values)) return condition.values;
  return condition.value !== undefined ? [condition.value] : [];
}

/** Operators that compare against one or more option values. */
export const OPTION_VALUE_OPS: readonly ConditionOp[] = [
  'equals',
  'notEquals',
  'includes',
  'notIncludes',
];

/** Operators that compare a string answer against a regular expression. */
export const REGEX_OPS: readonly ConditionOp[] = ['matches', 'notMatches'];

/** Every operator that shows a value/pattern input. */
export const VALUE_OPS: readonly ConditionOp[] = [...OPTION_VALUE_OPS, ...REGEX_OPS];

const MAX_REGEX_INPUT = 1000;

/** Test a pattern without ever throwing. An empty or overlong pattern never
 * matches, so a malformed condition hides its question instead of crashing.
 * The input cap is a best-effort ReDoS mitigation: JS has no regex timeout, so
 * a pathological pattern can still be slow on a short input. */
export function safeRegexTest(pattern: string, value: string): boolean {
  if (!pattern || pattern.length > 200) return false;
  if (value.length > MAX_REGEX_INPUT) return false;
  try {
    return new RegExp(pattern).test(value);
  } catch {
    return false;
  }
}

/** Best-effort ReDoS heuristic: catches nested quantifiers such as `(a+)+`,
 * the classic catastrophic-backtracking shape. Quantified alternations are not
 * detected. JS has no regex timeout, so this only catches obvious cases. */
function isUnsafeRegexPattern(pattern: string): boolean {
  return /\([^)]*[+*][^)]*\)[+*{]/.test(pattern);
}

/** The parts of an ItemQuestion the validation needs. */
export type ItemQuestionLike = {
  id: string;
  prompt: string;
  type: string;
  required: boolean;
  options?: unknown;
  helpText?: string | null;
  minSelections?: number | null;
  maxSelections?: number | null;
  unitPriceCents?: number | null;
  showIf?: StoredCondition | null;
  /** The condition of the section this question belongs to, if any. A question
   * is visible only when both its section and its own `showIf` hold. */
  sectionShowIf?: StoredCondition | null;
  sectionId?: string | null;
  defaultKey?: string | null;
};

export type QuestionSectionLike = {
  id: string;
  title: string;
  description?: string | null;
  sortOrder: number;
};

export type DietaryAnswer = { chips: string[]; text: string };
export type AnswerValue = string | string[] | DietaryAnswer;
/** Browser input can be a scalar for the original one-answer format, or an
 * array with one answer per unit in the cart. CHECKBOX uses string[] per unit
 * and DIETARY a { chips, text } object per unit. */
export type AnswerInput =
  | string
  | string[]
  | DietaryAnswer
  | Array<string | string[] | DietaryAnswer>;
export type AnswersByItem = Record<string, Record<string, AnswerInput>>;

export type AnswerSnapshot = {
  questionId: string;
  prompt: string;
  type: string;
  answer: AnswerValue;
  defaultKey?: string | null;
  sectionId?: string | null;
  /** Price delta this answer contributes, filled in by lib/question-pricing. */
  priceCents?: number;
};

export type ParticipantAnswerRow = {
  name: string;
  answers: AnswerSnapshot[];
};

/**
 * Every legacy event (isEvent without seeded questions) asks for the
 * participant's name at checkout, always required and always first - injected
 * server-side (not a DB row) so it can't be deleted and needs no backfill. The
 * reserved id never collides with a cuid.
 */
export const PARTICIPANT_NAME_QUESTION: ItemQuestionLike = {
  id: 'osallistujan-nimi',
  prompt: 'Osallistujan nimi',
  type: 'TEXT',
  required: true,
  options: [],
  defaultKey: 'participantName',
};

/** Every legacy event also asks for dietary restrictions and allergies. */
export const DIETARY_REQUIREMENTS_QUESTION: ItemQuestionLike = {
  id: 'erityisruokavaliot-ja-allergiat',
  prompt: 'Erityisruokavaliot ja allergiat',
  type: 'DIETARY',
  required: false,
  options: [],
  defaultKey: 'dietary',
};

/**
 * Every product (not an event) asks for a name, required and first - injected
 * server-side like the legacy participant name, so it can't be removed and
 * needs no backfill. Answered per unit, like the product's other questions.
 */
export const PRODUCT_NAME_QUESTION: ItemQuestionLike = {
  id: 'tilaajan-nimi',
  prompt: 'Nimi',
  type: 'TEXT',
  required: true,
  options: [],
  helpText: 'Kenelle tuote on? Nimellä tunnistetaan tilaus noudettaessa.',
};

/** Chips shown beside a DIETARY question's free-text field. */
export const DIETARY_CHIP_OPTIONS = [
  'Ei erityisruokavaliota',
  'Kasvis',
  'Vegaaninen',
  'Gluteeniton',
  'Laktoositon',
  'Pähkinätön',
  'Muu',
] as const;

/**
 * Prepends the mandatory participant-name and dietary questions for a legacy
 * event whose questions were never seeded, and the mandatory name question for
 * every product. An event whose questions have been initialized (seeded or
 * deliberately emptied by an admin) is returned as-is.
 */
export function resolveEventQuestions(
  isEvent: boolean,
  questionsInitialized: boolean,
  rows: ItemQuestionLike[],
): ItemQuestionLike[] {
  if (isEvent && !questionsInitialized) {
    return [PARTICIPANT_NAME_QUESTION, DIETARY_REQUIREMENTS_QUESTION, ...rows];
  }
  if (!isEvent) return [PRODUCT_NAME_QUESTION, ...rows];
  return rows;
}

/** Accepts legacy `string[]` and `{ label, description?, priceCents? }[]`,
 * trims labels, drops empties and de-dupes labels. `priceCents` is a signed
 * delta (default 0); a non-numeric value falls back to 0, while a non-integer
 * number is preserved so schema validation can reject it. */
export function normalizeOptions(raw: unknown): QuestionOption[] {
  if (!Array.isArray(raw)) return [];
  const options: QuestionOption[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    let label = '';
    let description: string | undefined;
    let priceCents = 0;
    if (typeof entry === 'string') {
      label = entry.trim();
    } else if (entry && typeof entry === 'object') {
      const candidate = entry as {
        label?: unknown;
        description?: unknown;
        desc?: unknown;
        priceCents?: unknown;
      };
      label = typeof candidate.label === 'string' ? candidate.label.trim() : '';
      const rawDescription =
        typeof candidate.description === 'string'
          ? candidate.description
          : typeof candidate.desc === 'string'
            ? candidate.desc
            : undefined;
      if (rawDescription !== undefined) {
        const trimmed = rawDescription.trim();
        if (trimmed) description = trimmed;
      }
      if (typeof candidate.priceCents === 'number' && Number.isFinite(candidate.priceCents)) {
        priceCents = candidate.priceCents;
      }
    }
    if (!label || seen.has(label)) continue;
    seen.add(label);
    const option: QuestionOption = { label, priceCents };
    if (description) option.description = description;
    options.push(option);
  }
  return options;
}

/** The parts of a question the price check needs; both ItemQuestionLike and
 * DraftQuestion satisfy it. */
type PriceableQuestion = {
  type: string;
  options?: unknown;
  unitPriceCents?: number | null;
};

/** True when a question can add a non-zero price: a RADIO/CHECKBOX option with a
 * non-zero delta, or a NUMBER question with a non-zero unit price. */
export function questionCanAddPrice(question: PriceableQuestion): boolean {
  if (question.type === 'NUMBER') return (question.unitPriceCents ?? 0) !== 0;
  if (question.type === 'RADIO' || question.type === 'CHECKBOX') {
    return normalizeOptions(question.options).some((option) => (option.priceCents ?? 0) !== 0);
  }
  return false;
}

/** True when any of the questions can add a non-zero price. */
export function questionsCanAddPrice(questions: PriceableQuestion[]): boolean {
  return questions.some(questionCanAddPrice);
}

/** Strip every price from a question schema. A free event can never charge a
 * question surcharge, so its questions must not carry one. */
export function clearQuestionPrices(schema: QuestionSchemaDraft): QuestionSchemaDraft {
  return {
    ...schema,
    questions: schema.questions.map((question) => ({
      ...question,
      unitPriceCents: null,
      options: question.options.map((option) => ({ ...option, priceCents: 0 })),
    })),
  };
}

/** Coerce a Prisma JSON value into a StoredCondition, or null when malformed. */
export function toStoredCondition(value: unknown): StoredCondition | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const candidate = value as {
    questionId?: unknown;
    op?: unknown;
    value?: unknown;
    values?: unknown;
    match?: unknown;
    source?: unknown;
    variantName?: unknown;
  };
  if (typeof candidate.op !== 'string') return null;
  if (!CONDITION_OPS.includes(candidate.op as ConditionOp)) return null;
  const source: ConditionSource = candidate.source === 'variant' ? 'variant' : 'question';
  if (source === 'question' && typeof candidate.questionId !== 'string') return null;
  const condition: StoredCondition = {
    questionId: typeof candidate.questionId === 'string' ? candidate.questionId : '',
    op: candidate.op as ConditionOp,
  };
  if (typeof candidate.value === 'string') condition.value = candidate.value;
  if (Array.isArray(candidate.values)) {
    condition.values = candidate.values.filter(
      (entry): entry is string => typeof entry === 'string',
    );
  }
  if (candidate.match === 'all' || candidate.match === 'any') condition.match = candidate.match;
  if (source === 'variant') {
    condition.source = 'variant';
    condition.variantName =
      typeof candidate.variantName === 'string' ? candidate.variantName : null;
  }
  return condition;
}

function isNonEmptyAnswer(answer: AnswerValue | undefined): boolean {
  if (answer === undefined || answer === null) return false;
  if (typeof answer === 'string') return answer.trim() !== '';
  if (Array.isArray(answer)) return answer.length > 0;
  return answer.chips.length > 0 || answer.text.trim() !== '';
}

/** The empty value for a question type, shared by the cart's controlled inputs. */
export function emptyAnswerFor(question: { type: string }): AnswerValue {
  if (question.type === 'CHECKBOX') return [];
  if (question.type === 'DIETARY') return { chips: [], text: '' };
  return '';
}

function answerMatchesValue(answer: AnswerValue | undefined, value: string): boolean {
  if (answer === undefined || answer === null) return value === '';
  if (typeof answer === 'string') return answer === value;
  if (Array.isArray(answer)) return answer.includes(value);
  return answer.chips.includes(value);
}

function answerIncludesValue(answer: AnswerValue | undefined, value: string): boolean {
  if (Array.isArray(answer)) return answer.includes(value);
  if (answer && typeof answer === 'object') return answer.chips.includes(value);
  return false;
}

/**
 * Evaluates a question's or section's `showIf` against one participant's prior
 * answers and the chosen variant. `equals`/`notEquals` compare a scalar or array
 * membership consistently; `includes`/`notIncludes` operate on string[] or
 * dietary chips; `matches`/`notMatches` test a string answer against a regular
 * expression; `answered`/`empty` share one non-empty check. A condition with
 * several values combines them with `match` (`any` by default, `all` when
 * chosen). A variant source ignores the answer map and compares the chosen
 * variant name. A missing condition is always visible. Note that
 * `notEquals`/`notIncludes` with `match: 'all'` is the logical negation of "all
 * values present", i.e. "not all of the values are present".
 */
export function evaluateCondition(
  condition: StoredCondition | null | undefined,
  answersForParticipant: Record<string, AnswerValue>,
  chosenVariantName?: string | null,
): boolean {
  if (!condition) return true;

  if (condition.source === 'variant') {
    const matches = (chosenVariantName ?? null) === (condition.variantName ?? null);
    if (condition.op === 'equals') return matches;
    if (condition.op === 'notEquals') return !matches;
    return true;
  }

  const answer = answersForParticipant[condition.questionId];
  const values = conditionValues(condition);

  const combine = (predicate: (value: string) => boolean): boolean => {
    if (condition.match === 'all') {
      return values.length > 0 && values.every(predicate);
    }
    return values.some(predicate);
  };

  switch (condition.op) {
    case 'answered':
      return isNonEmptyAnswer(answer);
    case 'empty':
      return !isNonEmptyAnswer(answer);
    case 'equals':
      return combine((value) => answerMatchesValue(answer, value));
    case 'notEquals':
      return !combine((value) => answerMatchesValue(answer, value));
    case 'includes':
      return combine((value) => answerIncludesValue(answer, value));
    case 'notIncludes':
      return !combine((value) => answerIncludesValue(answer, value));
    case 'matches':
      return typeof answer === 'string' ? safeRegexTest(values[0] ?? '', answer) : false;
    case 'notMatches':
      return typeof answer === 'string' ? !safeRegexTest(values[0] ?? '', answer) : true;
    default:
      return true;
  }
}

/** Shared display formatter for a stored answer. */
export function formatAnswer(answer: AnswerValue): string {
  if (typeof answer === 'string') return answer;
  if (Array.isArray(answer)) return answer.join(', ');
  const chips = answer.chips.join(', ');
  const text = answer.text.trim();
  if (chips && text) return `${chips} — ${text}`;
  return chips || text;
}

/** Split an event line's snapshot into one row per purchased participant. */
export function splitParticipantAnswers(
  quantity: number,
  snapshots: AnswerSnapshot[],
): ParticipantAnswerRow[] {
  const count = Math.max(1, quantity);
  const isNameSnapshot = (snapshot: AnswerSnapshot) =>
    snapshot.defaultKey === 'participantName' ||
    snapshot.questionId === PARTICIPANT_NAME_QUESTION.id;
  const nameSnapshots = snapshots.filter(isNameSnapshot);
  const otherSnapshots = snapshots.filter((snapshot) => !isNameSnapshot(snapshot));

  const names: string[] = [];
  const legacyNames = nameSnapshots.find((snapshot) => Array.isArray(snapshot.answer));
  if (legacyNames && Array.isArray(legacyNames.answer)) {
    for (let index = 0; index < count; index++) {
      const value = legacyNames.answer[index];
      names[index] = typeof value === 'string' ? value : '';
    }
  } else {
    for (const snapshot of nameSnapshots) {
      const suffix = snapshot.prompt.match(/ (\d+)$/);
      const index = suffix ? Number(suffix[1]) - 1 : 0;
      if (index < 0 || index >= count) continue;
      names[index] = typeof snapshot.answer === 'string' ? snapshot.answer : '';
    }
  }

  return Array.from({ length: count }, (_, participantIndex) => {
    const suffix = ` ${participantIndex + 1}`;
    const answers = otherSnapshots.flatMap((snapshot) => {
      if (count === 1) return [snapshot];
      if (snapshot.prompt.endsWith(suffix)) {
        return [{ ...snapshot, prompt: snapshot.prompt.slice(0, -suffix.length) }];
      }
      return snapshot.prompt.match(/ \d+$/) ? [] : participantIndex === 0 ? [snapshot] : [];
    });

    return {
      name: names[participantIndex] || `Osallistuja ${participantIndex + 1}`,
      answers,
    };
  });
}

export type BuildSnapshotsResult =
  | { ok: true; snapshotsByItem: Record<string, AnswerSnapshot[]> }
  | { ok: false; error: string };

function isChoiceType(type: string): type is 'RADIO' | 'CHECKBOX' {
  return type === 'RADIO' || type === 'CHECKBOX';
}

function rawForParticipant(
  raw: AnswerInput | undefined,
  participantIndex: number,
  quantity: number,
  type: string,
): unknown {
  if (raw === undefined) return undefined;
  if (quantity === 1) {
    if (!Array.isArray(raw)) return raw;
    // The cart always sends one answer slot per unit, so a single unit arrives
    // as a one-element array (CHECKBOX as an array of option arrays, DIETARY as
    // an array of objects). Unwrap it instead of handing the array to the
    // scalar validation.
    if (raw.some(Array.isArray)) return raw[0];
    if (type === 'CHECKBOX') return raw;
    if (type === 'DIETARY') return raw[0];
    return typeof raw[0] === 'string' ? raw[0] : '';
  }
  if (!Array.isArray(raw)) return undefined;
  return raw[participantIndex];
}

function normalizeDietaryAnswer(raw: unknown): DietaryAnswer {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { chips: [], text: '' };
  }
  const candidate = raw as { chips?: unknown; text?: unknown };
  const chips = Array.isArray(candidate.chips)
    ? candidate.chips
        .filter((chip): chip is string => typeof chip === 'string')
        .map((chip) => chip.trim())
        .filter(Boolean)
    : [];
  const text = typeof candidate.text === 'string' ? candidate.text.trim().slice(0, 500) : '';
  return { chips: [...new Set(chips)], text };
}

function buildSnapshot(
  question: ItemQuestionLike,
  answer: AnswerValue,
  participantLabel: string,
): AnswerSnapshot {
  const snapshot: AnswerSnapshot = {
    questionId: question.id,
    prompt: `${question.prompt}${participantLabel}`,
    type: question.type,
    answer,
  };
  if (question.defaultKey) snapshot.defaultKey = question.defaultKey;
  if (question.sectionId) snapshot.sectionId = question.sectionId;
  return snapshot;
}

/**
 * Validates the buyer's answers for a set of items and builds the per-item
 * answer snapshots. Questions are walked in order per participant; a question
 * hidden by its section's or its own `showIf` is skipped entirely (no
 * validation, no snapshot). `required` applies to every type, CHECKBOX
 * additionally honours min/max selections, and optional empty answers are
 * dropped from the snapshot.
 */
export function validateAndBuildAnswers(
  questionsByItem: Record<string, ItemQuestionLike[]>,
  providedAnswers: AnswersByItem | undefined,
  quantityByItem: Record<string, number> = {},
  variantNameByItem: Record<string, string | null> = {},
): BuildSnapshotsResult {
  const snapshotsByItem: Record<string, AnswerSnapshot[]> = {};
  const answers = providedAnswers ?? {};

  for (const [itemId, questions] of Object.entries(questionsByItem)) {
    const itemAnswers = answers[itemId] ?? {};
    const snapshots: AnswerSnapshot[] = [];
    const quantity = Math.max(1, quantityByItem[itemId] ?? 1);
    const chosenVariantName = variantNameByItem[itemId] ?? null;

    for (let participantIndex = 0; participantIndex < quantity; participantIndex++) {
      const participantLabel = quantity > 1 ? ` ${participantIndex + 1}` : '';
      const answerMap: Record<string, AnswerValue> = {};

      for (const question of questions) {
        if (
          !evaluateCondition(question.sectionShowIf, answerMap, chosenVariantName) ||
          !evaluateCondition(question.showIf, answerMap, chosenVariantName)
        )
          continue;

        const raw = rawForParticipant(
          itemAnswers[question.id],
          participantIndex,
          quantity,
          question.type,
        );
        const optionLabels = normalizeOptions(question.options).map((option) => option.label);

        if (question.type === 'RADIO') {
          const value = typeof raw === 'string' ? raw.trim() : '';
          if (value === '') {
            if (question.required) {
              return {
                ok: false,
                error: `Valitse vastaus kysymykseen "${question.prompt}"${participantLabel}.`,
              };
            }
            answerMap[question.id] = '';
            continue;
          }
          if (!optionLabels.includes(value)) {
            return {
              ok: false,
              error: `"${value}" ei ole kelvollinen vastaus kysymykseen "${question.prompt}"${participantLabel}.`,
            };
          }
          answerMap[question.id] = value;
          snapshots.push(buildSnapshot(question, value, participantLabel));
          continue;
        }

        if (question.type === 'CHECKBOX') {
          const values = Array.isArray(raw)
            ? raw
                .filter((entry): entry is string => typeof entry === 'string')
                .map((entry) => entry.trim())
                .filter(Boolean)
            : typeof raw === 'string' && raw.trim() !== ''
              ? [raw.trim()]
              : [];
          const min = question.minSelections ?? 0;
          const max = question.maxSelections ?? null;
          if (values.length === 0) {
            if (min > 0) {
              return {
                ok: false,
                error: `Valitse vähintään ${min} vaihtoehtoa kysymykseen "${question.prompt}"${participantLabel}.`,
              };
            }
            if (question.required) {
              return {
                ok: false,
                error: `Valitse vastaus kysymykseen "${question.prompt}"${participantLabel}.`,
              };
            }
            answerMap[question.id] = [];
            continue;
          }
          if (min > 0 && values.length < min) {
            return {
              ok: false,
              error: `Valitse vähintään ${min} vaihtoehtoa kysymykseen "${question.prompt}"${participantLabel}.`,
            };
          }
          if (max !== null && values.length > max) {
            return {
              ok: false,
              error: `Valitse enintään ${max} vaihtoehtoa kysymykseen "${question.prompt}"${participantLabel}.`,
            };
          }
          for (const value of values) {
            if (!optionLabels.includes(value)) {
              return {
                ok: false,
                error: `"${value}" ei ole kelvollinen vastaus kysymykseen "${question.prompt}"${participantLabel}.`,
              };
            }
          }
          answerMap[question.id] = values;
          snapshots.push(buildSnapshot(question, values, participantLabel));
          continue;
        }

        if (question.type === 'DIETARY') {
          const dietary = normalizeDietaryAnswer(raw);
          const empty = dietary.chips.length === 0 && dietary.text === '';
          if (empty) {
            if (question.required) {
              return {
                ok: false,
                error: `Vastaa kysymykseen "${question.prompt}"${participantLabel}.`,
              };
            }
            answerMap[question.id] = dietary;
            continue;
          }
          answerMap[question.id] = dietary;
          snapshots.push(buildSnapshot(question, dietary, participantLabel));
          continue;
        }

        const value = typeof raw === 'string' ? raw.trim() : '';
        if (value === '') {
          if (question.required) {
            return {
              ok: false,
              error: `Vastaa kysymykseen "${question.prompt}"${participantLabel}.`,
            };
          }
          answerMap[question.id] = '';
          continue;
        }
        if (question.type === 'NUMBER') {
          const number = Number(value.replace(',', '.'));
          if (!Number.isFinite(number)) {
            return {
              ok: false,
              error: `Anna kysymykseen "${question.prompt}"${participantLabel} numero.`,
            };
          }
          if (number < 0) {
            return {
              ok: false,
              error: `Kysymyksen "${question.prompt}"${participantLabel} arvo ei voi olla negatiivinen.`,
            };
          }
          const min = question.minSelections ?? null;
          const max = question.maxSelections ?? null;
          if (min !== null && number < min) {
            return {
              ok: false,
              error: `Kysymyksen "${question.prompt}"${participantLabel} arvon on oltava vähintään ${min}.`,
            };
          }
          if (max !== null && number > max) {
            return {
              ok: false,
              error: `Kysymyksen "${question.prompt}"${participantLabel} arvon on oltava enintään ${max}.`,
            };
          }
        }
        answerMap[question.id] = value;
        snapshots.push(buildSnapshot(question, value, participantLabel));
      }
    }

    snapshotsByItem[itemId] = snapshots;
  }

  return { ok: true, snapshotsByItem };
}

/** Coerce one participant's raw answer into the canonical AnswerValue shape. */
function answerValueForParticipant(raw: unknown, type: string): AnswerValue {
  if (type === 'CHECKBOX') {
    if (Array.isArray(raw)) {
      return raw
        .filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => entry.trim())
        .filter(Boolean);
    }
    return typeof raw === 'string' && raw.trim() !== '' ? [raw.trim()] : [];
  }
  if (type === 'DIETARY') return normalizeDietaryAnswer(raw);
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * True when a visible price-affecting question has no answer yet for any
 * purchased participant. Questions are walked in order per participant,
 * mirroring `validateAndBuildAnswers` and the cart's visibility logic, so a
 * question hidden by its section's or its own `showIf` never forces the price to
 * be unknown. An answered zero counts as known.
 */
export function hasUnansweredPriceQuestion(
  questions: ItemQuestionLike[],
  answersForItem: Record<string, AnswerInput> | undefined,
  quantity: number,
  variantName?: string | null,
): boolean {
  const count = Math.max(1, quantity);
  const answers = answersForItem ?? {};
  for (let participantIndex = 0; participantIndex < count; participantIndex++) {
    const answerMap: Record<string, AnswerValue> = {};
    for (const question of questions) {
      if (
        !evaluateCondition(question.sectionShowIf, answerMap, variantName) ||
        !evaluateCondition(question.showIf, answerMap, variantName)
      )
        continue;
      const raw = rawForParticipant(answers[question.id], participantIndex, count, question.type);
      const answer = answerValueForParticipant(raw, question.type);
      answerMap[question.id] = answer;
      if (questionCanAddPrice(question) && !isNonEmptyAnswer(answer)) return true;
    }
  }
  return false;
}

export type ParsedQuestion = {
  prompt: string;
  type: QuestionType;
  required: boolean;
  options: string[];
};

export type ParseDraftsResult =
  { ok: true; questions: ParsedQuestion[] } | { ok: false; error: string };

/**
 * Parses the `questions` JSON field the legacy admin item form posts:
 * [{ prompt, type, required, optionsText }]. optionsText is one option per
 * line and only used by RADIO/CHECKBOX.
 *
 * @deprecated Phase 3 replaces this with parseQuestionSchema.
 */
export function parseQuestionDrafts(rawJson: string): ParseDraftsResult {
  let raw: unknown;
  try {
    raw = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Kysymysten tiedot ovat virheelliset.' };
  }
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'Kysymysten tiedot ovat virheelliset.' };
  }

  const questions: ParsedQuestion[] = [];
  for (const row of raw) {
    const candidate = row as {
      prompt?: unknown;
      type?: unknown;
      required?: unknown;
      optionsText?: unknown;
    };
    const prompt =
      typeof candidate.prompt === 'string' ? candidate.prompt.trim().slice(0, 200) : '';
    if (!prompt) return { ok: false, error: 'Kysymyksellä on oltava kysymysteksti.' };

    const type = typeof candidate.type === 'string' ? candidate.type : '';
    if (!QUESTION_TYPES.includes(type as QuestionType)) {
      return { ok: false, error: `Tuntematon kysymystyyppi "${type}".` };
    }

    const required = candidate.required === true;
    let options: string[] = [];
    if (isChoiceType(type)) {
      options = (typeof candidate.optionsText === 'string' ? candidate.optionsText : '')
        .split(/\r?\n/)
        .map((o) => o.trim())
        .filter(Boolean);
      if (options.length === 0) {
        return {
          ok: false,
          error: `Valintakysymykselle "${prompt}" tarvitaan vähintään yksi vaihtoehto.`,
        };
      }
    }

    questions.push({ prompt, type: type as QuestionType, required, options });
  }
  return { ok: true, questions };
}

export type DraftOption = { label: string; description?: string; priceCents?: number };
export type DraftCondition = {
  questionKey: string;
  op: ConditionOp;
  value?: string;
  values?: string[];
  match?: ConditionMatch;
  source?: ConditionSource;
  variantName?: string | null;
};
export type DraftQuestion = {
  key: string;
  prompt: string;
  type: QuestionType;
  required: boolean;
  helpText?: string;
  options: DraftOption[];
  minSelections?: number | null;
  maxSelections?: number | null;
  unitPriceCents?: number | null;
  showIf?: DraftCondition | null;
  sectionKey?: string | null;
  defaultKey?: string | null;
};
export type DraftSection = {
  key: string;
  title: string;
  description?: string;
  defaultKey?: string | null;
  showIf?: DraftCondition | null;
};
export type QuestionSchemaDraft = {
  sections: DraftSection[];
  questions: DraftQuestion[];
};
export type TemplatePayload = QuestionSchemaDraft;

export type ParseSchemaResult =
  | { ok: true; schema: QuestionSchemaDraft }
  | { ok: false; error: string };

export type SchemaValidationResult = { ok: true } | { ok: false; problems: string[] };

type ConditionValidationContext = {
  /** Prefix for the error messages, e.g. `Kysymyksen "Nimi"`. */
  label: string;
  /** Message pushed when the referenced question is unknown or not earlier. */
  referenceError: string;
  earlierKeys: Set<string>;
  earlierByKey: Map<string, DraftQuestion>;
  variants?: { name: string | null }[];
};

/** Shared `showIf` validation for questions and sections. */
function validateCondition(
  condition: DraftCondition,
  context: ConditionValidationContext,
  problems: string[],
): void {
  const { label, referenceError, earlierKeys, earlierByKey, variants } = context;
  if (!CONDITION_OPS.includes(condition.op)) {
    problems.push(`Tuntematon ehto "${condition.op}".`);
    return;
  }
  if (condition.source === 'variant') {
    if (condition.op !== 'equals' && condition.op !== 'notEquals') {
      problems.push(`${label} variaatioehdolle sallitaan vain "on valittu" tai "ei ole valittu".`);
    } else if (variants !== undefined && variants.length > 0) {
      const variantName = condition.variantName ?? null;
      const known = variants.some((variant) => (variant.name ?? null) === variantName);
      if (!known) {
        problems.push(`${label} ehto viittaa tuntemattomaan variaatioon.`);
      }
    }
    return;
  }
  if (!condition.questionKey || !earlierKeys.has(condition.questionKey)) {
    problems.push(referenceError);
    return;
  }
  if (Array.isArray(condition.values) && condition.values.length === 0) {
    problems.push(`${label} ehdolle on valittava vähintään yksi arvo.`);
  }
  if (REGEX_OPS.includes(condition.op)) {
    const ref = earlierByKey.get(condition.questionKey);
    if (!ref || (ref.type !== 'TEXT' && ref.type !== 'NUMBER')) {
      problems.push(`${label} säännöllinen lauseke vaatii teksti- tai numerokysymyksen.`);
    } else {
      const pattern = condition.value ?? '';
      if (pattern === '') {
        problems.push(`${label} säännöllinen lauseke ei voi olla tyhjä.`);
      } else if (pattern.length > 200) {
        problems.push(`${label} säännöllinen lauseke on liian pitkä.`);
      } else if (isUnsafeRegexPattern(pattern)) {
        problems.push(`${label} säännöllinen lauseke on liian raskas.`);
      } else {
        try {
          new RegExp(pattern);
        } catch {
          problems.push(`${label} säännöllinen lauseke on virheellinen.`);
        }
      }
    }
  }
}

/**
 * Validates a sectioned question schema in isolation: unique keys, non-empty
 * titles/prompts, choice questions with options, sane min/max bounds, section
 * references that exist, and `showIf` references to an earlier question (which
 * also rejects cycles). A section `showIf` may reference only a question in an
 * earlier section. Returns every problem so the admin builder can show a
 * summary; `parseQuestionSchema` surfaces the first one as its error.
 */
export function validateQuestionSchema(
  schema: QuestionSchemaDraft,
  variants?: { name: string | null }[],
): SchemaValidationResult {
  const problems: string[] = [];

  const sectionKeys = new Set<string>();
  for (const section of schema.sections) {
    const key = section.key.trim();
    if (!key) {
      problems.push('Osiolta puuttuu tunniste.');
      continue;
    }
    if (sectionKeys.has(key)) {
      problems.push(`Osion tunniste "${key}" on käytössä kahdesti.`);
      continue;
    }
    sectionKeys.add(key);
    if (!section.title.trim()) problems.push('Osiolla on oltava otsikko.');
  }

  if (schema.questions.length > 0 && schema.sections.length === 0) {
    problems.push('Kysymyksille tarvitaan vähintään yksi osio.');
  }

  const questionKeys = new Set<string>();
  const earlierKeys = new Set<string>();
  const earlierByKey = new Map<string, DraftQuestion>();
  for (const question of schema.questions) {
    const key = question.key.trim();
    if (!key) {
      problems.push('Kysymykseltä puuttuu tunniste.');
      continue;
    }
    if (questionKeys.has(key)) {
      problems.push(`Kysymyksen tunniste "${key}" on käytössä kahdesti.`);
      continue;
    }
    questionKeys.add(key);

    const prompt = question.prompt.trim();
    if (!prompt) {
      problems.push('Kysymyksellä on oltava kysymysteksti.');
      continue;
    }
    if (!QUESTION_TYPES.includes(question.type)) {
      problems.push(`Tuntematon kysymystyyppi "${question.type}".`);
      continue;
    }
    const options = normalizeOptions(question.options);
    if ((question.type === 'RADIO' || question.type === 'CHECKBOX') && options.length === 0) {
      problems.push(`Valintakysymykselle "${prompt}" tarvitaan vähintään yksi vaihtoehto.`);
    }
    const min = question.minSelections ?? null;
    const max = question.maxSelections ?? null;
    if (min !== null && min < 0) {
      problems.push(`Kysymyksen "${prompt}" vähimmäismäärä ei voi olla negatiivinen.`);
    }
    if (max !== null && max < 0) {
      problems.push(`Kysymyksen "${prompt}" enimmäismäärä ei voi olla negatiivinen.`);
    }
    if (min !== null && max !== null && min > max) {
      problems.push(`Kysymyksen "${prompt}" vähimmäismäärä on suurempi kuin enimmäismäärä.`);
    }
    if (question.type === 'CHECKBOX' && min !== null && min > options.length) {
      problems.push(
        `Kysymyksen "${prompt}" vähimmäismäärä on suurempi kuin vaihtoehtojen määrä.`,
      );
    }
    for (const option of options) {
      if (option.priceCents !== undefined && !Number.isInteger(option.priceCents)) {
        problems.push(`Vaihtoehdon "${option.label}" hinnan on oltava kokonaisluku.`);
      }
    }
    const unitPriceCents = question.unitPriceCents ?? null;
    if (unitPriceCents !== null) {
      if (!Number.isInteger(unitPriceCents)) {
        problems.push(`Kysymyksen "${prompt}" yksikköhinnan on oltava kokonaisluku.`);
      } else if (unitPriceCents < 0) {
        problems.push(`Kysymyksen "${prompt}" yksikköhinta ei voi olla negatiivinen.`);
      }
    }
    if (!question.sectionKey) {
      problems.push(`Kysymykselle "${prompt}" on valittava osio.`);
    } else if (!sectionKeys.has(question.sectionKey)) {
      problems.push(`Kysymyksen "${prompt}" osiota ei löydy.`);
    }
    if (question.showIf) {
      validateCondition(
        question.showIf,
        {
          label: `Kysymyksen "${prompt}"`,
          referenceError: `Kysymyksen "${prompt}" ehto viittaa tuntemattomaan tai myöhempään kysymykseen.`,
          earlierKeys,
          earlierByKey,
          variants,
        },
        problems,
      );
    }
    earlierKeys.add(key);
    earlierByKey.set(key, question);
  }

  // A section condition may reference only a question in an earlier section.
  // The earlier-section cycle guard assumes `schema.questions` is
  // section-ordered (as the builder's `orderQuestionsBySection` and
  // `persistQuestionSchema` produce).
  const sectionIndexByKey = new Map<string, number>();
  schema.sections.forEach((section, index) => {
    const key = section.key.trim();
    if (key && !sectionIndexByKey.has(key)) sectionIndexByKey.set(key, index);
  });
  schema.sections.forEach((section, index) => {
    if (!section.showIf) return;
    const earlierQuestionKeys = new Set<string>();
    const earlierQuestionByKey = new Map<string, DraftQuestion>();
    for (const question of schema.questions) {
      const key = question.key.trim();
      if (!key) continue;
      const questionSectionIndex = sectionIndexByKey.get(question.sectionKey?.trim() ?? '');
      if (questionSectionIndex !== undefined && questionSectionIndex < index) {
        earlierQuestionKeys.add(key);
        earlierQuestionByKey.set(key, question);
      }
    }
    const title = section.title.trim();
    validateCondition(
      section.showIf,
      {
        label: `Osion "${title}"`,
        referenceError: `Osion "${title}" ehto voi viittaa vain aiemman osion kysymykseen.`,
        earlierKeys: earlierQuestionKeys,
        earlierByKey: earlierQuestionByKey,
        variants,
      },
      problems,
    );
  });

  return problems.length > 0 ? { ok: false, problems } : { ok: true };
}

/** Coerce a raw `showIf` object into a DraftCondition, or null when absent or
 * malformed. Shared by section and question parsing. */
function parseDraftCondition(raw: unknown): DraftCondition | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const condition = raw as {
    questionKey?: unknown;
    op?: unknown;
    value?: unknown;
    values?: unknown;
    match?: unknown;
    source?: unknown;
    variantName?: unknown;
  };
  const source: ConditionSource = condition.source === 'variant' ? 'variant' : 'question';
  const values = Array.isArray(condition.values)
    ? condition.values.filter((entry): entry is string => typeof entry === 'string')
    : undefined;
  return {
    questionKey: typeof condition.questionKey === 'string' ? condition.questionKey.trim() : '',
    op: (typeof condition.op === 'string' ? condition.op : '') as ConditionOp,
    value: typeof condition.value === 'string' ? condition.value : undefined,
    ...(values !== undefined ? { values } : {}),
    match: condition.match === 'all' ? 'all' : 'any',
    ...(source === 'variant'
      ? {
          source: 'variant' as const,
          variantName: typeof condition.variantName === 'string' ? condition.variantName : null,
        }
      : {}),
  };
}

/**
 * Parses and validates the sectioned question schema the Phase 3 admin builder
 * posts. Keys must be unique, choice questions need option labels, min ≤ max,
 * and a `showIf` must reference an earlier question by key (which also rejects
 * cycles). A section `showIf` may reference only a question in an earlier
 * section.
 */
export function parseQuestionSchema(
  rawJson: string,
  variants?: { name: string | null }[],
): ParseSchemaResult {
  let raw: unknown;
  try {
    raw = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Kysymysten tiedot ovat virheelliset.' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Kysymysten tiedot ovat virheelliset.' };
  }
  const candidate = raw as { sections?: unknown; questions?: unknown };
  const rawSections = Array.isArray(candidate.sections) ? candidate.sections : [];
  const rawQuestions = Array.isArray(candidate.questions) ? candidate.questions : [];

  const sections: DraftSection[] = [];
  for (const entry of rawSections) {
    if (!entry || typeof entry !== 'object') {
      return { ok: false, error: 'Osion tiedot ovat virheelliset.' };
    }
    const section = entry as {
      key?: unknown;
      title?: unknown;
      description?: unknown;
      defaultKey?: unknown;
      showIf?: unknown;
    };
    const draftSection: DraftSection = {
      key: typeof section.key === 'string' ? section.key.trim() : '',
      title: typeof section.title === 'string' ? section.title.trim() : '',
      description: typeof section.description === 'string' ? section.description.trim() : '',
      defaultKey: typeof section.defaultKey === 'string' ? section.defaultKey : null,
    };
    const sectionShowIf = parseDraftCondition(section.showIf);
    if (sectionShowIf) draftSection.showIf = sectionShowIf;
    sections.push(draftSection);
  }

  const questions: DraftQuestion[] = [];
  for (const entry of rawQuestions) {
    if (!entry || typeof entry !== 'object') {
      return { ok: false, error: 'Kysymyksen tiedot ovat virheelliset.' };
    }
    const question = entry as {
      key?: unknown;
      prompt?: unknown;
      type?: unknown;
      required?: unknown;
      helpText?: unknown;
      options?: unknown;
      minSelections?: unknown;
      maxSelections?: unknown;
      unitPriceCents?: unknown;
      showIf?: unknown;
      sectionKey?: unknown;
      defaultKey?: unknown;
    };
    const minSelections =
      typeof question.minSelections === 'number' && Number.isInteger(question.minSelections)
        ? question.minSelections
        : null;
    const maxSelections =
      typeof question.maxSelections === 'number' && Number.isInteger(question.maxSelections)
        ? question.maxSelections
        : null;
    const unitPriceCents =
      typeof question.unitPriceCents === 'number' && Number.isFinite(question.unitPriceCents)
        ? question.unitPriceCents
        : null;
    const showIf = parseDraftCondition(question.showIf);
    questions.push({
      key: typeof question.key === 'string' ? question.key.trim() : '',
      prompt: typeof question.prompt === 'string' ? question.prompt.trim() : '',
      type: (typeof question.type === 'string' ? question.type : '') as QuestionType,
      required: question.required === true,
      helpText: typeof question.helpText === 'string' ? question.helpText.trim() : undefined,
      options: normalizeOptions(question.options),
      minSelections,
      maxSelections,
      unitPriceCents,
      showIf,
      sectionKey:
        typeof question.sectionKey === 'string' && question.sectionKey.trim()
          ? question.sectionKey.trim()
          : null,
      defaultKey: typeof question.defaultKey === 'string' ? question.defaultKey : null,
    });
  }

  const validation = validateQuestionSchema({ sections, questions }, variants);
  if (!validation.ok) return { ok: false, error: validation.problems[0] };
  return { ok: true, schema: { sections, questions } };
}

const DEFAULT_NAME_HELP = 'Nimi näkyy ilmoittautumisessa ja osallistujalistassa.';
const DEFAULT_DIETARY_HELP = 'Valitse sopivat vaihtoehdot tai kirjoita tarkemmin.';

/** The two seeded event defaults, as builder drafts (sectionKey filled in later). */
export function defaultQuestionDrafts(): DraftQuestion[] {
  return [
    {
      key: 'default-participantName',
      prompt: 'Osallistujan nimi',
      type: 'TEXT',
      required: true,
      helpText: DEFAULT_NAME_HELP,
      options: [],
      minSelections: null,
      maxSelections: null,
      showIf: null,
      sectionKey: null,
      defaultKey: 'participantName',
    },
    {
      key: 'default-dietary',
      prompt: 'Erityisruokavaliot ja allergiat',
      type: 'DIETARY',
      required: false,
      helpText: DEFAULT_DIETARY_HELP,
      options: [],
      minSelections: null,
      maxSelections: null,
      showIf: null,
      sectionKey: null,
      defaultKey: 'dietary',
    },
  ];
}

const RESERVED_DEFAULT_IDS: Record<string, string> = {
  participantName: PARTICIPANT_NAME_QUESTION.id,
  dietary: DIETARY_REQUIREMENTS_QUESTION.id,
};

/** Reorder a draft's flat question list to match section order, preserving the
 * relative order within each section. */
export function orderQuestionsBySection(schema: QuestionSchemaDraft): QuestionSchemaDraft {
  const ordered: DraftQuestion[] = [];
  for (const section of schema.sections) {
    for (const question of schema.questions) {
      if (question.sectionKey === section.key) ordered.push(question);
    }
  }
  for (const question of schema.questions) {
    if (!schema.sections.some((section) => section.key === question.sectionKey)) {
      ordered.push(question);
    }
  }
  return { ...schema, questions: ordered };
}

/**
 * Builds the initial builder draft for an item. A new (or never-seeded) event
 * gets the two editable defaults in a "Perustiedot" section; an initialized
 * event keeps exactly its rows (the admin may have removed the defaults); a
 * product never gets defaults. Unsectioned rows land in a trailing "Muut
 * tiedot" section, or a single "Kysymykset" section when there are no sections.
 */
export function buildInitialQuestionSchema(input: {
  isEvent: boolean;
  questionsInitialized: boolean;
  sections: {
    id: string;
    title: string;
    description?: string | null;
    sortOrder: number;
    showIf?: StoredCondition | null;
  }[];
  questions: ItemQuestionLike[];
}): QuestionSchemaDraft {
  const { isEvent, questionsInitialized, sections, questions } = input;

  const needsDefaults = isEvent && !questionsInitialized;
  const hasDefault = (defaultKey: string) =>
    questions.some(
      (question) =>
        question.defaultKey === defaultKey || question.id === RESERVED_DEFAULT_IDS[defaultKey],
    );
  const missingDefaults = needsDefaults
    ? defaultQuestionDrafts().filter((draft) => !hasDefault(draft.defaultKey as string))
    : [];

  const keyById = new Map(questions.map((question) => [question.id, `q-${question.id}`]));
  const orderedSections = [...sections].sort((a, b) => a.sortOrder - b.sortOrder);
  const sectionIndexById = new Map(orderedSections.map((section, index) => [section.id, index]));
  const questionSectionIndexById = new Map(
    questions.map((question) => [
      question.id,
      question.sectionId ? sectionIndexById.get(question.sectionId) : undefined,
    ]),
  );
  const draftSections: DraftSection[] = orderedSections.map((section, sectionIndex) => {
    const draft: DraftSection = {
      key: `sec-${section.id}`,
      title: section.title,
      description: section.description ?? '',
      defaultKey: null,
    };
    const stored = toStoredCondition(section.showIf);
    if (stored) {
      if (stored.source === 'variant') {
        draft.showIf = {
          questionKey: '',
          op: stored.op,
          source: 'variant',
          variantName: stored.variantName ?? null,
        };
      } else {
        const refKey = keyById.get(stored.questionId);
        const refSectionIndex = questionSectionIndexById.get(stored.questionId);
        if (refKey && refSectionIndex !== undefined && refSectionIndex < sectionIndex) {
          draft.showIf = {
            questionKey: refKey,
            op: stored.op,
            value: stored.value,
            values: stored.values,
            match: stored.match,
          };
        }
      }
    }
    return draft;
  });
  const sectionKeyById = new Map(orderedSections.map((section) => [section.id, `sec-${section.id}`]));

  let basicsKey: string | null = null;
  if (missingDefaults.length > 0) {
    const existingBasics = draftSections.find((section) => section.title === 'Perustiedot');
    if (existingBasics) {
      basicsKey = existingBasics.key;
    } else {
      basicsKey = 'default-basics';
      draftSections.unshift({
        key: basicsKey,
        title: 'Perustiedot',
        description: '',
        defaultKey: 'basics',
      });
    }
  }

  const unsectioned = questions.filter(
    (question) => !question.sectionId || !sectionKeyById.has(question.sectionId),
  );
  let catchAllKey: string | null = null;
  if (unsectioned.length > 0) {
    catchAllKey = 'sec-other';
    draftSections.push({
      key: catchAllKey,
      title: draftSections.length === 0 ? 'Kysymykset' : 'Muut tiedot',
      description: '',
      defaultKey: null,
    });
  }

  const draftQuestions: DraftQuestion[] = [];
  for (const draft of missingDefaults) {
    draftQuestions.push({ ...draft, sectionKey: basicsKey });
  }
  for (const question of questions) {
    const sectionKey =
      question.sectionId && sectionKeyById.has(question.sectionId)
        ? (sectionKeyById.get(question.sectionId) as string)
        : catchAllKey;
    const stored = toStoredCondition(question.showIf);
    let showIf: DraftCondition | null = null;
    if (stored) {
      if (stored.source === 'variant') {
        showIf = {
          questionKey: '',
          op: stored.op,
          source: 'variant',
          variantName: stored.variantName ?? null,
        };
      } else {
        const refKey = keyById.get(stored.questionId);
        if (refKey) {
          showIf = {
            questionKey: refKey,
            op: stored.op,
            value: stored.value,
            values: stored.values,
            match: stored.match,
          };
        }
      }
    }
    draftQuestions.push({
      key: `q-${question.id}`,
      prompt: question.prompt,
      type: question.type as QuestionType,
      required: question.required,
      helpText: question.helpText ?? undefined,
      options: normalizeOptions(question.options),
      minSelections: question.minSelections ?? null,
      maxSelections: question.maxSelections ?? null,
      unitPriceCents: question.unitPriceCents ?? null,
      showIf,
      sectionKey,
      defaultKey: question.defaultKey ?? null,
    });
  }

  return orderQuestionsBySection({ sections: draftSections, questions: draftQuestions });
}

/** Clone a template payload with fresh keys, remapping `showIf.questionKey` on
 * both sections and questions. */
export function remapTemplatePayload(
  payload: QuestionSchemaDraft,
  keyFactory: () => string,
): QuestionSchemaDraft {
  const sectionKeyMap = new Map<string, string>();
  const sectionKeys = payload.sections.map((section) => {
    const key = keyFactory();
    sectionKeyMap.set(section.key, key);
    return key;
  });
  const questionKeyMap = new Map<string, string>();
  const questionKeys = payload.questions.map((question) => {
    const key = keyFactory();
    questionKeyMap.set(question.key, key);
    return key;
  });
  const sections = payload.sections.map((section, index) => {
    const next: DraftSection = { ...section, key: sectionKeys[index] };
    if (section.showIf) {
      next.showIf = {
        ...section.showIf,
        questionKey:
          questionKeyMap.get(section.showIf.questionKey) ?? section.showIf.questionKey,
      };
    }
    return next;
  });
  const questions = payload.questions.map((question, index) => {
    const sectionKey = question.sectionKey
      ? (sectionKeyMap.get(question.sectionKey) ?? null)
      : null;
    const showIf = question.showIf
      ? {
          ...question.showIf,
          questionKey:
            questionKeyMap.get(question.showIf.questionKey) ?? question.showIf.questionKey,
        }
      : null;
    return {
      ...question,
      key: questionKeys[index],
      sectionKey,
      showIf,
      options: question.options.map((option) => ({ ...option })),
    };
  });
  return { sections, questions };
}
