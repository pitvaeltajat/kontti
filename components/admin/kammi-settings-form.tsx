'use client';

import { useEffect, useState } from 'react';
import { useActionState } from 'react';
import { Eye, EyeOff, Trash2 } from 'lucide-react';
import { saveKammiSettings } from '@/lib/actions/kammi';
import { formatCentsInput } from '@/lib/money';
import { KuvatPicker } from '@/components/admin/kuvat-picker';
import { Button } from '@/components/ui/button';
import { ButtonLink } from '@/components/ui/button-link';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { LoadingPill } from '@/components/ui/loading-pill';
import { useToast } from '@/components/ui/toast';

export type KammiSettingsValues = {
  heroImageUrl: string | null;
  bookingTermsUrl: string | null;
  active: boolean;
  weekendScoutCents: number;
  weekendOtherCents: number;
  weekdayScoutCents: number;
  weekdayOtherCents: number;
  minNights: number;
  maxNights: number;
  keycode: string;
  instructions: string;
  accountingClassId: string;
  hostNotifyEmails: string[];
};

function PriceField({ id, label, cents }: { id: string; label: string; cents: number }) {
  return (
    <Field label={`${label} (€)`} htmlFor={id}>
      <Input
        id={id}
        name={id}
        inputMode="decimal"
        pattern="[0-9]+([.,][0-9]{1,2})?"
        defaultValue={formatCentsInput(cents)}
      />
    </Field>
  );
}

export function KammiSettingsForm({
  settings,
  accountingClasses,
  people,
  fallbackHostEmail,
}: {
  settings: KammiSettingsValues;
  accountingClasses: { id: string; name: string }[];
  /** Live users, synced from the Workspace directory. */
  people: { email: string; name: string | null }[];
  fallbackHostEmail: string;
}) {
  const [state, action, pending] = useActionState(saveKammiSettings, undefined);
  const [heroImageUrl, setHeroImageUrl] = useState(settings.heroImageUrl ?? '');
  const [keycode, setKeycode] = useState(settings.keycode);
  const [showKeycode, setShowKeycode] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [notifyFilter, setNotifyFilter] = useState('');
  const [notifyEmails, setNotifyEmails] = useState(new Set(settings.hostNotifyEmails));
  const notifyQuery = notifyFilter.trim().toLowerCase();
  const { success } = useToast();

  useEffect(() => {
    if (state?.ok) success('Asetukset tallennettu');
  }, [state, success]);

  return (
    <form action={action} className="max-w-2xl space-y-5">
      <FormError className="rounded-md bg-destructive/10 px-3 py-2 text-sm">
        {state?.error}
      </FormError>

      <section className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
        <div>
          <h2 className="text-base font-semibold">Julkinen sivu</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Kammin julkisen sivun sisältö ja näkyvyys.
          </p>
        </div>

        <Field
          label="Kammin hero-kuva"
          htmlFor="heroImageUrl"
          hint="Valinnainen leveä kuva kansiosta kuvat/Kammi."
        >
          <input type="hidden" name="heroImageUrl" value={heroImageUrl} />
          <div className="flex flex-wrap items-center gap-2">
            <KuvatPicker
              id="heroImageUrl"
              folderPath="/kuvat/Kammi/"
              buttonLabel="Valitse Kammin kuva"
              onSelect={setHeroImageUrl}
            />
            {heroImageUrl && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setHeroImageUrl('')}>
                Poista kuva
              </Button>
            )}
          </div>
        </Field>

        {heroImageUrl && (
          <div className="overflow-hidden rounded-lg border">
            {/* eslint-disable-next-line @next/next/no-img-element -- admin preview URL is selected dynamically */}
            <img
              src={heroImageUrl}
              alt="Kammin hero-kuvan esikatselu"
              className="h-40 w-full object-cover"
            />
          </div>
        )}

        <Field
          label="Varausehtojen linkki"
          htmlFor="bookingTermsUrl"
          hint="Linkki näkyy Kammin sivun Ehdot ja yhteystiedot -osiossa. Jätä tyhjäksi, jos linkkiä ei näytetä."
        >
          <Input
            id="bookingTermsUrl"
            name="bookingTermsUrl"
            type="url"
            inputMode="url"
            spellCheck={false}
            autoCapitalize="none"
            defaultValue={settings.bookingTermsUrl ?? ''}
            placeholder="https://drive.google.com/..."
          />
        </Field>

        <label className="flex items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            name="active"
            defaultChecked={settings.active}
            className="size-4 accent-primary"
          />
          Kammin verkkovaraus käytössä (näkyy Kammin sivulla)
        </label>
      </section>

      <section className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
        <div>
          <h2 className="text-base font-semibold">Hinnat</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Viikonlopun kiinteä hinta ja arkivuorokauden hinta yötä kohden.
          </p>
        </div>

        <div className="space-y-3">
          <h3 className="text-sm font-semibold">Viikonloppu (pe–su, kiinteä hinta)</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <PriceField id="weekendScout" label="Partiotoiminta" cents={settings.weekendScoutCents} />
            <PriceField id="weekendOther" label="Muu varaaja" cents={settings.weekendOtherCents} />
          </div>
        </div>

        <div className="space-y-3 border-t pt-4">
          <h3 className="text-sm font-semibold">Arkivuorokausi (€/yö)</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <PriceField id="weekdayScout" label="Partiotoiminta" cents={settings.weekdayScoutCents} />
            <PriceField id="weekdayOther" label="Muu varaaja" cents={settings.weekdayOtherCents} />
          </div>
        </div>
      </section>

      <section className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
        <div>
          <h2 className="text-base font-semibold">Varausajat</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Varauksen vähimmäis- ja enimmäispituus öinä.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Vähimmäisyöt" htmlFor="minNights">
            <Input
              id="minNights"
              name="minNights"
              type="number"
              min="1"
              step="1"
              defaultValue={settings.minNights}
            />
          </Field>
          <Field label="Enimmäisyöt" htmlFor="maxNights">
            <Input
              id="maxNights"
              name="maxNights"
              type="number"
              min="1"
              step="1"
              defaultValue={settings.maxNights}
            />
          </Field>
        </div>
      </section>

      <section className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
        <div>
          <h2 className="text-base font-semibold">Kirjanpito</h2>
          <p className="mt-1 text-sm text-muted-foreground">Kammi-varausten kirjanpitoluokka.</p>
        </div>
        <Field
          label="Kammin kirjanpitoluokka"
          htmlFor="accountingClassId"
          hint="Sama luokka asetetaan kaikille Kammi-varauksille, myös historiassa."
        >
          <Select
            id="accountingClassId"
            name="accountingClassId"
            defaultValue={settings.accountingClassId}
            required
          >
            {accountingClasses.map((accountingClass) => (
              <option key={accountingClass.id} value={accountingClass.id}>
                {accountingClass.name}
              </option>
            ))}
          </Select>
        </Field>
      </section>

      <section className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
        <div>
          <h2 className="text-base font-semibold">Ilmoitukset</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Kenelle lähetetään sähköposti uusista ja perutuista varauksista. Jos ketään ei ole
            valittu, ilmoitus menee osoitteeseen {fallbackHostEmail}.
          </p>
        </div>
        {[...notifyEmails].map((email) => (
          <input key={email} type="hidden" name="hostNotifyEmails" value={email} />
        ))}
        <Input
          type="search"
          aria-label="Hae henkilöä"
          placeholder="Hae nimellä tai sähköpostilla"
          value={notifyFilter}
          onChange={(e) => setNotifyFilter(e.target.value)}
        />
        <fieldset className="max-h-64 space-y-1 overflow-y-auto rounded-md border p-2">
          <legend className="sr-only">Ilmoitusten vastaanottajat</legend>
          {people
            .filter(
              (p) =>
                !notifyQuery ||
                notifyEmails.has(p.email) ||
                p.email.includes(notifyQuery) ||
                p.name?.toLowerCase().includes(notifyQuery),
            )
            .map((p) => (
              <label key={p.email} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={notifyEmails.has(p.email)}
                  onChange={(e) =>
                    setNotifyEmails((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) next.add(p.email);
                      else next.delete(p.email);
                      return next;
                    })
                  }
                />
                <span>
                  {p.name ?? p.email}
                  {p.name && <span className="text-muted-foreground"> · {p.email}</span>}
                </span>
              </label>
            ))}
        </fieldset>
      </section>

      <section className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
        <div>
          <h2 className="text-base font-semibold">Viesti ja ohjeet</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Avainkaapin koodi ja ohjeet, jotka lähetetään maksaneelle.
          </p>
        </div>
        <Field
          label="Avainkaapin koodi"
          htmlFor="keycode"
          hint="Lähetetään vain maksaneelle vahvistusviestissä. Ei näy julkisilla sivuilla."
        >
          <div className="relative">
            <Input
              id="keycode"
              name="keycode"
              type={showKeycode ? 'text' : 'password'}
              value={keycode}
              onChange={(e) => setKeycode(e.target.value)}
              placeholder="esim. 1234"
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="none"
              className="pr-11"
              aria-describedby={
                keycode.trim() === ''
                  ? 'keycode-hint keycode-empty-note'
                  : 'keycode-hint'
              }
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="absolute top-1/2 right-0 -translate-y-1/2"
              aria-label={showKeycode ? 'Piilota koodi' : 'Näytä koodi'}
              aria-pressed={showKeycode}
              aria-controls="keycode"
              onClick={() => setShowKeycode((v) => !v)}
            >
              {showKeycode ? <EyeOff /> : <Eye />}
            </Button>
          </div>
          {keycode.trim() === '' && (
            <p id="keycode-empty-note" role="alert" className="text-xs text-warning">
              Kenttä on tyhjä — tallentaminen poistaa koodin.
            </p>
          )}
          {keycode.trim() !== '' && (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => setClearOpen(true)}
            >
              <Trash2 /> Tyhjennä koodi
            </Button>
          )}
        </Field>
        <Field label="Ohjeet vahvistusviestiin" htmlFor="instructions">
          <Textarea
            id="instructions"
            name="instructions"
            rows={6}
            defaultValue={settings.instructions}
            placeholder="Ajo-ohjeet, avaimet, siivous, palautus…"
          />
        </Field>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? <LoadingPill className="bg-current/25" /> : 'Tallenna asetukset'}
        </Button>
        <ButtonLink href="/admin/kammi" variant="outline">
          Peruuta
        </ButtonLink>
      </div>

      <ConfirmDialog
        open={clearOpen}
        onOpenChange={setClearOpen}
        title="Tyhjennä avainkaapin koodi?"
        description="Kenttä tyhjennetään. Koodi poistetaan, kun tallennat asetukset — maksaneelle ei enää lähetetä avainkaapin koodia vahvistusviestissä."
        confirmLabel="Tyhjennä koodi"
        tone="destructive"
        onConfirm={() => {
          setKeycode('');
          setShowKeycode(false);
          setClearOpen(false);
        }}
      />
    </form>
  );
}
