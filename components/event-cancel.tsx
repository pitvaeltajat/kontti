'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ButtonLink } from '@/components/ui/button-link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { LoadingPill } from '@/components/ui/loading-pill';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import { formatCents } from '@/lib/money';
import type { CancelMode, CancelParticipantView } from '@/lib/event-cancel';

/**
 * The reusable cancellation confirmation form. Every active participant is
 * selected by default, but the POST always carries the explicit selected ids —
 * an empty selection is never treated as "all".
 */
export function EventCancel({
  token,
  mode,
  eventName,
  dates,
  totalCents,
  participants,
}: {
  token: string;
  mode: CancelMode;
  eventName: string;
  dates: string;
  totalCents: number;
  participants: CancelParticipantView[];
}) {
  const router = useRouter();
  const toast = useToast();
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(participants.filter((participant) => !participant.cancelled).map((p) => p.id)),
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const invoice = mode === 'invoice';
  const refundTotal = participants
    .filter((participant) => selected.has(participant.id))
    .reduce((sum, participant) => sum + participant.priceCents, 0);

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function confirm() {
    const ids = [...selected];
    if (ids.length === 0) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/event-cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, participantIds: ids }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        error?: string;
        refundedCents?: number;
        failed?: { id: string; error: string }[];
      };
      if (!response.ok || !data.ok) {
        const failures = (data.failed ?? []).map((failure) => failure.error).filter(Boolean);
        setError(
          failures.length > 0
            ? [...new Set(failures)].join(' ')
            : (data.error ?? 'Ilmoittautumista ei voitu perua.'),
        );
        return;
      }
      toast.success('Ilmoittautuminen peruttu', {
        description: invoice
          ? 'Lasku hyvitetään ylläpidossa.'
          : `Maksu ${formatCents(data.refundedCents ?? refundTotal)} palautetaan kortille.`,
      });
      if (data.failed && data.failed.length > 0) {
        toast.error('Osa peruutuksista epäonnistui', {
          description: [...new Set(data.failed.map((failure) => failure.error))].join(' '),
        });
      }
      router.refresh();
    } catch {
      setError('Ilmoittautumista ei voitu perua. Tarkista yhteys ja yritä uudelleen.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="container flex justify-center py-12">
      <Card className="w-full max-w-2xl">
        <CardHeader className="items-center text-center">
          <AlertTriangle className="size-12 text-warning" />
          <CardTitle>Peru ilmoittautuminen</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="rounded-md border p-4 text-sm">
            <p className="font-semibold">{eventName}</p>
            {dates && <p className="text-muted-foreground">{dates}</p>}
            <p className="mt-2 text-lg font-bold">Yhteensä {formatCents(totalCents)}</p>
          </div>

          <fieldset className="min-w-0">
            <legend className="font-medium">Valitse peruttavat osallistujat</legend>
            <p className="mt-1 text-xs text-muted-foreground">
              Kaikki on valittu valmiiksi. Poista valinta niiden kohdalta, jotka haluat pitää
              ilmoittautuneina.
            </p>
            <ul className="mt-2 flex flex-col gap-0.5">
              {participants.map((participant) => (
                <li key={participant.id}>
                  <label
                    className={cn(
                      'flex items-center gap-2.5 rounded-md px-2.5 py-2',
                      participant.cancelled ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-accent',
                    )}
                  >
                    <input
                      type="checkbox"
                      className="size-4 shrink-0 accent-primary"
                      checked={selected.has(participant.id)}
                      disabled={participant.cancelled}
                      onChange={() => toggle(participant.id)}
                    />
                    <span
                      className={cn(
                        'min-w-0 flex-1',
                        participant.cancelled && 'text-muted-foreground line-through',
                      )}
                    >
                      {participant.name}
                      {participant.cancelled && <span className="ml-1 no-underline">(peruttu)</span>}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {formatCents(participant.priceCents)}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>

          <div className="flex items-baseline justify-between gap-4 border-t pt-3">
            <span className="text-sm text-muted-foreground">
              {invoice ? 'Hyvitettävä summa' : 'Palautettava summa'}
            </span>
            <span className="text-lg font-bold">{formatCents(refundTotal)}</span>
          </div>

          <p className="text-sm text-muted-foreground">
            {invoice
              ? 'Perutut osallistujat poistetaan ilmoittautumisesta ja lasku hyvitetään ylläpidossa. Tätä ei voi peruuttaa.'
              : 'Perutut osallistujat poistetaan ilmoittautumisesta ja maksu palautetaan maksukortille. Tätä ei voi peruuttaa.'}
          </p>

          {error && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}

          <div className="flex flex-col gap-2">
            <Button
              type="button"
              variant="destructive"
              className="w-full"
              onClick={confirm}
              disabled={loading || selected.size === 0}
            >
              {loading ? (
                <LoadingPill className="bg-current/25" />
              ) : invoice ? (
                'Peru valitut ja hyvitä lasku'
              ) : (
                'Peru valitut ja palauta maksu'
              )}
            </Button>
            <ButtonLink href="/" variant="secondary" className="w-full">
              En peru
            </ButtonLink>
          </div>
          <p className="text-center text-xs text-muted-foreground">
            Voit palata tälle sivulle samasta linkistä useita kertoja.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
