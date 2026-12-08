import type { Metadata } from 'next';
import { Info } from 'lucide-react';
import { prisma } from '@/lib/prisma';
import { isSuperAdmin } from '@/lib/admin';
import { requireEventAdmin } from '@/lib/admin-guard';
import {
  groupCatalog,
  listedItemWhere,
  lowestVariantPrice,
  priceFromQuestions,
} from '@/lib/catalog';
import { HomepageOrganizer } from '@/components/admin/homepage-organizer';

export const metadata: Metadata = { title: 'Etusivun järjestys' };

export default async function AdminStorefrontPage() {
  const role = await requireEventAdmin();
  const canReorderProducts = isSuperAdmin(role);

  const listed = listedItemWhere();
  const [categories, items] = await Promise.all([
    prisma.category.findMany({
      select: { id: true, name: true, slug: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    }),
    prisma.item.findMany({
      where: listed,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        categoryId: true,
        name: true,
        slug: true,
        imageUrl: true,
        stock: true,
        description: true,
        isEvent: true,
        paymentMode: true,
        startsAt: true,
        endsAt: true,
        featured: true,
        featuredOrder: true,
        variants: { where: { active: true }, select: { priceCents: true } },
        questions: {
          select: {
            id: true,
            prompt: true,
            type: true,
            required: true,
            options: true,
            unitPriceCents: true,
          },
        },
      },
    }),
  ]);

  const catalogItems = items.map((item) => ({
    ...item,
    priceCents: lowestVariantPrice(item.variants),
    priceFromQuestions: priceFromQuestions({
      isEvent: item.isEvent,
      paymentMode: item.paymentMode,
      variants: item.variants,
      questions: item.questions,
    }),
  }));

  const groupedCategories = groupCatalog(categories, catalogItems);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Etusivun järjestys</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Järjestä etusivun nostot ja tuotteet kategorioittain. Muutokset tallennetaan
          automaattisesti.
        </p>
        <div className="mt-3 flex items-start gap-2 rounded-md border bg-card px-3 py-2 text-xs text-muted-foreground">
          <Info className="mt-px size-4 shrink-0" aria-hidden="true" />
          <span>
            {canReorderProducts
              ? 'Voit järjestää kaikki tuotteet ja nostot.'
              : 'Voit järjestää vain tapahtumia.'}
          </span>
        </div>
      </div>
      <HomepageOrganizer categories={groupedCategories} canReorderProducts={canReorderProducts} />
    </div>
  );
}
