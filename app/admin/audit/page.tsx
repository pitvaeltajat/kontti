import type { Metadata } from 'next';
import { Download, Info, ScrollText, SearchX } from 'lucide-react';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import {
  ACTION_CATEGORY_LABEL,
  ENTITY_LABELS,
  actionsForCategory,
  type AuditCategory,
  type AuditEntityType,
} from '@/lib/audit';
import { requireSuperAdmin } from '@/lib/admin-guard';
import { Button } from '@/components/ui/button';
import { ButtonLink } from '@/components/ui/button-link';
import { EmptyState } from '@/components/ui/empty-state';
import { FilterBar } from '@/components/ui/filter-bar';
import { Pagination } from '@/components/ui/pagination';
import { AuditLogTable, type AuditRow } from '@/components/admin/audit-log-table';
import { formatDatesInText } from '@/lib/dates';

export const metadata: Metadata = { title: 'Loki' };

const PER_PAGE_OPTIONS = [25, 50, 100];
const DEFAULT_PER_PAGE = 25;
const SORT_KEYS = ['createdAt', 'actor', 'action', 'entityType'] as const;
type SortKey = (typeof SORT_KEYS)[number];
const CATEGORY_VALUES = Object.keys(ACTION_CATEGORY_LABEL) as AuditCategory[];
const ENTITY_VALUES = Object.keys(ENTITY_LABELS) as AuditEntityType[];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function startOfDay(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function endOfDay(value: string): Date {
  return new Date(`${value}T23:59:59.999Z`);
}

export default async function AdminAuditLogPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSuperAdmin();
  const params = await searchParams;

  const q = first(params.q)?.trim() ?? '';
  const categoryParam = first(params.category);
  const category = CATEGORY_VALUES.includes(categoryParam as AuditCategory)
    ? (categoryParam as AuditCategory)
    : undefined;
  const entityTypeParam = first(params.entityType);
  const entityType = ENTITY_VALUES.includes(entityTypeParam as AuditEntityType)
    ? (entityTypeParam as AuditEntityType)
    : undefined;
  const fromParam = first(params.from);
  const from = fromParam && DATE_RE.test(fromParam) ? fromParam : undefined;
  const toParam = first(params.to);
  const to = toParam && DATE_RE.test(toParam) ? toParam : undefined;
  const sortParam = first(params.sort);
  const sortKey: SortKey = SORT_KEYS.includes(sortParam as SortKey)
    ? (sortParam as SortKey)
    : 'createdAt';
  const dir: 'asc' | 'desc' = first(params.dir) === 'asc' ? 'asc' : 'desc';
  const pageParam = Number(first(params.page));
  const requestedPage = Number.isInteger(pageParam) && pageParam > 0 ? pageParam : 1;
  const perPageParam = Number(first(params.perPage));
  const perPage = PER_PAGE_OPTIONS.includes(perPageParam) ? perPageParam : DEFAULT_PER_PAGE;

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

  const total = await prisma.auditLog.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / perPage));
  const page = Math.min(requestedPage, pageCount);

  const logs = await prisma.auditLog.findMany({
    where,
    orderBy,
    skip: (page - 1) * perPage,
    take: perPage,
  });

  const rows: AuditRow[] = logs.map((row) => ({
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    actorType: row.actorType as AuditRow['actorType'],
    actorEmail: row.actorEmail,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    entityLabel: row.entityLabel && formatDatesInText(row.entityLabel),
    summary: formatDatesInText(row.summary),
    changes: (row.changes as AuditRow['changes']) ?? null,
  }));

  const hasFilters = Boolean(q || category || entityType || from || to);

  function hrefWith(overrides: Record<string, string | undefined>): string {
    const merged: Record<string, string | undefined> = {
      q: q || undefined,
      category,
      entityType,
      from,
      to,
      sort: sortKey,
      dir,
      perPage: perPage !== DEFAULT_PER_PAGE ? String(perPage) : undefined,
      ...overrides,
    };
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(merged)) {
      if (value) search.set(key, value);
    }
    const qs = search.toString();
    return qs ? `/admin/audit?${qs}` : '/admin/audit';
  }

  const sortHrefs: Record<string, string> = {};
  for (const key of SORT_KEYS) {
    const nextDir: 'asc' | 'desc' = key === sortKey ? (dir === 'asc' ? 'desc' : 'asc') : 'asc';
    sortHrefs[key] = hrefWith({ sort: key, dir: nextDir, page: undefined });
  }

  function exportHref(format: 'csv' | 'xlsx'): string {
    const search = new URLSearchParams();
    search.set('format', format);
    if (q) search.set('q', q);
    if (category) search.set('category', category);
    if (entityType) search.set('entityType', entityType);
    if (from) search.set('from', from);
    if (to) search.set('to', to);
    search.set('sort', sortKey);
    search.set('dir', dir);
    return `/admin/audit/export?${search.toString()}`;
  }

  const empty = hasFilters ? (
    <EmptyState
      variant="filtered"
      icon={<SearchX className="size-6" />}
      title="Ei tuloksia"
      description="Kokeile toista hakusanaa tai tyhjennä suodattimet."
      action={
        <ButtonLink href="/admin/audit" variant="outline">
          Tyhjennä suodattimet
        </ButtonLink>
      }
    />
  ) : (
    <EmptyState
      icon={<ScrollText className="size-6" />}
      title="Lokia ei ole vielä"
      description="Merkinnät syntyvät automaattisesti, kun teet muutoksia tai kun järjestelmä ja Stripe päivittävät tietoja."
    />
  );

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Loki ({total})</h1>
        <div className="inline-flex items-center gap-2" role="group" aria-label="Vie loki">
          <ButtonLink href={exportHref('csv')} size="sm" variant="outline">
            <Download /> Vie CSV
          </ButtonLink>
          <ButtonLink href={exportHref('xlsx')} size="sm" variant="outline">
            <Download /> Vie XLSX
          </ButtonLink>
        </div>
      </div>
      <p className="mb-6 text-sm text-muted-foreground">
        Loki kertoo, kuka teki mitä ja milloin. Merkinnät syntyvät automaattisesti.
      </p>

      <div className="mb-5 flex items-start gap-2 rounded-lg bg-accent/60 px-3 py-2 text-xs text-muted-foreground">
        <Info className="mt-px size-4 shrink-0 text-primary" aria-hidden="true" />
        <span>
          Loki (vain lisäys): merkintöjä ei voi muokata eikä poistaa. Muutoserot näyttävät vain
          muuttuneet kentät, ei koko kohdetta.
        </span>
      </div>

      <FilterBar
        fullWidthSearch
        search={{
          name: 'q',
          value: q,
          placeholder: 'Hae tekijän sähköpostilla',
          hiddenParams: {
            entityType,
            from,
            to,
            sort: sortKey,
            dir,
            perPage: perPage !== DEFAULT_PER_PAGE ? String(perPage) : undefined,
          },
        }}
        chips={{
          name: 'category',
          value: category ?? '',
          options: [
            { label: 'Kaikki', value: '' },
            ...CATEGORY_VALUES.map((value) => ({
              label: ACTION_CATEGORY_LABEL[value],
              value,
            })),
          ],
          hrefFor: (value) => hrefWith({ category: value || undefined, page: undefined }),
        }}
        resultCount={total}
        clearHref="/admin/audit"
      />

      <form
        method="get"
        role="search"
        aria-label="Tarkemmat suodattimet"
        className="mb-6 flex flex-wrap items-end gap-3 rounded-lg border bg-card/60 p-3"
      >
        <input type="hidden" name="q" value={q} />
        <input type="hidden" name="category" value={category ?? ''} />
        <input type="hidden" name="sort" value={sortKey} />
        <input type="hidden" name="dir" value={dir} />
        <input type="hidden" name="perPage" value={String(perPage)} />
        <div className="flex flex-col gap-1">
          <label
            htmlFor="entityType"
            className="text-[0.72rem] font-semibold uppercase tracking-[0.06em] text-muted-foreground"
          >
            Kohde
          </label>
          <select
            id="entityType"
            name="entityType"
            defaultValue={entityType ?? ''}
            className="h-10 rounded-md border border-input bg-card px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">Kaikki kohteet</option>
            {ENTITY_VALUES.map((value) => (
              <option key={value} value={value}>
                {ENTITY_LABELS[value]}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label
            htmlFor="from"
            className="text-[0.72rem] font-semibold uppercase tracking-[0.06em] text-muted-foreground"
          >
            Alkaen
          </label>
          <input
            id="from"
            name="from"
            type="date"
            defaultValue={from ?? ''}
            className="h-10 rounded-md border border-input bg-card px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label
            htmlFor="to"
            className="text-[0.72rem] font-semibold uppercase tracking-[0.06em] text-muted-foreground"
          >
            Päättyen
          </label>
          <input
            id="to"
            name="to"
            type="date"
            defaultValue={to ?? ''}
            className="h-10 rounded-md border border-input bg-card px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <Button type="submit" size="sm" variant="outline">
          Suodata
        </Button>
        <ButtonLink
          href={hrefWith({ from: undefined, to: undefined, page: undefined })}
          size="sm"
          variant="ghost"
        >
          Tyhjennä aikaväli
        </ButtonLink>
      </form>

      {total === 0 ? (
        empty
      ) : (
        <AuditLogTable
          rows={rows}
          sortKey={sortKey}
          dir={dir}
          sortHrefs={sortHrefs}
        />
      )}

      {total > 0 && (
        <div className="mt-4">
          <Pagination
            page={page}
            pageCount={pageCount}
            total={total}
            from={(page - 1) * perPage + 1}
            to={Math.min(page * perPage, total)}
            buildHref={(target) => hrefWith({ page: target === 1 ? undefined : String(target) })}
            perPage={{ value: perPage, options: PER_PAGE_OPTIONS, name: 'perPage' }}
          />
        </div>
      )}
    </div>
  );
}
