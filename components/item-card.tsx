import Link from 'next/link';
import { CalendarDays } from 'lucide-react';
import { formatCents } from '@/lib/money';
import { formatEventDates, itemStockLabel } from '@/lib/catalog';
import { ItemImage } from '@/components/item-image';
import { cn } from '@/lib/cn';

export type ItemCardData = {
  id: string;
  name: string;
  slug: string;
  priceCents: number;
  imageUrl: string | null;
  stock: number | null;
  description: string;
  isEvent?: boolean;
  paymentMode: 'INSTANT' | 'FREE' | 'INVOICE';
  startsAt?: Date | null;
  endsAt?: Date | null;
  priceFromQuestions?: boolean;
};

export function ItemCard({
  item,
  featured = false,
  listOnMobile = false,
}: {
  item: ItemCardData;
  /** Featured cards get a larger, horizontal treatment on the front page. */
  featured?: boolean;
  /** Full-width row with a small image on the left on phones; regular card from `sm` up. */
  listOnMobile?: boolean;
}) {
  const list = listOnMobile && !featured;
  const soldOut = item.stock === 0;
  const dates = item.isEvent ? formatEventDates(item.startsAt, item.endsAt) : '';
  return (
    <Link
      href={`/${item.slug}`}
      className={cn(
        'group overflow-hidden rounded-lg border bg-card text-card-foreground shadow-sm transition-shadow hover:shadow-md',
        featured ? 'flex flex-row' : list ? 'flex flex-row sm:block' : 'block',
      )}
    >
      <ItemImage
        src={item.imageUrl}
        alt={item.name}
        className={
          featured
            ? 'aspect-auto w-28 shrink-0 rounded-none md:w-44 min-h-16'
            : list
              ? 'w-28 shrink-0 rounded-none sm:w-full'
              : undefined
        }
      />
      <div
        className={
          featured ? 'min-w-0 flex-1 p-4 sm:p-5' : list ? 'min-w-0 flex-1 p-3 sm:p-4' : 'p-4'
        }
      >
        <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-2">
          <h3
            className="line-clamp-2 min-w-0 text-sm font-semibold sm:line-clamp-none sm:truncate"
            title={item.name}
          >
            {item.name}
          </h3>
          {!item.priceFromQuestions && (
            <span className="shrink-0 text-sm font-bold">
              {item.isEvent && item.paymentMode === 'FREE'
                ? 'Maksuton'
                : formatCents(item.priceCents)}
            </span>
          )}
        </div>
        {item.priceFromQuestions && (
          <p className="mt-0.5 text-xs text-muted-foreground">Hinta määräytyy valintojen mukaan</p>
        )}
        {dates && (
          <p className="mt-1 flex items-center gap-1 text-xs font-medium text-primary">
            <CalendarDays className="size-3.5" /> {dates}
          </p>
        )}
        <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{item.description}</p>
        {!item.isEvent && (
          <p className="mt-2 text-xs">
            <span className={soldOut ? 'font-medium text-destructive' : 'text-muted-foreground'}>
              {itemStockLabel(item.stock)}
            </span>
          </p>
        )}
      </div>
    </Link>
  );
}
