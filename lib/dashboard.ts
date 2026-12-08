// Pure dashboard helpers. No Prisma or session import so this module stays
// client-safe; the data loading lives in lib/dashboard-data.ts.

export type DashboardPeriod = 'month' | 'year' | 'all';

export const DASHBOARD_PERIODS: readonly DashboardPeriod[] = ['month', 'year', 'all'];

export const DASHBOARD_PERIOD_LABEL: Record<DashboardPeriod, string> = {
  month: 'Kuluva kuukausi',
  year: 'Kuluva vuosi',
  all: 'Kaikki',
};

/**
 * Date window for a dashboard period, generalising the reports page's helper.
 * `month`/`year` have no upper bound; `prev-year` is the previous calendar year.
 */
export function periodWindow(
  period: DashboardPeriod | 'prev-year',
  now: Date = new Date(),
): { gte?: Date; lt?: Date } {
  switch (period) {
    case 'month':
      return { gte: new Date(now.getFullYear(), now.getMonth(), 1) };
    case 'year':
      return { gte: new Date(now.getFullYear(), 0, 1) };
    case 'prev-year':
      return {
        gte: new Date(now.getFullYear() - 1, 0, 1),
        lt: new Date(now.getFullYear(), 0, 1),
      };
    case 'all':
    default:
      return {};
  }
}

/**
 * Refunded amount for one order. An order-level refund covers the whole total;
 * otherwise only the participants refunded individually are counted, each at
 * their own price, so the two paths never double count.
 */
export function refundForOrder(order: {
  totalCents: number;
  refundedAt: Date | null;
  lines: { participants: { refundedAt: Date | null; priceCents: number }[] }[];
}): number {
  if (order.refundedAt) return order.totalCents;
  return order.lines.reduce(
    (sum, line) =>
      sum +
      line.participants
        .filter((participant) => participant.refundedAt !== null)
        .reduce((participantSum, participant) => participantSum + participant.priceCents, 0),
    0,
  );
}

/** Registrations on a line: participants when present, else the line quantity. */
export function participantCount(line: {
  quantity: number;
  participants: { id: string }[];
}): number {
  return line.participants.length || line.quantity;
}
