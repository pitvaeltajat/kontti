'use client';

import { useActionState, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { format } from 'date-fns';
import { fi } from 'date-fns/locale';
import { Button } from '@/components/ui/button';
import { ButtonLink } from '@/components/ui/button-link';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';
import { disconnectHolviAction, syncHolviNowAction } from '@/lib/actions/holvi';
import type { ActionResult } from '@/lib/actions/admin';

export type HolviConnectionView = {
  status: 'CONNECTED' | 'NEEDS_REAUTH' | 'DISCONNECTED';
  companyName: string | null;
  iban: string | null;
  lastReconciledAt: Date | null;
  lastError: string | null;
} | null;

function ConnectInstructions() {
  return (
    <div className="mt-4 rounded-md bg-muted p-3 text-sm text-muted-foreground">
      <p className="font-medium text-foreground">Näin yhdistäminen tapahtuu</p>
      <ol className="mt-1 list-decimal space-y-0.5 pl-5">
        <li>
          Painat <span className="font-medium text-foreground">Yhdistä Holvi</span>.
        </li>
        <li>Sinut ohjataan Holvin kirjautumissivulle.</li>
        <li>
          Kirjaudut Holvi-tunnuksellasi ja hyväksyt Kontille oikeuden lukea tilin tapahtumat.
        </li>
        <li>Sinut palautetaan automaattisesti takaisin tälle sivulle.</li>
      </ol>
      <p className="mt-2">
        Kontti saa vain luku-oikeuden tapahtumiin. Se ei voi tehdä maksuja puolestasi.
      </p>
    </div>
  );
}

function SyncNowButton() {
  const toast = useToast();
  const router = useRouter();
  const [state, action, pending] = useActionState(
    async (prev: ActionResult, formData: FormData) => {
      const result = await syncHolviNowAction(prev, formData);
      if (result.ok) {
        toast.success('Maksut haettu', { description: result.message });
        router.refresh();
      } else if (result.error) {
        toast.error('Maksujen haku epäonnistui', { description: result.error });
      }
      return result;
    },
    {},
  );

  return (
    <form action={action}>
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? 'Noudetaan…' : 'Nouda maksut nyt'}
      </Button>
    </form>
  );
}

function DisconnectButton() {
  const [open, setOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const toast = useToast();
  const router = useRouter();
  const [state, action, pending] = useActionState(
    async (prev: ActionResult, formData: FormData) => {
      const result = await disconnectHolviAction(prev, formData);
      if (result.ok) {
        setOpen(false);
        toast.success('Holvi-yhteys katkaistu');
        router.refresh();
      }
      return result;
    },
    {},
  );

  return (
    <>
      <Button variant="destructive" onClick={() => setOpen(true)}>
        Katkaise yhteys
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Katkaise Holvi-yhteys"
        description="Katkaistaanko yhteys Holviin? Saapuvia maksuja ei enää haeta automaattisesti ja täsmäytys on tehtävä käsin."
        confirmLabel="Katkaise yhteys"
        cancelLabel="Älä katkaise"
        tone="destructive"
        onConfirm={() => formRef.current?.requestSubmit()}
        pending={pending}
        error={state.error}
      >
        <form ref={formRef} action={action} />
      </ConfirmDialog>
    </>
  );
}

export function HolviConnectionCard({ connection }: { connection: HolviConnectionView }) {
  const status = connection?.status ?? null;
  const connected = status === 'CONNECTED';
  const broken = status === 'NEEDS_REAUTH';

  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold">Holvi-yhteys</h2>
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold">Holvi-yhteys</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {connected
                ? 'Saapuvat maksut haetaan automaattisesti ja täsmäytetään laskuihin viitteen perusteella.'
                : broken
                  ? 'Holvi-yhteys on vanhentunut tai peruutettu. Saapuvia maksuja ei voi hakea ennen kuin yhdistät tilin uudelleen.'
                  : 'Yhdistä yhdistyksen Holvi-tili, jotta Kontti voi lukea saapuvat maksut ja täsmäyttää ne laskuihin automaattisesti.'}
            </p>
          </div>
          <Badge variant={connected ? 'success' : broken ? 'destructive' : 'secondary'}>
            {connected ? 'Yhdistetty' : broken ? 'Yhteys katkennut' : 'Ei yhdistetty'}
          </Badge>
        </div>

        {connected && connection ? (
          <>
            <dl className="mt-4 grid gap-3 sm:grid-cols-3">
              <div>
                <dt className="text-xs text-muted-foreground">Yhdistys</dt>
                <dd className="text-sm font-medium">{connection.companyName ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Tili (IBAN)</dt>
                <dd className="font-mono text-sm">{connection.iban ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Viimeisin onnistunut haku</dt>
                <dd className="text-sm">
                  {connection.lastReconciledAt
                    ? format(connection.lastReconciledAt, 'd.M.yyyy HH:mm', { locale: fi })
                    : 'Ei vielä'}
                </dd>
              </div>
            </dl>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <SyncNowButton />
              <DisconnectButton />
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              Haku tehdään automaattisesti kerran vuorokaudessa. Voit hakea maksut käsin milloin
              tahansa.
            </p>
          </>
        ) : broken ? (
          <>
            <div className="mt-4 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              Viimeisin haku epäonnistui. Yhdistä tili uudelleen.
            </div>
            {connection?.lastError ? (
              <p className="mt-2 text-xs text-muted-foreground">
                Tekninen lisätieto: {connection.lastError}
              </p>
            ) : null}
            <div className="mt-4">
              <ButtonLink href="/api/holvi/oauth/start" variant="cta">
                Yhdistä Holvi uudelleen
              </ButtonLink>
            </div>
          </>
        ) : (
          <>
            <ConnectInstructions />
            <div className="mt-4">
              <ButtonLink href="/api/holvi/oauth/start" variant="cta">
                Yhdistä Holvi
              </ButtonLink>
            </div>
          </>
        )}
      </Card>
    </section>
  );
}
