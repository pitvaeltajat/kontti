'use client';

import { useId } from 'react';
import { RefreshCw, Save, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatDraftAge } from '@/lib/formDraft';
import type { DraftStatus } from '@/lib/useFormDraft';

/** Quiet autosave indicator for the form's submit row. */
export function DraftStatusLine({
  status,
  savedAt,
}: {
  status: DraftStatus;
  savedAt: number | null;
}) {
  if (status === 'idle') return null;
  return (
    <p
      role="status"
      aria-live="polite"
      className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
    >
      {status === 'saving' ? (
        <>
          <span
            aria-hidden="true"
            className="size-3.5 shrink-0 animate-spin rounded-full border-2 border-primary/30 border-t-primary motion-reduce:animate-none"
          />
          Tallennetaan luonnosta…
        </>
      ) : (
        <>
          <Save aria-hidden="true" className="size-3.5 shrink-0" />
          Luonnos tallennettu
          {savedAt != null ? ` · ${formatDraftAge(savedAt, new Date().getTime())}` : ''}
        </>
      )}
    </p>
  );
}

/** Inline prompt offering to restore or discard a saved draft. */
export function DraftRestoreBanner({
  savedAt,
  recordChanged,
  mode,
  onRestore,
  onDiscard,
}: {
  savedAt: number;
  recordChanged: boolean;
  mode: 'new' | 'edit';
  onRestore: () => void;
  onDiscard: () => void;
}) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="flex gap-3 rounded-lg border border-primary/25 bg-accent/55 p-4"
    >
      <span aria-hidden="true" className="mt-0.5 shrink-0 text-primary">
        <Save className="size-[1.125rem]" />
      </span>
      <div className="min-w-0">
        <div role="status" aria-live="polite">
          <h2 id={titleId} className="text-sm font-semibold">
            Sinulla on tallentamaton luonnos
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {mode === 'new'
              ? 'Aloitit tämän lomakkeen täyttämisen aiemmin, mutta et tallentanut sitä. Voit jatkaa luonnoksesta tai aloittaa alusta.'
              : 'Tässä lomakkeessa on tallentamattomia muutoksia aiemmalta istunnolta. Palauttamalla luonnoksen korvaat lomakkeen nykyiset tiedot luonnoksen tiedoilla.'}
          </p>
          <p className="mt-1.5 text-xs text-muted-foreground">
            Luonnos tallennettu {formatDraftAge(savedAt, new Date().getTime())}.
          </p>
          {recordChanged && (
            <p className="mt-2 flex items-start gap-1.5 text-xs text-warning">
              <TriangleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />
              Tietuetta on muokattu luonnoksen tallentamisen jälkeen. Tarkista tiedot ennen
              tallentamista.
            </p>
          )}
        </div>
        <div className="mt-3.5 flex flex-wrap gap-3">
          <Button variant="cta" onClick={onRestore}>
            Palauta luonnos
          </Button>
          <Button variant="outline" onClick={onDiscard}>
            Hylkää luonnos
          </Button>
        </div>
      </div>
    </section>
  );
}

/** Friendly replacement for the raw stale-deploy error, at the top of a form. */
export function StaleDeployAlert() {
  return (
    <div
      role="alert"
      className="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm"
    >
      <span aria-hidden="true" className="mt-0.5 shrink-0 text-destructive">
        <TriangleAlert className="size-4" />
      </span>
      <div>
        <p className="font-semibold text-destructive">Sivu on vanhentunut</p>
        <p className="mt-1 text-foreground">
          Sovellus päivitettiin sillä välin, kun täytit lomaketta, joten tallennus ei onnistunut.
          Älä huoli — luonnoksesi on tallessa tällä laitteella.
        </p>
        <div className="mt-3">
          <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
            <RefreshCw aria-hidden="true" />
            Päivitä sivu
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Päivityksen jälkeen voit palauttaa luonnoksen.
        </p>
      </div>
    </div>
  );
}
