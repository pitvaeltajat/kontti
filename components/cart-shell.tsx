'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronDown, ChevronRight, Minus, Plus, Trash2, ShoppingCart } from 'lucide-react';
import { cartStore, requestCartClear, useCart } from '@/lib/cart';
import { formatCents } from '@/lib/money';
import { centsToEuros, toAnalyticsItem, trackEcommerce } from '@/lib/analytics';
import { priceFromQuestions, priceUnknownFromQuestions } from '@/lib/catalog';
import { resolveCartPaymentMethod } from '@/lib/cart-checkout';
import { isPaymentAccessToken, rememberPaymentAccessToken } from '@/lib/payment-access';
import {
  type DiscountCodeLike,
  discountApplies,
  discountedUnitCents,
  discountUsableForItems,
  leaderDiscountRemovedMessage,
  normalizeCode,
} from '@/lib/discount';
import { priceParticipant } from '@/lib/question-pricing';
import { Button } from '@/components/ui/button';
import { ButtonLink } from '@/components/ui/button-link';
import { Field, describedBy } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ItemImage } from '@/components/item-image';
import { LoadingPill } from '@/components/ui/loading-pill';
import { QuestionField } from '@/components/question-fields';
import { StickySummaryBar } from '@/components/sticky-summary-bar';
import { TrustCard } from '@/components/trust-card';
import {
  emptyAnswerFor,
  evaluateCondition,
  type AnswerValue,
  type DietaryAnswer,
  type StoredCondition,
} from '@/lib/questions';

type CheckoutQuestion = {
  id: string;
  prompt: string;
  type: 'TEXT' | 'NUMBER' | 'RADIO' | 'CHECKBOX' | 'DIETARY';
  required: boolean;
  options: { label: string; description?: string; priceCents?: number }[];
  helpText?: string | null;
  minSelections?: number | null;
  maxSelections?: number | null;
  unitPriceCents?: number | null;
  showIf?: StoredCondition | null;
  sectionShowIf?: StoredCondition | null;
  sectionId?: string | null;
  defaultKey?: string | null;
};

type CheckoutSection = {
  id: string;
  title: string;
  description?: string | null;
  sortOrder: number;
  showIf?: StoredCondition | null;
};

type FetchedItem = {
  id: string;
  slug: string;
  name: string;
  imageUrl: string | null;
  stock: number | null;
  isEvent: boolean;
  paymentMode: 'INSTANT' | 'FREE' | 'INVOICE';
  invoiceSendMode: 'IMMEDIATE' | 'BATCH';
  leaderDiscount: boolean;
  variants: { id: string; name: string | null; priceCents: number }[];
  sections: CheckoutSection[];
  questions: CheckoutQuestion[];
};

type Answers = Record<string, Record<string, AnswerValue[]>>;

const EMPTY_DIETARY: DietaryAnswer = { chips: [], text: '' };
const QUESTION_ERROR_SUMMARY = 'Täytä puuttuvat tiedot.';

function answerFor(
  answers: Answers,
  itemId: string,
  question: CheckoutQuestion,
  participantIndex: number,
): AnswerValue {
  return answers[itemId]?.[question.id]?.[participantIndex] ?? emptyAnswerFor(question);
}

function isAnsweredValue(question: CheckoutQuestion, value: AnswerValue): boolean {
  if (question.type === 'DIETARY') {
    const dietary =
      value && typeof value === 'object' && !Array.isArray(value) ? value : EMPTY_DIETARY;
    return dietary.chips.length > 0 || dietary.text.trim() !== '';
  }
  if (question.type === 'CHECKBOX') return Array.isArray(value) && value.length > 0;
  return typeof value === 'string' && value.trim() !== '';
}

function visibleQuestionsForParticipant(
  item: FetchedItem,
  participantIndex: number,
  answers: Answers,
  variantName?: string | null,
): CheckoutQuestion[] {
  const visible: CheckoutQuestion[] = [];
  const answerMap: Record<string, AnswerValue> = {};
  for (const question of item.questions) {
    if (
      !evaluateCondition(question.sectionShowIf, answerMap, variantName) ||
      !evaluateCondition(question.showIf, answerMap, variantName)
    )
      continue;
    visible.push(question);
    answerMap[question.id] = answerFor(answers, item.id, question, participantIndex);
  }
  return visible;
}

function questionError(question: CheckoutQuestion, value: AnswerValue): string | null {
  const empty = !isAnsweredValue(question, value);

  if (question.type === 'DIETARY') {
    if (empty && question.required) {
      return 'Valitse vähintään yksi vaihtoehto tai kirjoita lisätiedot.';
    }
    return null;
  }

  if (question.type === 'CHECKBOX') {
    const selected = Array.isArray(value) ? value : [];
    const min = question.minSelections ?? 0;
    const max = question.maxSelections ?? null;
    if (selected.length === 0) {
      if (min > 0) {
        return `Valitse vähintään ${min} vaihtoehto${min > 1 ? 'a' : ''}.`;
      }
      if (question.required) return 'Valitse vähintään 1 vaihtoehto.';
    }
    if (min > 0 && selected.length < min) {
      return `Valitse vähintään ${min} vaihtoehto${min > 1 ? 'a' : ''}.`;
    }
    if (max !== null && selected.length > max) {
      return `Valitse enintään ${max} vaihtoehto${max > 1 ? 'a' : ''}.`;
    }
    return null;
  }

  if (question.type === 'RADIO') {
    if (empty && question.required) return 'Valitse yksi vaihtoehto.';
    return null;
  }

  if (question.type === 'NUMBER') {
    if (empty) return question.required ? 'Täytä tämä kenttä.' : null;
    const valueText = typeof value === 'string' ? value : '';
    if (!Number.isFinite(Number(valueText.replace(',', '.')))) {
      return 'Anna kelvollinen numero.';
    }
    return null;
  }

  if (empty && question.required) return 'Täytä tämä kenttä.';
  return null;
}

function questionErrorKey(itemId: string, participantIndex: number, questionId: string): string {
  return `${itemId}:${participantIndex}:${questionId}`;
}

function collectQuestionErrors(
  lines: {
    cartItem: { id: string; quantity: number };
    item: FetchedItem | undefined;
    variant?: { name: string | null } | undefined;
  }[],
  answers: Answers,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const { cartItem, item, variant } of lines) {
    if (!item || item.questions.length === 0) continue;
    for (let participantIndex = 0; participantIndex < cartItem.quantity; participantIndex++) {
      for (const question of visibleQuestionsForParticipant(
        item,
        participantIndex,
        answers,
        variant?.name ?? null,
      )) {
        const message = questionError(
          question,
          answerFor(answers, item.id, question, participantIndex),
        );
        if (message) {
          errors[questionErrorKey(item.id, participantIndex, question.id)] = message;
        }
      }
    }
  }
  return errors;
}

function participantDisplayName(
  item: FetchedItem,
  participantIndex: number,
  answers: Answers,
): string {
  const nameQuestion = item.questions.find((question) => question.defaultKey === 'participantName');
  if (!nameQuestion) return '';
  const value = answerFor(answers, item.id, nameQuestion, participantIndex);
  return typeof value === 'string' ? value.trim() : '';
}

type PricedParticipantPreview = {
  priceCents: number;
  baseCents: number;
  modifierCents: number;
  discountCents: number;
};

type PricedLinePreview = {
  /** The line's final charge: participant prices for events, discounted unit × quantity otherwise. */
  totalCents: number;
  /** Cents saved by the discount on this line. */
  discountCents: number;
  /** The line total before the discount (totalCents + discountCents). */
  subtotalCents: number;
  /** One entry per participant for events; empty for non-events. */
  participants: PricedParticipantPreview[];
};

/**
 * Client-side mirror of the server's line pricing. Non-events keep the old
 * per-unit discount; events are priced per participant from the visible
 * question answers so the preview matches what the checkout route charges.
 */
function priceCartLine(
  item: FetchedItem,
  variant: { name: string | null; priceCents: number },
  quantity: number,
  answers: Answers,
  discount: DiscountCodeLike | null,
): PricedLinePreview {
  const percentOff = discount && discountApplies(discount, item) ? discount.percentOff : 0;

  if (!item.isEvent) {
    const base = variant.priceCents;
    const discounted = discountedUnitCents(base, percentOff);
    const totalCents = discounted * quantity;
    const discountCents = (base - discounted) * quantity;
    return {
      totalCents,
      discountCents,
      subtotalCents: totalCents + discountCents,
      participants: [],
    };
  }

  const participants: PricedParticipantPreview[] = [];
  for (let participantIndex = 0; participantIndex < quantity; participantIndex++) {
    const participantAnswers: Record<string, AnswerValue> = {};
    for (const question of visibleQuestionsForParticipant(
      item,
      participantIndex,
      answers,
      variant.name,
    )) {
      participantAnswers[question.id] = answerFor(answers, item.id, question, participantIndex);
    }
    const priced = priceParticipant({
      basePriceCents: variant.priceCents,
      questions: item.questions,
      answers: participantAnswers,
      discountPercent: percentOff,
    });
    participants.push({
      priceCents: priced.priceCents,
      baseCents: priced.baseCents,
      modifierCents: priced.modifierCents,
      discountCents: priced.discountCents,
    });
  }

  const totalCents = participants.reduce((sum, participant) => sum + participant.priceCents, 0);
  const discountCents = participants.reduce(
    (sum, participant) => sum + participant.discountCents,
    0,
  );
  return { totalCents, discountCents, subtotalCents: totalCents + discountCents, participants };
}

function focusFirstInvalid() {
  const first = document.querySelector('[aria-invalid="true"]');
  if (!first) return;
  const candidate =
    first instanceof HTMLInputElement ||
    first instanceof HTMLTextAreaElement ||
    first instanceof HTMLSelectElement ||
    first instanceof HTMLButtonElement
      ? first
      : first.querySelector('input, textarea, select, button');
  if (!(candidate instanceof HTMLElement)) return;
  candidate.scrollIntoView({ behavior: 'smooth', block: 'center' });
  candidate.focus({ preventScroll: true });
}

const stripeConfigured = Boolean(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function CartShell({ initialUser }: { initialUser: { name: string; email: string } }) {
  const router = useRouter();
  const { items } = useCart();
  const [catalog, setCatalog] = useState<Map<string, FetchedItem>>(new Map());
  const [catalogLoadedFor, setCatalogLoadedFor] = useState<string | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [questionErrors, setQuestionErrors] = useState<Record<string, string>>({});
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [email, setEmail] = useState(initialUser.email);
  const [emailTouched, setEmailTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [codeInput, setCodeInput] = useState('');
  const [discount, setDiscount] = useState<DiscountCodeLike | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeNotice, setCodeNotice] = useState<string | null>(null);
  const [codeChecking, setCodeChecking] = useState(false);
  const checkoutRequestKey = useRef<string | null>(null);
  const checkoutGeneration = useRef(0);
  const catalogRequestId = useRef(0);
  const [paymentMethod, setPaymentMethod] = useState<'card' | 'deferred'>('card');
  const participantNamesPrefilled = useRef(false);

  const ids = useMemo(() => items.map((i) => i.id).sort(), [items]);
  const idsKey = ids.join(',');
  const catalogLoaded = catalogLoadedFor === idsKey;

  // Fetch fresh catalog rows for whatever is in the cart. Extracted so the
  // load-error state can retry the same request.
  const loadCatalog = useCallback(() => {
    if (ids.length === 0) return;
    const requestId = ++catalogRequestId.current;
    fetch(`/api/items?ids=${ids.map(encodeURIComponent).join(',')}`)
      .then((r) => r.json())
      .then((data: { items?: FetchedItem[] }) => {
        if (catalogRequestId.current !== requestId) return;
        setCatalog(new Map((data.items ?? []).map((item) => [item.id, item])));
        setCatalogLoadedFor(idsKey);
        setCatalogError(null);
      })
      .catch(() => {
        if (catalogRequestId.current !== requestId) return;
        setCatalogError('Tuotteiden tietoja ei voitu ladata.');
      });
  }, [ids, idsKey]);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  const lines = items.flatMap((cartItem) => {
    const item = catalog.get(cartItem.id);
    const variant =
      item?.variants.find((candidate) => candidate.id === cartItem.variantId) ??
      (item?.variants.length === 1 ? item.variants[0] : undefined);
    return [{ cartItem, item, variant }];
  });

  // The auto-remove notice clears on the next cart change. Declared before the
  // auto-remove effect so that when both run in the same commit the removal
  // message set below wins.
  useEffect(() => {
    setCodeNotice(null);
  }, [idsKey]);

  // A leader-only code only applies while the cart still has an eligible line.
  // If the cart changes so none is left, drop the code and explain why. An
  // empty cart has no eligible line and needs no catalog wait, so only wait for
  // the catalog while there are still ids to resolve.
  useEffect(() => {
    if (!discount) return;
    if (ids.length > 0 && !catalogLoaded) return;
    const eligible = discountUsableForItems(discount, lines.map(({ item }) => item ?? {}));
    if (!eligible) {
      setDiscount(null);
      setCodeInput('');
      setCodeNotice(leaderDiscountRemovedMessage(discount.code));
    }
  }, [discount, catalogLoaded, ids.length, lines]);

  // Client preview of the server's line pricing (UX only - checkout
  // re-validates prices, stock and answers against the database).
  const pricedLines = useMemo(
    () =>
      lines.map(({ cartItem, item, variant }) =>
        item && variant
          ? priceCartLine(item, variant, cartItem.quantity, answers, discount)
          : { totalCents: 0, discountCents: 0, subtotalCents: 0, participants: [] },
      ),
    [lines, answers, discount],
  );
  const totalCents = pricedLines.reduce((sum, line) => sum + line.totalCents, 0);
  const discountCents = pricedLines.reduce((sum, line) => sum + line.discountCents, 0);
  const subtotalCents = totalCents + discountCents;

  const eventOnly = lines.length > 0 && lines.every(({ item }) => item?.isEvent === true);
  const hasInvalidVariant = lines.some(({ item, variant }) => item && !variant);
  const firstPaymentMode = lines[0]?.item?.paymentMode;
  const eventPaymentMode: 'INSTANT' | 'FREE' | 'INVOICE' | null =
    eventOnly &&
    firstPaymentMode &&
    lines.every(({ item }) => item?.paymentMode === firstPaymentMode)
      ? firstPaymentMode
      : null;
  const mixedEventPaymentModes = eventOnly && eventPaymentMode === null;
  const invoiceFlow = eventOnly && eventPaymentMode === 'INVOICE';
  const priceUnknown = lines.some(
    ({ cartItem, item, variant }) =>
      item != null &&
      priceUnknownFromQuestions(
        item,
        answers[item.id] ?? {},
        cartItem.quantity,
        variant?.name ?? null,
      ),
  );
  const invoiceUnknown = invoiceFlow && priceUnknown;
  const invoiceFree = invoiceFlow && !priceUnknown && totalCents === 0;
  const emailRequired = invoiceFlow && !invoiceFree;
  const batchInvoicing =
    invoiceFlow && lines.every(({ item }) => item?.invoiceSendMode === 'BATCH');
  const mixedInvoiceSendModes =
    eventPaymentMode === 'INVOICE' &&
    lines.some(({ item }) => item?.invoiceSendMode !== lines[0]?.item?.invoiceSendMode);
  const deferredCheckout =
    eventOnly && eventPaymentMode === 'INSTANT' && paymentMethod === 'deferred';
  const hasQuestions = lines.some(({ item }) => item && item.questions.length > 0);
  const emailInvalid = emailRequired
    ? !EMAIL_RE.test(email.trim())
    : email.trim() !== '' && !EMAIL_RE.test(email);
  const showEmailError = emailTouched && emailInvalid;

  // A signed-in user's details are the convenient default, but only fill empty
  // fields once so changing the cart or editing a field never overwrites input.
  useEffect(() => {
    if (!catalogLoaded || !initialUser.name.trim() || participantNamesPrefilled.current) return;
    setAnswers((prev) => {
      const next = { ...prev };
      for (const { cartItem } of lines) {
        const item = catalog.get(cartItem.id);
        const participantQuestion = item?.questions.find(
          (question) => question.defaultKey === 'participantName',
        );
        if (!item || !participantQuestion) continue;
        const itemAnswers = { ...(next[item.id] ?? {}) };
        const values = [...(itemAnswers[participantQuestion.id] ?? [])];
        if (!values[0]) values[0] = initialUser.name;
        itemAnswers[participantQuestion.id] = values;
        next[item.id] = itemAnswers;
      }
      return next;
    });
    participantNamesPrefilled.current = true;
  }, [catalog, catalogLoaded, initialUser.name, lines]);

  const isFreeEvent = eventOnly && eventPaymentMode === 'FREE';
  const freeEventRegistration =
    eventOnly &&
    !mixedEventPaymentModes &&
    catalogLoaded &&
    !hasInvalidVariant &&
    (eventPaymentMode === 'FREE' || (totalCents === 0 && !invoiceUnknown));
  const ctaLabel =
    invoiceFree || isFreeEvent
      ? 'Ilmoittaudu (maksuton)'
      : invoiceFlow
        ? 'Ilmoittaudu'
        : deferredCheckout
          ? 'Ilmoittaudu ja maksa myöhemmin'
          : 'Siirry maksamaan';
  const showStickyCta =
    stripeConfigured || deferredCheckout || freeEventRegistration || invoiceFlow;

  async function applyCode() {
    const code = normalizeCode(codeInput);
    if (!code) return;
    setCodeNotice(null);
    setCodeError(null);
    setCodeChecking(true);
    try {
      const res = await fetch(
        `/api/discount?code=${encodeURIComponent(code)}&ids=${encodeURIComponent(ids.join(','))}`,
      );
      const data = (await res.json()) as { discount?: DiscountCodeLike; error?: string };
      if (!res.ok || !data.discount) {
        setDiscount(null);
        setCodeError(data.error ?? 'Alennuskoodi ei kelpaa.');
        return;
      }
      setDiscount(data.discount);
      setCodeInput(data.discount.code);
    } catch {
      setCodeError('Koodin tarkistus epäonnistui. Yritä uudelleen.');
    } finally {
      setCodeChecking(false);
    }
  }

  function removeCode() {
    setDiscount(null);
    setCodeInput('');
    setCodeError(null);
    setCodeNotice(null);
  }

  function setAnswer(
    itemId: string,
    questionId: string,
    participantIndex: number,
    value: AnswerValue,
  ) {
    setAnswers((prev) => {
      const values = [...(prev[itemId]?.[questionId] ?? [])];
      values[participantIndex] = value;
      return {
        ...prev,
        [itemId]: { ...prev[itemId], [questionId]: values },
      };
    });

    const question = catalog.get(itemId)?.questions.find((entry) => entry.id === questionId);
    if (!question) return;
    const key = questionErrorKey(itemId, participantIndex, questionId);
    const message = questionError(question, value);
    setQuestionErrors((prev) => {
      if (!message) {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      }
      if (prev[key] === message) return prev;
      return { ...prev, [key]: message };
    });
  }

  function choosePaymentMethod(next: 'card' | 'deferred') {
    if (next === paymentMethod) return;
    setPaymentMethod(next);
    setLoading(false);
    checkoutGeneration.current += 1;
    setError(null);
  }

  const goToCheckout = useCallback(async () => {
    setError(null);
    setEmailTouched(true);
    const mixedModes =
      lines.length > 0 &&
      lines.every(({ item }) => item?.isEvent === true) &&
      lines.some(({ item }) => item?.paymentMode !== lines[0]?.item?.paymentMode);
    if (mixedModes) {
      setError(
        'Korissa on tapahtumia, joilla on eri maksutapa. Ilmoittaudu yhteen tapahtumaan kerrallaan.',
      );
      return;
    }
    const mixedSendModes =
      lines.length > 0 &&
      lines.every(({ item }) => item?.isEvent === true) &&
      lines.every(({ item }) => item?.paymentMode === 'INVOICE') &&
      lines.some(({ item }) => item?.invoiceSendMode !== lines[0]?.item?.invoiceSendMode);
    if (mixedSendModes) {
      setError(
        'Korissa on tapahtumia, joilla on eri laskutustapa. Ilmoittaudu yhteen tapahtumaan kerrallaan.',
      );
      return;
    }
    const invalidEmail = emailRequired
      ? !EMAIL_RE.test(email.trim())
      : email.trim() !== '' && !EMAIL_RE.test(email);
    if (invalidEmail) return;
    if (lines.length === 0 || lines.some(({ item }) => !item)) {
      setError('Jokin korin tuotteista ei ole enää myynnissä. Poista se korista.');
      return;
    }
    if (hasInvalidVariant) {
      setError(
        'Jokin tuotteen vaihtoehto ei ole enää saatavilla. Poista tuote korista ja lisää se uudelleen.',
      );
      return;
    }
    const nextQuestionErrors = collectQuestionErrors(lines, answers);
    if (Object.keys(nextQuestionErrors).length > 0) {
      setQuestionErrors(nextQuestionErrors);
      setError(QUESTION_ERROR_SUMMARY);
      setCollapsedSections((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const { cartItem, item, variant } of lines) {
          if (!item) continue;
          for (let participantIndex = 0; participantIndex < cartItem.quantity; participantIndex++) {
            for (const question of visibleQuestionsForParticipant(
              item,
              participantIndex,
              answers,
              variant?.name ?? null,
            )) {
              const key = questionErrorKey(item.id, participantIndex, question.id);
              if (!nextQuestionErrors[key] || !question.sectionId) continue;
              const collapseKey = `${item.id}:${participantIndex}:${question.sectionId}`;
              if (collapseKey in next) {
                delete next[collapseKey];
                changed = true;
              }
            }
          }
        }
        return changed ? next : prev;
      });
      window.setTimeout(focusFirstInvalid, 0);
      return;
    }
    setQuestionErrors({});
    const decision = resolveCartPaymentMethod({
      invoiceFlow,
      priceUnknown,
      totalCents,
      deferred: deferredCheckout,
    });
    if ('blocked' in decision) {
      setError('Valitse hintaan vaikuttavat vaihtoehdot ennen ilmoittautumista.');
      return;
    }
    trackEcommerce('begin_checkout', {
      currency: 'EUR',
      value: centsToEuros(totalCents),
      items: lines.flatMap(({ cartItem, item, variant }) =>
        item && variant
          ? [
              toAnalyticsItem({
                id: item.id,
                name: item.name,
                priceCents: variant.priceCents,
                quantity: cartItem.quantity,
              }),
            ]
          : [],
      ),
    });
    setLoading(true);
    const requestKey = checkoutRequestKey.current ?? crypto.randomUUID();
    checkoutRequestKey.current = requestKey;
    const requestGeneration = checkoutGeneration.current;
    try {
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: items.map((i) => ({
            id: i.id,
            variantId: i.variantId,
            quantity: i.quantity,
          })),
          answers,
          name: initialUser.name.trim() || undefined,
          // A child’s account email must not become the parent’s receipt
          // address when the parent-payment flow is selected.
          email: deferredCheckout ? undefined : email.trim() || undefined,
          discountCode: discount?.code,
          paymentMethod: decision.method,
          requestKey,
        }),
      });
      const data = (await res.json()) as {
        paymentMethod?: 'elements' | 'invoice' | 'deferred_event' | 'free';
        clientSecret?: string | null;
        orderId?: string;
        paymentAccessToken?: string | null;
        invoiceAccessToken?: string | null;
        paymentToken?: string | null;
        invoiceUrl?: string | null;
        invoicePdfUrl?: string | null;
        error?: string;
      };
      if (checkoutGeneration.current !== requestGeneration) return;
      if (!res.ok) {
        checkoutRequestKey.current = null;
        setError(data.error ?? 'Maksua ei voitu aloittaa. Yritä uudelleen.');
        return;
      }
      if (data.paymentMethod === 'deferred_event' && data.paymentToken) {
        requestCartClear();
        router.push(`/event-payment/${encodeURIComponent(data.paymentToken)}`);
        return;
      }
      if (data.paymentMethod === 'free' && data.orderId) {
        requestCartClear();
        router.push(`/success?order_id=${encodeURIComponent(data.orderId)}`);
        return;
      }
      if (data.paymentMethod === 'invoice' && data.invoiceAccessToken) {
        requestCartClear();
        router.push(`/invoice/success?token=${encodeURIComponent(data.invoiceAccessToken)}`);
        return;
      }
      if (data.paymentMethod === 'elements' && data.clientSecret) {
        if (!data.orderId || !isPaymentAccessToken(data.paymentAccessToken)) {
          setError('Maksua ei voitu aloittaa. Yritä uudelleen.');
          return;
        }
        rememberPaymentAccessToken(data.orderId, data.paymentAccessToken);
        router.push(`/checkout?orderId=${encodeURIComponent(data.orderId)}`);
        return;
      }
      if (!data.clientSecret) {
        setError('Maksua ei voitu aloittaa. Yritä uudelleen.');
        return;
      }
    } catch {
      if (checkoutGeneration.current !== requestGeneration) return;
      setError('Maksua ei voitu aloittaa. Tarkista yhteys ja yritä uudelleen.');
    } finally {
      if (checkoutGeneration.current === requestGeneration) setLoading(false);
    }
  }, [
    answers,
    deferredCheckout,
    discount,
    email,
    emailRequired,
    initialUser.name,
    invoiceFlow,
    items,
    lines,
    hasInvalidVariant,
    priceUnknown,
    router,
    totalCents,
  ]);

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-lg border border-dashed bg-card px-6 py-16 text-center">
        <ShoppingCart className="size-10 text-muted-foreground" />
        <div>
          <h2 className="text-lg font-bold">Ostoskori on tyhjä</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Korissa näkyvät valitsemasi tuotteet ja tapahtumailmoittautumiset.
          </p>
        </div>
        <ButtonLink href="/" variant="cta">
          Tutustu tuotteisiin
        </ButtonLink>
      </div>
    );
  }

  return (
    <>
      {lines.length === 1 && (
        <p className="mb-4 rounded-md border bg-card px-4 py-3 text-sm">
          Haluatko ostaa useita tuotteita?{' '}
          <Link href="/" className="font-semibold text-primary underline underline-offset-2">
            Jatka ostoksia etusivulla
          </Link>
        </p>
      )}
      {hasQuestions && <p className="mb-3 text-sm text-muted-foreground">* – pakollinen</p>}
      <div className="grid gap-6 pb-24 lg:grid-cols-[minmax(0,1fr)_400px] lg:pb-0">
        {/* Lines */}
        <div className="space-y-3">
          {lines.map(({ cartItem, item, variant }, lineIndex) => {
            const priced = pricedLines[lineIndex];
            const stock = item?.stock ?? null;
            const atStock = stock !== null && cartItem.quantity >= stock;
            const stockHintId = `stock-cap-${cartItem.id}-${cartItem.variantId ?? 'default'}`;
            return (
              <div
                key={`${cartItem.id}:${cartItem.variantId ?? ''}`}
                className="rounded-lg border bg-card p-3 shadow-sm sm:p-4"
              >
                <div className="flex items-start gap-3 sm:gap-4">
                  <Link href={item ? `/${item.slug}` : '#'} className="w-16 shrink-0 sm:w-20">
                    <ItemImage src={item?.imageUrl} alt={item?.name ?? 'Tuote'} />
                  </Link>
                  <div className="min-w-0 flex-1">
                    {item ? (
                      <>
                        <Link href={`/${item.slug}`} className="font-medium hover:underline">
                          {item.name}
                        </Link>
                        <p className="text-sm text-muted-foreground">
                          {variant
                            ? item.isEvent && item.paymentMode === 'FREE'
                              ? 'Maksuton ilmoittautuminen'
                              : priceFromQuestions(item)
                                ? 'Hinta määräytyy valintojen mukaan'
                                : `${formatCents(variant.priceCents)} / kpl`
                            : 'Vaihtoehto ei ole enää saatavilla'}
                          {variant?.name ? ` - ${variant.name}` : ''}
                        </p>
                        {!item.isEvent && stock !== null && (
                          <p id={stockHintId} className="sr-only">
                            Enintään {stock} kpl varastossa.
                          </p>
                        )}
                        {!item.isEvent && stock !== null && stock <= 3 && (
                          <p
                            aria-live="polite"
                            className={
                              stock === 0
                                ? 'text-xs font-medium text-destructive'
                                : 'text-xs font-medium text-warning'
                            }
                          >
                            {stock === 0 ? 'Loppu varastosta' : `Vain ${stock} jäljellä`}
                          </p>
                        )}
                      </>
                    ) : catalogLoaded ? (
                      <>
                        <p className="font-medium">Tuote ei ole enää myynnissä</p>
                        <p className="text-sm text-muted-foreground">
                          Poista tuote korista, jotta voit jatkaa.
                        </p>
                      </>
                    ) : (
                      <>
                        <LoadingPill className="h-5 w-40 max-w-full bg-muted" />
                        <LoadingPill className="mt-1.5 h-4 w-24 bg-muted" />
                      </>
                    )}
                    <div className="mt-2 flex items-center gap-3">
                      <div className="flex h-11 items-center rounded-md border border-input bg-background sm:h-8">
                        <button
                          type="button"
                          aria-label="Vähennä"
                          className="tap-target flex h-full w-11 items-center justify-center text-muted-foreground hover:text-foreground sm:w-8"
                          onClick={() =>
                            cartStore.setQuantity(
                              cartItem.id,
                              cartItem.quantity - 1,
                              cartItem.variantId,
                            )
                          }
                        >
                          <Minus className="size-3.5" />
                        </button>
                        <span className="w-8 text-center text-sm" aria-live="polite">
                          {cartItem.quantity}
                        </span>
                        <button
                          type="button"
                          aria-label="Lisää"
                          aria-describedby={
                            !item?.isEvent && stock !== null ? stockHintId : undefined
                          }
                          disabled={atStock}
                          className="tap-target flex h-full w-11 items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-40 disabled:hover:text-muted-foreground sm:w-8"
                          onClick={() =>
                            cartStore.setQuantity(
                              cartItem.id,
                              cartItem.quantity + 1,
                              cartItem.variantId,
                            )
                          }
                        >
                          <Plus className="size-3.5" />
                        </button>
                      </div>
                      {item && (
                        <span className="text-sm font-semibold">
                          {variant
                            ? formatCents(
                                item.isEvent
                                  ? priced.totalCents
                                  : variant.priceCents * cartItem.quantity,
                              )
                            : '–'}
                        </span>
                      )}
                      <button
                        type="button"
                        aria-label="Poista korista"
                        className="tap-target ml-auto flex items-center justify-center text-muted-foreground transition-colors hover:text-destructive"
                        onClick={() => cartStore.remove(cartItem.id, cartItem.variantId)}
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Checkout questions span the full card width so inputs have room on mobile. */}
                {item && item.questions.length > 0 && (
                  <div className="mt-4 space-y-3 border-t pt-4">
                    {Array.from({ length: cartItem.quantity }).map((_, participantIndex) => {
                      const visible = visibleQuestionsForParticipant(
                        item,
                        participantIndex,
                        answers,
                        variant?.name ?? null,
                      );
                      if (visible.length === 0) return null;
                      const participantPrice = priced.participants[participantIndex];
                      const answeredCount = visible.filter((question) =>
                        isAnsweredValue(
                          question,
                          answerFor(answers, item.id, question, participantIndex),
                        ),
                      ).length;
                      const totalQuestions = visible.length;
                      const displayName = participantDisplayName(item, participantIndex, answers);
                      const showHeader = item.isEvent || cartItem.quantity > 1;
                      const showProgress = showHeader;
                      const sections = [...item.sections].sort((a, b) => a.sortOrder - b.sortOrder);
                      const sectionIds = new Set(sections.map((section) => section.id));
                      const unsectioned = visible.filter(
                        (question) => !question.sectionId || !sectionIds.has(question.sectionId),
                      );
                      const grouped = sections
                        .map((section) => ({
                          section,
                          questions: visible.filter(
                            (question) => question.sectionId === section.id,
                          ),
                        }))
                        .filter((group) => group.questions.length > 0);

                      const renderQuestion = (question: CheckoutQuestion) => {
                        const errorKey = questionErrorKey(item.id, participantIndex, question.id);
                        return (
                          <QuestionField
                            key={question.id}
                            idPrefix={`q-${item.id}-${participantIndex}-${question.id}`}
                            question={question}
                            value={answerFor(answers, item.id, question, participantIndex)}
                            error={questionErrors[errorKey]}
                            onChange={(next) =>
                              setAnswer(item.id, question.id, participantIndex, next)
                            }
                          />
                        );
                      };

                      return (
                        <div
                          key={participantIndex}
                          className={
                            cartItem.quantity > 1
                              ? 'space-y-4 rounded-md border bg-background/50 p-3 sm:p-4'
                              : 'space-y-4'
                          }
                        >
                          {showHeader && (
                            <div className="space-y-2">
                              <div className="flex flex-wrap items-baseline justify-between gap-2">
                                <p className="text-sm font-semibold">
                                  {displayName ||
                                    `${item.isEvent ? 'Osallistuja' : 'Tuote'} ${
                                      participantIndex + 1
                                    }`}
                                </p>
                                <div className="flex items-baseline gap-3">
                                  {showProgress && (
                                    <span
                                      className="text-xs text-muted-foreground"
                                      aria-live="polite"
                                    >
                                      {answeredCount}/{totalQuestions} vastattu
                                    </span>
                                  )}
                                  {participantPrice && (
                                    <span className="text-sm font-semibold">
                                      Yhteensä {formatCents(participantPrice.priceCents)}
                                    </span>
                                  )}
                                </div>
                              </div>
                              {showProgress && (
                                <div
                                  className="h-2 overflow-hidden rounded-full bg-muted"
                                  role="progressbar"
                                  aria-label="Vastausten edistyminen"
                                  aria-valuemin={0}
                                  aria-valuemax={totalQuestions}
                                  aria-valuenow={answeredCount}
                                >
                                  <div
                                    className="h-full rounded-full bg-success transition-[width]"
                                    style={{
                                      width: `${Math.round(
                                        (answeredCount / totalQuestions) * 100,
                                      )}%`,
                                    }}
                                  />
                                </div>
                              )}
                              {participantPrice &&
                                (participantPrice.modifierCents !== 0 ||
                                  participantPrice.discountCents > 0) && (
                                  <p className="text-xs text-muted-foreground">
                                    {formatCents(participantPrice.baseCents)}
                                    {participantPrice.modifierCents !== 0 && (
                                      <>
                                        {' '}
                                        {participantPrice.modifierCents > 0 ? '+' : '−'}
                                        {formatCents(Math.abs(participantPrice.modifierCents))}
                                      </>
                                    )}
                                    {participantPrice.discountCents > 0 && (
                                      <> − {formatCents(participantPrice.discountCents)}</>
                                    )}
                                  </p>
                                )}
                            </div>
                          )}
                          {sections.length === 0 ? (
                            <div className="space-y-4">{visible.map(renderQuestion)}</div>
                          ) : (
                            <div className="space-y-3">
                              {grouped.map(({ section, questions }) => {
                                const collapseKey = `${item.id}:${participantIndex}:${section.id}`;
                                const collapsed = Boolean(collapsedSections[collapseKey]);
                                return (
                                  <div
                                    key={section.id}
                                    className="border-t pt-3 first:border-t-0 first:pt-0"
                                  >
                                    <button
                                      type="button"
                                      aria-expanded={!collapsed}
                                      className="flex w-full items-center gap-2 rounded-md py-1 text-left"
                                      onClick={() =>
                                        setCollapsedSections((prev) => ({
                                          ...prev,
                                          [collapseKey]: !prev[collapseKey],
                                        }))
                                      }
                                    >
                                      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                        {section.title}
                                      </span>
                                      <span className="ml-auto text-xs text-muted-foreground">
                                        {questions.length} kysymystä
                                      </span>
                                      {collapsed ? (
                                        <ChevronRight
                                          aria-hidden="true"
                                          className="size-3.5 text-muted-foreground"
                                        />
                                      ) : (
                                        <ChevronDown
                                          aria-hidden="true"
                                          className="size-3.5 text-muted-foreground"
                                        />
                                      )}
                                    </button>
                                    {section.description && (
                                      <p className="mb-2 mt-0.5 text-xs text-muted-foreground">
                                        {section.description}
                                      </p>
                                    )}
                                    {!collapsed && (
                                      <div className="space-y-4">
                                        {questions.map(renderQuestion)}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                              {unsectioned.length > 0 && (
                                <div className="border-t pt-3">
                                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                    Muut tiedot
                                  </p>
                                  <div className="mt-2 space-y-4">
                                    {unsectioned.map(renderQuestion)}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
          {catalogError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <span>{catalogError}</span>
              <Button type="button" variant="outline" size="sm" onClick={loadCatalog}>
                Yritä uudelleen
              </Button>
            </div>
          )}
        </div>

        {/* Summary */}
        <div className="h-fit space-y-4 rounded-lg border bg-card p-4 shadow-sm sm:p-5">
          <h2 className="text-lg font-bold">Yhteenveto</h2>

          {/* Discount code */}
          <div className="space-y-2 border-b pb-4">
            <Label htmlFor="discount-code">Alennuskoodi</Label>
            {discount ? (
              <div className="flex items-center justify-between gap-2 rounded-md bg-primary/10 px-3 py-2 text-sm">
                <span>
                  <span className="font-mono font-semibold">{discount.code}</span>
                  <span className="ml-1 text-muted-foreground">−{discount.percentOff} %</span>
                </span>
                <button
                  type="button"
                  className="text-muted-foreground underline-offset-2 hover:text-destructive hover:underline"
                  onClick={removeCode}
                >
                  Poista
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <Input
                  id="discount-code"
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      applyCode();
                    }
                  }}
                  placeholder="Syötä alennuskoodi"
                  spellCheck={false}
                  autoCapitalize="characters"
                  aria-invalid={codeError ? true : undefined}
                  aria-describedby={codeError ? 'discount-code-error' : undefined}
                  className="font-mono uppercase"
                />
                <Button
                  type="button"
                  variant="secondary"
                  disabled={codeChecking || !codeInput.trim()}
                  onClick={applyCode}
                >
                  {codeChecking ? <LoadingPill className="bg-current/25" /> : 'Käytä'}
                </Button>
              </div>
            )}
            {codeError && (
              <p id="discount-code-error" className="text-xs text-destructive" role="alert">
                {codeError}
              </p>
            )}
            {codeNotice && (
              <p className="text-xs text-muted-foreground" role="status">
                {codeNotice}
              </p>
            )}
          </div>

          <div className="space-y-1.5 text-sm">
            {isFreeEvent || invoiceFree ? (
              <div className="flex items-center justify-between">
                <span>Ilmoittautuminen</span>
                <span className="text-lg font-bold">Maksuton</span>
              </div>
            ) : invoiceUnknown ? (
              <div className="flex items-center justify-between">
                <span>Yhteensä</span>
                <span className="max-w-[60%] text-right text-sm font-medium text-muted-foreground">
                  Hinta määräytyy valintojen mukaan
                </span>
              </div>
            ) : discountCents > 0 ? (
              <>
                <div className="flex items-center justify-between text-muted-foreground">
                  <span>Välisumma</span>
                  <span>{formatCents(subtotalCents)}</span>
                </div>
                <div className="flex items-center justify-between text-primary">
                  <span>Alennus ({discount?.code})</span>
                  <span>−{formatCents(discountCents)}</span>
                </div>
                <div className="flex items-center justify-between pt-1 font-bold">
                  <span>Yhteensä</span>
                  <span className="text-lg">{formatCents(totalCents)}</span>
                </div>
              </>
            ) : (
              <div className="flex items-center justify-between">
                <span>Yhteensä</span>
                <span className="text-lg font-bold">{formatCents(totalCents)}</span>
              </div>
            )}
          </div>

          <TrustCard />

          <div className="space-y-3 border-t pt-4">
            <Field
              label={
                invoiceFree
                  ? 'Sähköposti (kuitti lähetetään tähän)'
                  : invoiceFlow
                    ? batchInvoicing
                      ? 'Sähköposti (lasku lähetetään myöhemmin tähän)'
                      : 'Sähköposti (lasku lähetetään tähän)'
                    : 'Sähköposti (kuitti lähetetään tähän)'
              }
              htmlFor="email"
              required={emailRequired}
              error={showEmailError ? 'Anna kelvollinen sähköpostiosoite.' : undefined}
            >
              <Input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onBlur={() => setEmailTouched(true)}
                placeholder={deferredCheckout ? 'vanhempi@example.com' : 'etunimi@example.com'}
                aria-invalid={showEmailError || undefined}
                aria-required={emailRequired || undefined}
                aria-describedby={describedBy('email', { error: showEmailError })}
              />
            </Field>
          </div>

          {eventOnly &&
            eventPaymentMode === 'INSTANT' &&
            catalogLoaded &&
            !freeEventRegistration && (
              <fieldset className="space-y-2 border-t pt-4">
                <legend className="text-sm font-medium">Maksutapa</legend>
                <label className="flex cursor-pointer items-start gap-2 text-sm">
                  <input
                    type="radio"
                    name="payment-method"
                    className="mt-0.5 size-4 accent-[hsl(244,51%,24%)]"
                    checked={paymentMethod === 'card'}
                    onChange={() => choosePaymentMethod('card')}
                  />
                  <span>
                    <span className="font-medium">Maksa nyt</span>
                  </span>
                </label>
                <label className="flex cursor-pointer items-start gap-2 text-sm">
                  <input
                    type="radio"
                    name="payment-method"
                    className="mt-0.5 size-4 accent-[hsl(244,51%,24%)]"
                    checked={paymentMethod === 'deferred'}
                    onChange={() => choosePaymentMethod('deferred')}
                  />
                  <span>
                    <span className="font-medium">Maksa myöhemmin</span>
                    <span className="block text-xs text-muted-foreground">
                      Saat jaettavan maksulinkin.
                    </span>
                  </span>
                </label>
              </fieldset>
            )}

          {mixedEventPaymentModes && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              Korissa on tapahtumia, joilla on eri maksutapa. Ilmoittaudu yhteen tapahtumaan
              kerrallaan.
            </p>
          )}

          {mixedInvoiceSendModes && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              Korissa on tapahtumia, joilla on eri laskutustapa. Ilmoittaudu yhteen tapahtumaan
              kerrallaan.
            </p>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {error}
            </p>
          )}

          {!deferredCheckout &&
          !freeEventRegistration &&
          !invoiceFlow &&
          !stripeConfigured &&
          !mixedEventPaymentModes ? (
            <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
              Verkkomaksaminen ei ole juuri nyt käytössä. Ota yhteyttä ylläpitoon.
              {eventOnly && ' Voit myös valita vanhemman maksaman maksuohjeen.'}
            </p>
          ) : (
            <Button
              variant="cta"
              size="lg"
              className="hidden w-full lg:inline-flex"
              disabled={
                loading || lines.length === 0 || mixedEventPaymentModes || mixedInvoiceSendModes
              }
              onClick={goToCheckout}
            >
              {loading ? <LoadingPill className="bg-current/25" /> : ctaLabel}
            </Button>
          )}
          {!mixedEventPaymentModes && !mixedInvoiceSendModes && (
            <p className="text-center text-xs text-muted-foreground">
              {isFreeEvent || invoiceFree
                ? 'Tämä tapahtuma on maksuton. Ilmoittautuminen vahvistetaan heti.'
                : invoiceFlow
                  ? batchInvoicing
                    ? 'Lasku lähetetään myöhemmin sähköpostiisi PDF-liitteenä. Ilmoittautuminen vahvistuu, kun lasku on maksettu.'
                    : 'Saat laskun sähköpostiisi PDF-liitteenä. Ilmoittautuminen vahvistuu, kun lasku on maksettu.'
                  : deferredCheckout
                    ? 'Ilmoittautuminen vahvistuu vasta kun tapahtuma on maksettu.'
                    : eventOnly
                      ? 'Maksat tapahtuman verkossa. Tapahtumatuotteen ostaminen toimii samalla ilmoittautumisena. Saat kuitin sähköpostiisi.'
                      : 'Maksat tuotteen verkossa ja noudat sen kokouksessa ryhmänjohtajalta tai erikseen sovittuna aikana kololta. Saat kuitin sähköpostiisi.'}
            </p>
          )}
        </div>
      </div>
      {showStickyCta && (
        <StickySummaryBar
          totalCents={totalCents}
          ctaLabel={ctaLabel}
          onCta={goToCheckout}
          disabled={
            loading || lines.length === 0 || mixedEventPaymentModes || mixedInvoiceSendModes
          }
          loading={loading}
          free={isFreeEvent || invoiceFree}
          unknownLabel={invoiceUnknown ? 'Määräytyy valinnoista' : undefined}
        />
      )}
    </>
  );
}
