'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useActionState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { saveQuestionTemplate } from '@/lib/actions/question-templates';
import { cn } from '@/lib/cn';
import { formatCents, parseSignedEurosInput } from '@/lib/money';
import { Button } from '@/components/ui/button';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LoadingPill } from '@/components/ui/loading-pill';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toast';
import { QuestionField } from '@/components/question-fields';
import {
  CONDITION_OPS,
  DIETARY_CHIP_OPTIONS,
  OPTION_VALUE_OPS,
  QUESTION_TYPES,
  REGEX_OPS,
  clearQuestionPrices,
  conditionValues,
  defaultQuestionDrafts,
  orderQuestionsBySection,
  remapTemplatePayload,
  validateQuestionSchema,
  type AnswerValue,
  type ConditionOp,
  type DraftCondition,
  type DraftQuestion,
  type DraftSection,
  type QuestionSchemaDraft,
  type QuestionType,
} from '@/lib/questions';

export type QuestionBuilderProps = {
  value: QuestionSchemaDraft;
  onChange: (next: QuestionSchemaDraft) => void;
  eventMode: boolean;
  /** A free event can never charge a question surcharge, so pricing is locked. */
  pricingDisabled?: boolean;
  /** The item's variants, offered as a condition source. */
  variants?: { name: string | null }[];
  /** Phase 3B: reusable question sets. Accepted now, wired later. */
  templates?: { id: string; name: string; description: string; payload: QuestionSchemaDraft }[];
  canManageTemplates?: boolean;
  error?: string | null;
};

const TYPE_LABELS: Record<QuestionType, string> = {
  TEXT: 'Teksti',
  NUMBER: 'Numero',
  RADIO: 'Valinta (yksi)',
  CHECKBOX: 'Valinta (useita)',
  DIETARY: 'Ruokavalio',
};

const CONDITION_OP_LABELS: Record<ConditionOp, string> = {
  equals: 'on valittu',
  notEquals: 'ei ole valittu',
  includes: 'sisältää',
  notIncludes: 'ei sisällä',
  matches: 'vastaa',
  notMatches: 'ei vastaa',
  answered: 'vastattu',
  empty: 'tyhjä',
};

const VALUE_OPS: readonly ConditionOp[] = [...OPTION_VALUE_OPS, ...REGEX_OPS];

const VARIANT_SOURCE_PREFIX = 'variant:';

function variantSourceValue(name: string | null): string {
  return `${VARIANT_SOURCE_PREFIX}${name ?? ''}`;
}

function isVariantSourceValue(value: string): boolean {
  return value.startsWith(VARIANT_SOURCE_PREFIX);
}

function regexIsInvalid(pattern: string): boolean {
  if (!pattern) return false;
  try {
    new RegExp(pattern);
    return false;
  } catch {
    return true;
  }
}

function newSectionKey(): string {
  return `sec-${crypto.randomUUID()}`;
}

function newQuestionKey(): string {
  return `q-${crypto.randomUUID()}`;
}

function earlierQuestions(schema: QuestionSchemaDraft, key: string): DraftQuestion[] {
  const ordered = orderQuestionsBySection(schema).questions;
  const index = ordered.findIndex((question) => question.key === key);
  return index < 0 ? [] : ordered.slice(0, index);
}

/** Drop conditions that now point at the same or a later question (or a
 * missing one). Returns how many were cleared. */
function pruneForwardConditions(schema: QuestionSchemaDraft): {
  schema: QuestionSchemaDraft;
  cleared: number;
} {
  const ordered = orderQuestionsBySection(schema).questions;
  const index = new Map(ordered.map((question, position) => [question.key, position]));
  let cleared = 0;
  const questions = schema.questions.map((question) => {
    if (!question.showIf) return question;
    if (question.showIf.source === 'variant') return question;
    const refIndex = index.get(question.showIf.questionKey);
    const selfIndex = index.get(question.key);
    if (refIndex === undefined || selfIndex === undefined || refIndex >= selfIndex) {
      cleared += 1;
      return { ...question, showIf: null };
    }
    return question;
  });
  return { schema: { ...schema, questions }, cleared };
}

function defaultConditionValue(question: DraftQuestion): string[] | string {
  if (question.type === 'RADIO' || question.type === 'CHECKBOX') {
    const first = question.options[0]?.label;
    return first ? [first] : [];
  }
  if (question.type === 'DIETARY') return [DIETARY_CHIP_OPTIONS[0]];
  return '';
}

function conditionOptions(question: DraftQuestion | undefined): string[] {
  if (!question) return [];
  if (question.type === 'RADIO' || question.type === 'CHECKBOX') {
    return question.options.map((option) => option.label).filter(Boolean);
  }
  if (question.type === 'DIETARY') return [...DIETARY_CHIP_OPTIONS];
  return [];
}

function conditionOpsFor(
  question: DraftQuestion | undefined,
  isVariant: boolean,
): readonly ConditionOp[] {
  if (isVariant) return ['equals', 'notEquals'];
  if (question && (question.type === 'TEXT' || question.type === 'NUMBER')) {
    return CONDITION_OPS;
  }
  return CONDITION_OPS.filter((op) => !REGEX_OPS.includes(op));
}

function conditionSummary(schema: QuestionSchemaDraft, question: DraftQuestion): string {
  const condition = question.showIf;
  if (!condition) return '';
  if (condition.source === 'variant') {
    const name = condition.variantName ?? '(nimetön variaatio)';
    const op = condition.op === 'notEquals' ? 'ei ole valittu' : 'on valittu';
    return `Näytetään jos variaatio ${op}: "${name}"`;
  }
  const ref = schema.questions.find((candidate) => candidate.key === condition.questionKey);
  const name = ref?.prompt || '(poistettu kysymys)';
  if (condition.op === 'answered') return `Näytetään jos "${name}" on vastattu`;
  if (condition.op === 'empty') return `Näytetään jos "${name}" on tyhjä`;
  if (REGEX_OPS.includes(condition.op)) {
    return `Näytetään jos "${name}" ${CONDITION_OP_LABELS[condition.op]} lauseketta /${condition.value ?? ''}/`;
  }
  const values = conditionValues(condition);
  const op = CONDITION_OP_LABELS[condition.op];
  if (values.length === 0) return `Näytetään jos "${name}" ${op}`;
  if (values.length === 1) return `Näytetään jos "${name}" ${op} "${values[0]}"`;
  const join = condition.match === 'all' ? ' ja ' : ' tai ';
  return `Näytetään jos "${name}" ${op}: ${values.join(join)}`;
}

function emptyAnswerFor(type: QuestionType): AnswerValue {
  if (type === 'CHECKBOX') return [];
  if (type === 'DIETARY') return { chips: [], text: '' };
  return '';
}

/** A question affects the price when any option carries a non-zero delta, or a
 * NUMBER question has a non-zero unit price. */
function questionHasPrice(question: DraftQuestion): boolean {
  if (question.type === 'NUMBER') {
    return typeof question.unitPriceCents === 'number' && question.unitPriceCents !== 0;
  }
  return question.options.some((option) => (option.priceCents ?? 0) !== 0);
}

/** Recover the question key from a price-draft key ("option:<key>:<index>" or
 * "unit:<key>"). */
function draftQuestionKey(draftKey: string): string {
  if (draftKey.startsWith('unit:')) return draftKey.slice('unit:'.length);
  const rest = draftKey.slice('option:'.length);
  const separator = rest.lastIndexOf(':');
  return separator < 0 ? rest : rest.slice(0, separator);
}

function ValuePicker({
  options,
  values,
  onChange,
  label,
}: {
  options: string[];
  values: string[];
  onChange: (next: string[]) => void;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [rect, setRect] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    function update() {
      const element = triggerRef.current;
      if (!element) return;
      const bounds = element.getBoundingClientRect();
      setRect({ top: bounds.bottom + 4, left: bounds.left });
    }
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  function toggle(value: string) {
    onChange(values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value]);
  }

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5">
      {values.map((value) => (
        <span
          key={value}
          className="inline-flex h-9 items-center gap-0.5 rounded-sm border bg-accent pl-2.5 pr-1 text-xs font-medium text-accent-foreground"
        >
          {value}
          <button
            type="button"
            aria-label={`Poista ${value}`}
            className="inline-flex size-5 items-center justify-center rounded-sm hover:bg-primary/10"
            onClick={() => onChange(values.filter((entry) => entry !== value))}
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      <Button
        ref={triggerRef}
        type="button"
        size="sm"
        variant="outline"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {values.length > 0 ? '+ Lisää' : 'Valitse arvot'}
      </Button>
      {open &&
        rect &&
        createPortal(
          <>
            <button
              type="button"
              aria-label="Sulje valinta"
              className="fixed inset-0 z-40 cursor-default"
              onClick={() => setOpen(false)}
            />
            <div
              role="dialog"
              aria-label={label}
              className="fixed z-50 max-h-64 w-60 overflow-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-lg"
              style={{ top: rect.top, left: rect.left }}
            >
              <div role="group" aria-label="Valitse arvot">
                {options.map((option) => (
                  <label
                    key={option}
                    className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent"
                  >
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      checked={values.includes(option)}
                      onChange={() => toggle(option)}
                    />
                    <span>{option}</span>
                  </label>
                ))}
              </div>
              <div className="mt-1 flex justify-end border-t pt-1">
                <Button type="button" size="sm" variant="ghost" onClick={() => onChange([])}>
                  Tyhjä
                </Button>
              </div>
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}

function ConditionValueInput({
  question,
  values,
  onChange,
}: {
  question: DraftQuestion | undefined;
  values: string[];
  onChange: (next: string[]) => void;
}) {
  const options = conditionOptions(question);
  if (options.length > 0) {
    return (
      <ValuePicker
        options={options}
        values={values}
        onChange={onChange}
        label="Valitse ehdon arvot"
      />
    );
  }
  return (
    <Input
      aria-label="Ehdon arvo"
      className="h-9 w-auto max-w-[12rem]"
      value={values[0] ?? ''}
      onChange={(event) => onChange(event.target.value ? [event.target.value] : [])}
      placeholder="Arvo"
    />
  );
}

/**
 * A euro amount input backed by integer cents. The raw text is kept while the
 * field is focused (or holds an invalid value) so typing is not reformatted
 * mid-edit; a valid value is committed as cents and reformatted on blur.
 */
function MoneyInput({
  valueCents,
  draft,
  onDraftChange,
  onCommit,
  allowNegative,
  ariaLabel,
  dataField,
  placeholder,
  className,
}: {
  valueCents: number;
  draft: string | undefined;
  onDraftChange: (raw: string | undefined) => void;
  onCommit: (cents: number) => void;
  allowNegative: boolean;
  ariaLabel: string;
  dataField: string;
  placeholder?: string;
  className?: string;
}) {
  const [error, setError] = useState<{ draft: string; message: string } | null>(null);
  const display = draft ?? (Number.isFinite(valueCents) ? formatCents(valueCents) : '');
  // Only show the error while the field still holds the draft it describes, so
  // a draft the parent clears (e.g. on a type change) drops the stale error.
  const visibleError = error && error.draft === draft ? error.message : null;

  return (
    <div className="space-y-1">
      <Input
        data-field={dataField}
        aria-label={ariaLabel}
        inputMode="decimal"
        aria-invalid={visibleError ? true : undefined}
        className={cn(
          className,
          visibleError && 'border-destructive focus-visible:ring-destructive',
        )}
        value={display}
        onFocus={() => {
          if (draft === undefined) onDraftChange(valueCents === 0 ? '' : formatCents(valueCents));
        }}
        onChange={(event) => {
          const raw = event.target.value;
          setError(null);
          onDraftChange(raw);
          if (raw.trim() === '') {
            onCommit(0);
            return;
          }
          const parsed = parseSignedEurosInput(raw);
          if (parsed === null || (!allowNegative && parsed < 0)) return;
          onCommit(parsed);
        }}
        onBlur={() => {
          if (draft === undefined) return;
          if (draft.trim() === '') {
            setError(null);
            onDraftChange(undefined);
            return;
          }
          const parsed = parseSignedEurosInput(draft);
          if (parsed === null) {
            setError({ draft, message: 'Anna kelvollinen hinta.' });
            return;
          }
          if (!allowNegative && parsed < 0) {
            setError({ draft, message: 'Hinta ei voi olla negatiivinen.' });
            return;
          }
          setError(null);
          onDraftChange(undefined);
        }}
        placeholder={placeholder}
      />
      <FormError>{visibleError}</FormError>
    </div>
  );
}

function PreviewDrawer({
  open,
  onClose,
  schema,
}: {
  open: boolean;
  onClose: () => void;
  schema: QuestionSchemaDraft;
}) {
  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;
  const groups = schema.sections
    .map((section) => ({
      section,
      questions: schema.questions.filter((question) => question.sectionKey === section.key),
    }))
    .filter((group) => group.questions.length > 0);

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-black/40" aria-hidden="true" onClick={onClose} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Asiakasesikatselu"
        className="relative flex h-full w-[min(92vw,28rem)] flex-col bg-background shadow-lg"
      >
        <div className="flex items-center gap-2 bg-primary px-4 py-3 text-primary-foreground">
          <div className="min-w-0">
            <p className="font-bold">Esikatselu asiakkaana</p>
            <p className="text-xs opacity-80">Näin kysymykset näkyvät ilmoittautumisessa</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Sulje esikatselu"
            className="ml-auto inline-flex size-9 shrink-0 items-center justify-center rounded-md hover:bg-primary-foreground/10"
          >
            <X className="size-5" />
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {groups.length === 0 ? (
            <p className="text-sm text-muted-foreground">Ei kysymyksiä.</p>
          ) : (
            groups.map(({ section, questions }) => (
              <div key={section.key} className="space-y-3">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                    {section.title || 'Osio'}
                  </p>
                  {section.description && (
                    <p className="text-xs text-muted-foreground">{section.description}</p>
                  )}
                </div>
                {questions.map((question) => (
                  <QuestionField
                    key={question.key}
                    idPrefix={`preview-${question.key}`}
                    question={{
                      id: question.key,
                      prompt: question.prompt,
                      type: question.type,
                      required: question.required,
                      options: question.options,
                      helpText: question.helpText,
                      minSelections: question.minSelections,
                      maxSelections: question.maxSelections,
                      unitPriceCents: question.unitPriceCents,
                      showIf: question.showIf
                        ? {
                            questionId: question.showIf.questionKey,
                            op: question.showIf.op,
                            value: question.showIf.value,
                            values: question.showIf.values,
                            match: question.showIf.match,
                            source: question.showIf.source,
                            variantName: question.showIf.variantName,
                          }
                        : null,
                      sectionId: question.sectionKey,
                      defaultKey: question.defaultKey,
                    }}
                    value={emptyAnswerFor(question.type)}
                    onChange={() => {}}
                    disabled
                  />
                ))}
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
}

function SaveTemplateDialog({
  schema,
  onClose,
}: {
  schema: QuestionSchemaDraft;
  onClose: () => void;
}) {
  const [state, action, pending] = useActionState(saveQuestionTemplate, undefined);
  const toast = useToast();

  useEffect(() => {
    if (state?.ok) {
      toast.success('Kysymyssarja tallennettu.');
      onClose();
    }
  }, [state, toast, onClose]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/40" aria-hidden="true" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Tallenna kysymyssarjaksi"
        className="relative w-full max-w-md rounded-lg border bg-background p-5 shadow-lg"
      >
        <form action={action} className="space-y-4">
          <input type="hidden" name="questionSchema" value={JSON.stringify(schema)} />
          <div>
            <h2 className="text-base font-semibold">Tallenna kysymyssarjaksi</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Tallenna nykyiset kysymykset uudelleenkäytettäväksi sarjaksi.
            </p>
          </div>
          <Field label="Nimi" htmlFor="template-name" required>
            <Input id="template-name" name="name" maxLength={120} required autoFocus />
          </Field>
          <Field label="Kuvaus" htmlFor="template-description">
            <Textarea id="template-description" name="description" rows={3} maxLength={500} />
          </Field>
          <FormError className="text-sm">{state?.error}</FormError>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Peruuta
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <LoadingPill className="bg-current/25" /> : 'Tallenna'}
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

export function QuestionBuilder({
  value,
  onChange,
  eventMode,
  pricingDisabled = false,
  variants = [],
  templates = [],
  canManageTemplates = false,
  error,
}: QuestionBuilderProps) {
  const toast = useToast();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [previewOpen, setPreviewOpen] = useState(false);
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  // Raw text of the money inputs while they are being edited, keyed by
  // "option:<questionKey>:<index>" or "unit:<questionKey>".
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  // Questions the admin explicitly marked as price-affecting before entering a
  // price. A question with existing prices is priced even without an entry.
  const [pricedKeys, setPricedKeys] = useState<Set<string>>(new Set());

  const isPriced = useCallback(
    (question: DraftQuestion) => pricedKeys.has(question.key) || questionHasPrice(question),
    [pricedKeys],
  );

  useEffect(() => {
    if (!pricingDisabled) return;
    const hasPrices = value.questions.some(questionHasPrice);
    if (!hasPrices && pricedKeys.size === 0 && Object.keys(priceDrafts).length === 0) return;
    setPricedKeys(new Set());
    setPriceDrafts({});
    if (hasPrices) onChange(clearQuestionPrices(value));
  }, [pricingDisabled, value, pricedKeys, priceDrafts, onChange]);

  const validation = useMemo(() => validateQuestionSchema(value, variants), [value, variants]);
  const priceProblems = useMemo(() => {
    const found: string[] = [];
    for (const [key, raw] of Object.entries(priceDrafts)) {
      if (raw.trim() === '') continue;
      const question = value.questions.find((candidate) => candidate.key === draftQuestionKey(key));
      if (!question || !isPriced(question)) continue;
      const parsed = parseSignedEurosInput(raw);
      if (parsed === null) {
        found.push(`Hinta "${raw}" ei ole kelvollinen.`);
      } else if (key.startsWith('unit:') && parsed < 0) {
        found.push('Yksikköhinta ei voi olla negatiivinen.');
      }
    }
    return found;
  }, [priceDrafts, value, isPriced]);
  const problems = [...(validation.ok ? [] : validation.problems), ...priceProblems];

  function setPriceDraft(key: string, raw: string | undefined) {
    setPriceDrafts((prev) => {
      if (raw === undefined) {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      }
      return { ...prev, [key]: raw };
    });
  }

  function clearPriceDraftsForQuestion(key: string) {
    setPriceDrafts((prev) => {
      const next: Record<string, string> = {};
      for (const [draftKey, raw] of Object.entries(prev)) {
        if (draftKey.startsWith(`option:${key}:`) || draftKey === `unit:${key}`) continue;
        next[draftKey] = raw;
      }
      return next;
    });
  }

  function togglePriced(key: string, checked: boolean) {
    if (checked) {
      setPricedKeys((prev) => new Set(prev).add(key));
      return;
    }
    setPricedKeys((prev) => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
    clearPriceDraftsForQuestion(key);
    const question = value.questions.find((candidate) => candidate.key === key);
    if (!question) return;
    if (question.type === 'NUMBER') {
      updateQuestion(key, { unitPriceCents: null });
    } else {
      updateQuestion(key, {
        options: question.options.map((option) => ({ ...option, priceCents: 0 })),
      });
    }
  }

  function commit(next: QuestionSchemaDraft, options?: { prune?: boolean }) {
    let result = next;
    if (options?.prune) {
      const pruned = pruneForwardConditions(result);
      result = pruned.schema;
      if (pruned.cleared > 0) {
        toast.info(
          `Poistettiin ${pruned.cleared} ehto${pruned.cleared > 1 ? 'a' : ''}, jotka osoittivat eteenpäin.`,
        );
      }
    }
    onChange(orderQuestionsBySection(result));
  }

  function addSection() {
    commit({
      ...value,
      sections: [
        ...value.sections,
        { key: newSectionKey(), title: 'Uusi osio', description: '', defaultKey: null },
      ],
    });
  }

  function addQuestion(sectionKey?: string) {
    let sections = value.sections;
    let target = sectionKey ?? sections[sections.length - 1]?.key;
    if (!target) {
      target = 'sec-other';
      sections = [
        ...sections,
        { key: target, title: 'Kysymykset', description: '', defaultKey: null },
      ];
    }
    const question: DraftQuestion = {
      key: newQuestionKey(),
      prompt: '',
      type: 'TEXT',
      required: true,
      helpText: '',
      options: [],
      minSelections: null,
      maxSelections: null,
      showIf: null,
      sectionKey: target,
      defaultKey: null,
    };
    commit({ sections, questions: [...value.questions, question] });
  }

  function updateSection(key: string, patch: Partial<DraftSection>) {
    commit({
      ...value,
      sections: value.sections.map((section) =>
        section.key === key ? { ...section, ...patch } : section,
      ),
    });
  }

  function updateQuestion(key: string, patch: Partial<DraftQuestion>) {
    commit({
      ...value,
      questions: value.questions.map((question) =>
        question.key === key ? { ...question, ...patch } : question,
      ),
    });
  }

  function moveSection(key: string, direction: -1 | 1) {
    const index = value.sections.findIndex((section) => section.key === key);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= value.sections.length) return;
    const sections = [...value.sections];
    [sections[index], sections[target]] = [sections[target], sections[index]];
    commit({ ...value, sections }, { prune: true });
  }

  function removeSection(key: string) {
    if (value.sections.length <= 1) {
      toast.info('Vähintään yksi osio tarvitaan.');
      return;
    }
    if (!window.confirm('Poistetaanko osio? Sen kysymykset siirretään edelliseen osioon.')) return;
    const index = value.sections.findIndex((section) => section.key === key);
    if (index < 0) return;
    const target = value.sections[index - 1] ?? value.sections[index + 1];
    const sections = value.sections.filter((section) => section.key !== key);
    const questions = value.questions.map((question) =>
      question.sectionKey === key ? { ...question, sectionKey: target.key } : question,
    );
    commit({ sections, questions }, { prune: true });
  }

  function moveQuestion(key: string, direction: -1 | 1) {
    const question = value.questions.find((candidate) => candidate.key === key);
    if (!question) return;
    const siblings = value.questions.filter(
      (candidate) => candidate.sectionKey === question.sectionKey,
    );
    const index = siblings.findIndex((candidate) => candidate.key === key);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= siblings.length) return;
    const other = siblings[target];
    const questions = value.questions.map((candidate) => {
      if (candidate.key === key) return other;
      if (candidate.key === other.key) return question;
      return candidate;
    });
    commit({ ...value, questions }, { prune: true });
  }

  function duplicateQuestion(key: string) {
    const question = value.questions.find((candidate) => candidate.key === key);
    if (!question) return;
    const copy: DraftQuestion = {
      ...question,
      key: newQuestionKey(),
      showIf: null,
      defaultKey: null,
      options: question.options.map((option) => ({ ...option })),
    };
    const index = value.questions.findIndex((candidate) => candidate.key === key);
    const questions = [...value.questions];
    questions.splice(index + 1, 0, copy);
    commit({ ...value, questions });
  }

  function removeQuestion(key: string) {
    if (!window.confirm('Poistetaanko kysymys?')) return;
    commit(
      { ...value, questions: value.questions.filter((question) => question.key !== key) },
      { prune: true },
    );
  }

  function moveQuestionToSection(key: string, sectionKey: string) {
    commit(
      {
        ...value,
        questions: value.questions.map((question) =>
          question.key === key ? { ...question, sectionKey } : question,
        ),
      },
      { prune: true },
    );
  }

  function restoreDefaults() {
    const existing = new Set(
      value.questions.map((question) => question.defaultKey).filter(Boolean),
    );
    const missing = defaultQuestionDrafts().filter((draft) => !existing.has(draft.defaultKey));
    if (missing.length === 0) {
      toast.info('Oletuskysymykset ovat jo käytössä.');
      return;
    }
    let sections = value.sections;
    let basicsKey = sections.find(
      (section) => section.title === 'Perustiedot' || section.defaultKey === 'basics',
    )?.key;
    if (!basicsKey) {
      basicsKey = 'default-basics';
      sections = [
        { key: basicsKey, title: 'Perustiedot', description: '', defaultKey: 'basics' },
        ...sections,
      ];
    }
    const questions = [
      ...missing.map((draft) => ({ ...draft, sectionKey: basicsKey })),
      ...value.questions,
    ];
    commit({ sections, questions });
    toast.success('Oletuskysymykset palautettu.');
  }

  function insertTemplate(template: NonNullable<QuestionBuilderProps['templates']>[number]) {
    const remapped = remapTemplatePayload(template.payload, () => `tpl-${crypto.randomUUID()}`);
    const sectionKeys = new Set(remapped.sections.map((section) => section.key));
    // Never drop an unsectioned question: fall back to the first inserted
    // section, or a catch-all when the payload has no sections at all.
    let sections = remapped.sections;
    let fallbackKey = sections[0]?.key ?? null;
    if (!fallbackKey && remapped.questions.length > 0) {
      fallbackKey = `tpl-${crypto.randomUUID()}`;
      sections = [{ key: fallbackKey, title: 'Kysymykset', description: '', defaultKey: null }];
    }
    let droppedVariantConditions = 0;
    const questions = remapped.questions.map((question) => {
      const withSection =
        question.sectionKey && sectionKeys.has(question.sectionKey)
          ? question
          : { ...question, sectionKey: fallbackKey };
      if (withSection.showIf?.source === 'variant') {
        droppedVariantConditions += 1;
        return { ...withSection, showIf: null };
      }
      return withSection;
    });
    commit({
      sections: [...value.sections, ...sections],
      questions: [...value.questions, ...questions],
    });
    if (droppedVariantConditions > 0) {
      toast.info(
        `Poistettiin ${droppedVariantConditions} variaatioehto${droppedVariantConditions > 1 ? 'a' : ''}, koska kohteen variaatiot eivät vastaa sarjaa.`,
      );
    }
    toast.success(`Sarja "${template.name}" lisätty.`);
  }

  function addCondition(key: string) {
    const earlier = earlierQuestions(value, key);
    if (earlier.length > 0) {
      const ref = earlier[earlier.length - 1];
      const isChoice = ref.type === 'RADIO' || ref.type === 'CHECKBOX' || ref.type === 'DIETARY';
      const initial = defaultConditionValue(ref);
      const showIf: DraftCondition = isChoice
        ? {
            questionKey: ref.key,
            op: 'equals',
            values: Array.isArray(initial) ? initial : [],
            match: 'any',
          }
        : { questionKey: ref.key, op: 'answered' };
      updateQuestion(key, { showIf });
      return;
    }
    if (variants.length >= 2) {
      updateQuestion(key, {
        showIf: {
          questionKey: '',
          op: 'equals',
          source: 'variant',
          variantName: variants[0].name ?? null,
        },
      });
    }
  }

  function clearCondition(key: string) {
    updateQuestion(key, { showIf: null });
  }

  function updateCondition(key: string, patch: Partial<DraftCondition>) {
    const question = value.questions.find((candidate) => candidate.key === key);
    if (!question?.showIf) return;
    updateQuestion(key, { showIf: { ...question.showIf, ...patch } });
  }

  function changeType(key: string, type: QuestionType) {
    const question = value.questions.find((candidate) => candidate.key === key);
    if (!question) return;
    clearPriceDraftsForQuestion(key);
    const isChoice = type === 'RADIO' || type === 'CHECKBOX';
    const options =
      isChoice && question.options.length === 0 ? [{ label: '' }, { label: '' }] : question.options;
    let questions = value.questions.map((candidate) =>
      candidate.key === key ? { ...candidate, type, options } : candidate,
    );
    // Re-point dependent value conditions at a value the new type can produce,
    // or drop them when the type no longer offers choices at all.
    const validValues =
      type === 'RADIO' || type === 'CHECKBOX'
        ? options.map((option) => option.label).filter(Boolean)
        : type === 'DIETARY'
          ? [...DIETARY_CHIP_OPTIONS]
          : [];
    questions = questions.map((candidate) => {
      if (candidate.showIf?.questionKey !== key) return candidate;
      if (candidate.showIf.source === 'variant') return candidate;
      if (!OPTION_VALUE_OPS.includes(candidate.showIf.op)) return candidate;
      const current = conditionValues(candidate.showIf);
      const kept = current.filter((value) => validValues.includes(value));
      if (kept.length === current.length && kept.length > 0) return candidate;
      if (validValues.length > 0) {
        return {
          ...candidate,
          showIf: {
            ...candidate.showIf,
            values: kept.length > 0 ? kept : validValues.slice(0, 1),
            match: candidate.showIf.match ?? 'any',
          },
        };
      }
      return { ...candidate, showIf: null };
    });
    commit({ ...value, questions });
  }

  function addOption(key: string) {
    const question = value.questions.find((candidate) => candidate.key === key);
    if (!question) return;
    clearPriceDraftsForQuestion(key);
    updateQuestion(key, { options: [...question.options, { label: '' }] });
  }

  function updateOption(
    key: string,
    index: number,
    patch: Partial<{ label: string; description?: string; priceCents?: number }>,
  ) {
    const question = value.questions.find((candidate) => candidate.key === key);
    if (!question) return;
    const previous = question.options[index];
    const options = question.options.map((option, position) =>
      position === index ? { ...option, ...patch } : option,
    );
    let questions = value.questions.map((candidate) =>
      candidate.key === key ? { ...candidate, options } : candidate,
    );
    // Keep dependent conditions pointing at the renamed option label.
    if (previous && typeof patch.label === 'string' && patch.label !== previous.label) {
      const nextLabel = patch.label;
      questions = questions.map((candidate) => {
        if (candidate.showIf?.questionKey !== key) return candidate;
        if (candidate.showIf.source === 'variant') return candidate;
        if (!OPTION_VALUE_OPS.includes(candidate.showIf.op)) return candidate;
        const values = conditionValues(candidate.showIf);
        if (!values.includes(previous.label)) return candidate;
        return {
          ...candidate,
          showIf: {
            ...candidate.showIf,
            values: [
              ...new Set(values.map((value) => (value === previous.label ? nextLabel : value))),
            ],
          },
        };
      });
    }
    commit({ ...value, questions });
  }

  function removeOption(key: string, index: number) {
    const question = value.questions.find((candidate) => candidate.key === key);
    if (!question) return;
    clearPriceDraftsForQuestion(key);
    const removed = question.options[index];
    const options = question.options.filter((_, position) => position !== index);
    let questions = value.questions.map((candidate) =>
      candidate.key === key ? { ...candidate, options } : candidate,
    );
    // A condition on a removed option can never match; drop it instead of
    // leaving a question that silently never shows. With several values, keep
    // the ones that still exist.
    if (removed) {
      questions = questions.map((candidate) => {
        if (candidate.showIf?.questionKey !== key) return candidate;
        if (candidate.showIf.source === 'variant') return candidate;
        if (!OPTION_VALUE_OPS.includes(candidate.showIf.op)) return candidate;
        const values = conditionValues(candidate.showIf);
        if (!values.includes(removed.label)) return candidate;
        const nextValues = values.filter((value) => value !== removed.label);
        if (nextValues.length === 0) return { ...candidate, showIf: null };
        return { ...candidate, showIf: { ...candidate.showIf, values: nextValues } };
      });
    }
    commit({ ...value, questions });
  }

  return (
    <section className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
      <div className="space-y-3">
        <div className="min-w-0 break-words">
          <h2 className="text-base font-semibold">Ilmoittautumisen kysymykset</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Kysymykset kysytään jokaiselta osallistujalta ilmoittautumisen yhteydessä. Vastaukset
            tallentuvat tilaukselle. Voit järjestellä kysymykset osioihin.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="cta" onClick={addSection}>
            <Plus /> Lisää osio
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => addQuestion()}>
            <Plus /> Lisää kysymys
          </Button>
          {templates.length > 0 && (
            <div className="relative">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                aria-haspopup="menu"
                aria-expanded={templateMenuOpen}
                onClick={() => setTemplateMenuOpen((open) => !open)}
              >
                <Plus /> Lisää sarjasta
              </Button>
              {templateMenuOpen && (
                <>
                  <button
                    type="button"
                    aria-label="Sulje valikko"
                    className="fixed inset-0 z-10 cursor-default"
                    onClick={() => setTemplateMenuOpen(false)}
                  />
                  <div
                    role="menu"
                    className="absolute right-0 z-20 mt-1 max-h-72 w-72 overflow-y-auto rounded-md border bg-card p-1 shadow-lg"
                  >
                    {templates.map((template) => (
                      <button
                        key={template.id}
                        type="button"
                        role="menuitem"
                        className="block w-full rounded-sm px-3 py-2 text-left hover:bg-muted/60"
                        onClick={() => {
                          insertTemplate(template);
                          setTemplateMenuOpen(false);
                        }}
                      >
                        <span className="block text-sm font-medium">{template.name}</span>
                        {template.description && (
                          <span className="block text-xs text-muted-foreground">
                            {template.description}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
          {canManageTemplates && (
            <Button type="button" size="sm" variant="outline" onClick={() => setSaveOpen(true)}>
              <Save /> Tallenna sarjaksi
            </Button>
          )}
          {eventMode && (
            <Button type="button" size="sm" variant="secondary" onClick={restoreDefaults}>
              Palauta oletukset
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" onClick={() => setPreviewOpen(true)}>
            <Eye /> Esikatsele asiakkaana
          </Button>
        </div>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm font-semibold text-destructive"
        >
          {error}
        </p>
      )}

      {value.sections.length === 0 ? (
        <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          <p className="font-semibold text-foreground">Ei osioita</p>
          <p className="mt-1">Lisää osio ja kysymykset, niin ne näkyvät ilmoittautumisessa.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {value.sections.map((section, sectionIndex) => {
            const sectionQuestions = value.questions.filter(
              (question) => question.sectionKey === section.key,
            );
            const isCollapsed = Boolean(collapsed[section.key]);
            return (
              <div
                key={section.key}
                className="overflow-hidden rounded-lg border bg-card shadow-sm"
              >
                <div className="flex flex-wrap items-center gap-2 border-b bg-cta/20 px-3 py-2">
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    aria-label={`${isCollapsed ? 'Laajenna' : 'Pienennä'} osio ${section.title || 'Osio'}`}
                    className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                    onClick={() =>
                      setCollapsed((prev) => ({ ...prev, [section.key]: !prev[section.key] }))
                    }
                  >
                    {isCollapsed ? (
                      <ChevronRight className="size-4" />
                    ) : (
                      <ChevronDown className="size-4" />
                    )}
                  </button>
                  <Input
                    aria-label={`Osion ${sectionIndex + 1} otsikko`}
                    value={section.title}
                    onChange={(event) => updateSection(section.key, { title: event.target.value })}
                    placeholder="Osion otsikko"
                    className="h-9 min-w-0 flex-1 font-semibold"
                  />
                  <span className="whitespace-nowrap text-xs text-muted-foreground">
                    {sectionQuestions.length} kysymystä
                  </span>
                  <div className="flex flex-wrap items-center gap-0.5">
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label="Siirrä osio ylös"
                      disabled={sectionIndex === 0}
                      onClick={() => moveSection(section.key, -1)}
                    >
                      <ArrowUp />
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label="Siirrä osio alas"
                      disabled={sectionIndex === value.sections.length - 1}
                      onClick={() => moveSection(section.key, 1)}
                    >
                      <ArrowDown />
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={`Poista osio ${section.title || 'Osio'}`}
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => removeSection(section.key)}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </div>
                {!isCollapsed && (
                  <div className="space-y-3 p-3">
                    <Input
                      aria-label={`Osion ${sectionIndex + 1} kuvaus`}
                      value={section.description ?? ''}
                      onChange={(event) =>
                        updateSection(section.key, { description: event.target.value })
                      }
                      placeholder="Kuvaus (valinnainen)"
                    />
                    {sectionQuestions.length === 0 ? (
                      <p className="text-sm text-muted-foreground">Ei kysymyksiä tässä osiossa.</p>
                    ) : (
                      <div className="space-y-3">
                        {sectionQuestions.map((question, questionIndex) => {
                          const isChoice =
                            question.type === 'RADIO' || question.type === 'CHECKBOX';
                          const priceCapable = isChoice || question.type === 'NUMBER';
                          const priced = !pricingDisabled && isPriced(question);
                          const earlier = earlierQuestions(value, question.key);
                          const refQuestion = question.showIf
                            ? value.questions.find(
                                (candidate) => candidate.key === question.showIf?.questionKey,
                              )
                            : undefined;
                          const isVariantSource = question.showIf?.source === 'variant';
                          const conditionValueList = question.showIf
                            ? conditionValues(question.showIf)
                            : [];
                          const showAnyAll =
                            !isVariantSource &&
                            question.showIf != null &&
                            OPTION_VALUE_OPS.includes(question.showIf.op) &&
                            refQuestion != null &&
                            (refQuestion.type === 'CHECKBOX' ||
                              refQuestion.type === 'DIETARY') &&
                            conditionValueList.length >= 2;
                          const regexInvalid =
                            question.showIf != null &&
                            REGEX_OPS.includes(question.showIf.op) &&
                            regexIsInvalid(question.showIf.value ?? '');
                          const sourceValue = question.showIf
                            ? isVariantSource
                              ? variantSourceValue(question.showIf.variantName ?? null)
                              : question.showIf.questionKey
                            : '';
                          return (
                            <div
                              key={question.key}
                              className="space-y-3 rounded-lg border bg-card p-3 shadow-sm"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                                  {questionIndex + 1}
                                </span>
                                {question.defaultKey && (
                                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                                    Oletus
                                  </span>
                                )}
                                <div className="ml-auto flex flex-wrap items-center gap-0.5">
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    aria-label="Siirrä kysymys ylös"
                                    disabled={questionIndex === 0}
                                    onClick={() => moveQuestion(question.key, -1)}
                                  >
                                    <ArrowUp />
                                  </Button>
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    aria-label="Siirrä kysymys alas"
                                    disabled={questionIndex === sectionQuestions.length - 1}
                                    onClick={() => moveQuestion(question.key, 1)}
                                  >
                                    <ArrowDown />
                                  </Button>
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    aria-label="Kopioi kysymys"
                                    onClick={() => duplicateQuestion(question.key)}
                                  >
                                    <Copy />
                                  </Button>
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    aria-label="Poista kysymys"
                                    className="text-muted-foreground hover:text-destructive"
                                    onClick={() => removeQuestion(question.key)}
                                  >
                                    <Trash2 />
                                  </Button>
                                </div>
                              </div>

                              <div className="grid gap-3 sm:grid-cols-[1fr_200px]">
                                <Field label="Kysymysteksti" htmlFor={`q-prompt-${question.key}`}>
                                  <Input
                                    id={`q-prompt-${question.key}`}
                                    value={question.prompt}
                                    onChange={(event) =>
                                      updateQuestion(question.key, { prompt: event.target.value })
                                    }
                                    placeholder="Esim. Hupparin koko"
                                  />
                                </Field>
                                <Field label="Tyyppi" htmlFor={`q-type-${question.key}`}>
                                  <Select
                                    id={`q-type-${question.key}`}
                                    value={question.type}
                                    onChange={(event) =>
                                      changeType(question.key, event.target.value as QuestionType)
                                    }
                                  >
                                    {QUESTION_TYPES.map((type) => (
                                      <option key={type} value={type}>
                                        {TYPE_LABELS[type]}
                                      </option>
                                    ))}
                                  </Select>
                                </Field>
                              </div>

                              <Field
                                label="Ohjeteksti (valinnainen)"
                                htmlFor={`q-help-${question.key}`}
                              >
                                <Input
                                  id={`q-help-${question.key}`}
                                  value={question.helpText ?? ''}
                                  onChange={(event) =>
                                    updateQuestion(question.key, { helpText: event.target.value })
                                  }
                                  placeholder="Lyhyt ohje asiakkaalle"
                                />
                              </Field>

                              <div className="space-y-1.5">
                                <div className="flex flex-wrap items-center gap-4">
                                  <label
                                    className="flex items-center gap-2 text-sm"
                                    htmlFor={`q-required-${question.key}`}
                                  >
                                    <input
                                      id={`q-required-${question.key}`}
                                      type="checkbox"
                                      checked={question.required}
                                      onChange={(event) =>
                                        updateQuestion(question.key, {
                                          required: event.target.checked,
                                        })
                                      }
                                      className="size-4 accent-primary"
                                    />
                                    Pakollinen
                                  </label>
                                  {priceCapable && (
                                    <label
                                      className="flex items-center gap-2 text-sm"
                                      htmlFor={`q-priced-${question.key}`}
                                    >
                                      <input
                                        id={`q-priced-${question.key}`}
                                        type="checkbox"
                                        checked={priced}
                                        disabled={pricingDisabled}
                                        onChange={(event) =>
                                          togglePriced(question.key, event.target.checked)
                                        }
                                        className="size-4 accent-primary"
                                      />
                                      Muuttaa hintaa
                                    </label>
                                  )}
                                </div>
                                {pricingDisabled && priceCapable && (
                                  <p className="text-xs text-muted-foreground">
                                    Maksuttomassa tapahtumassa kysymykset eivät voi muuttaa hintaa.
                                  </p>
                                )}
                              </div>

                              <div className="max-w-xs space-y-1.5">
                                <Label htmlFor={`q-section-${question.key}`}>Siirrä osioon</Label>
                                <Select
                                  id={`q-section-${question.key}`}
                                  value={question.sectionKey ?? ''}
                                  onChange={(event) =>
                                    moveQuestionToSection(question.key, event.target.value)
                                  }
                                >
                                  {value.sections.map((candidate) => (
                                    <option key={candidate.key} value={candidate.key}>
                                      {candidate.title || 'Osio'}
                                    </option>
                                  ))}
                                </Select>
                              </div>

                              <div className="space-y-2 border-t border-dashed pt-3">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                                    Näytä vain jos
                                  </span>
                                  {!question.showIf ? (
                                    earlier.length === 0 && variants.length < 2 ? (
                                      <span className="text-xs text-muted-foreground">
                                        Ei aiempia kysymyksiä, joihin viitata.
                                      </span>
                                    ) : (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => addCondition(question.key)}
                                      >
                                        <Plus /> Lisää ehto
                                      </Button>
                                    )
                                  ) : (
                                    <>
                                      <Select
                                        aria-label="Lähde"
                                        className="h-9 w-auto max-w-[14rem]"
                                        value={sourceValue}
                                        onChange={(event) => {
                                          const next = event.target.value;
                                          if (isVariantSourceValue(next)) {
                                            updateCondition(question.key, {
                                              source: 'variant',
                                              variantName:
                                                next.slice(VARIANT_SOURCE_PREFIX.length) || null,
                                              questionKey: '',
                                              op: 'equals',
                                              value: undefined,
                                              values: undefined,
                                              match: undefined,
                                            });
                                            return;
                                          }
                                          const ref = value.questions.find(
                                            (candidate) => candidate.key === next,
                                          );
                                          const isChoiceRef =
                                            ref != null &&
                                            (ref.type === 'RADIO' ||
                                              ref.type === 'CHECKBOX' ||
                                              ref.type === 'DIETARY');
                                          const initial = ref ? defaultConditionValue(ref) : '';
                                          updateCondition(question.key, {
                                            source: undefined,
                                            questionKey: next,
                                            op: isChoiceRef ? 'equals' : 'answered',
                                            value: undefined,
                                            values:
                                              isChoiceRef && Array.isArray(initial)
                                                ? initial
                                                : undefined,
                                            match: isChoiceRef ? 'any' : undefined,
                                            variantName: undefined,
                                          });
                                        }}
                                      >
                                        <optgroup label="Kysymykset">
                                          {earlier.map((candidate) => (
                                            <option key={candidate.key} value={candidate.key}>
                                              {candidate.prompt || '(nimetön)'}
                                            </option>
                                          ))}
                                        </optgroup>
                                        {variants.length >= 2 && (
                                          <optgroup label="Variaatiot">
                                            {variants.map((variant, variantIndex) => (
                                              <option
                                                key={variantIndex}
                                                value={variantSourceValue(variant.name)}
                                              >
                                                Variaatio: {variant.name ?? '(nimetön)'}
                                              </option>
                                            ))}
                                          </optgroup>
                                        )}
                                      </Select>
                                      <Select
                                        aria-label="Ehto"
                                        className="h-9 w-auto max-w-[10rem]"
                                        value={question.showIf.op}
                                        onChange={(event) => {
                                          const op = event.target.value as ConditionOp;
                                          if (REGEX_OPS.includes(op)) {
                                            updateCondition(question.key, {
                                              op,
                                              values: undefined,
                                              match: undefined,
                                              value: question.showIf?.value ?? '',
                                            });
                                            return;
                                          }
                                          if (OPTION_VALUE_OPS.includes(op)) {
                                            const previousOp = question.showIf?.op;
                                            const reuseValues =
                                              previousOp != null &&
                                              OPTION_VALUE_OPS.includes(previousOp);
                                            const current =
                                              reuseValues && question.showIf
                                                ? conditionValues(question.showIf)
                                                : [];
                                            const initial = refQuestion
                                              ? defaultConditionValue(refQuestion)
                                              : '';
                                            updateCondition(question.key, {
                                              op,
                                              value: undefined,
                                              values:
                                                current.length > 0
                                                  ? current
                                                  : Array.isArray(initial)
                                                    ? initial
                                                    : [],
                                              match: question.showIf?.match ?? 'any',
                                            });
                                            return;
                                          }
                                          updateCondition(question.key, {
                                            op,
                                            value: undefined,
                                            values: undefined,
                                            match: undefined,
                                          });
                                        }}
                                      >
                                        {conditionOpsFor(refQuestion, isVariantSource).map((op) => (
                                          <option key={op} value={op}>
                                            {CONDITION_OP_LABELS[op]}
                                          </option>
                                        ))}
                                      </Select>
                                      {!isVariantSource && VALUE_OPS.includes(question.showIf.op) && (
                                        <>
                                          {REGEX_OPS.includes(question.showIf.op) ? (
                                            <Input
                                              aria-label="Säännöllinen lauseke"
                                              aria-invalid={regexInvalid ? true : undefined}
                                              className={cn(
                                                'h-9 w-60 font-mono',
                                                regexInvalid &&
                                                  'border-destructive focus-visible:ring-destructive',
                                              )}
                                              value={question.showIf.value ?? ''}
                                              onChange={(event) =>
                                                updateCondition(question.key, {
                                                  value: event.target.value,
                                                })
                                              }
                                              placeholder="^[A-ZÅÄÖ]"
                                              spellCheck={false}
                                              autoComplete="off"
                                            />
                                          ) : (
                                            <ConditionValueInput
                                              question={refQuestion}
                                              values={conditionValueList}
                                              onChange={(next) =>
                                                updateCondition(question.key, { values: next })
                                              }
                                            />
                                          )}
                                        </>
                                      )}
                                      {showAnyAll && (
                                        <div
                                          className="inline-flex overflow-hidden rounded-sm border border-input"
                                          role="group"
                                          aria-label="Valintojen yhdistäminen"
                                        >
                                          <button
                                            type="button"
                                            aria-pressed={question.showIf.match === 'all'}
                                            className={cn(
                                              'h-9 px-2.5 text-xs font-medium',
                                              question.showIf.match === 'all'
                                                ? 'bg-primary text-primary-foreground'
                                                : 'bg-card text-foreground',
                                            )}
                                            onClick={() =>
                                              updateCondition(question.key, { match: 'all' })
                                            }
                                          >
                                            Kaikki
                                          </button>
                                          <button
                                            type="button"
                                            aria-pressed={question.showIf.match !== 'all'}
                                            className={cn(
                                              'h-9 border-l border-input px-2.5 text-xs font-medium',
                                              question.showIf.match !== 'all'
                                                ? 'bg-primary text-primary-foreground'
                                                : 'bg-card text-foreground',
                                            )}
                                            onClick={() =>
                                              updateCondition(question.key, { match: 'any' })
                                            }
                                          >
                                            Mikä tahansa
                                          </button>
                                        </div>
                                      )}
                                      <Button
                                        type="button"
                                        size="icon"
                                        variant="ghost"
                                        aria-label="Poista ehto"
                                        onClick={() => clearCondition(question.key)}
                                      >
                                        <X />
                                      </Button>
                                    </>
                                  )}
                                </div>
                                {question.showIf && regexInvalid && (
                                  <p className="text-xs font-medium text-destructive">
                                    Virheellinen säännöllinen lauseke.
                                  </p>
                                )}
                                {question.showIf && (
                                  <p className="text-xs italic text-muted-foreground">
                                    {conditionSummary(value, question)}
                                  </p>
                                )}
                              </div>

                              {isChoice && (
                                <div className="space-y-2 border-t border-dashed pt-3">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                                      Vaihtoehdot
                                    </span>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => addOption(question.key)}
                                    >
                                      <Plus /> Lisää vaihtoehto
                                    </Button>
                                  </div>
                                  {question.options.map((option, optionIndex) => {
                                    const priceKey = `option:${question.key}:${optionIndex}`;
                                    return (
                                      <div
                                        key={optionIndex}
                                        className={cn(
                                          'grid gap-2',
                                          priced
                                            ? 'sm:grid-cols-[1fr_1fr_7rem_auto]'
                                            : 'sm:grid-cols-[1fr_1fr_auto]',
                                        )}
                                      >
                                        <Input
                                          aria-label={`Vaihtoehdon ${optionIndex + 1} otsikko`}
                                          value={option.label}
                                          onChange={(event) =>
                                            updateOption(question.key, optionIndex, {
                                              label: event.target.value,
                                            })
                                          }
                                          placeholder={`Vaihtoehto ${optionIndex + 1}`}
                                        />
                                        <Input
                                          aria-label={`Vaihtoehdon ${optionIndex + 1} kuvaus`}
                                          value={option.description ?? ''}
                                          onChange={(event) =>
                                            updateOption(question.key, optionIndex, {
                                              description: event.target.value,
                                            })
                                          }
                                          placeholder="Kuvaus (valinnainen)"
                                        />
                                        {priced && (
                                          <MoneyInput
                                            valueCents={option.priceCents ?? 0}
                                            draft={priceDrafts[priceKey]}
                                            onDraftChange={(raw) => setPriceDraft(priceKey, raw)}
                                            onCommit={(cents) =>
                                              updateOption(question.key, optionIndex, {
                                                priceCents: cents,
                                              })
                                            }
                                            allowNegative
                                            ariaLabel={`Vaihtoehdon ${optionIndex + 1} hinta`}
                                            dataField="option-price"
                                            placeholder="0,00"
                                          />
                                        )}
                                        <Button
                                          type="button"
                                          size="icon"
                                          variant="ghost"
                                          aria-label={`Poista vaihtoehto ${optionIndex + 1}`}
                                          className="text-muted-foreground hover:text-destructive"
                                          onClick={() => removeOption(question.key, optionIndex)}
                                        >
                                          <Trash2 />
                                        </Button>
                                      </div>
                                    );
                                  })}
                                  {question.type === 'CHECKBOX' && (
                                    <div className="flex flex-wrap items-center gap-3">
                                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                                        Valitse vähintään
                                        <Input
                                          type="number"
                                          min="0"
                                          className="h-9 w-16"
                                          value={question.minSelections ?? ''}
                                          onChange={(event) =>
                                            updateQuestion(question.key, {
                                              minSelections:
                                                event.target.value === ''
                                                  ? null
                                                  : Number(event.target.value),
                                            })
                                          }
                                        />
                                      </label>
                                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                                        Valitse enintään
                                        <Input
                                          type="number"
                                          min="0"
                                          className="h-9 w-16"
                                          value={question.maxSelections ?? ''}
                                          onChange={(event) =>
                                            updateQuestion(question.key, {
                                              maxSelections:
                                                event.target.value === ''
                                                  ? null
                                                  : Number(event.target.value),
                                            })
                                          }
                                        />
                                      </label>
                                    </div>
                                  )}
                                </div>
                              )}

                              {question.type === 'NUMBER' && (
                                <div className="space-y-2 border-t border-dashed pt-3">
                                  <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                                    {priced ? 'Hinta ja arvon rajat' : 'Arvon rajat'}
                                  </span>
                                  <div className="flex flex-wrap items-end gap-3">
                                    {priced && (
                                      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                                        Yksikköhinta (€ / kpl)
                                        <MoneyInput
                                          valueCents={question.unitPriceCents ?? 0}
                                          draft={priceDrafts[`unit:${question.key}`]}
                                          onDraftChange={(raw) =>
                                            setPriceDraft(`unit:${question.key}`, raw)
                                          }
                                          onCommit={(cents) =>
                                            updateQuestion(question.key, {
                                              unitPriceCents: cents,
                                            })
                                          }
                                          allowNegative={false}
                                          ariaLabel="Yksikköhinta"
                                          dataField="unit-price"
                                          placeholder="0,00"
                                          className="h-9 w-28"
                                        />
                                      </label>
                                    )}
                                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                                      Vähintään
                                      <Input
                                        type="number"
                                        min="0"
                                        className="h-9 w-20"
                                        value={question.minSelections ?? ''}
                                        onChange={(event) =>
                                          updateQuestion(question.key, {
                                            minSelections:
                                              event.target.value === ''
                                                ? null
                                                : Number(event.target.value),
                                          })
                                        }
                                      />
                                    </label>
                                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                                      Enintään
                                      <Input
                                        type="number"
                                        min="0"
                                        className="h-9 w-20"
                                        value={question.maxSelections ?? ''}
                                        onChange={(event) =>
                                          updateQuestion(question.key, {
                                            maxSelections:
                                              event.target.value === ''
                                                ? null
                                                : Number(event.target.value),
                                          })
                                        }
                                      />
                                    </label>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => addQuestion(section.key)}
                    >
                      <Plus /> Lisää kysymys tähän
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {problems.length > 0 && (
        <div
          role="status"
          className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning"
        >
          <p className="font-semibold">Tarkistettavaa ({problems.length})</p>
          <ul className="mt-1 list-disc pl-5">
            {problems.map((problem, index) => (
              <li key={index}>{problem}</li>
            ))}
          </ul>
        </div>
      )}

      <PreviewDrawer open={previewOpen} onClose={() => setPreviewOpen(false)} schema={value} />
      {saveOpen && <SaveTemplateDialog schema={value} onClose={() => setSaveOpen(false)} />}
    </section>
  );
}
