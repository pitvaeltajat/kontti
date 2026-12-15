import type { NextRequest } from 'next/server';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/session';
import { getUserRole, isSuperAdmin } from '@/lib/admin';
import {
  ACTION_CATEGORY_LABEL,
  ENTITY_LABELS,
  actionCategory,
  actionLabel,
  actionsForCategory,
  fieldLabels,
  formatAuditValue,
  type AuditCategory,
  type AuditEntityType,
} from '@/lib/audit';
import { buildXlsx, toCsv } from '@/lib/spreadsheet';
import { formatDatesInText, formatDateTime } from '@/lib/dates';

export const runtime = 'nodejs';

const SORT_KEYS = ['createdAt', 'actor', 'action', 'entityType'] as const;
type SortKey = (typeof SORT_KEYS)[number];
const CATEGORY_VALUES = Object.keys(ACTION_CATEGORY_LABEL) as AuditCategory[];
const ENTITY_VALUES = Object.keys(ENTITY_LABELS) as AuditEntityType[];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Cap the export so a very large log cannot exhaust server memory. 10k rows is
// well beyond a typical admin export; anything past the cap is omitted.
const EXPORT_ROW_LIMIT = 10_000;

const ACTOR_LABELS: Record<string, string> = {
  SYSTEM: 'Järjestelmä',
  STRIPE: 'Stripe',
  CUSTOMER: 'Asiakas',
};

function startOfDay(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function endOfDay(value: string): Date {
  return new Date(`${value}T23:59:59.999Z`);
}

function entityText(entityType: string, entityLabel: string | null): string {
  const label = ENTITY_LABELS[entityType as AuditEntityType] ?? entityType;
  return entityLabel ? `${label} · ${entityLabel}` : label;
}

function changesText(changes: unknown): string {
  if (!Array.isArray(changes)) return '';
  return (changes as { field: string; before: unknown; after: unknown }[])
    .map((change) => {
      const label = fieldLabels[change.field] ?? change.field;
      if (change.after === 'changed') return `${label}: muutettu`;
      if (change.before === null || change.before === undefined) {
        return `${label}: ${formatAuditValue(change.field, change.after)}`;
      }
      return `${label}: ${formatAuditValue(change.field, change.before)} → ${formatAuditValue(
        change.field,
        change.after,
      )}`;
    })
    .join(' | ');
}

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!isSuperAdmin(await getUserRole(session?.user?.email ?? null))) {
    return new Response('Forbidden', { status: 403 });
  }

  const params = request.nextUrl.searchParams;
  const q = params.get('q')?.trim() ?? '';
  const categoryParam = params.get('category');
  const category = CATEGORY_VALUES.includes(categoryParam as AuditCategory)
    ? (categoryParam as AuditCategory)
    : undefined;
  const entityTypeParam = params.get('entityType');
  const entityType = ENTITY_VALUES.includes(entityTypeParam as AuditEntityType)
    ? (entityTypeParam as AuditEntityType)
    : undefined;
  const fromParam = params.get('from');
  const from = fromParam && DATE_RE.test(fromParam) ? fromParam : undefined;
  const toParam = params.get('to');
  const to = toParam && DATE_RE.test(toParam) ? toParam : undefined;
  const sortParam = params.get('sort');
  const sortKey: SortKey = SORT_KEYS.includes(sortParam as SortKey)
    ? (sortParam as SortKey)
    : 'createdAt';
  const dir: 'asc' | 'desc' = params.get('dir') === 'asc' ? 'asc' : 'desc';
  const formatParam = params.get('format');
  const exportFormat = formatParam === 'xlsx' ? 'xlsx' : 'csv';

  const where: Prisma.AuditLogWhereInput = {};
  if (q) where.actorEmail = { contains: q, mode: 'insensitive' };
  if (category) where.action = { in: actionsForCategory(category) };
  if (entityType) where.entityType = entityType;
  if (from || to) {
    where.createdAt = {
      ...(from ? { gte: startOfDay(from) } : {}),
      ...(to ? { lte: endOfDay(to) } : {}),
    };
  }

  const orderBy: Prisma.AuditLogOrderByWithRelationInput[] = (() => {
    switch (sortKey) {
      case 'actor':
        return [{ actorType: dir }, { actorEmail: dir }];
      case 'action':
        return [{ action: dir }];
      case 'entityType':
        return [{ entityType: dir }];
      default:
        return [{ createdAt: dir }];
    }
  })();

  const logs = await prisma.auditLog.findMany({
    where,
    orderBy,
    take: EXPORT_ROW_LIMIT,
  });

  const matrix: string[][] = [
    ['Aika', 'Tekijä', 'Toiminto', 'Luokka', 'Kohde', 'Yhteenveto', 'Muutokset'],
  ];
  for (const row of logs) {
    const category = actionCategory(row.action);
    matrix.push([
      formatDateTime(row.createdAt),
      row.actorType === 'USER'
        ? (row.actorEmail ?? '')
        : (ACTOR_LABELS[row.actorType] ?? row.actorType),
      actionLabel(row.action),
      category ? ACTION_CATEGORY_LABEL[category] : '',
      entityText(row.entityType, row.entityLabel && formatDatesInText(row.entityLabel)),
      formatDatesInText(row.summary),
      changesText(row.changes),
    ]);
  }

  const date = new Date().toISOString().slice(0, 10);

  if (exportFormat === 'xlsx') {
    return new Response(Buffer.from(buildXlsx(matrix, 'Loki')), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="loki-${date}.xlsx"`,
      },
    });
  }

  return new Response(toCsv(matrix, ';'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="loki-${date}.csv"`,
    },
  });
}
