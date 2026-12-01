import { CalendarDays, UserCheck, Users } from 'lucide-react';
import { formatEventDates } from '@/lib/catalog';
import type { EventAdminDashboardData } from '@/lib/dashboard-data';
import { KpiTile } from '@/components/ui/kpi-tile';
import {
  RecentRegistrationsList,
  UpcomingEventsList,
} from '@/components/admin/dashboard-lists';

export function EventAdminDashboard({ data }: { data: EventAdminDashboardData }) {
  return (
    <div>
      <h1 className="text-2xl font-bold">Yleiskatsaus</h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">
        Tapahtumien ilmoittautumiset yhdellä silmäyksellä.
      </p>

      <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
          label="Ilmoittautumiset (7 pv)"
          value={String(data.registrations7d)}
          sub="viimeisen 7 päivän aikana"
          href="/admin/events"
          icon={UserCheck}
        />

        <KpiTile
          label="Ilmoittautuneita yhteensä"
          value={String(data.totalRegistrations)}
          sub="kaikissa tapahtumissa"
          href="/admin/events"
          icon={Users}
        />
      </div>

      <div className="mb-6">
        <UpcomingEventsList events={data.upcomingEventsList} />
      </div>

      <RecentRegistrationsList rows={data.recentRegistrations} />
    </div>
  );
}
