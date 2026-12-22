import type { Metadata } from 'next';
import { prisma } from '@/lib/prisma';
import { requireEventAdmin } from '@/lib/admin-guard';
import { formatDate } from '@/lib/dates';
import { isInvoicePending } from '@/lib/eventInvoice';
import { getJoiningFeeItem } from '@/lib/joiningFee';
import { lowestVariantPrice } from '@/lib/catalog';
import { formatCents } from '@/lib/money';
import { StatusBadge } from '@/components/ui/status-badge';
import { JoiningFeeForm, RetryJoiningFeeForm } from '@/components/admin/joining-fee-form';

export const metadata: Metadata = { title: 'Liittymismaksut' };

export default async function JoiningFeesPage() {
  await requireEventAdmin();
  const item = await getJoiningFeeItem();
  // ponytail: latest 200 only, add pagination if a year ever brings more members.
  const orders = await prisma.order.findMany({
    where: { lines: { some: { itemId: item.id } } },
    orderBy: { createdAt: 'desc' },
    take: 200,
    select: {
      id: true,
      name: true,
      email: true,
      status: true,
      totalCents: true,
      createdAt: true,
      invoiceNumber: true,
      invoiceDueAt: true,
      invoiceSentAt: true,
      invoiceAccessToken: true,
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Liittymismaksut</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Lisää uusi jäsen, niin {formatCents(lowestVariantPrice(item.variants))} lasku lähtee heti
          sähköpostiin. Maksu kuittautuu Holvista kerran päivässä.
        </p>
      </div>
      <JoiningFeeForm />
      {orders.length === 0 ? (
        <p className="rounded-lg border border-dashed bg-card px-4 py-10 text-center text-sm text-muted-foreground">
          Liittymismaksuja ei ole vielä laskutettu.
        </p>
      ) : (
        <ul className="space-y-3">
          {orders.map((order) => (
            <li
              key={order.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4"
            >
              <div className="min-w-0">
                <p className="font-semibold">{order.name}</p>
                <p className="break-words text-xs text-muted-foreground">
                  {order.email} · {order.invoiceNumber ? `Lasku ${order.invoiceNumber} · ` : ''}
                  {formatDate(order.createdAt)}
                  {order.invoiceDueAt ? ` · eräpäivä ${formatDate(order.invoiceDueAt)}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-sm font-medium">{formatCents(order.totalCents)}</span>
                {isInvoicePending(order) ? (
                  <>
                    <StatusBadge
                      kind="order"
                      status="RECEIVED"
                      label="Ei lähetetty"
                      variant="destructive"
                    />
                    <RetryJoiningFeeForm orderId={order.id} />
                  </>
                ) : (
                  <StatusBadge kind="registrant" status={order.status} />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
