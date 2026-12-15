// Server-only dashboard data loading. Kept apart from lib/dashboard.ts so the
// pure helpers stay client-safe.

import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { orderLineTotalCents } from '@/lib/checkout';
import {
  participantCount,
  periodWindow,
  refundForOrder,
  type DashboardPeriod,
} from '@/lib/dashboard';
import { mergeOpenInvoiceRows } from '@/lib/dashboard';
import { formatDatesInText } from '@/lib/dates';

export type UpcomingEventRow = {
  id: string;
  name: string;
  startsAt: Date | null;
  endsAt: Date | null;
  registrations: number;
};

import type { UnpaidInvoiceRow } from '@/lib/dashboard';
export type { UnpaidInvoiceRow };

export type ActivityRow = {
  id: string;
  createdAt: Date;
  actorType: string;
  actorEmail: string | null;
  action: string;
  summary: string;
};

export type RecentRegistrationRow = {
  id: string;
  name: string;
  createdAt: Date;
  eventId: string;
  eventName: string;
};

export type SuperadminDashboardData = {
  netRevenueCents: number;
  refundsCents: number;
  openOrders: number;
  unpaidInvoices: { count: number; overdue: number };
  upcomingEvents: { count: number; nextStartsAt: Date | null };
  lowStock: number;
  upcomingEventsList: UpcomingEventRow[];
  unpaidInvoicesList: UnpaidInvoiceRow[];
  recentActivity: ActivityRow[];
};

export type EventAdminDashboardData = {
  upcomingEvents: { count: number; nextStartsAt: Date | null };
  registrations7d: number;
  totalRegistrations: number;
  upcomingEventsList: UpcomingEventRow[];
  recentRegistrations: RecentRegistrationRow[];
};

/** Mirrors the events page's `status=upcoming` filter (no active/hidden filter). */
function upcomingWhere(now: Date): Prisma.ItemWhereInput {
  return { isEvent: true, OR: [{ endsAt: null }, { endsAt: { gte: now } }] };
}

/** Mirrors the events page: paid/handed-over orders plus issued unpaid invoices. */
const registrationOrderWhere: Prisma.OrderWhereInput = {
  OR: [
    { status: { in: ['PAID', 'COMPLETED'] } },
    { status: 'RECEIVED', invoiceAccessToken: { not: null } },
  ],
};

const upcomingEventSelect = {
  id: true,
  name: true,
  startsAt: true,
  endsAt: true,
  orderLines: {
    where: { order: registrationOrderWhere },
    select: { quantity: true, participants: { select: { id: true } } },
  },
} satisfies Prisma.ItemSelect;

type UpcomingEventQuery = Prisma.ItemGetPayload<{ select: typeof upcomingEventSelect }>;

function toUpcomingEventRow(event: UpcomingEventQuery): UpcomingEventRow {
  return {
    id: event.id,
    name: event.name,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    registrations: event.orderLines.reduce((sum, line) => sum + participantCount(line), 0),
  };
}

export async function loadSuperadminDashboard(
  period: DashboardPeriod,
): Promise<SuperadminDashboardData> {
  const now = new Date();
  const window = periodWindow(period, now);
  const windowFilter: Prisma.OrderWhereInput =
    window.gte || window.lt ? { createdAt: window } : {};

  const [
    grossLines,
    refundOrders,
    openOrders,
    unpaidInvoices,
    overdueInvoices,
    upcomingEventsCount,
    nextEvent,
    lowStock,
    upcomingEvents,
    unpaidInvoicesList,
    recentActivity,
    kammiPaid,
    kammiOpenInvoices,
  ] = await Promise.all([
    prisma.orderLine.findMany({
      where: {
        order: {
          status: { in: ['PAID', 'COMPLETED'] },
          ...windowFilter,
        },
      },
      select: {
        priceCents: true,
        quantity: true,
        participants: { select: { priceCents: true, cancelledAt: true } },
      },
    }),
    prisma.order.findMany({
      where: {
        // Refunds must share the gross scope: a fully refunded order is
        // CANCELLED, so without this it would subtract from a gross that never
        // counted it. Only participant-level refunds on still-paid orders count.
        status: { in: ['PAID', 'COMPLETED'] },
        ...windowFilter,
        OR: [
          { refundedAt: { not: null } },
          { lines: { some: { participants: { some: { refundedAt: { not: null } } } } } },
        ],
      },
      select: {
        totalCents: true,
        refundedAt: true,
        lines: {
          select: {
            participants: {
              where: { refundedAt: { not: null } },
              select: { refundedAt: true, priceCents: true },
            },
          },
        },
      },
    }),
    prisma.order.count({ where: { status: 'RECEIVED' } }),
    prisma.order.count({ where: { status: 'RECEIVED', invoiceNumber: { not: null } } }),
    prisma.order.count({
      where: {
        status: 'RECEIVED',
        invoiceNumber: { not: null },
        invoiceDueAt: { lt: now },
      },
    }),
    prisma.item.count({ where: upcomingWhere(now) }),
    prisma.item.findFirst({
      where: upcomingWhere(now),
      orderBy: { startsAt: 'asc' },
      select: { startsAt: true },
    }),
    prisma.item.count({ where: { isEvent: false, active: true, stock: { lte: 5 } } }),
    prisma.item.findMany({
      where: upcomingWhere(now),
      orderBy: { startsAt: 'asc' },
      take: 4,
      select: upcomingEventSelect,
    }),
    prisma.order.findMany({
      where: { status: 'RECEIVED', invoiceNumber: { not: null } },
      orderBy: { invoiceDueAt: 'asc' },
      take: 4,
      select: { id: true, totalCents: true, invoiceDueAt: true },
    }),
    prisma.auditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 6,
      select: {
        id: true,
        createdAt: true,
        actorType: true,
        actorEmail: true,
        action: true,
        summary: true,
      },
    }),
    // Kammi bookings are not orders: count paid ones by when they were paid.
    // ponytail: a paid booking cancelled later drops out entirely (no Kammi refund field).
    prisma.kammiBooking.aggregate({
      where: {
        status: 'CONFIRMED',
        paidAt: window.gte || window.lt ? window : { not: null },
      },
      _sum: { totalCents: true },
    }),
    // Issued, still-unpaid Kammi invoices count as open invoices too.
    prisma.kammiBooking.findMany({
      where: { status: 'PENDING', invoiceNumber: { not: null } },
      orderBy: { invoiceDueAt: 'asc' },
      select: { id: true, invoiceNumber: true, totalCents: true, invoiceDueAt: true },
    }),
  ]);

  const kammiOverdue = kammiOpenInvoices.filter(
    (b) => b.invoiceDueAt != null && b.invoiceDueAt < now,
  ).length;
  const openInvoiceRows = mergeOpenInvoiceRows(unpaidInvoicesList, kammiOpenInvoices, 4);

  const grossCents =
    grossLines.reduce((sum, line) => sum + orderLineTotalCents(line), 0) +
    (kammiPaid._sum.totalCents ?? 0);
  const refundsCents = refundOrders.reduce((sum, order) => sum + refundForOrder(order), 0);

  return {
    netRevenueCents: grossCents - refundsCents,
    refundsCents,
    openOrders,
    unpaidInvoices: {
      count: unpaidInvoices + kammiOpenInvoices.length,
      overdue: overdueInvoices + kammiOverdue,
    },
    upcomingEvents: { count: upcomingEventsCount, nextStartsAt: nextEvent?.startsAt ?? null },
    lowStock,
    upcomingEventsList: upcomingEvents.map(toUpcomingEventRow),
    unpaidInvoicesList: openInvoiceRows,
    recentActivity: recentActivity.map((row) => ({
      id: row.id,
      createdAt: row.createdAt,
      actorType: row.actorType,
      actorEmail: row.actorEmail,
      action: row.action,
      summary: formatDatesInText(row.summary),
    })),
  };
}

export async function loadEventAdminDashboard(): Promise<EventAdminDashboardData> {
  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const [
    upcomingEventsCount,
    nextEvent,
    registrations7dLines,
    totalRegistrationLines,
    upcomingEvents,
    recentRegistrations,
  ] = await Promise.all([
    prisma.item.count({ where: upcomingWhere(now) }),
    prisma.item.findFirst({
      where: upcomingWhere(now),
      orderBy: { startsAt: 'asc' },
      select: { startsAt: true },
    }),
    prisma.orderLine.findMany({
      where: {
        item: { isEvent: true },
        order: { ...registrationOrderWhere, createdAt: { gte: sevenDaysAgo } },
      },
      select: { quantity: true, participants: { select: { id: true } } },
    }),
    prisma.orderLine.findMany({
      where: {
        item: { isEvent: true },
        order: registrationOrderWhere,
      },
      select: { quantity: true, participants: { select: { id: true } } },
    }),
    prisma.item.findMany({
      where: upcomingWhere(now),
      orderBy: { startsAt: 'asc' },
      take: 4,
      select: upcomingEventSelect,
    }),
    prisma.participant.findMany({
      where: { cancelledAt: null, orderLine: { item: { isEvent: true } } },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: {
        id: true,
        name: true,
        createdAt: true,
        orderLine: { select: { item: { select: { id: true, name: true } } } },
      },
    }),
  ]);

  return {
    upcomingEvents: { count: upcomingEventsCount, nextStartsAt: nextEvent?.startsAt ?? null },
    registrations7d: registrations7dLines.reduce(
      (sum, line) => sum + participantCount(line),
      0,
    ),
    totalRegistrations: totalRegistrationLines.reduce(
      (sum, line) => sum + participantCount(line),
      0,
    ),
    upcomingEventsList: upcomingEvents.map(toUpcomingEventRow),
    recentRegistrations: recentRegistrations.map((participant) => ({
      id: participant.id,
      name: participant.name,
      createdAt: participant.createdAt,
      eventId: participant.orderLine.item.id,
      eventName: participant.orderLine.item.name,
    })),
  };
}
