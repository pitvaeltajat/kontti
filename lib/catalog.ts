import type { Prisma } from '@prisma/client';
import { format } from 'date-fns';
import { fi } from 'date-fns/locale';
import {
  questionsCanAddPrice,
  hasUnansweredPriceQuestion,
  type AnswerInput,
  type ItemQuestionLike,
} from '@/lib/questions';

/** How long after an event ends before the admin marks it as over. */
const EVENT_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

/** The catalog displays the lowest active variation price for an item. */
export function lowestVariantPrice(variants: { priceCents: number }[]): number {
  return variants.length > 0 ? Math.min(...variants.map((variant) => variant.priceCents)) : 0;
}

/**
 * Where-filter for items the public shop lists (front page, category pages,
 * header). An item shows when it is active, not manually hidden, and, if it is
 * an event, while registration is still open: until its registration deadline,
 * or until it ends when no deadline is set. Items excluded here are still
 * reachable and buyable at their direct /<slug> link; only the listings drop
 * them.
 */
export function listedItemWhere(now: Date = new Date()): Prisma.ItemWhereInput {
  return {
    active: true,
    hidden: false,
    OR: [
      { isEvent: false },
      { isEvent: true, registrationDeadline: { gte: now } },
      { isEvent: true, registrationDeadline: null, endsAt: { gte: now } },
      { isEvent: true, registrationDeadline: null, endsAt: null },
    ],
  };
}

/**
 * Group items under their category, keeping the category order except that
 * categories containing an event sort first. Empty categories are kept here;
 * callers filter `.filter((category) => category.items.length > 0)` for the
 * visible set.
 */
export function groupCatalog<
  C extends { id: string },
  I extends { categoryId: string; isEvent?: boolean },
>(categories: C[], items: I[]): (C & { items: I[] })[] {
  return categories
    .map((category) => ({
      ...category,
      items: items.filter((item) => item.categoryId === category.id),
    }))
    .sort((a, b) => {
      const aEvent = a.items.some((item) => item.isEvent);
      const bEvent = b.items.some((item) => item.isEvent);
      if (aEvent && !bEvent) return -1;
      if (!aEvent && bEvent) return 1;
      return 0;
    });
}

/** True once an event ended more than a week ago (used by the admin events list). */
export function isEventOver(endsAt: Date | null | undefined, now: Date = new Date()): boolean {
  return endsAt != null && endsAt.getTime() < now.getTime() - EVENT_GRACE_MS;
}

/** Stock wording shared by the storefront surfaces (item card, item page, cart). */
export function itemStockLabel(stock: number | null): string {
  if (stock === 0) return 'Loppu varastosta';
  if (stock === null) return 'Saatavilla';
  return `${stock} varastossa`;
}

/** "28.11.2026" or "28.11.2026 – 29.11.2026" for display; empty without dates. */
export function formatEventDates(
  startsAt: Date | null | undefined,
  endsAt: Date | null | undefined,
): string {
  const fmt = (d: Date) => format(d, 'd.M.yyyy', { locale: fi });
  if (startsAt && endsAt) {
    return startsAt.getTime() === endsAt.getTime()
      ? fmt(startsAt)
      : `${fmt(startsAt)} – ${fmt(endsAt)}`;
  }
  if (startsAt) return fmt(startsAt);
  if (endsAt) return fmt(endsAt);
  return '';
}

/**
 * True when an item's price is determined by its checkout questions: a paid
 * event (not FREE) whose active variants are all 0 € and whose questions can
 * add a price. Such items hide their price tag on the storefront and cart.
 */
export function priceFromQuestions(item: {
  isEvent: boolean;
  paymentMode: string;
  variants: { priceCents: number }[];
  questions: ItemQuestionLike[];
}): boolean {
  return (
    item.isEvent &&
    item.paymentMode !== 'FREE' &&
    item.variants.length > 0 &&
    item.variants.every((variant) => variant.priceCents === 0) &&
    questionsCanAddPrice(item.questions)
  );
}

/**
 * True when an item's price comes from its checkout questions and at least one
 * visible price-affecting question is still unanswered for a purchased
 * participant. Fixed-price items (including INVOICE events with a non-zero
 * variant) are never "unknown".
 */
export function priceUnknownFromQuestions(
  item: {
    isEvent: boolean;
    paymentMode: string;
    variants: { priceCents: number }[];
    questions: ItemQuestionLike[];
  },
  answersForItem: Record<string, AnswerInput> | undefined,
  quantity: number,
): boolean {
  return (
    priceFromQuestions(item) && hasUnansweredPriceQuestion(item.questions, answersForItem, quantity)
  );
}
