import { Pencil } from 'lucide-react';
import { prisma } from '@/lib/prisma';
import { getUserRole, isEventAdmin } from '@/lib/admin';
import { getSession } from '@/lib/session';
import { ItemCard } from '@/components/item-card';
import { SiteBanner } from '@/components/site-banner';
import { ButtonLink } from '@/components/ui/button-link';
import { ViewItemList } from '@/components/analytics/view-item-list';
import {
  groupCatalog,
  listedItemWhere,
  lowestVariantPrice,
  priceFromQuestions,
} from '@/lib/catalog';
import { toAnalyticsItem } from '@/lib/analytics';
import { getSiteSettings } from '@/lib/siteSettings';

export default async function HomePage() {
  const session = await getSession();
  const role = await getUserRole(session?.user?.email ?? null);
  const eventAdmin = isEventAdmin(role);
  const listed = listedItemWhere();
  const [categories, items, settings] = await Promise.all([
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
    getSiteSettings(),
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

  const visibleCategories = groupCatalog(categories, catalogItems).filter(
    (category) => category.items.length > 0,
  );

  const analyticsItems = catalogItems.map((item) =>
    toAnalyticsItem({ id: item.id, name: item.name, priceCents: item.priceCents }),
  );

  return (
    <div>
      <ViewItemList listName="Etusivu" items={analyticsItems} />
      <SiteBanner imageUrl={settings?.bannerImageUrl} imagePosition={settings?.bannerPosition} />

      <div className="container">
        {eventAdmin && (
          <div className="flex justify-end pt-4">
            <ButtonLink href="/admin/storefront" variant="outline" size="sm">
              <Pencil /> Muokkaa etusivua
            </ButtonLink>
          </div>
        )}
        {catalogItems.some((item) => item.featured) && (
          <section className="border-t py-8">
            <h2 className="mb-4 text-xl font-bold">Nostot</h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {catalogItems
                .filter((item) => item.featured)
                .sort((a, b) => a.featuredOrder - b.featuredOrder)
                .map((item) => (
                  <ItemCard key={item.id} item={item} featured />
                ))}
            </div>
          </section>
        )}
        <section className="space-y-10 pb-8">
          {visibleCategories.map((category) => {
            const isEventCategory = category.items.some((item) => item.isEvent);
            return (
              <div key={category.id}>
                <h2 className="mb-4 text-xl font-bold">{category.name}</h2>
                <div
                  className={
                    isEventCategory
                      ? 'grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4'
                      : 'grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4'
                  }
                >
                  {category.items.map((item) => (
                    <ItemCard key={item.id} item={item} listOnMobile={isEventCategory} />
                  ))}
                </div>
              </div>
            );
          })}
        </section>
      </div>
    </div>
  );
}
