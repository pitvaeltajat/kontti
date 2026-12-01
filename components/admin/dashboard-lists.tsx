import type { ReactNode } from 'react';
import Link from 'next/link';
import { format } from 'date-fns';
import { fi } from 'date-fns/locale';
import { cn } from '@/lib/cn';
import { formatCents } from '@/lib/money';
import { formatEventDates } from '@/lib/catalog';
import {
  ACTION_CATEGORY_LABEL,
  actionCategory,
  actionLabel,
  shortOrderId,
} from '@/lib/audit';
import { Badge } from '@/components/ui/badge';
import { StatusBadge } from '@/components/ui/status-badge';
import type {
  ActivityRow,
  RecentRegistrationRow,
  UnpaidInvoiceRow,
  UpcomingEventRow,
} from '@/lib/dashboard-data';

const ROW_CLASS =
  'flex items-center justify-between gap-3 border-b px-5 py-3 transition-colors last:border-b-0';

function ListCard({
  id,
  title,
  href,
  linkLabel,
  children,
}: {
  id: string;
  title: string;
  href: string;
  linkLabel: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="overflow-hidden rounded-lg border bg-card text-card-foreground shadow-sm"
    >
      <div className="flex items-center justify-between gap-3 border-b px-5 py-3.5">
        <h2 id={id} className="text-lg font-semibold leading-none">
          {title}
        </h2>
        <Link href={href} className="text-sm font-medium text-primary hover:underline">
          {linkLabel}
        </Link>
      </div>
      {children}
    </section>
  );
}

function EmptyRow({ children }: { children: ReactNode }) {
  return <p className="px-5 py-6 text-center text-sm text-muted-foreground">{children}</p>;
}

export function UpcomingEventsList({ events }: { events: UpcomingEventRow[] }) {
  return (
    <ListCard
      id="upcoming-events-heading"
      title="Tulevat tapahtumat"
      href="/admin/events?status=upcoming"
      linkLabel="Näytä kaikki"
    >
      {events.length === 0 ? (
        <EmptyRow>Ei tulevia tapahtumia.</EmptyRow>
      ) : (
        events.map((event) => (
          <Link
            key={event.id}
            href={`/admin/events/${event.id}/registrants`}
            className={cn(ROW_CLASS, 'hover:bg-muted/40')}
          >
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm font-medium">{event.name}</span>
              <span className="text-xs text-muted-foreground">
                {formatEventDates(event.startsAt, event.endsAt)}
              </span>
            </span>
            <span className="shrink-0 whitespace-nowrap text-sm text-muted-foreground">
              {event.registrations} ilmoittautunutta
            </span>
          </Link>
        ))
      )}
    </ListCard>
  );
}

export function UnpaidInvoicesList({ invoices }: { invoices: UnpaidInvoiceRow[] }) {
  const now = new Date();

  return (
    <ListCard
      id="unpaid-invoices-heading"
      title="Avoimet laskut"
      href="/admin/orders?status=RECEIVED"
      linkLabel="Näytä kaikki"
    >
      {invoices.length === 0 ? (
        <EmptyRow>Ei avoimia laskuja.</EmptyRow>
      ) : (
        invoices.map((invoice) => {
          const overdue =
            invoice.invoiceDueAt != null && invoice.invoiceDueAt.getTime() < now.getTime();
          return (
            <Link
              key={invoice.id}
              href="/admin/orders?status=RECEIVED"
              className={cn(
                ROW_CLASS,
                overdue ? 'bg-destructive/5 hover:bg-destructive/10' : 'hover:bg-muted/40',
              )}
            >
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="font-mono text-sm font-medium">{shortOrderId(invoice.id)}</span>
                <span className="text-xs text-muted-foreground">
                  Eräpäivä{' '}
                  {invoice.invoiceDueAt
                    ? format(invoice.invoiceDueAt, 'd.M.yyyy', { locale: fi })
                    : '—'}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {overdue && <Badge variant="destructive">Erääntynyt</Badge>}
                <span className="text-sm font-semibold">{formatCents(invoice.totalCents)}</span>
              </span>
            </Link>
          );
        })
      )}
    </ListCard>
  );
}

export function RecentActivityList({ rows }: { rows: ActivityRow[] }) {
  return (
    <ListCard
      id="recent-activity-heading"
      title="Viimeaikainen toiminta"
      href="/admin/audit"
      linkLabel="Näytä koko loki"
    >
      {rows.length === 0 ? (
        <EmptyRow>Ei merkintöjä.</EmptyRow>
      ) : (
        rows.map((row) => {
          const category = actionCategory(row.action);
          return (
            <Link
              key={row.id}
              href="/admin/audit"
              className="grid grid-cols-1 gap-x-3 gap-y-0.5 border-b px-5 py-3 transition-colors last:border-b-0 hover:bg-muted/40 sm:grid-cols-[8.5rem_1fr]"
            >
              <span className="whitespace-nowrap text-xs text-muted-foreground">
                {format(row.createdAt, 'd.M.yyyy HH:mm', { locale: fi })}
              </span>
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-1.5">
                  {row.actorType === 'USER' ? (
                    <span className="text-sm font-medium">{row.actorEmail}</span>
                  ) : (
                    <StatusBadge status={row.actorType} kind="actor" />
                  )}
                  <span className="text-sm font-medium">{actionLabel(row.action)}</span>
                </span>
                {category && (
                  <span className="mt-0.5 block">
                    <Badge variant="outline">{ACTION_CATEGORY_LABEL[category]}</Badge>
                  </span>
                )}
                <span className="mt-0.5 block text-xs text-muted-foreground">{row.summary}</span>
              </span>
            </Link>
          );
        })
      )}
    </ListCard>
  );
}

export function RecentRegistrationsList({ rows }: { rows: RecentRegistrationRow[] }) {
  return (
    <ListCard
      id="recent-registrations-heading"
      title="Viimeisimmät ilmoittautumiset"
      href="/admin/events"
      linkLabel="Näytä kaikki"
    >
      {rows.length === 0 ? (
        <EmptyRow>Ei ilmoittautumisia.</EmptyRow>
      ) : (
        rows.map((row) => (
          <Link
            key={row.id}
            href={`/admin/events/${row.eventId}/registrants`}
            className={cn(ROW_CLASS, 'hover:bg-muted/40')}
          >
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm font-medium">{row.name}</span>
              <span className="text-xs text-muted-foreground">{row.eventName}</span>
            </span>
            <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">
              {format(row.createdAt, 'd.M.yyyy HH:mm', { locale: fi })}
            </span>
          </Link>
        ))
      )}
    </ListCard>
  );
}
