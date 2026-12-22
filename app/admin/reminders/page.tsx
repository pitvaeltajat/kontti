import type { Metadata } from 'next';
import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { requireSuperAdmin } from '@/lib/admin-guard';
import { formatDate } from '@/lib/dates';
import { formatCents } from '@/lib/money';
import { lateInterestPercent } from '@/lib/lateInterest';
import {
  FIRST_REMINDER_DAYS,
  MAX_REMINDERS,
  REMINDER_FEE_CENTS,
  SECOND_REMINDER_DAYS,
  listOverdueInvoices,
  nextReminderFeeCents,
  type OverdueInvoice,
} from '@/lib/paymentReminders';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { PaymentRemindersForm } from '@/components/admin/payment-reminders-form';

export const metadata: Metadata = { title: 'Maksumuistutukset' };

function StateBadge({ row }: { row: OverdueInvoice }) {
  if (row.partialCents > 0) {
    return <Badge variant="warning">Maksettu osittain {formatCents(row.partialCents)}</Badge>;
  }
  if (!row.email) return <Badge variant="destructive">Sähköposti puuttuu</Badge>;
  if (row.sendable) return <Badge variant="warning">{row.reminderCount + 1}. muistutus</Badge>;
  if (row.reminderCount >= MAX_REMINDERS) {
    return <Badge variant="destructive">Muistutettu {row.reminderCount} kertaa</Badge>;
  }
  return <Badge variant="secondary">Muistutettu {formatDate(row.reminderSentAt!)}</Badge>;
}

/** The fee the customer has been, or is about to be, asked for. */
function feeCents(row: OverdueInvoice): number {
  const asked = row.reminderCount >= MAX_REMINDERS || row.sendable;
  return asked ? nextReminderFeeCents(row.reminderCount) : 0;
}

export default async function RemindersPage() {
  await requireSuperAdmin();
  const now = new Date();
  const [rows, unmatched] = await Promise.all([
    listOverdueInvoices(now),
    prisma.holviPayment.count({ where: { status: 'UNMATCHED' } }),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Maksumuistutukset</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Lasku tulee listalle {FIRST_REMINDER_DAYS} päivää eräpäivän jälkeen. Toisen muistutuksen
          voi lähettää {SECOND_REMINDER_DAYS} päivää ensimmäisen jälkeen, ja siihen lisätään{' '}
          {formatCents(REMINDER_FEE_CENTS)} muistutusmaksu. Mitään ei lähde ennen kuin lähetät
          valitut.
        </p>
      </div>
      {unmatched > 0 && (
        <p className="rounded-lg border bg-warning px-4 py-3 text-sm text-warning-foreground">
          Holvissa on {unmatched} {unmatched === 1 ? 'maksu, jota' : 'maksua, joita'} ei ole
          yhdistetty laskuun.{' '}
          <Link href="/admin/holvi" className="font-medium underline underline-offset-4">
            Tarkista ensin
          </Link>
          .
        </p>
      )}
      {lateInterestPercent(now) === null && (
        <p className="rounded-lg border bg-warning px-4 py-3 text-sm text-warning-foreground">
          Tämän puolivuoden viivästyskorko puuttuu Kontista, joten laskuissa ja muistutuksissa
          viitataan vain korkolakiin ilman prosenttia. Pyydä kehittäjää lisäämään korko.
        </p>
      )}
      {rows.length === 0 ? (
        <EmptyState
          title="Ei erääntyneitä laskuja"
          description="Myöhässä olevat laskut tulevat tähän automaattisesti."
        />
      ) : (
        <PaymentRemindersForm canSend={rows.some((row) => row.sendable)}>
          <ul className="space-y-3">
            {rows.map((row) => {
              const key = `${row.kind}:${row.id}`;
              return (
                <li
                  key={key}
                  className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border bg-card p-4"
                >
                  <input
                    type="checkbox"
                    id={key}
                    name="invoice"
                    value={key}
                    defaultChecked={row.sendable}
                    disabled={!row.sendable}
                    className="size-4 shrink-0 accent-primary"
                  />
                  <label htmlFor={key} className="min-w-0 flex-1">
                    <span className="block font-semibold">{row.name ?? 'Ei nimeä'}</span>
                    <span className="block break-words text-xs text-muted-foreground">
                      {row.description} · {row.email ?? 'ei sähköpostia'} · eräpäivä{' '}
                      {formatDate(row.dueAt)}
                    </span>
                  </label>
                  <div className="flex basis-full flex-wrap items-center gap-3 pl-8 text-sm md:basis-auto md:pl-0">
                    <a
                      href={`/admin/invoices/${row.kind}/${row.id}`}
                      target="_blank"
                      rel="noopener"
                      className="underline underline-offset-4"
                    >
                      Lasku {row.invoiceNumber}
                    </a>
                    <StateBadge row={row} />
                    <span className="font-medium">
                      {formatCents(row.totalCents)}
                      {feeCents(row) > 0 && ` + ${formatCents(feeCents(row))}`}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </PaymentRemindersForm>
      )}
    </div>
  );
}
