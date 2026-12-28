import type { Metadata } from 'next';
import { Mail, SearchX } from 'lucide-react';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireSuperAdmin } from '@/lib/admin-guard';
import { formatDateTime } from '@/lib/dates';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { FilterBar } from '@/components/ui/filter-bar';
import { Pagination } from '@/components/ui/pagination';

export const metadata: Metadata = { title: 'Sähköpostit' };

const PER_PAGE = 50;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function AdminEmailsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSuperAdmin();
  const params = await searchParams;
  const q = first(params.q)?.trim() ?? '';
  const where: Prisma.EmailLogWhereInput = q
    ? {
        OR: [
          { recipients: { contains: q, mode: 'insensitive' } },
          { subject: { contains: q, mode: 'insensitive' } },
        ],
      }
    : {};

  const total = await prisma.emailLog.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / PER_PAGE));
  const pageParam = Number(first(params.page));
  const page = Math.min(Number.isInteger(pageParam) && pageParam > 0 ? pageParam : 1, pageCount);
  const emails = await prisma.emailLog.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: (page - 1) * PER_PAGE,
    take: PER_PAGE,
  });

  function buildHref(target: number): string {
    const search = new URLSearchParams();
    if (q) search.set('q', q);
    if (target > 1) search.set('page', String(target));
    const qs = search.toString();
    return qs ? `/admin/emails?${qs}` : '/admin/emails';
  }

  return (
    <div>
      <h1 className="mb-2 text-2xl font-bold">Sähköpostit</h1>
      <p className="mb-6 text-sm text-muted-foreground">
        Kontin lähettämät viestit viimeisten 90 päivän ajalta. ”Lähetetty” tarkoittaa, että
        sähköpostipalvelu otti viestin vastaan. Se ei takaa, että viesti päätyi perille.
      </p>
      <FilterBar
        search={{ name: 'q', value: q, placeholder: 'Hae vastaanottajalla tai aiheella' }}
        resultCount={total}
        clearHref="/admin/emails"
      />
      {total === 0 ? (
        <EmptyState
          variant={q ? 'filtered' : undefined}
          icon={q ? <SearchX className="size-6" /> : <Mail className="size-6" />}
          title={q ? 'Ei tuloksia' : 'Ei lähetettyjä viestejä vielä'}
        />
      ) : (
        <>
          <ul className="divide-y rounded-lg border bg-card">
            {emails.map((email) => (
              <li key={email.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <p className="break-words font-medium">{email.subject}</p>
                  <p className="break-words text-sm text-muted-foreground">{email.recipients}</p>
                  {email.error && (
                    <p className="mt-1 break-words text-sm text-destructive">{email.error}</p>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-sm text-muted-foreground">
                    {formatDateTime(email.createdAt)}
                  </span>
                  <Badge variant={email.error ? 'destructive' : 'success'}>
                    {email.error ? 'Epäonnistui' : 'Lähetetty'}
                  </Badge>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-4">
            <Pagination
              page={page}
              pageCount={pageCount}
              total={total}
              from={(page - 1) * PER_PAGE + 1}
              to={Math.min(page * PER_PAGE, total)}
              buildHref={buildHref}
            />
          </div>
        </>
      )}
    </div>
  );
}
