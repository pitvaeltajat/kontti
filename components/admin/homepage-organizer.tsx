'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowRight, ArrowUp, GripVertical, Plus } from 'lucide-react';
import { reorderHomepageItems } from '@/lib/actions/admin';
import { ItemCard, type ItemCardData } from '@/components/item-card';
import { ButtonLink } from '@/components/ui/button-link';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';

type OrganizerItem = ItemCardData & {
  categoryId: string;
  featured: boolean;
  featuredOrder: number;
};

type OrganizerCategory = {
  id: string;
  name: string;
  slug: string;
  items: OrganizerItem[];
};

export function HomepageOrganizer({
  categories,
  canReorderProducts,
}: {
  categories: OrganizerCategory[];
  canReorderProducts: boolean;
}) {
  const [groups, setGroups] = useState(categories);
  const [featured, setFeatured] = useState(
    categories
      .flatMap((category) => category.items.filter((item) => item.featured))
      .sort((a, b) => a.featuredOrder - b.featuredOrder),
  );
  const [dragged, setDragged] = useState<OrganizerItem | null>(null);
  const [draggedFrom, setDraggedFrom] = useState<'featured' | 'category' | null>(null);
  const [pending, startTransition] = useTransition();
  const { success, error } = useToast();
  const eventCategoryId =
    categories.find((category) => category.items.some((item) => item.isEvent))?.id ??
    categories.find((category) => category.slug === 'tapahtumat')?.id;

  function canDrag(item: OrganizerItem) {
    return canReorderProducts || item.categoryId === eventCategoryId;
  }

  function save(categoryId: string, items: OrganizerItem[], nextFeatured: OrganizerItem[]) {
    const formData = new FormData();
    formData.set('categoryId', categoryId);
    formData.set('itemIds', JSON.stringify(items.map((item) => item.id)));
    formData.set('featuredItemIds', JSON.stringify(nextFeatured.map((item) => item.id)));
    startTransition(async () => {
      const ok = await reorderHomepageItems(formData);
      if (ok) success('Järjestys tallennettu', { id: 'storefront-saved' });
      else error('Järjestyksen tallennus epäonnistui');
    });
  }

  function dropOnFeatured(targetId?: string) {
    if (!dragged || !canDrag(dragged)) return;
    const sourceCategory = groups.find((category) => category.id === dragged.categoryId);
    if (!sourceCategory) return;

    const nextGroups = groups;
    const nextFeatured = [...featured.filter((item) => item.id !== dragged.id)];
    const foundIndex = targetId
      ? nextFeatured.findIndex((item) => item.id === targetId)
      : nextFeatured.length;
    nextFeatured.splice(foundIndex < 0 ? nextFeatured.length : foundIndex, 0, {
      ...dragged,
      featured: true,
    });
    setGroups(nextGroups);
    setFeatured(nextFeatured);
    save(sourceCategory.id, sourceCategory.items, nextFeatured);
    setDragged(null);
  }

  function dropOnCategory(categoryId: string, targetId?: string) {
    if (!dragged || dragged.categoryId !== categoryId || !canDrag(dragged)) return;
    const category = groups.find((candidate) => candidate.id === categoryId);
    if (!category) return;
    const nextItems = [...category.items];
    const currentIndex = nextItems.findIndex((item) => item.id === dragged.id);
    if (currentIndex >= 0) nextItems.splice(currentIndex, 1);
    const foundIndex = targetId
      ? nextItems.findIndex((item) => item.id === targetId)
      : nextItems.length;
    nextItems.splice(foundIndex < 0 ? nextItems.length : foundIndex, 0, {
      ...dragged,
      featured: draggedFrom === 'featured' ? false : dragged.featured,
    });
    const nextGroups = groups.map((candidate) =>
      candidate.id === categoryId ? { ...candidate, items: nextItems } : candidate,
    );
    const nextFeatured =
      draggedFrom === 'featured' ? featured.filter((item) => item.id !== dragged.id) : featured;
    setGroups(nextGroups);
    setFeatured(nextFeatured);
    save(categoryId, nextItems, nextFeatured);
    setDragged(null);
  }

  function moveItem(item: OrganizerItem, direction: -1 | 1, inFeatured: boolean) {
    if (!canDrag(item)) return;
    if (inFeatured) {
      const index = featured.findIndex((candidate) => candidate.id === item.id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= featured.length) return;
      const nextFeatured = [...featured];
      [nextFeatured[index], nextFeatured[target]] = [nextFeatured[target], nextFeatured[index]];
      setFeatured(nextFeatured);
      const sourceCategory = groups.find((category) => category.id === item.categoryId);
      if (sourceCategory) save(sourceCategory.id, sourceCategory.items, nextFeatured);
      return;
    }
    const category = groups.find((candidate) => candidate.id === item.categoryId);
    if (!category) return;
    const index = category.items.findIndex((candidate) => candidate.id === item.id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= category.items.length) return;
    const nextItems = [...category.items];
    [nextItems[index], nextItems[target]] = [nextItems[target], nextItems[index]];
    setGroups(
      groups.map((candidate) =>
        candidate.id === category.id ? { ...candidate, items: nextItems } : candidate,
      ),
    );
    save(category.id, nextItems, featured);
  }

  function renderItem(
    item: OrganizerItem,
    onDrop: () => void,
    featuredCard = false,
    listOnMobile = false,
  ) {
    const draggable = canDrag(item);
    const list = featuredCard
      ? featured
      : (groups.find((category) => category.id === item.categoryId)?.items ?? []);
    const index = list.findIndex((candidate) => candidate.id === item.id);
    const canMoveUp = draggable && index > 0;
    const canMoveDown = draggable && index >= 0 && index < list.length - 1;
    return (
      <div
        key={item.id}
        draggable={draggable}
        onDragStart={() => {
          if (draggable) {
            setDragged(item);
            setDraggedFrom(featuredCard ? 'featured' : 'category');
          }
        }}
        onDragEnd={() => {
          setDragged(null);
          setDraggedFrom(null);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDrop={onDrop}
        className={cn(
          'relative rounded-lg transition-shadow',
          dragged?.id === item.id && 'opacity-50',
        )}
      >
        {draggable && (
          <div
            className={cn(
              'pointer-only pointer-events-none absolute top-2 z-10 rounded bg-card/90 p-1 text-muted-foreground shadow-sm',
              listOnMobile ? 'left-2 sm:left-auto sm:right-2' : 'right-2',
            )}
          >
            <GripVertical className="size-4" aria-hidden="true" />
          </div>
        )}
        <ItemCard item={item} featured={featuredCard} listOnMobile={listOnMobile} />
        {draggable && (
          <div className="touch-only mt-2 gap-2">
            <button
              type="button"
              aria-label={`Siirrä ${item.name} ylös`}
              disabled={pending || !canMoveUp}
              onClick={() => moveItem(item, -1, featuredCard)}
              className="flex min-h-11 flex-1 items-center justify-center gap-1 rounded-md border border-input bg-card px-3 text-sm font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-40"
            >
              <ArrowUp className="size-4" aria-hidden="true" /> Siirrä ylös
            </button>
            <button
              type="button"
              aria-label={`Siirrä ${item.name} alas`}
              disabled={pending || !canMoveDown}
              onClick={() => moveItem(item, 1, featuredCard)}
              className="flex min-h-11 flex-1 items-center justify-center gap-1 rounded-md border border-input bg-card px-3 text-sm font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-40"
            >
              <ArrowDown className="size-4" aria-hidden="true" /> Siirrä alas
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <section
        className={cn('border-t py-8', pending && 'opacity-70')}
        onDragOver={(event) => event.preventDefault()}
        onDrop={() => dropOnFeatured()}
      >
        <h2 className="mb-4 text-xl font-bold">Nostot</h2>
        <div className="grid min-h-24 grid-cols-1 gap-4 rounded-lg border border-dashed p-2 md:grid-cols-2">
          {featured.length > 0 ? (
            featured.map((item) => renderItem(item, () => dropOnFeatured(item.id), true))
          ) : (
            <p className="p-4 text-sm text-muted-foreground">Vedä kohde tähän nostoksi.</p>
          )}
        </div>
      </section>

      <section className="space-y-10 pb-8">
        {groups.map((category) => {
          const isEventCategory = category.items.some((item) => item.isEvent);
          return (
            <div key={category.id}>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xl font-bold">{category.name}</h2>
                <div className="flex flex-wrap items-center gap-3">
                  {isEventCategory && (
                    <ButtonLink href="/admin/events/new" variant="outline" size="sm">
                      <Plus /> Lisää tapahtuma
                    </ButtonLink>
                  )}
                  <Link
                    href={`/category/${category.slug}`}
                    className="flex items-center gap-1 text-sm font-medium text-primary hover:underline"
                  >
                    Kaikki tuotteet <ArrowRight className="size-4" />
                  </Link>
                </div>
              </div>
              <div
                className={cn(
                  isEventCategory
                    ? 'grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4'
                    : 'grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4',
                  pending && 'opacity-70',
                )}
                onDragOver={(event) => event.preventDefault()}
                onDrop={() => dropOnCategory(category.id)}
              >
                {category.items.map((item) =>
                  renderItem(
                    item,
                    () => dropOnCategory(category.id, item.id),
                    false,
                    isEventCategory,
                  ),
                )}
              </div>
            </div>
          );
        })}
      </section>
    </>
  );
}
