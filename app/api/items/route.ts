import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { normalizeOptions, resolveEventQuestions, toStoredCondition } from '@/lib/questions';

/**
 * Fresh catalog rows + checkout questions for the cart. The cart only stores
 * ids and quantities, so the cart page always re-reads names, prices, stock
 * and questions from the database.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const ids = (url.searchParams.get('ids') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (ids.length === 0) {
    return NextResponse.json({ items: [] });
  }
  if (ids.length > 200) {
    return NextResponse.json({ error: 'Liian monta tuotetta.' }, { status: 400 });
  }

  const items = await prisma.item.findMany({
    where: { id: { in: ids }, active: true },
    select: {
      id: true,
      slug: true,
      name: true,
      imageUrl: true,
      stock: true,
      isEvent: true,
      questionsInitialized: true,
      paymentMode: true,
      invoiceSendMode: true,
      leaderDiscount: true,
      variants: {
        where: { active: true },
        orderBy: { sortOrder: 'asc' },
        select: { id: true, name: true, priceCents: true },
      },
      sections: {
        orderBy: { sortOrder: 'asc' },
        select: { id: true, title: true, description: true, sortOrder: true, showIf: true },
      },
      questions: {
        orderBy: { sortOrder: 'asc' },
        select: {
          id: true,
          prompt: true,
          type: true,
          required: true,
          options: true,
          helpText: true,
          minSelections: true,
          maxSelections: true,
          unitPriceCents: true,
          showIf: true,
          sectionId: true,
          defaultKey: true,
        },
      },
    },
  });

  return NextResponse.json({
    items: items.map((item) => {
      const sectionShowIfById = new Map(
        item.sections.map((section) => [section.id, section.showIf]),
      );
      return {
        id: item.id,
        slug: item.slug,
        name: item.name,
        imageUrl: item.imageUrl,
        stock: item.stock,
        isEvent: item.isEvent,
        paymentMode: item.paymentMode,
        invoiceSendMode: item.invoiceSendMode,
        leaderDiscount: item.leaderDiscount,
        variants: item.variants,
        sections: item.sections,
        questions: resolveEventQuestions(
          item.isEvent,
          item.questionsInitialized,
          item.questions.map((q) => ({
            id: q.id,
            prompt: q.prompt,
            type: q.type,
            required: q.required,
            options: normalizeOptions(q.options),
            helpText: q.helpText,
            minSelections: q.minSelections,
            maxSelections: q.maxSelections,
            unitPriceCents: q.unitPriceCents,
            showIf: toStoredCondition(q.showIf),
            sectionShowIf: toStoredCondition(
              q.sectionId ? sectionShowIfById.get(q.sectionId) : undefined,
            ),
            sectionId: q.sectionId,
            defaultKey: q.defaultKey,
          })),
        ),
      };
    }),
  });
}
