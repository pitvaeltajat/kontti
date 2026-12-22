import type { Metadata } from 'next';
import { isSuperAdmin } from '@/lib/admin';
import { requireEventAdmin } from '@/lib/admin-guard';
import { DASHBOARD_PERIODS, type DashboardPeriod } from '@/lib/dashboard';
import { listOverdueInvoices } from '@/lib/paymentReminders';
import { loadEventAdminDashboard, loadSuperadminDashboard } from '@/lib/dashboard-data';
import { SuperadminDashboard } from '@/components/admin/superadmin-dashboard';
import { EventAdminDashboard } from '@/components/admin/event-admin-dashboard';

export const metadata: Metadata = { title: 'Yleiskatsaus' };

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function AdminDashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const role = await requireEventAdmin();
  const params = await searchParams;
  const periodParam = first(params.period);
  const period: DashboardPeriod = DASHBOARD_PERIODS.includes(periodParam as DashboardPeriod)
    ? (periodParam as DashboardPeriod)
    : 'month';

  if (isSuperAdmin(role)) {
    const [data, overdue] = await Promise.all([
      loadSuperadminDashboard(period),
      listOverdueInvoices(),
    ]);
    const remindersDue = overdue.filter((row) => row.sendable).length;
    return <SuperadminDashboard data={data} period={period} remindersDue={remindersDue} />;
  }

  const data = await loadEventAdminDashboard();
  return <EventAdminDashboard data={data} />;
}
