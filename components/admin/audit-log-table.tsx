'use client';

import { createContext, useContext, useState } from 'react';
import Link from 'next/link';
import { format } from 'date-fns';
import { fi } from 'date-fns/locale';
import { ChevronRight } from 'lucide-react';
import { DataTableBase, type Column } from '@/components/ui/data-table-base';
import { Badge } from '@/components/ui/badge';
import { StatusBadge } from '@/components/ui/status-badge';
import {
  ACTION_CATEGORY_LABEL,
  ENTITY_LABELS,
  actionCategory,
  actionLabel,
  entityHref,
  fieldLabels,
  formatAuditValue,
  type AuditEntityType,
} from '@/lib/audit';

export type AuditRow = {
  id: string;
  createdAt: string;
  actorType: 'USER' | 'SYSTEM' | 'STRIPE' | 'CUSTOMER';
  actorEmail: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  entityLabel: string | null;
  summary: string;
  changes: { field: string; before: unknown; after: unknown }[] | null;
};

type ExpansionContextValue = {
  expanded: Set<string>;
  toggle: (id: string) => void;
};

const ExpansionContext = createContext<ExpansionContextValue | null>(null);

function RowExpandButton({ row }: { row: AuditRow }) {
  const context = useContext(ExpansionContext);
  const open = context?.expanded.has(row.id) ?? false;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={`diff-${row.id}`}
      aria-label={`${open ? 'Piilota muutokset' : 'Näytä muutokset'}: ${row.summary}`}
      onClick={() => context?.toggle(row.id)}
      className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ChevronRight
        aria-hidden="true"
        className={`size-4 transition-transform${open ? ' rotate-90' : ''}`}
      />
    </button>
  );
}

function DiffContent({ changes }: { changes: AuditRow['changes'] }) {
  if (!changes || changes.length === 0) {
    return <p className="text-sm italic text-muted-foreground">Ei tallennettuja muutoksia.</p>;
  }

  return (
    <div className="border-l-2 border-primary/25 pl-4">
      <p className="mb-1.5 text-[0.68rem] font-bold uppercase tracking-[0.1em] text-muted-foreground">
        Muuttuneet tiedot
      </p>
      <dl className="grid gap-1">
        {changes.map((change) => {
          const label = fieldLabels[change.field] ?? change.field;
          const secret = change.after === 'changed';
          const hasBefore = change.before !== null && change.before !== undefined;
          return (
            <div key={change.field} className="flex flex-wrap items-baseline gap-2 text-sm">
              <dt className="min-w-36 font-semibold">{label}</dt>
              <dd className="flex flex-wrap items-baseline gap-1.5">
                {secret ? (
                  <span className="font-semibold">muutettu</span>
                ) : hasBefore ? (
                  <>
                    <span className="text-muted-foreground">
                      {formatAuditValue(change.field, change.before)}
                    </span>
                    <span className="text-muted-foreground">→</span>
                    <span className="font-semibold">
                      {formatAuditValue(change.field, change.after)}
                    </span>
                  </>
                ) : (
                  <span className="font-semibold">
                    {formatAuditValue(change.field, change.after)}
                  </span>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

const COLUMNS: Column<AuditRow>[] = [
  {
    key: 'expand',
    header: 'Laajenna',
    headerClassName: 'sr-only',
    cellClassName: 'w-11',
    cell: (row) => <RowExpandButton row={row} />,
  },
  {
    key: 'createdAt',
    header: 'Aika',
    sortable: true,
    cell: (row) => (
      <span className="whitespace-nowrap text-muted-foreground">
        {format(new Date(row.createdAt), 'd.M.yyyy HH:mm', { locale: fi })}
      </span>
    ),
  },
  {
    key: 'actor',
    header: 'Tekijä',
    sortable: true,
    cell: (row) =>
      row.actorType === 'USER' ? (
        <span className="whitespace-nowrap font-medium">{row.actorEmail}</span>
      ) : (
        <StatusBadge status={row.actorType} kind="actor" />
      ),
  },
  {
    key: 'action',
    header: 'Toiminto',
    sortable: true,
    cell: (row) => {
      const category = actionCategory(row.action);
      return (
        <div className="flex flex-col items-start gap-1">
          <span className="font-medium">{actionLabel(row.action)}</span>
          {category && <Badge variant="outline">{ACTION_CATEGORY_LABEL[category]}</Badge>}
        </div>
      );
    },
  },
  {
    key: 'entityType',
    header: 'Kohde',
    sortable: true,
    cell: (row) => {
      const label = ENTITY_LABELS[row.entityType as AuditEntityType] ?? row.entityType;
      const text = row.entityLabel ? `${label} · ${row.entityLabel}` : label;
      const href = entityHref(row.entityType, row.entityId, row.action);
      return href ? (
        <Link href={href} className="whitespace-nowrap font-medium hover:underline">
          {text}
        </Link>
      ) : (
        <span className="whitespace-nowrap">{text}</span>
      );
    },
  },
  {
    key: 'summary',
    header: 'Yhteenveto',
    cell: (row) => <span className="text-muted-foreground">{row.summary}</span>,
  },
];

export function AuditLogTable({
  rows,
  sortKey,
  dir,
  sortHrefs,
}: {
  rows: AuditRow[];
  sortKey?: string;
  dir: 'asc' | 'desc';
  sortHrefs: Record<string, string>;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  function toggle(id: string) {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <ExpansionContext.Provider value={{ expanded, toggle }}>
      <DataTableBase
        caption="Loki"
        columns={COLUMNS}
        rows={rows}
        getRowKey={(row) => row.id}
        mode="server"
        sort={sortKey ? { key: sortKey, direction: dir } : undefined}
        sortHref={(key) => sortHrefs[key] ?? '#'}
        isRowExpanded={(row) => expanded.has(row.id)}
        expandedRowId={(row) => `diff-${row.id}`}
        renderExpandedRow={(row) => <DiffContent changes={row.changes} />}
      />
    </ExpansionContext.Provider>
  );
}
