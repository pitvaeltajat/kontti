'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { OrderStatus } from '@prisma/client';
import { CheckCircle2, Clock, Mail, XCircle } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { LoadingPill } from '@/components/ui/loading-pill';
import { StatusBadge } from '@/components/ui/status-badge';
import { useToast } from '@/components/ui/toast';
import { formatCents } from '@/lib/money';
import { cn } from '@/lib/cn';
import { requestCancellationLink, type OrderCancelState } from '@/lib/event-cancel';

const SUPPORT_EMAIL = 'info@pitkajarvenvaeltajat.fi';

export type OrderPageLine = {
  id: string;
  name: string;
  quantity: number;
  priceCents: number;
  isEvent: boolean;
  participants: { id: string; name: string; priceCents: number; cancelled: boolean }[];
};

/** Event lines are priced per participant; other lines unit price × quantity. */
function lineTotal(line: OrderPageLine): number {
  if (line.isEvent && line.participants.length > 0) {
    return line.participants
      .filter((participant) => !participant.cancelled)
      .reduce((sum, participant) => sum + participant.priceCents, 0);
  }
  return line.priceCents * line.quantity;
}

/**
 * The customer order page reached from the receipt. It shows the order status
 * and every line (a mixed event/shop order is possible), but only event
 * participants can be cancelled. A RECEIVED order is cancelled directly; a paid
 * order offers a reusable cancellation link by email instead.
 */
export function OrderPage({
  token,
  status,
  email,
  cancelState,
  lines,
  totalCents,
  registrationDeadline,
  canCancel,
}: {
  token: string;
  status: OrderStatus;
  email: string | null;
  cancelState: OrderCancelState;
  lines: OrderPageLine[];
  totalCents: number;
  registrationDeadline: string | null;
  canCancel: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<
    { kind: 'all' } | { kind: 'participant'; id: string; name: string } | null
  >(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [linkSent, setLinkSent] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);

  const paid = status === 'PAID' || status === 'COMPLETED';
  const cancelled = status === 'CANCELLED';
  const received = status === 'RECEIVED';
  const participants = lines.flatMap((line) => (line.isEvent ? line.participants : []));
  const cancellableParticipants = participants.filter((participant) => !participant.cancelled);
  // A mixed event/shop order can only cancel its event participants, so the
  // whole-order button is offered only when every line is an event.
  const eventOnly = lines.every((line) => line.isEvent);
  const showWholeOrderCancel = eventOnly && cancellableParticipants.length > 0;
  const showPerParticipantCancel = cancellableParticipants.length > 1 || !eventOnly;

  function openCancelAll() {
    setCancelError(null);
    setCancelTarget({ kind: 'all' });
  }

  function openCancelParticipant(id: string, name: string) {
    setCancelError(null);
    setCancelTarget({ kind: 'participant', id, name });
  }

  async function confirmCancel() {
    const target = cancelTarget;
    if (!target) return;
    setCancelError(null);
    setLoading(true);
    try {
      const response = await fetch(`/api/event-payment/${encodeURIComponent(token)}/cancel`, {
        method: 'POST',
        ...(target.kind === 'all'
          ? {}
          : {
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ participantId: target.id }),
            }),
      });
      const data = (await response.json()) as { error?: string; cancelled?: boolean };
      if (!response.ok || !data.cancelled) {
        setCancelError(data.error ?? 'Ilmoittautumista ei voitu perua.');
        return;
      }
      toast.success(
        target.kind === 'all' && cancellableParticipants.length > 1
          ? 'Ilmoittautumiset peruttu'
          : 'Ilmoittautuminen peruttu',
      );
      setCancelTarget(null);
      router.refresh();
    } catch {
      setCancelError('Ilmoittautumista ei voitu perua. Tarkista yhteys ja yritä uudelleen.');
    } finally {
      setLoading(false);
    }
  }

  async function requestLink() {
    setRequestError(null);
    setRequesting(true);
    try {
      const result = await requestCancellationLink(token);
      if (!result.ok) {
        setRequestError(result.error);
        return;
      }
      setLinkSent(true);
      toast.success('Peruutuslinkki lähetetty', email ? { description: email } : undefined);
    } finally {
      setRequesting(false);
    }
  }

  const cancelAll = cancelTarget?.kind === 'all';
  const cancelTitle = cancelAll
    ? cancellableParticipants.length > 1
      ? 'Peru kaikki ilmoittautumiset'
      : 'Peru ilmoittautuminen'
    : 'Peru ilmoittautuminen';
  const cancelDescription = cancelAll
    ? cancellableParticipants.length > 1
      ? 'Perutaanko kaikki ilmoittautumiset? Tätä ei voi palauttaa tästä linkistä.'
      : 'Perutaanko ilmoittautuminen? Tätä ei voi palauttaa tästä linkistä.'
    : cancelTarget
      ? `Perutaanko ${cancelTarget.name}? Tätä ei voi palauttaa tästä linkistä.`
      : 'Perutaanko ilmoittautuminen? Tätä ei voi palauttaa tästä linkistä.';
  const cancelConfirmLabel =
    cancelAll && cancellableParticipants.length > 1
      ? 'Peru kaikki ilmoittautumiset'
      : 'Peru ilmoittautuminen';

  return (
    <div className="container flex justify-center py-12">
      <Card className="w-full max-w-2xl">
        <CardHeader className="items-center text-center">
          {paid ? (
            <CheckCircle2 className="size-12 text-success" />
          ) : cancelled ? (
            <XCircle className="size-12 text-muted-foreground" />
          ) : (
            <Clock className="size-12 text-warning" />
          )}
          <CardTitle aria-live="polite">Ilmoittautuminen</CardTitle>
          <StatusBadge status={status} kind="order" />
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="rounded-md border p-4 text-sm">
            <ul className="space-y-3">
              {lines.map((line) => (
                <li key={line.id}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">
                      {line.name} × {line.quantity}
                    </span>
                    <span>{formatCents(lineTotal(line))}</span>
                  </div>
                  {line.isEvent && line.participants.length > 0 && (
                    <ul className="mt-1 space-y-1">
                      {line.participants.map((participant) => (
                        <li
                          key={participant.id}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <span
                            className={
                              participant.cancelled
                                ? 'text-muted-foreground line-through'
                                : undefined
                            }
                          >
                            {participant.name}
                            {participant.cancelled && (
                              <span className="ml-1 no-underline">(peruttu)</span>
                            )}
                          </span>
                          {received &&
                            !participant.cancelled &&
                            canCancel &&
                            showPerParticipantCancel && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="text-destructive hover:text-destructive"
                                onClick={() =>
                                  openCancelParticipant(participant.id, participant.name)
                                }
                                disabled={loading}
                              >
                                Peru ilmoittautuminen
                              </Button>
                            )}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
            <p className="mt-3 text-lg font-bold">{formatCents(totalCents)}</p>
          </div>

          {received && canCancel && showWholeOrderCancel && (
            <section className="space-y-3 border-t pt-4">
              <p className="text-sm text-muted-foreground">
                Ilmoittautumisen voi perua {registrationDeadline ?? 'ilmoittautumisen määräaikaan'}{' '}
                mennessä.
              </p>
              <Button
                type="button"
                variant="ghost"
                className="w-full text-destructive hover:text-destructive"
                onClick={openCancelAll}
                disabled={loading}
              >
                {cancellableParticipants.length > 1
                  ? 'Peru kaikki ilmoittautumiset'
                  : 'Peru ilmoittautuminen'}
              </Button>
            </section>
          )}
          {received && !canCancel && (
            <p className="border-t pt-4 text-center text-sm text-muted-foreground">
              Ilmoittautuminen on päättynyt. Ilmoittautumista ei voi enää perua tämän linkin kautta.
            </p>
          )}
          {paid && cancelState.kind === 'request' && (
            <section className="space-y-3 border-t pt-4">
              <div>
                <h2 className="text-lg font-bold">Peruutus ja palautus</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Voit perua ilmoittautumisen ilmoittautumisajan päättymiseen asti. Lähetämme
                  peruutuslinkin ilmoittautumisen sähköpostiosoitteeseen.
                  {cancelState.mode === 'invoice' && ' Lasku hyvitetään ylläpidossa.'}
                </p>
              </div>
              {linkSent ? (
                <div className="rounded-md bg-accent/60 p-4 text-sm">
                  <p className="font-medium">Peruutuslinkki lähetetty</p>
                  <p className="mt-1">
                    {email
                      ? `Lähetimme peruutuslinkin osoitteeseen ${email}. `
                      : 'Lähetimme peruutuslinkin ilmoittautumisen sähköpostiosoitteeseen. '}
                    Linkki on voimassa 24 tuntia, enintään ilmoittautumisajan päättymiseen asti.
                  </p>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Peruutuslinkki on voimassa 24 tuntia, enintään ilmoittautumisajan päättymiseen
                  asti. Samaa linkkiä voi käyttää useita kertoja.
                </p>
              )}
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={requestLink}
                disabled={requesting}
              >
                {requesting ? (
                  <LoadingPill />
                ) : (
                  <>
                    <Mail className="size-4" />
                    {linkSent ? 'Lähetä uudelleen' : 'Pyydä peruutuslinkki'}
                  </>
                )}
              </Button>
              {requestError && (
                <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {requestError}
                </p>
              )}
            </section>
          )}
          {paid && cancelState.kind === 'after-deadline' && (
            <section className="space-y-3 border-t pt-4">
              <div>
                <h2 className="text-lg font-bold">Peruutus ja palautus</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Ilmoittautumisen peruutus ja maksun palautus hoidetaan ylläpidossa. Ota yhteyttä
                  sähköpostitse, niin käsittelemme asian.
                </p>
              </div>
              <a
                href={`mailto:${SUPPORT_EMAIL}`}
                className={cn(buttonVariants({ variant: 'outline' }), 'w-full')}
              >
                <Mail className="size-4" />
                Ota yhteyttä ylläpitoon
              </a>
              <p className="text-center text-xs text-muted-foreground">{SUPPORT_EMAIL}</p>
            </section>
          )}
          {cancelled && (
            <p className="text-center text-sm text-muted-foreground">
              Ilmoittautuminen on peruttu.
            </p>
          )}
        </CardContent>
      </Card>
      <ConfirmDialog
        open={cancelTarget !== null}
        onOpenChange={(open) => {
          if (!open) setCancelTarget(null);
        }}
        title={cancelTitle}
        description={cancelDescription}
        confirmLabel={cancelConfirmLabel}
        cancelLabel="Älä peru"
        tone="destructive"
        pending={loading}
        error={cancelError}
        onConfirm={confirmCancel}
      />
    </div>
  );
}
