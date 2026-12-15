import type { Metadata } from 'next';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { prisma } from '@/lib/prisma';
import { getStripe } from '@/lib/stripe';
import { formatCents } from '@/lib/money';
import { orderLineTotalCents } from '@/lib/checkout';
import { formatAnswer, type AnswerValue } from '@/lib/questions';
import { ButtonLink } from '@/components/ui/button-link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ClearCartOnSuccess } from '@/components/clear-cart-on-success';
import { PurchaseEvent } from '@/components/analytics/purchase-event';
import { ReceiptEmailForm } from '@/components/receipt-email-form';
import { CopyableOrderRef } from '@/components/copyable-order-ref';
import { SuccessStatus } from '@/components/success-status';
import { toAnalyticsItem } from '@/lib/analytics';

export const metadata: Metadata = { title: 'Kiitos tilauksesta' };

type SuccessState = 'failed' | 'free' | 'optimistic' | 'no-params';

export default async function SuccessPage({
  searchParams,
}: {
  searchParams: Promise<{
    session_id?: string | string[];
    order_id?: string | string[];
    redirect_status?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const sessionId = Array.isArray(params.session_id) ? params.session_id[0] : params.session_id;
  const orderId = Array.isArray(params.order_id) ? params.order_id[0] : params.order_id;
  const redirectStatus = Array.isArray(params.redirect_status)
    ? params.redirect_status[0]
    : params.redirect_status;
  const order =
    sessionId || orderId
      ? await prisma.order.findFirst({
          where: sessionId
            ? { stripeSessionId: sessionId }
            : { id: orderId, status: 'PAID', totalCents: 0 },
          include: { lines: { include: { item: true, participants: true } } },
        })
      : null;
  const stripeSession = sessionId?.startsWith('cs_')
    ? await getStripe()
        .checkout.sessions.retrieve(sessionId)
        .catch(() => null)
    : null;

  const failed =
    redirectStatus === 'failed' ||
    redirectStatus === 'canceled' ||
    stripeSession?.status === 'expired' ||
    (stripeSession?.payment_status === 'unpaid' && stripeSession?.status !== 'complete');
  const free = Boolean(orderId && order?.status === 'PAID' && order.totalCents === 0);
  const optimistic =
    !failed &&
    order?.status !== 'CANCELLED' &&
    (stripeSession?.payment_status === 'paid' ||
      redirectStatus === 'succeeded' ||
      Boolean(order?.stripeSessionId));

  const state: SuccessState = failed
    ? 'failed'
    : free
      ? 'free'
      : optimistic
        ? 'optimistic'
        : 'no-params';

  const isEventOrder = order?.lines.some((line) => line.item.isEvent) ?? false;

  return (
    <div className="container flex justify-center py-12">
      <Card className="w-full max-w-xl">
        <CardHeader className="items-center text-center">
          {state === 'failed' ? (
            <>
              <AlertCircle className="size-12 text-destructive" />
              <CardTitle>Maksu ei onnistunut</CardTitle>
            </>
          ) : state === 'no-params' ? (
            <CardTitle>Maksun tila</CardTitle>
          ) : (
            <>
              <CheckCircle2 className="size-12 text-success" />
              <CardTitle>
                {state === 'free' ? 'Ilmoittautuminen vastaanotettu!' : 'Kiitos tilauksesta!'}
              </CardTitle>
            </>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          <ClearCartOnSuccess clear={state !== 'failed'} />
          {state !== 'failed' &&
            order &&
            (order.status === 'PAID' || order.status === 'COMPLETED') && (
              <PurchaseEvent
                transactionId={order.id}
                valueCents={order.totalCents}
                items={order.lines.map((line) =>
                  toAnalyticsItem({
                    id: line.itemId,
                    name: line.name,
                    priceCents: line.priceCents,
                    quantity: line.quantity,
                  }),
                )}
              />
            )}
          {state === 'failed' ? (
            <>
              <p className="text-sm text-muted-foreground">
                Maksua ei veloitettu. Voit palata ostoskoriin ja yrittää uudelleen toisella
                maksutavalla.
              </p>
              <div className="flex justify-center pt-2">
                <ButtonLink href="/cart" variant="cta">
                  Palaa ostoskoriin
                </ButtonLink>
              </div>
              <p className="text-center text-xs text-muted-foreground">
                Jos maksu kuitenkin veloitettiin, ota yhteyttä:{' '}
                <span className="whitespace-nowrap">info@pitkajarvenvaeltajat.fi</span>.
              </p>
            </>
          ) : state === 'no-params' ? (
            <p className="text-sm text-muted-foreground">
              Tällä sivulla näkyy tilausvahvistus maksun jälkeen. Jos sinut ohjattiin tänne maksun
              jälkeen, ota yhteyttä: info@pitkajarvenvaeltajat.fi.
            </p>
          ) : (
            <>
              {order && (
                <p className="text-sm text-muted-foreground">
                  <CopyableOrderRef
                    orderId={order.id}
                    label={state === 'free' ? 'Ilmoittautumisnumero' : 'Tilausnumero'}
                  />{' '}
                  {state === 'free'
                    ? 'on vastaanotettu. Tapahtuma on maksuton, eikä maksuvälinettä tarvita.'
                    : 'on vastaanotettu.'}
                </p>
              )}
              <SuccessStatus
                sessionId={sessionId}
                orderId={orderId}
                initialStatus={order?.status}
                optimisticPaid={state === 'optimistic'}
                freeRegistration={state === 'free'}
              />
              {order && !order.email && order.status === 'PAID' && sessionId && (
                <ReceiptEmailForm sessionId={sessionId} />
              )}
              {order?.email &&
                (order.status === 'PAID' || order.status === 'COMPLETED') &&
                state !== 'free' && (
                  <p className="text-xs text-muted-foreground">
                    Kuitti on lähetetty sähköpostiisi.
                  </p>
                )}
              {order && (
                <div className="divide-y rounded-md border">
                  {order.lines.map((line) => {
                    const answers = Array.isArray(line.answers)
                      ? (line.answers as {
                          questionId: string;
                          prompt?: string;
                          answer?: AnswerValue;
                        }[])
                      : [];
                    const participants = line.participants ?? [];
                    return (
                      <div key={line.id} className="px-4 py-2 text-sm">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="min-w-0">
                            {line.name}{' '}
                            <span className="text-muted-foreground">× {line.quantity}</span>
                          </span>
                          <span className="shrink-0 font-medium">
                            {formatCents(orderLineTotalCents(line))}
                          </span>
                        </div>
                        {participants.length > 0 && (
                          <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                            {participants.map((participant) => (
                              <li key={participant.id} className="flex justify-between gap-3">
                                <span>{participant.name}</span>
                                <span>{formatCents(participant.priceCents)}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                        {answers.length > 0 && (
                          <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                            {answers.map((answer) => (
                              <li key={answer.questionId}>
                                {answer.prompt}:{' '}
                                {answer.answer !== undefined ? formatAnswer(answer.answer) : ''}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                  <div className="flex items-baseline justify-between gap-3 px-4 py-2 text-sm font-bold">
                    <span>Yhteensä</span>
                    <span>{formatCents(order.totalCents)}</span>
                  </div>
                </div>
              )}
            </>
          )}

          {state !== 'failed' && order && (
            <div className="rounded-md bg-accent/60 px-4 py-3 text-xs text-muted-foreground">
              {isEventOrder
                ? 'Tapahtumatuotteen ostaminen vahvisti ilmoittautumisen. Saat tapahtuman tarkemmat ohjeet erikseen.'
                : 'Tuotteet noudetaan kokouksessa ryhmänjohtajalta tai erikseen sovittuna aikana kololta. Emme postita tuotteita.'}
            </div>
          )}

          {state !== 'failed' && (
            <div className="flex justify-center gap-3 pt-2">
              <ButtonLink href="/" variant="cta">
                Takaisin tuotteisiin
              </ButtonLink>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
