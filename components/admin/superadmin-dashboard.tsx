import Link from 'next/link';
import { CalendarDays, FileText, Package, ShoppingBag, Wallet } from 'lucide-react';
import { cn } from '@/lib/cn';
import { formatCents } from '@/lib/money';
import { formatEventDates } from '@/lib/catalog';
import {
  DASHBOARD_PERIODS,
  DASHBOARD_PERIOD_LABEL,
  type DashboardPeriod,
} from '@/lib/dashboard';
import type { SuperadminDashboardData } from '@/lib/dashboard-data';
import { KpiTile } from '@/components/ui/kpi-tile';
import {
  RecentActivityList,
  UnpaidInvoicesList,
  UpcomingEventsList,
} from '@/components/admin/dashboard-lists';

export function SuperadminDashboard({
  data,
  period,
  remindersDue,
}: {
  data: SuperadminDashboardData;
  period: DashboardPeriod;
  remindersDue: number;
}) {
  const overdue = data.unpaidInvoices.overdue;

  return (
    <div>
      <h1 className="text-2xl font-bold">Yleiskatsaus</h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">
        Kaupan ja tapahtumien tilanne yhdellä silmäyksellä.
      </p>

      {remindersDue > 0 && (
        <Link
          href="/admin/reminders"
          className="mb-6 block rounded-lg border bg-warning px-4 py-3 text-sm font-medium text-warning-foreground hover:underline"
        >
          {remindersDue === 1
            ? '1 maksumuistutus odottaa hyväksyntääsi'
            : `${remindersDue} maksumuistutusta odottaa hyväksyntääsi`}
        </Link>
      )}

      <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <KpiTile
          wide
          label="Nettomyynti"
          value={formatCents(data.netRevenueCents)}
          sub={
            data.refundsCents > 0 ? `Palautukset −${formatCents(data.refundsCents)}` : undefined
          }
          href={`/admin/reports?period=${period}`}
          icon={Wallet}
        >
          <nav aria-label="Suodattimet" className="flex flex-wrap gap-2">
            {DASHBOARD_PERIODS.map((value) => {
              const active = value === period;
              return (
                <Link
                  key={value}
                  href={`/admin?period=${value}`}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'inline-flex items-center rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                    active
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-secondary text-secondary-foreground hover:bg-secondary/70',
                  )}
                >
                  {DASHBOARD_PERIOD_LABEL[value]}
                </Link>
              );
            })}
          </nav>
        </KpiTile>

        <KpiTile
          label="Avoimet tilaukset"
          value={String(data.openOrders)}
          sub="odottaa maksua"
          href="/admin/orders?status=RECEIVED"
          icon={ShoppingBag}
        />

        <KpiTile
          label="Avoimet laskut"
          value={String(data.unpaidInvoices.count)}
          sub={overdue > 0 ? `${overdue} erääntynyt` : 'ei erääntyneitä'}
          tone={overdue > 0 ? 'destructive' : 'muted'}
          href="/admin/orders?status=RECEIVED"
          icon={FileText}
        />

        <KpiTile
          label="Tulevat tapahtumat"
          value={String(data.upcomingEvents.count)}
          sub={
            data.upcomingEvents.nextStartsAt
              ? `seuraava ${formatEventDates(data.upcomingEvents.nextStartsAt, null)}`
              : 'Ei päivää'
          }
          href="/admin/events?status=upcoming"
          icon={CalendarDays}
        />

        <KpiTile
          label="Vähissä olevat tuotteet"
          value={String(data.lowStock)}
          sub="≤ 5 kpl jäljellä"
          href="/admin/items?stock=low"
          icon={Package}
        />
      </div>

      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <UpcomingEventsList events={data.upcomingEventsList} />
        <UnpaidInvoicesList invoices={data.unpaidInvoicesList} />
      </div>

      <RecentActivityList rows={data.recentActivity} />
    </div>
  );
}
