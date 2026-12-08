'use client';

import {
  DIETARY_CHIP_OPTIONS,
  type AnswerValue,
  type DietaryAnswer,
  type QuestionOption,
  type StoredCondition,
} from '@/lib/questions';
import { cn } from '@/lib/cn';
import { formatCents } from '@/lib/money';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/toast';

export type QuestionFieldQuestion = {
  id: string;
  prompt: string;
  type: 'TEXT' | 'NUMBER' | 'RADIO' | 'CHECKBOX' | 'DIETARY';
  required: boolean;
  options: QuestionOption[];
  helpText?: string | null;
  minSelections?: number | null;
  maxSelections?: number | null;
  unitPriceCents?: number | null;
  showIf?: StoredCondition | null;
  sectionId?: string | null;
  defaultKey?: string | null;
};

export type QuestionFieldProps = {
  question: QuestionFieldQuestion;
  value: AnswerValue;
  onChange: (next: AnswerValue) => void;
  error?: string | null;
  idPrefix: string;
  disabled?: boolean;
};

function asDietary(value: AnswerValue): DietaryAnswer {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  return { chips: [], text: '' };
}

function asChoices(value: AnswerValue): string[] {
  return Array.isArray(value) ? value : [];
}

function FieldLabel({ question }: { question: QuestionFieldQuestion }) {
  return (
    <>
      {question.prompt}{' '}
      {question.required ? (
        <>
          <span aria-hidden="true" className="text-destructive">
            *
          </span>
          <span className="sr-only"> (pakollinen)</span>
        </>
      ) : (
        <span className="font-normal text-muted-foreground">(valinnainen)</span>
      )}
    </>
  );
}

export function QuestionField({
  question,
  value,
  onChange,
  error,
  idPrefix,
  disabled,
}: QuestionFieldProps) {
  const inputId = idPrefix;
  const helpId = question.helpText ? `${idPrefix}-help` : undefined;
  const errorId = error ? `${idPrefix}-error` : undefined;
  const toast = useToast();
  const max = question.maxSelections ?? null;
  const min = question.minSelections ?? null;
  const showMin = min !== null && min > 0;
  const isNumber = question.type === 'NUMBER';
  const boundsHint =
    showMin || max !== null
      ? [
          showMin ? (isNumber ? `Vähintään ${min}.` : `Valitse vähintään ${min}.`) : null,
          max !== null ? `Enintään ${max}.` : null,
        ]
          .filter(Boolean)
          .join(' ')
      : null;
  const unitPriceCents = question.unitPriceCents ?? 0;
  const unitHint =
    isNumber && unitPriceCents > 0 ? `${formatCents(unitPriceCents)} / kpl` : null;
  const hintId = boundsHint ? `${idPrefix}-hint` : undefined;
  const unitHintId = unitHint ? `${idPrefix}-unit` : undefined;
  const describedBy =
    [helpId, unitHintId, hintId, errorId].filter(Boolean).join(' ') || undefined;

  const help = question.helpText ? (
    <p id={helpId} className="text-xs text-muted-foreground">
      {question.helpText}
    </p>
  ) : null;
  const errorText = error ? (
    <p id={errorId} role="alert" className="text-xs text-destructive">
      {error}
    </p>
  ) : null;
  const bounds = boundsHint ? (
    <p id={hintId} className="text-xs text-muted-foreground">
      {boundsHint}
    </p>
  ) : null;
  const unitPrice = unitHint ? (
    <p id={unitHintId} className="text-xs text-muted-foreground">
      {unitHint}
    </p>
  ) : null;

  if (question.type === 'RADIO' || question.type === 'CHECKBOX') {
    const radioValue = asText(value);
    const checkValues = asChoices(value);
    return (
      <fieldset
        id={idPrefix}
        className="min-w-0 space-y-2"
        aria-invalid={error ? true : undefined}
        aria-required={question.required || undefined}
        aria-describedby={describedBy}
      >
        <legend className="block text-sm font-medium leading-none">
          <FieldLabel question={question} />
        </legend>
        {help}
        {bounds}
        <div className="grid gap-2">
          {question.options.map((option) => {
            const checked =
              question.type === 'RADIO'
                ? radioValue === option.label
                : checkValues.includes(option.label);
            const priceCents = option.priceCents ?? 0;
            return (
              <label
                key={option.label}
                className={cn(
                  'flex min-h-11 cursor-pointer items-start gap-2.5 rounded-md border bg-card px-3 py-2.5 transition-colors',
                  checked
                    ? 'border-primary bg-cta/30 ring-1 ring-primary'
                    : 'border-input hover:border-primary',
                  disabled && 'cursor-not-allowed opacity-60',
                )}
              >
                <input
                  type={question.type === 'RADIO' ? 'radio' : 'checkbox'}
                  name={`${idPrefix}-option`}
                  value={option.label}
                  checked={checked}
                  disabled={disabled}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={describedBy}
                  className="mt-0.5 size-4 shrink-0 accent-primary"
                  onChange={(event) => {
                    if (question.type === 'RADIO') {
                      onChange(option.label);
                      return;
                    }
                    if (event.target.checked) {
                      if (max !== null && checkValues.length >= max) {
                        toast.info(`Voit valita enintään ${max} vaihtoehtoa.`);
                        return;
                      }
                      onChange([...checkValues, option.label]);
                    } else {
                      onChange(checkValues.filter((entry) => entry !== option.label));
                    }
                  }}
                />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{option.label}</span>
                  {option.description && (
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {option.description}
                    </span>
                  )}
                  {priceCents !== 0 ? (
                    <span className="mt-0.5 block text-xs font-semibold text-foreground">
                      {priceCents > 0 ? '+' : '−'}
                      {formatCents(Math.abs(priceCents))}
                    </span>
                  ) : (
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      Sisältyy hintaan
                    </span>
                  )}
                </span>
              </label>
            );
          })}
        </div>
        {errorText}
      </fieldset>
    );
  }

  if (question.type === 'DIETARY') {
    const dietary = asDietary(value);
    return (
      <div className="space-y-2">
        <Label htmlFor={inputId}>
          <FieldLabel question={question} />
        </Label>
        {help}
        <div className="flex flex-wrap gap-2" role="group" aria-label={question.prompt}>
          {DIETARY_CHIP_OPTIONS.map((chip) => {
            const active = dietary.chips.includes(chip);
            return (
              <button
                key={chip}
                type="button"
                aria-pressed={active}
                disabled={disabled}
                className={cn(
                  'inline-flex min-h-11 cursor-pointer items-center rounded-full border px-3.5 text-sm font-semibold transition-colors',
                  active
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-input bg-card text-foreground hover:border-primary',
                  disabled && 'cursor-not-allowed opacity-60',
                )}
                onClick={() =>
                  onChange({
                    chips: active
                      ? dietary.chips.filter((entry) => entry !== chip)
                      : [...dietary.chips, chip],
                    text: dietary.text,
                  })
                }
              >
                {chip}
              </button>
            );
          })}
        </div>
        <Input
          id={inputId}
          value={dietary.text}
          disabled={disabled}
          placeholder="Lisätiedot, esim. pähkinäallergia"
          aria-label="Ruokavalion lisätiedot"
          aria-invalid={error ? true : undefined}
          aria-required={question.required || undefined}
          aria-describedby={describedBy}
          onChange={(event) => onChange({ chips: dietary.chips, text: event.target.value })}
        />
        {errorText}
      </div>
    );
  }

  const textValue = typeof value === 'string' ? value : '';
  return (
    <div className="space-y-2">
      <Label htmlFor={inputId}>
        <FieldLabel question={question} />
      </Label>
      {help}
      {unitPrice}
      {bounds}
      <Input
        id={inputId}
        type={question.type === 'NUMBER' ? 'number' : 'text'}
        inputMode={question.type === 'NUMBER' ? 'decimal' : undefined}
        value={textValue}
        disabled={disabled}
        placeholder={question.type === 'NUMBER' ? 'luku' : undefined}
        aria-invalid={error ? true : undefined}
        aria-required={question.required || undefined}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.target.value)}
      />
      {errorText}
    </div>
  );
}

function asText(value: AnswerValue): string {
  return typeof value === 'string' ? value : '';
}
