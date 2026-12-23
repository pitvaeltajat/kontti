'use client';

import { useEffect, useRef, useState, useActionState } from 'react';
import Link from 'next/link';
import { saveInvoiceSettings } from '@/lib/actions/invoice';
import { formatIban } from '@/lib/iban';
import { type DraftValues } from '@/lib/formDraft';
import { useFormDraft } from '@/lib/useFormDraft';
import { guardAction, isStaleDeploy } from '@/lib/staleDeploy';
import {
  DraftRestoreBanner,
  DraftStatusLine,
  StaleDeployAlert,
} from '@/components/admin/form-draft-ui';
import { Button, buttonVariants } from '@/components/ui/button';
import { Field, FormError, describedBy } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { LoadingPill } from '@/components/ui/loading-pill';
import { useToast } from '@/components/ui/toast';

export type InvoiceSettingsValues = {
  legalName: string;
  businessId: string;
  vatStatus: string;
  address: string;
  postal: string;
  email: string;
  phone: string;
  website: string;
  vatNote: string;
  termDays: number;
  footer: string;
  iban: string;
  bic: string;
  accountHolder: string;
};

type FormState = Omit<InvoiceSettingsValues, 'termDays'> & { termDays: string };

const VAT_STATUSES = ['Ei ALV-rekisterissä', 'ALV-rekisterissä'];

const guardedSaveInvoiceSettings = guardAction(saveInvoiceSettings);

export function InvoiceSettingsForm({
  settings,
  currentUserEmail,
  recordUpdatedAt,
}: {
  settings: InvoiceSettingsValues;
  /** Signed-in admin's email; scopes the local draft to this person. */
  currentUserEmail: string;
  /** ISO timestamp of the loaded record, for draft-vs-record skew detection. */
  recordUpdatedAt?: string | null;
}) {
  const [state, action, pending] = useActionState(guardedSaveInvoiceSettings, undefined);
  const [values, setValues] = useState<FormState>({
    ...settings,
    vatStatus: settings.vatStatus || VAT_STATUSES[0],
    termDays: String(settings.termDays),
  });
  const { success } = useToast();
  const formRef = useRef<HTMLFormElement | null>(null);

  const draft = useFormDraft({
    form: 'invoice-settings',
    recordId: 'singleton',
    user: currentUserEmail,
    formRef,
    apply: applyInvoiceDraft,
    recordUpdatedAt,
  });
  const { clear } = draft;

  useEffect(() => {
    if (state?.ok) {
      clear();
      success('Laskutusasetukset tallennettu');
    }
  }, [state, success, clear]);

  function applyInvoiceDraft(draftValues: DraftValues) {
    setValues((current) => {
      const next = { ...current };
      for (const key of Object.keys(next) as (keyof FormState)[]) {
        const value = draftValues[key];
        if (value === undefined) continue;
        next[key] = Array.isArray(value) ? (value[0] ?? '') : value;
      }
      return next;
    });
  }

  const set =
    (key: keyof FormState) =>
    (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      setValues((current) => ({ ...current, [key]: event.target.value }));

  return (
    <form ref={formRef} action={action} className="space-y-5">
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
      <div className="grid gap-5 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] md:items-start">
        <div className="space-y-5">
          <section className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
            <div>
              <h2 className="text-base font-semibold">Laskuttajan tiedot</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Nämä tiedot tulostuvat jokaisen laskun ylätunnisteeseen.
              </p>
            </div>

            <Field label="Yhdistyksen virallinen nimi" htmlFor="legalName" required>
              <Input
                id="legalName"
                name="legalName"
                value={values.legalName}
                onChange={set('legalName')}
                placeholder="Esimerkki ry"
              />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Y-tunnus" htmlFor="businessId" required>
                <Input
                  id="businessId"
                  name="businessId"
                  value={values.businessId}
                  onChange={set('businessId')}
                  placeholder="1234567-8"
                />
              </Field>
              <Field label="ALV-tila" htmlFor="vatStatus">
                <Select
                  id="vatStatus"
                  name="vatStatus"
                  value={values.vatStatus}
                  onChange={set('vatStatus')}
                >
                  {VAT_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>

            <Field label="Osoite" htmlFor="address">
              <Input
                id="address"
                name="address"
                value={values.address}
                onChange={set('address')}
                placeholder="Katuosoite"
              />
            </Field>

            <Field label="Postinumero ja -toimipaikka" htmlFor="postal">
              <Input
                id="postal"
                name="postal"
                value={values.postal}
                onChange={set('postal')}
                placeholder="00000 Kaupunki"
              />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Sähköposti" htmlFor="email">
                <Input
                  id="email"
                  name="email"
                  type="email"
                  value={values.email}
                  onChange={set('email')}
                  placeholder="laskutus@esimerkki.fi"
                />
              </Field>
              <Field label="Puhelin" htmlFor="phone">
                <Input
                  id="phone"
                  name="phone"
                  value={values.phone}
                  onChange={set('phone')}
                  placeholder="040 123 4567"
                />
              </Field>
            </div>

            <Field label="Verkkosivu" htmlFor="website">
              <Input
                id="website"
                name="website"
                type="text"
                inputMode="url"
                spellCheck={false}
                autoCapitalize="none"
                value={values.website}
                onChange={set('website')}
                placeholder="https://…"
              />
            </Field>
          </section>

          <section className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
            <div>
              <h2 className="text-base font-semibold">Maksutiedot</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Yhdistyksen oma tili, jolle laskut maksetaan.
              </p>
            </div>

            <Field label="IBAN" htmlFor="iban">
              <Input
                id="iban"
                name="iban"
                className="font-mono"
                autoCapitalize="characters"
                spellCheck={false}
                value={values.iban}
                onChange={set('iban')}
                placeholder="FI00 0000 0000 0000 00"
              />
            </Field>

            <Field label="BIC" htmlFor="bic">
              <Input
                id="bic"
                name="bic"
                className="font-mono"
                autoCapitalize="characters"
                spellCheck={false}
                value={values.bic}
                onChange={set('bic')}
                placeholder="HOLVFIHH"
              />
            </Field>

            <Field
              label="Saajan nimi"
              htmlFor="accountHolder"
              hint="Tilinomistaja, joka tulostuu laskun maksutietoihin. Jos tyhjä, käytetään yhdistyksen virallista nimeä."
            >
              <Input
                id="accountHolder"
                name="accountHolder"
                value={values.accountHolder}
                onChange={set('accountHolder')}
                placeholder="Esimerkki ry"
                aria-describedby={describedBy('accountHolder', { hint: true })}
              />
            </Field>
          </section>

          <section className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
            <div>
              <h2 className="text-base font-semibold">ALV-merkintä</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Vapaamuotoinen merkintä, joka tulostuu laskuun ALV-tilan alle.
              </p>
            </div>
            <Field label="ALV-huomautus" htmlFor="vatNote">
              <Input id="vatNote" name="vatNote" value={values.vatNote} onChange={set('vatNote')} />
            </Field>
          </section>

          <section className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
            <div>
              <h2 className="text-base font-semibold">Laskun asetukset</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Maksuaika ja laskun alatunniste.
              </p>
            </div>

            <Field
              label="Maksuaika (päivää)"
              htmlFor="termDays"
              hint="Oletus, jos tapahtumalla ei ole omaa maksuaikaa."
            >
              <Input
                id="termDays"
                name="termDays"
                inputMode="numeric"
                value={values.termDays}
                onChange={set('termDays')}
                aria-describedby={describedBy('termDays', { hint: true })}
              />
            </Field>

            <Field label="Laskun alatunniste / viivästysmerkintä" htmlFor="footer">
              <Textarea
                id="footer"
                name="footer"
                rows={3}
                value={values.footer}
                onChange={set('footer')}
              />
            </Field>
          </section>

          <FormError className="rounded-md bg-destructive/10 px-3 py-2 text-sm">
            {state?.error}
          </FormError>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={pending}>
              {pending ? <LoadingPill className="bg-current/25" /> : 'Tallenna laskutusasetukset'}
            </Button>
            <Link href="/admin/settings" className={buttonVariants({ variant: 'outline' })}>
              Peruuta
            </Link>
            <DraftStatusLine status={draft.status} savedAt={draft.savedAt} />
          </div>
        </div>

        <div className="space-y-2 md:sticky md:top-20">
          <p className="text-[0.68rem] font-bold uppercase tracking-[0.14em] text-muted-foreground">
            Esikatselu · laskun ylätunniste
          </p>
          <div aria-hidden="true" className="rounded-lg border bg-card p-4 text-xs shadow-sm">
            <div className="flex flex-wrap justify-between gap-4 border-b-2 border-primary pb-3">
              <div className="space-y-0.5">
                <p className="text-sm font-bold">
                  {values.legalName || 'Yhdistyksen virallinen nimi'}
                </p>
                <p className="text-muted-foreground">Y-tunnus {values.businessId || '1234567-8'}</p>
                <p className="text-muted-foreground">
                  {values.address || 'Metsätie 1'}, {values.postal || '00000 Esimerkki'}
                </p>
                <p className="text-muted-foreground">
                  {values.email || 'laskutus@esimerkki.fi'} · {values.phone || '040 123 4567'}
                </p>
                <p className="text-muted-foreground">{values.website || 'https://esimerkki.fi'}</p>
              </div>
              <div className="text-right max-sm:text-left">
                <p className="text-lg font-extrabold tracking-[0.12em] text-primary">LASKU</p>
                <p className="text-muted-foreground">
                  Nro <span className="font-mono">2026-0001</span>
                </p>
                <p className="text-muted-foreground">Päiväys 30.11.2026</p>
                <p className="text-muted-foreground">Eräpäivä 14.12.2026</p>
              </div>
            </div>
            <div className="grid gap-4 py-3 sm:grid-cols-2">
              <div>
                <p className="mb-1 text-[0.68rem] font-bold uppercase tracking-[0.1em] text-muted-foreground">
                  Laskutettava
                </p>
                <p>Maija Meikäläinen</p>
                <p className="text-muted-foreground">maija@example.fi</p>
              </div>
              <div>
                <p className="mb-1 text-[0.68rem] font-bold uppercase tracking-[0.1em] text-muted-foreground">
                  Maksutiedot
                </p>
                <p>
                  Saaja{' '}
                  <span className="font-semibold">
                    {values.accountHolder || values.legalName || 'Esimerkki ry'}
                  </span>
                </p>
                <p>
                  IBAN{' '}
                  <span className="font-mono">
                    {formatIban(values.iban) || 'FI00 0000 0000 0000 00'}
                  </span>
                </p>
                <p>
                  BIC <span className="font-mono">{values.bic || 'HOLVFIHH'}</span>
                </p>
                <p>
                  Viitenumero <span className="font-mono">202600017</span>
                </p>
              </div>
            </div>
            {values.vatNote && <p className="mt-1 text-muted-foreground">{values.vatNote}</p>}
            {values.footer && (
              <p className="mt-2 border-t pt-2 text-muted-foreground">{values.footer}</p>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Nämä ovat yhdistyksen omat Holvi-tilitiedot, jotka tulostuvat jokaisen laskun
            maksutietoihin. Viitenumero muodostetaan laskun numerosta.
          </p>
        </div>
      </div>
    </form>
  );
}
