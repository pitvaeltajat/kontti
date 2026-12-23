'use client';

import { useEffect, useRef, useState } from 'react';
import { useActionState } from 'react';
import { Eye, EyeOff, Trash2 } from 'lucide-react';
import { saveKammiSettings } from '@/lib/actions/kammi';
import { formatCentsInput } from '@/lib/money';
import { setFormCheckbox, setFormField, type DraftValues } from '@/lib/formDraft';
import { useFormDraft } from '@/lib/useFormDraft';
import { guardAction, isStaleDeploy } from '@/lib/staleDeploy';
import {
  DraftRestoreBanner,
  DraftStatusLine,
  StaleDeployAlert,
} from '@/components/admin/form-draft-ui';
import { KuvatPicker } from '@/components/admin/kuvat-picker';
import { UserPicker } from '@/components/admin/user-picker';
import { Label } from '@/components/ui/label';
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

const guardedSaveKammiSettings = guardAction(saveKammiSettings);

export function KammiSettingsForm({
  settings,
  accountingClasses,
  people,
  fallbackHostEmail,
  currentUserEmail,
  recordUpdatedAt,
}: {
  settings: KammiSettingsValues;
  accountingClasses: { id: string; name: string }[];
  /** Live users, synced from the Workspace directory. */
  people: { email: string; name: string | null }[];
  fallbackHostEmail: string;
  /** Signed-in admin's email; scopes the local draft to this person. */
  currentUserEmail: string;
  /** ISO timestamp of the loaded record, for draft-vs-record skew detection. */
  recordUpdatedAt?: string | null;
}) {
  const [state, action, pending] = useActionState(guardedSaveKammiSettings, undefined);
  const [heroImageUrl, setHeroImageUrl] = useState(settings.heroImageUrl ?? '');
  const [keycode, setKeycode] = useState(settings.keycode);
  const [hostNotifyEmails, setHostNotifyEmails] = useState<string[]>(settings.hostNotifyEmails);
  const [showKeycode, setShowKeycode] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const { success } = useToast();
  const formRef = useRef<HTMLFormElement | null>(null);

  const draft = useFormDraft({
    form: 'kammi-settings',
    recordId: 'singleton',
    user: currentUserEmail,
    formRef,
    apply: applyKammiDraft,
    recordUpdatedAt,
  });
  const { clear } = draft;

  useEffect(() => {
    if (state?.ok) {
      clear();
      success('Asetukset tallennettu');
    }
  }, [state, success, clear]);

  function applyKammiDraft(values: DraftValues, form: HTMLFormElement) {
    const has = (key: string) => Object.prototype.hasOwnProperty.call(values, key);
    const str = (key: string): string | undefined => {
      const value = values[key];
      return typeof value === 'string' ? value : Array.isArray(value) ? value[0] : undefined;
    };

    if (has('heroImageUrl')) setHeroImageUrl(str('heroImageUrl') ?? '');
    if (has('keycode')) setKeycode(str('keycode') ?? '');
    if (has('hostNotifyEmails')) {
      const raw = values.hostNotifyEmails;
      setHostNotifyEmails(Array.isArray(raw) ? raw : raw ? [raw] : []);
    }
    if (has('bookingTermsUrl')) {
      setFormField(form, 'bookingTermsUrl', str('bookingTermsUrl') ?? '');
    }
    if (has('active')) setFormCheckbox(form, 'active', str('active') === 'on');
    if (has('weekendScout')) setFormField(form, 'weekendScout', str('weekendScout') ?? '');
    if (has('weekendOther')) setFormField(form, 'weekendOther', str('weekendOther') ?? '');
    if (has('weekdayScout')) setFormField(form, 'weekdayScout', str('weekdayScout') ?? '');
    if (has('weekdayOther')) setFormField(form, 'weekdayOther', str('weekdayOther') ?? '');
    if (has('minNights')) setFormField(form, 'minNights', str('minNights') ?? '');
    if (has('maxNights')) setFormField(form, 'maxNights', str('maxNights') ?? '');
    if (has('accountingClassId')) {
      setFormField(form, 'accountingClassId', str('accountingClassId') ?? '');
    }
    if (has('instructions')) setFormField(form, 'instructions', str('instructions') ?? '');
  }

  return (
    <form ref={formRef} action={action} className="max-w-2xl space-y-5">
      {isStaleDeploy(state) && <StaleDeployAlert />}
      {draft.pending && (
        <DraftRestoreBanner
          mode="edit"
          savedAt={draft.pending.savedAt}
          recordChanged={draft.recordChanged}
          onRestore={draft.restore}
          onDiscard={draft.discard}
        />
      )}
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
        <div className="space-y-1.5">
          <Label htmlFor="hostNotifyEmails">Vastaanottajat</Label>
          <UserPicker
            id="hostNotifyEmails"
            name="hostNotifyEmails"
            users={people}
            selected={hostNotifyEmails}
            onSelectedChange={setHostNotifyEmails}
          />
        </div>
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
        <Field
          label="Ohjeet vahvistusviestiin"
          htmlFor="instructions"
          hint="Linkki nimellä: [kämppäohje](https://…). Pelkät osoitteet ja sähköpostiosoitteet muuttuvat viestissä klikattaviksi."
        >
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
        <DraftStatusLine status={draft.status} savedAt={draft.savedAt} />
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
