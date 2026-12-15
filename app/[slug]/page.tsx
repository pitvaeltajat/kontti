import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronRight, CalendarDays, Pencil } from 'lucide-react';
import { prisma } from '@/lib/prisma';
import { formatCents } from '@/lib/money';
import { formatEventDates, itemStockLabel, priceFromQuestions } from '@/lib/catalog';
import { ItemImage } from '@/components/item-image';
import { AddToCartForm } from '@/components/add-to-cart-form';
import { ViewItem } from '@/components/analytics/view-item';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { ButtonLink } from '@/components/ui/button-link';
import { adminRole } from '@/lib/admin-guard';
import { isEventAdmin, isSuperAdmin } from '@/lib/admin';
import { toAnalyticsItem } from '@/lib/analytics';
import { formatDate } from '@/lib/dates';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const item = await prisma.item.findUnique({
    where: { slug },
    select: { name: true, description: true, imageUrl: true },
  });
  if (!item) return { title: 'Tuote', description: 'Pitkäjärven Vaeltajien tuote Kontissa.' };
  const description = item.description || `${item.name} · Pitkäjärven Vaeltajien Kontti.`;
  return {
    title: item.name,
    description,
    openGraph: {
      title: `${item.name} · Kontti`,
      description,
      type: 'website',
      ...(item.imageUrl ? { images: [{ url: item.imageUrl, alt: item.name }] } : {}),
    },
  };
}

export default async function ItemPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const item = await prisma.item.findUnique({
    where: { slug },
    select: {
      id: true,
      slug: true,
      name: true,
      imageUrl: true,
      stock: true,
      isEvent: true,
      paymentMode: true,
      startsAt: true,
      endsAt: true,
      registrationDeadline: true,
      description: true,
      active: true,
      category: { select: { id: true, name: true, slug: true } },
      variants: {
        where: { active: true },
        orderBy: { sortOrder: 'asc' },
        select: { id: true, name: true, priceCents: true },
      },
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
  });

  if (!item || !item.active) notFound();

  const soldOut = item.stock === 0;
  const eventDates = item.isEvent ? formatEventDates(item.startsAt, item.endsAt) : '';
  // Registration closes at the deadline, or at the event end when no deadline
  // is set. This mirrors the public listing filter in `listedItemWhere`.
  const now = new Date();
  const registrationClosed =
    item.isEvent &&
    (item.registrationDeadline
      ? item.registrationDeadline.getTime() < now.getTime()
      : item.endsAt != null && item.endsAt.getTime() < now.getTime());
  const role = await adminRole();
  const canEdit = item.isEvent ? isEventAdmin(role) : isSuperAdmin(role);

  const priceCents =
    item.variants.length > 1
      ? Math.min(...item.variants.map((variant) => variant.priceCents))
      : (item.variants[0]?.priceCents ?? 0);
  const isFreeEvent = item.isEvent && item.paymentMode === 'FREE';
  const isInvoiceEvent = item.isEvent && item.paymentMode === 'INVOICE';
  const showFreePrice = isFreeEvent;
  const priceFromQuestionsItem = priceFromQuestions({
    isEvent: item.isEvent,
    paymentMode: item.paymentMode,
    variants: item.variants,
    questions: item.questions,
  });
  const ctaLabel =
    item.isEvent && item.paymentMode !== 'INSTANT' ? 'Ilmoittaudu' : 'Lisää ostoskoriin';
  const infoTitle = !item.isEvent
    ? 'Nouto'
    : isInvoiceEvent
      ? 'Ilmoittautuminen ja laskutus'
      : 'Ilmoittautuminen';
  const infoBody = !item.isEvent
    ? 'Maksat tuotteen verkossa ja noudat sen kokouksessa ryhmänjohtajalta tai erikseen sovittuna aikana kololta. Saat kuitin sähköpostiisi.'
    : isFreeEvent
      ? 'Tämä tapahtuma on maksuton. Ilmoittautuminen vahvistetaan heti, eikä maksuvälinettä tarvita.'
      : isInvoiceEvent
        ? 'Ilmoittaudu ja saat laskun sähköpostiisi. Ilmoittautuminen vahvistuu, kun lasku on maksettu.'
        : 'Maksat tapahtuman verkossa. Tapahtumatuotteen ostaminen toimii samalla ilmoittautumisena. Saat kuitin sähköpostiisi.';

  return (
    <div className="container py-8">
      <ViewItem
        item={toAnalyticsItem({
          id: item.id,
          name: item.name,
          priceCents: priceFromQuestionsItem ? 0 : priceCents,
        })}
      />
      <nav className="mb-6 flex items-center gap-1 text-sm text-muted-foreground">
        <Link href="/" className="hover:text-foreground hover:underline">
          Etusivu
        </Link>
        <ChevronRight className="size-3.5" />
        <Link
          href={`/category/${item.category.slug}`}
          className="hover:text-foreground hover:underline"
        >
          {item.category.name}
        </Link>
        <ChevronRight className="size-3.5" />
        <span className="text-foreground">{item.name}</span>
      </nav>

      <div className="grid gap-8 md:grid-cols-2">
        <ItemImage src={item.imageUrl} alt={item.name} className="md:max-w-xl" />
        <div>
          <p className="text-sm text-muted-foreground">{item.category.name}</p>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h1 className="mt-1 text-2xl font-bold">{item.name}</h1>
            {canEdit && (
              <ButtonLink
                href={item.isEvent ? `/admin/events/${item.id}` : `/admin/items/${item.id}`}
                variant="outline"
                size="sm"
              >
                <Pencil /> Muokkaa
              </ButtonLink>
            )}
          </div>
          {eventDates && (
            <p className="mt-2 flex items-center gap-1.5 text-sm font-medium text-primary">
              <CalendarDays className="size-4" /> {eventDates}
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {priceFromQuestionsItem ? (
              <p className="text-sm text-muted-foreground">Hinta määräytyy valintojen mukaan</p>
            ) : (
              <p className="text-3xl font-bold">
                {showFreePrice
                  ? 'Maksuton ilmoittautuminen'
                  : `${item.variants.length > 1 ? 'Alkaen ' : ''}${formatCents(priceCents)}`}
              </p>
            )}
            {isInvoiceEvent && <Badge variant="secondary">Laskutus</Badge>}
          </div>

          {registrationClosed && (
            <p className="mt-3 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning">
              Ilmoittautuminen on päättynyt.
            </p>
          )}

          {!item.isEvent && (
            <div className="mt-3">
              <Badge
                variant={soldOut ? 'destructive' : item.stock !== null ? 'success' : 'secondary'}
              >
                {itemStockLabel(item.stock)}
              </Badge>
            </div>
          )}

          {item.description && (
            <p className="mt-5 whitespace-pre-line text-sm leading-relaxed text-muted-foreground">
              {item.description}
            </p>
          )}

          <div className="mt-6">
            <AddToCartForm
              itemId={item.id}
              name={item.name}
              variants={item.variants}
              stock={item.stock}
              isEvent={item.isEvent}
              priceFromQuestions={priceFromQuestionsItem}
              withQuantity
              ctaLabel={ctaLabel}
              disabled={soldOut || registrationClosed}
              disabledLabel={registrationClosed ? 'Ilmoittautuminen päättynyt' : undefined}
            />
          </div>

          <Card className="mt-8 p-5 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">{infoTitle}</p>
            <p className="mt-2">{infoBody}</p>
            {item.isEvent && item.registrationDeadline && (
              <p className="mt-3 border-t pt-3">
                Ilmoittautuminen tapahtumiin on sitova. Ilmoittautumisen voi peruuttaa{' '}
                {formatDate(item.registrationDeadline)} mennessä. Sen jälkeen maksun saa takaisin
                vain terveydellisistä syistä.
              </p>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
