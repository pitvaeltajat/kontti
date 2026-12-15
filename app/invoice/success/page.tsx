import type { Metadata } from 'next';
import { cache } from 'react';
import { Ban, Clock, FileText, Mail, MailCheck } from 'lucide-react';
import { prisma } from '@/lib/prisma';
import { getInvoiceSettings } from '@/lib/invoiceSettings';
import { formatCents } from '@/lib/money';
import { formatIban } from '@/lib/iban';
import { orderLineTotalCents } from '@/lib/checkout';
import { formatReference, referenceForInvoice } from '@/lib/reference';
import { ButtonLink } from '@/components/ui/button-link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/status-badge';
import { CopyableOrderRef } from '@/components/copyable-order-ref';
import { CopyReferenceButton } from '@/components/copy-reference-button';
import { ClearCartOnSuccess } from '@/components/clear-cart-on-success';
import { formatDate } from '@/lib/dates';

type BankDetails = { accountHolder: string; iban: string; bic: string };

// Shared between generateMetadata and the page so the order is fetched once per
// request. Batch-pending orders have no expiry yet, so a null expiry is allowed.
const getOrder = cache(async (token: string | undefined) => {
  if (!token) return null;
  return prisma.order.findFirst({
    where: {
      invoiceAccessToken: token,
      OR: [
        { invoiceAccessTokenExpiresAt: null },
        { invoiceAccessTokenExpiresAt: { gt: new Date() } },
      ],
    },
    select: {
      id: true,
      status: true,
      email: true,
      totalCents: true,
      invoiceDueAt: true,
      invoiceNumber: true,
      lines: {
        select: {
          name: true,
          quantity: true,
          priceCents: true,
          participants: {
            select: { name: true, priceCents: true, cancelledAt: true },
            orderBy: { createdAt: 'asc' },
          },
        },
      },
    },
  });
});

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}): Promise<Metadata> {
  const { token } = await searchParams;
  const order = await getOrder(token);
  return {
    title: order && !order.invoiceNumber ? 'Ilmoittautuminen vastaanotettu' : 'Lasku lähetetty',
  };
}

export default async function InvoiceSuccessPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  const order = await getOrder(token);

  const paid = order?.status === 'PAID' || order?.status === 'COMPLETED';
  const cancelled = order?.status === 'CANCELLED';
  const batchPending = Boolean(order && !order.invoiceNumber && !paid);
  const reference = order
    ? formatReference(referenceForInvoice(order.invoiceNumber?.trim() || order.id))
    : null;

  // The troop's own bank details live in the InvoiceSettings singleton. When no
  // IBAN is configured the Maksutiedot block is hidden and the customer is told
  // the details will follow separately.
  const settings = await getInvoiceSettings();
  const bankDetails: BankDetails | null = settings?.iban?.trim()
    ? {
        accountHolder: settings.accountHolder?.trim() || settings.legalName,
        iban: settings.iban,
        bic: settings.bic,
      }
    : null;

  return (
    <div className="container flex justify-center py-12">
      <Card className="w-full max-w-xl">
        <CardHeader className="items-center text-center">
          {cancelled ? (
            <Ban className="size-12 text-muted-foreground" />
          ) : batchPending ? (
            <Clock className="size-12 text-muted-foreground" />
          ) : (
            <MailCheck className="size-12 text-success" />
          )}
          <CardTitle>
            {cancelled
              ? 'Ilmoittautuminen on peruttu'
              : batchPending
                ? 'Ilmoittautuminen vastaanotettu'
                : 'Lasku on lähetetty'}
          </CardTitle>
          {paid && <StatusBadge status="PAID" kind="order" />}
        </CardHeader>
        <CardContent className="space-y-4">
          <ClearCartOnSuccess />
          {order ? (
            cancelled ? (
              <p className="text-sm text-muted-foreground">
                Ilmoittautuminen on peruttu. Maksutietoja ei enää näytetä.
              </p>
            ) : (
              <>
                {paid ? (
                  <p className="text-sm text-muted-foreground">
                    Maksu on kirjautunut tilille ja ilmoittautuminen on vahvistettu. Maksutietoja ei
                    enää näytetä.
                  </p>
                ) : batchPending ? (
                  <p className="text-sm text-muted-foreground">
                    <CopyableOrderRef orderId={order.id} label="Ilmoittautumisnumero" /> on
                    vastaanotettu. Lasku lähetetään myöhemmin sähköpostiin osoitteeseen{' '}
                    <span className="font-medium text-foreground">{order.email}</span>.
                    Ilmoittautuminen vahvistuu, kun lasku on maksettu.
                  </p>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    <CopyableOrderRef orderId={order.id} label="Ilmoittautumisnumero" /> on
                    vastaanotettu. Lasku lähetettiin osoitteeseen{' '}
                    <span className="font-medium text-foreground">{order.email}</span>{' '}
                    PDF-liitteenä. Ilmoittautuminen vahvistuu, kun lasku on maksettu.
                  </p>
                )}
                <div className="divide-y rounded-md border">
                  {order.lines.map((line, index) => (
                    <div key={`${line.name}-${index}`} className="px-4 py-2 text-sm">
                      <div className="flex items-baseline justify-between gap-3">
                        <span>
                          {line.name}{' '}
                          <span className="text-muted-foreground">× {line.quantity}</span>
                        </span>
                        <span className="shrink-0 font-medium">
                          {formatCents(orderLineTotalCents(line))}
                        </span>
                      </div>
                      {line.participants.length > 0 && (
                        <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                          {line.participants.map((participant) => (
                            <li key={participant.name} className="flex justify-between gap-3">
                              <span>{participant.name}</span>
                              <span>{formatCents(participant.priceCents)}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                  <div className="flex items-baseline justify-between gap-3 px-4 py-2 text-sm font-bold">
                    <span>Yhteensä</span>
                    <span>{formatCents(order.totalCents)}</span>
                  </div>
                </div>

                {!paid && bankDetails && (
                  <section className="space-y-3 rounded-md border-2 border-primary/20 bg-primary/5 p-4">
                    <div>
                      <h3 className="text-base font-bold">Maksutiedot</h3>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Maksa lasku alla näkyvälle tilille.
                      </p>
                    </div>
                    <dl className="grid gap-2.5 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-4 sm:gap-y-1">
                      <div className="grid gap-0.5 sm:contents">
                        <dt className="text-muted-foreground">Saaja</dt>
                        <dd className="break-words font-semibold [overflow-wrap:anywhere]">
                          {bankDetails.accountHolder}
                        </dd>
                      </div>
                      <div className="grid gap-0.5 sm:contents">
                        <dt className="text-muted-foreground">IBAN</dt>
                        <dd className="break-words font-mono font-semibold [overflow-wrap:anywhere]">
                          {formatIban(bankDetails.iban)}
                        </dd>
                      </div>
                      <div className="grid gap-0.5 sm:contents">
                        <dt className="text-muted-foreground">BIC</dt>
                        <dd className="break-words font-mono font-semibold [overflow-wrap:anywhere]">
                          {bankDetails.bic}
                        </dd>
                      </div>
                      {reference && (
                        <div className="grid gap-0.5 sm:contents">
                          <dt className="text-muted-foreground">Viitenumero</dt>
                          <dd className="flex flex-wrap items-center gap-2 break-words font-mono font-semibold [overflow-wrap:anywhere]">
                            {reference}
                            <CopyReferenceButton value={reference} />
                          </dd>
                        </div>
                      )}
                      <div className="grid gap-0.5 sm:contents">
                        <dt className="text-muted-foreground">Eräpäivä</dt>
                        <dd className="break-words font-semibold [overflow-wrap:anywhere]">
                          {order.invoiceDueAt ? formatDate(order.invoiceDueAt) : '—'}
                        </dd>
                      </div>
                      <div className="grid gap-0.5 sm:contents">
                        <dt className="text-muted-foreground">Summa</dt>
                        <dd className="break-words font-semibold [overflow-wrap:anywhere]">
                          {formatCents(order.totalCents)}
                        </dd>
                      </div>
                    </dl>
                  </section>
                )}

                {!paid && !bankDetails && !batchPending && (
                  <div className="flex items-start gap-3 rounded-md border border-primary/25 bg-primary/5 p-4">
                    <Mail className="mt-0.5 size-5 shrink-0 text-primary" />
                    <p className="text-sm text-muted-foreground">
                      Maksutiedot toimitetaan erikseen.
                    </p>
                  </div>
                )}

                {batchPending && (
                  <div className="flex items-start gap-3 rounded-md border border-primary/25 bg-primary/5 p-4">
                    <Mail className="mt-0.5 size-5 shrink-0 text-primary" />
                    <div>
                      <h4 className="text-sm font-semibold">Lasku lähetetään myöhemmin</h4>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Tämän tapahtuman laskut lähetetään kerralla. Saat PDF-laskun ja maksutiedot
                        sähköpostiisi, kun laskut on lähetetty. Mitään ei tarvitse tehdä nyt.
                      </p>
                    </div>
                  </div>
                )}

                {!paid && token && !batchPending && (
                  <div className="flex flex-wrap justify-center gap-3">
                    <ButtonLink
                      href={`/api/invoice/${encodeURIComponent(token)}/pdf`}
                      variant="cta"
                    >
                      <FileText className="size-4" /> Lataa lasku (PDF)
                    </ButtonLink>
                  </div>
                )}
              </>
            )
          ) : (
            <p className="text-sm text-muted-foreground">
              Lasku on luotu. Tarkista vanhemman sähköposti.
            </p>
          )}
          {order && !paid && !cancelled && (
            <div className="rounded-md bg-accent/60 px-4 py-3 text-xs text-muted-foreground">
              {batchPending
                ? 'Ilmoittautuminen vahvistuu automaattisesti, kun lasku on maksettu.'
                : 'Tarkistathan, että lasku maksetaan ennen tapahtumaa. Ilmoittautuminen vahvistuu automaattisesti, kun maksu on kirjautunut tilille.'}
            </div>
          )}
          <div className="flex justify-center pt-2">
            <ButtonLink href="/" variant="cta">
              Takaisin tuotteisiin
            </ButtonLink>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
