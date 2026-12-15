import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import { prisma } from '@/lib/prisma';
import { ItemCard } from '@/components/item-card';
import { ViewItemList } from '@/components/analytics/view-item-list';
import { listedItemWhere } from '@/lib/catalog';
import { lowestVariantPrice, priceFromQuestions } from '@/lib/catalog';
import { toAnalyticsItem } from '@/lib/analytics';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const category = await prisma.category.findUnique({
    where: { slug },
    select: { name: true, description: true },
  });
  if (!category)
    return { title: 'Kategoria', description: 'Pitkäjärven Vaeltajien tuotteet Kontissa.' };
  const description =
    category.description || `Pitkäjärven Vaeltajien ${category.name.toLowerCase()} Kontissa.`;
  return {
    title: category.name,
    description,
    openGraph: { title: `${category.name} · Kontti`, description, type: 'website' },
  };
}

export default async function CategoryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const category = await prisma.category.findUnique({
    where: { slug },
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      items: {
        where: listedItemWhere(),
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: {
          id: true,
          name: true,
          slug: true,
          imageUrl: true,
          stock: true,
          description: true,
          isEvent: true,
          paymentMode: true,
          startsAt: true,
          endsAt: true,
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
      },
    },
  });

  if (!category) notFound();

  const analyticsItems = category.items.map((item) =>
    toAnalyticsItem({
      id: item.id,
      name: item.name,
      priceCents: lowestVariantPrice(item.variants),
    }),
  );

  return (
    <div className="container py-8">
      <ViewItemList listName={category.name} items={analyticsItems} />
      <nav className="mb-4 flex items-center gap-1 text-sm text-muted-foreground">
        <Link href="/" className="hover:text-foreground hover:underline">
          Etusivu
        </Link>
        <ChevronRight className="size-3.5" />
        <span className="text-foreground">{category.name}</span>
      </nav>

      <h1 className="text-2xl font-bold">{category.name}</h1>
      {category.description && (
        <p className="mt-1 text-sm text-muted-foreground">{category.description}</p>
      )}

      {category.items.length === 0 ? (
        <p className="mt-8 rounded-lg border border-dashed bg-card px-4 py-8 text-sm text-muted-foreground">
          Tässä kategoriassa ei ole vielä tuotteita. Tutustu sillä välin muihin kategorioihin.
        </p>
      ) : (
        <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {category.items.map((item) => (
            <ItemCard
              key={item.id}
              item={{
                ...item,
                priceCents: lowestVariantPrice(item.variants),
                priceFromQuestions: priceFromQuestions({
                  isEvent: item.isEvent,
                  paymentMode: item.paymentMode,
                  variants: item.variants,
                  questions: item.questions,
                }),
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
