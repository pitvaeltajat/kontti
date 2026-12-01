'use client';

import { useRef, useState } from 'react';
import { useActionState } from 'react';
import Link from 'next/link';
import { Plus, Trash2, Upload, X } from 'lucide-react';
import type { Category } from '@prisma/client';
import { saveItem } from '@/lib/actions/admin';
import {
  DIETARY_REQUIREMENTS_QUESTION,
  PARTICIPANT_NAME_QUESTION,
  QUESTION_TYPES,
  type QuestionType,
} from '@/lib/questions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, FormError, describedBy } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LoadingPill } from '@/components/ui/loading-pill';
import { Textarea } from '@/components/ui/textarea';
import { Select } from '@/components/ui/select';
import { ItemImage } from '@/components/item-image';
import { KuvatPicker } from '@/components/admin/kuvat-picker';
import { DEFAULT_EVENT_ACCOUNTING_CLASS_NAME } from '@/lib/accounting';
import { slugify } from '@/lib/slug';
import { EventDateFields } from '@/components/admin/event-date-fields';

export type ItemFormValues = {
  id?: string;
  name: string;
  slug: string;
  categoryId: string;
  accountingClassId: string | null;
  stock: number | null;
  imageUrl: string | null;
  description: string;
  sortOrder: number;
  active: boolean;
  featured: boolean;
  notificationEmails: string[];
  createdByEmail: string | null;
  isEvent: boolean;
  /** "YYYY-MM-DD" for the native date inputs, or null. */
  startsAt: string | null;
  endsAt: string | null;
  registrationDeadline: string | null;
  hidden: boolean;
  leaderDiscount: boolean;
  paymentMode: 'INSTANT' | 'FREE' | 'INVOICE';
  invoiceTermDays: number | null;
  /** "YYYY-MM-DD" for the native date input, or null. */
  invoiceDueDate: string | null;
  questions: {
    id: string;
    prompt: string;
    type: string;
    required: boolean;
    options: string[];
  }[];
  variants: { id: string; name: string | null; priceCents: number }[];
};

type QuestionDraft = {
  key: string;
  prompt: string;
  type: QuestionType;
  required: boolean;
  optionsText: string;
};

type VariantDraft = { key: string; name: string; price: string };

const PAYMENT_MODE_OPTIONS: {
  value: ItemFormValues['paymentMode'];
  title: string;
  description: string;
  badge: string | null;
}[] = [
  {
    value: 'INSTANT',
    title: 'Verkkomaksu heti',
    description:
      'Asiakas maksaa verkossa heti (kortti, MobilePay tai verkkopankki). Ilmoittautuminen vahvistuu heti maksun jälkeen.',
    badge: 'Oletus',
  },
  {
    value: 'FREE',
    title: 'Maksuton ilmoittautuminen',
    description:
      'Ilmoittautuminen ilman maksua. Ilmoittautuminen vahvistuu heti, eikä maksuvälinettä tarvita.',
    badge: null,
  },
  {
    value: 'INVOICE',
    title: 'Lasku sähköpostiin',
    description:
      'Lähetämme asiakkaalle PDF-laskun sähköpostiin. Ilmoittautuminen vahvistuu, kun lasku on maksettu.',
    badge: null,
  },
];

const INVOICE_TERM_OPTIONS: { value: 'default' | 'days' | 'date'; label: string }[] = [
  { value: 'default', label: 'Oletus (14 pv)' },
  { value: 'days', label: 'Maksuaika päivinä' },
  { value: 'date', label: 'Kiinteä eräpäivä' },
];

function draftFromQuestion(question: ItemFormValues['questions'][number]): QuestionDraft {
  return {
    key: question.id,
    prompt: question.prompt,
    type: question.type as QuestionType,
    required: question.required,
    optionsText: question.options.join('\n'),
  };
}

function emptyDraft(): QuestionDraft {
  return { key: crypto.randomUUID(), prompt: '', type: 'TEXT', required: true, optionsText: '' };
}

function draftFromVariant(variant: ItemFormValues['variants'][number]): VariantDraft {
  return {
    key: variant.id,
    name: variant.name ?? '',
    price: (variant.priceCents / 100).toFixed(2).replace('.', ','),
  };
}

export function ItemForm({
  categories,
  accountingClasses,
  notificationUsers = [],
  creatorEmail,
  item,
  eventMode = false,
  invoiceSettingsConfigured = true,
  returnHref = eventMode ? '/admin/events' : '/admin/items',
}: {
  categories: Category[];
  accountingClasses: { id: string; name: string }[];
  notificationUsers?: { email: string; name: string | null }[];
  creatorEmail?: string | null;
  item?: ItemFormValues;
  /** Events-only form (used by event admins): locks isEvent on, hides the
   * category picker (events go to Tapahtumat automatically). */
  eventMode?: boolean;
  /** Whether the invoice settings have the seller details needed to email a
   * PDF invoice; when false the INVOICE mode cannot be saved. */
  invoiceSettingsConfigured?: boolean;
  returnHref?: string;
}) {
  const [state, action, pending] = useActionState(saveItem, undefined);
  const [questions, setQuestions] = useState<QuestionDraft[]>(
    item?.questions?.map(draftFromQuestion) ?? [],
  );
  const [variants, setVariants] = useState<VariantDraft[]>(
    item?.variants?.length
      ? item.variants.map(draftFromVariant)
      : [{ key: 'new-price', name: '', price: '' }],
  );
  const [selectedNotificationEmails, setSelectedNotificationEmails] = useState<string[]>([
    ...new Set([
      ...(item?.notificationEmails ?? []),
      ...(!item && creatorEmail ? [creatorEmail] : []),
    ]),
  ]);
  const [notificationSearch, setNotificationSearch] = useState('');
  const [notificationSearchFocused, setNotificationSearchFocused] = useState(false);
  const [highlightedNotificationIndex, setHighlightedNotificationIndex] = useState(0);
  const [name, setName] = useState(item?.name ?? '');
  const [slug, setSlug] = useState(item?.slug ?? '');
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(Boolean(item?.id));
  const isEvent = eventMode;
  const [stock, setStock] = useState(item?.stock?.toString() ?? '');
  const [touched, setTouched] = useState({ name: false, stock: false });
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [paymentMode, setPaymentMode] = useState<ItemFormValues['paymentMode']>(
    item?.paymentMode ?? 'INSTANT',
  );
  const [invoiceTermMode, setInvoiceTermMode] = useState<'default' | 'days' | 'date'>(
    item?.invoiceDueDate ? 'date' : item?.invoiceTermDays != null ? 'days' : 'default',
  );
  const [invoiceTermDays, setInvoiceTermDays] = useState(item?.invoiceTermDays?.toString() ?? '');
  const [invoiceDueDate, setInvoiceDueDate] = useState(item?.invoiceDueDate ?? '');
  const [imageUrl, setImageUrl] = useState(item?.imageUrl ?? '');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const nameInvalid = !name.trim();
  const stockInvalid = !isEvent && stock.trim() !== '' && !/^\d+$/.test(stock.trim());
  const invoiceBlocked = isEvent && paymentMode === 'INVOICE' && !invoiceSettingsConfigured;
  const nameError =
    (touched.name || submitAttempted) && nameInvalid ? 'Anna tuotteelle nimi.' : undefined;
  const stockError =
    (touched.stock || submitAttempted) && stockInvalid
      ? 'Anna varastomäärä kokonaislukuna tai jätä kenttä tyhjäksi, jos määrää ei rajoiteta.'
      : undefined;
  const formError =
    submitAttempted && (nameInvalid || stockInvalid || invoiceBlocked)
      ? 'Tarkista merkityt kentät.'
      : undefined;

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    setTouched({ name: true, stock: true });
    setSubmitAttempted(true);
    if (nameInvalid || stockInvalid || invoiceBlocked) {
      event.preventDefault();
      if (!invoiceBlocked) {
        document.getElementById(nameInvalid ? 'item-name' : 'item-stock')?.focus();
      }
      return;
    }
    if (!event.currentTarget.reportValidity()) {
      event.preventDefault();
    }
  }

  const filteredNotificationUsers = notificationUsers.filter((user) => {
    const needle = notificationSearch.trim().toLowerCase();
    return (
      !selectedNotificationEmails.includes(user.email) &&
      (!needle || `${user.name ?? ''} ${user.email}`.toLowerCase().includes(needle))
    );
  });

  function addNotificationUser(email: string) {
    setSelectedNotificationEmails((current) =>
      current.includes(email) ? current : [...current, email],
    );
    setNotificationSearch('');
    setHighlightedNotificationIndex(0);
  }

  function updateQuestion(key: string, patch: Partial<QuestionDraft>) {
    setQuestions((prev) => prev.map((q) => (q.key === key ? { ...q, ...patch } : q)));
  }

  async function onPickImage(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ''; // let the same file be re-picked after a failure
    if (!file) return;
    setUploadError(null);
    setUploading(true);
    try {
      // Ask the server for a presigned POST, then upload straight to S3.
      const signed = await fetch('/api/items/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contentType: file.type }),
      });
      if (!signed.ok) {
        const { error } = await signed.json().catch(() => ({ error: '' }));
        throw new Error(error || 'presign failed');
      }
      const { url, fields, publicUrl } = (await signed.json()) as {
        url: string;
        fields: Record<string, string>;
        publicUrl: string;
      };
      const body = new FormData();
      Object.entries(fields).forEach(([key, value]) => body.append(key, value));
      body.append('file', file);
      const uploaded = await fetch(url, { method: 'POST', body });
      if (!uploaded.ok) throw new Error('upload failed');
      setImageUrl(publicUrl);
    } catch {
      setUploadError(
        'Kuvan lataus epäonnistui. Tarkista tiedostomuoto (JPG/PNG/WebP) ja koko (enintään 10 MB).',
      );
    } finally {
      setUploading(false);
    }
  }

  return (
    <form action={action} onSubmit={handleSubmit} noValidate className="max-w-3xl space-y-6">
      <FormError className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm">
        {state?.error ?? formError}
      </FormError>
      <p className="text-sm text-muted-foreground">
        Täytä perustiedot ja julkaisuasetukset. Tähdellä (*) merkityt kentät ovat pakollisia.
      </p>
      {item?.id && <input type="hidden" name="id" value={item.id} />}
      <input
        type="hidden"
        name="questions"
        value={JSON.stringify(
          questions.map((q) => ({
            prompt: q.prompt,
            type: q.type,
            required: q.required,
            optionsText: q.optionsText,
          })),
        )}
      />
      <input
        type="hidden"
        name="variants"
        value={JSON.stringify(
          variants.map(({ name: variantName, price }) => ({ name: variantName, price })),
        )}
      />

      <section className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
        <div>
          <h2 className="text-base font-semibold">Perustiedot</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Nimi ja tapahtuman verkkosivun osoite.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nimi" htmlFor="item-name" required error={nameError}>
            <Input
              id="item-name"
              name="name"
              value={name}
              onChange={(e) => {
                const next = e.target.value;
                setName(next);
                if (!slugManuallyEdited) setSlug(slugify(next));
              }}
              onBlur={() => setTouched((current) => ({ ...current, name: true }))}
              aria-required="true"
              aria-invalid={nameError ? true : undefined}
              aria-describedby={describedBy('item-name', { error: Boolean(nameError) })}
            />
          </Field>
          <Field
            label="Tunnus URL-osoitteessa"
            htmlFor="item-slug"
            hint={
              <>
                Tuotteen osoite: <span className="font-mono">/{'{slug}'}</span>. Jätä tyhjäksi, niin
                tunnus muodostetaan nimestä. Käytä pieniä kirjaimia, numeroita ja väliviivoja (ä→a,
                ö→o). Järjestelmäsivujen nimiä ei voi käyttää tunnuksena.
              </>
            }
          >
            <Input
              id="item-slug"
              name="slug"
              value={slug}
              onChange={(e) => {
                setSlugManuallyEdited(true);
                setSlug(e.target.value);
              }}
              placeholder="muodostetaan-nimesta"
              spellCheck={false}
              autoCapitalize="none"
              aria-describedby={describedBy('item-slug', { hint: true })}
            />
          </Field>
        </div>
      </section>

      {eventMode && <input type="hidden" name="eventMode" value="on" />}

      {isEvent && (
        <section className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
          <div>
            <h2 className="text-base font-semibold">Tapahtuman ajankohta</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Päättymispäivä voi olla sama kuin alkamispäivä.
            </p>
          </div>
          <EventDateFields
            startsAt={item?.startsAt ?? null}
            endsAt={item?.endsAt ?? null}
            registrationDeadline={item?.registrationDeadline ?? null}
          />
        </section>
      )}

      {isEvent && (
        <section className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
          <div>
            <h2 id="payment-mode-heading" className="text-base font-semibold">
              Maksutapa
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Valitse, miten tapahtuman ilmoittautuminen maksetaan.
            </p>
          </div>

          <fieldset
            aria-labelledby="payment-mode-heading"
            className="m-0 flex flex-col gap-3 border-0 p-0"
          >
            {PAYMENT_MODE_OPTIONS.map((mode) => (
              <label
                key={mode.value}
                className="flex cursor-pointer items-start gap-3 rounded-md border bg-card p-3.5 transition-colors hover:border-primary/40 has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:checked]:shadow-[0_0_0_1px_hsl(var(--primary))] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring"
              >
                <input
                  type="radio"
                  name="paymentMode"
                  value={mode.value}
                  checked={paymentMode === mode.value}
                  onChange={() => setPaymentMode(mode.value)}
                  className="peer sr-only"
                  aria-labelledby={`payment-mode-${mode.value.toLowerCase()}-title`}
                  aria-describedby={`payment-mode-${mode.value.toLowerCase()}-desc`}
                />
                <span
                  aria-hidden="true"
                  className="mt-0.5 grid size-[1.1rem] shrink-0 place-items-center rounded-full border-2 border-input bg-card after:size-2 after:rounded-full after:bg-primary after:opacity-0 peer-checked:border-primary peer-checked:after:opacity-100"
                />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <span
                      id={`payment-mode-${mode.value.toLowerCase()}-title`}
                      className="text-sm font-semibold"
                    >
                      {mode.title}
                    </span>
                    {mode.badge && <Badge variant="secondary">{mode.badge}</Badge>}
                  </span>
                  <span
                    id={`payment-mode-${mode.value.toLowerCase()}-desc`}
                    className="text-xs text-muted-foreground"
                  >
                    {mode.description}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>

          {paymentMode === 'INSTANT' && (
            <div className="rounded-md border bg-background p-3.5">
              <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                Verkkomaksu heti
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                Asiakas maksaa verkossa heti. Ilmoittautuminen vahvistuu automaattisesti maksun
                jälkeen, ja kuitti lähetetään sähköpostiin.
              </p>
            </div>
          )}

          {paymentMode === 'FREE' && (
            <div className="rounded-md border bg-background p-3.5">
              <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                Maksuton ilmoittautuminen
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                Hinta on <span className="font-semibold text-foreground">Variaatiot ja hinnat</span>{' '}
                -kohdassa. Maksuttomassa tapahtumassa se on pois käytöstä ja tallennetaan aina
                arvona <span className="font-semibold text-foreground">0 €</span>.
              </p>
            </div>
          )}

          {paymentMode === 'INVOICE' && (
            <div className="space-y-3 rounded-md border bg-background p-3.5">
              <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                Lasku sähköpostiin
              </p>
              <div className="space-y-2">
                <p id="invoice-term-legend" className="text-sm font-medium">
                  Maksuaika
                </p>
                <div
                  role="group"
                  aria-labelledby="invoice-term-legend"
                  className="inline-flex flex-wrap gap-0.5 rounded-md border border-input bg-muted p-0.5"
                >
                  {INVOICE_TERM_OPTIONS.map((term) => (
                    <label
                      key={term.value}
                      className="inline-flex cursor-pointer items-center rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground has-[:checked]:bg-card has-[:checked]:text-foreground has-[:checked]:shadow-sm has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring"
                    >
                      <input
                        type="radio"
                        name="invoiceTermMode"
                        value={term.value}
                        checked={invoiceTermMode === term.value}
                        onChange={() => setInvoiceTermMode(term.value)}
                        className="sr-only"
                        aria-labelledby={`invoice-term-${term.value}`}
                      />
                      <span id={`invoice-term-${term.value}`}>{term.label}</span>
                    </label>
                  ))}
                </div>
                {invoiceTermMode === 'days' && (
                  <Field label="Maksuaika (päivää)" htmlFor="invoice-term-days">
                    <Input
                      id="invoice-term-days"
                      name="invoiceTermDays"
                      inputMode="numeric"
                      placeholder="14 (oletus)"
                      value={invoiceTermDays}
                      onChange={(event) => setInvoiceTermDays(event.target.value)}
                    />
                  </Field>
                )}
                {invoiceTermMode === 'date' && (
                  <Field label="Kiinteä eräpäivä" htmlFor="invoice-due-date">
                    <Input
                      id="invoice-due-date"
                      name="invoiceDueDate"
                      type="date"
                      value={invoiceDueDate}
                      onChange={(event) => setInvoiceDueDate(event.target.value)}
                    />
                  </Field>
                )}
                <p className="text-xs text-muted-foreground">
                  Oletus tulee laskutusasetuksista (14 pv). Kiinteä eräpäivä ohittaa päivät, ja
                  päivät ohittavat oletuksen.
                </p>
              </div>
              <p className="text-xs text-muted-foreground">
                Lasku lähetetään sähköpostiin PDF-liitteenä. Ilmoittautuminen vahvistuu, kun maksu
                on kirjautunut tilille. Laskuttajan tiedot tulevat{' '}
                <Link href="/admin/settings/laskutus" className="text-primary underline">
                  laskutusasetuksista
                </Link>
                .
              </p>
              <FormError className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm">
                {invoiceBlocked
                  ? 'Täytä ensin laskutusasetukset (Asetukset → Laskutus).'
                  : undefined}
              </FormError>
            </div>
          )}
        </section>
      )}

      <section className="space-y-5 rounded-lg border bg-card p-5 shadow-sm">
        <div>
          <h2 className="text-base font-semibold">Ilmoittautumisen hallinta</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Sisäiset asetukset ja ilmoitukset tapahtuman järjestäjille.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {!isEvent && (
            <div className="space-y-1.5">
              <Label htmlFor="categoryId">Kategoria *</Label>
              <Select
                id="categoryId"
                name="categoryId"
                defaultValue={item?.categoryId ?? categories[0]?.id}
              >
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="accountingClassId">Kirjanpitoluokka</Label>
            <Select
              id="accountingClassId"
              name="accountingClassId"
              defaultValue={
                item?.accountingClassId ??
                (eventMode
                  ? (accountingClasses.find(
                      ({ name }) => name === DEFAULT_EVENT_ACCOUNTING_CLASS_NAME,
                    )?.id ?? '')
                  : '')
              }
            >
              <option value="">Ei luokkaa</option>
              {accountingClasses.map((accountingClass) => (
                <option key={accountingClass.id} value={accountingClass.id}>
                  {accountingClass.name}
                </option>
              ))}
            </Select>
            <p className="text-xs text-muted-foreground">Vain sisäiseen kirjanpitoon.</p>
          </div>
        </div>

        {isEvent && (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              name="leaderDiscount"
              defaultChecked={item?.leaderDiscount ?? false}
              className="mt-0.5 size-4 accent-[hsl(244,51%,24%)]"
            />
            <span>
              Tässä tapahtumassa on käytössä johtajien alennus
              <span className="block text-xs text-muted-foreground">
                Johtajien alennuskoodi (esim. JOHTAJA) toimii vain näin merkityissä tapahtumissa.
                Koodit hallitaan kohdassa Alennuskoodit.
              </span>
            </span>
          </label>
        )}

        {!isEvent && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Varastossa (kpl)"
              htmlFor="item-stock"
              hint="Jätä tyhjäksi, jos määrä on rajaton."
              error={stockError}
            >
              <Input
                id="item-stock"
                name="stock"
                type="number"
                min="0"
                step="1"
                inputMode="numeric"
                value={stock}
                onChange={(event) => setStock(event.target.value)}
                onBlur={() => setTouched((current) => ({ ...current, stock: true }))}
                placeholder="Tyhjä = rajoittamaton"
                aria-invalid={stockError ? true : undefined}
                aria-describedby={describedBy('item-stock', {
                  hint: true,
                  error: Boolean(stockError),
                })}
              />
            </Field>
            <div className="space-y-1.5">
              <Label htmlFor="sortOrder">Järjestysnumero</Label>
              <Input
                id="sortOrder"
                name="sortOrder"
                type="number"
                step="1"
                inputMode="numeric"
                defaultValue={item?.sortOrder ?? 0}
              />
            </div>
          </div>
        )}

        {isEvent && (
          <div className="space-y-1.5">
            <Label htmlFor="notificationEmails">Sähköposti-ilmoitukset</Label>
            <div className="flex min-h-10 flex-wrap gap-2 rounded-md border border-input bg-card p-2">
              {selectedNotificationEmails.map((email) => {
                const user = notificationUsers.find((candidate) => candidate.email === email);
                return (
                  <span
                    key={email}
                    className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-3 py-1 text-sm text-foreground"
                  >
                    <span>
                      <span className="block font-medium">{user?.name ?? 'Nimetön käyttäjä'}</span>
                      <span className="block text-xs text-muted-foreground">{email}</span>
                    </span>
                    <button
                      type="button"
                      className="rounded-full p-0.5 text-muted-foreground hover:bg-primary/15 hover:text-foreground"
                      onClick={() =>
                        setSelectedNotificationEmails((current) =>
                          current.filter((selected) => selected !== email),
                        )
                      }
                      aria-label={`Poista ${user?.name ?? email}`}
                    >
                      <X className="size-3.5" />
                    </button>
                  </span>
                );
              })}
              {selectedNotificationEmails.length === 0 && (
                <span className="px-1 py-1 text-sm text-muted-foreground">
                  Ei valittuja vastaanottajia
                </span>
              )}
            </div>
            {selectedNotificationEmails.map((email) => (
              <input key={email} type="hidden" name="notificationEmails" value={email} />
            ))}
            <input
              className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
              type="search"
              value={notificationSearch}
              onFocus={() => setNotificationSearchFocused(true)}
              onBlur={() => window.setTimeout(() => setNotificationSearchFocused(false), 150)}
              onChange={(event) => {
                setNotificationSearch(event.target.value);
                setHighlightedNotificationIndex(0);
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown' && filteredNotificationUsers.length > 0) {
                  event.preventDefault();
                  setHighlightedNotificationIndex((current) =>
                    Math.min(current + 1, filteredNotificationUsers.length - 1),
                  );
                } else if (event.key === 'ArrowUp' && filteredNotificationUsers.length > 0) {
                  event.preventDefault();
                  setHighlightedNotificationIndex((current) => Math.max(current - 1, 0));
                } else if (event.key === 'Enter' && filteredNotificationUsers.length > 0) {
                  event.preventDefault();
                  addNotificationUser(
                    filteredNotificationUsers[highlightedNotificationIndex].email,
                  );
                } else if (event.key === 'Escape') {
                  setNotificationSearch('');
                  setHighlightedNotificationIndex(0);
                }
              }}
              placeholder="Hae käyttäjää nimellä tai sähköpostilla"
              aria-label="Hae ilmoitusvastaanottajaa"
              aria-controls="notification-user-options"
              aria-activedescendant={
                filteredNotificationUsers[highlightedNotificationIndex]
                  ? `notification-user-${filteredNotificationUsers[highlightedNotificationIndex].email}`
                  : undefined
              }
            />
            {notificationSearchFocused && (
              <div
                id="notification-user-options"
                role="listbox"
                className="max-h-64 overflow-y-auto rounded-md border bg-card"
              >
                {filteredNotificationUsers.map((user, index) => (
                  <button
                    key={user.email}
                    id={`notification-user-${user.email}`}
                    type="button"
                    role="option"
                    aria-selected={index === highlightedNotificationIndex}
                    className={`block w-full px-3 py-2 text-left ${index === highlightedNotificationIndex ? 'bg-primary/10' : 'hover:bg-muted/50'}`}
                    onMouseEnter={() => setHighlightedNotificationIndex(index)}
                    onClick={() => addNotificationUser(user.email)}
                  >
                    <span className="block font-medium">{user.name ?? 'Nimetön käyttäjä'}</span>
                    <span className="block text-sm text-muted-foreground">{user.email}</span>
                  </button>
                ))}
                {filteredNotificationUsers.length === 0 && (
                  <p className="px-3 py-2 text-sm text-muted-foreground">
                    {notificationUsers.length === 0
                      ? 'Käyttäjiä ei ole vielä.'
                      : 'Ei sopivia käyttäjiä.'}
                  </p>
                )}
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Valituille käyttäjille lähetetään viesti uudesta ilmoittautumisesta.
            </p>
          </div>
        )}
      </section>

      <section className="space-y-5 rounded-lg border bg-card p-5 shadow-sm">
        <div>
          <h2 className="text-base font-semibold">Esittely</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Kuva ja osallistujille näytettävä kuvaus.
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="imageUrl">Kuva</Label>
          <input type="hidden" name="imageUrl" value={imageUrl} />
          <div className="flex gap-4">
            <div className="w-24 shrink-0">
              <ItemImage src={imageUrl || null} alt="Tuotekuvan esikatselu" />
            </div>
            <div className="flex-1 space-y-2">
              {/* Migrated products can use same-origin paths such as /products/foo.jpeg. */}
              <Input
                id="imageUrl"
                type="text"
                inputMode="url"
                spellCheck={false}
                autoCapitalize="none"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="https://… tai /products/…"
              />
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif,image/gif"
                className="hidden"
                onChange={onPickImage}
              />
              <div className="flex items-center gap-2">
                <KuvatPicker onSelect={setImageUrl} />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={uploading}
                  onClick={() => fileRef.current?.click()}
                >
                  {uploading ? (
                    <LoadingPill className="bg-current/25" />
                  ) : (
                    <>
                      <Upload /> Lataa kuva
                    </>
                  )}
                </Button>
                {imageUrl && !uploading && (
                  <Button type="button" size="sm" variant="ghost" onClick={() => setImageUrl('')}>
                    Poista kuva
                  </Button>
                )}
              </div>
              {uploadError && <p className="text-xs text-destructive">{uploadError}</p>}
            </div>
          </div>
        </div>

        <Field label="Kuvaus" htmlFor="item-description">
          <Textarea
            id="item-description"
            name="description"
            rows={6}
            defaultValue={item?.description ?? ''}
            placeholder={
              isEvent
                ? 'Kerro tapahtuman sisällöstä, paikasta ja tärkeistä ohjeista.'
                : 'Kerro tuotteesta, koosta, materiaalista tai muista tärkeistä tiedoista.'
            }
          />
        </Field>
      </section>

      <section className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
        <div>
          <h2 className="text-base font-semibold">Julkaisu</h2>
          <p className="mt-1 text-sm text-muted-foreground">Miten tapahtuma näkyy kaupassa.</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="active"
            defaultChecked={item?.active ?? true}
            className="size-4 accent-[hsl(244,51%,24%)]"
          />
          Julkaistu
        </label>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="featured"
            defaultChecked={item?.featured ?? false}
            className="size-4 accent-[hsl(244,51%,24%)]"
          />
          Nosta etusivulle{' '}
          <span className="text-xs text-muted-foreground">(näkyy Nostot-osiossa)</span>
        </label>

        {isEvent && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="hidden"
              defaultChecked={item?.hidden ?? false}
              className="size-4 accent-[hsl(244,51%,24%)]"
            />
            Piilota etusivulta - näkyy vain suoralla linkillä
          </label>
        )}
      </section>

      <div className="space-y-3 rounded-md border bg-background p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <Label className="text-sm font-semibold">Variaatiot ja hinnat</Label>
            <p className="mt-1 text-xs text-muted-foreground">
              Lisää esimerkiksi lyhyt ja pitkä leiri omilla hinnoillaan. Kun variaatioita on, ostaja
              valitsee yhden ennen koriin lisäämistä.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() =>
              setVariants((prev) => [...prev, { key: crypto.randomUUID(), name: '', price: '' }])
            }
          >
            <Plus /> Lisää variaatio
          </Button>
        </div>
        {variants.length === 1 ? (
          <Field
            label="Hinta (€)"
            htmlFor={`variant-price-${variants[0].key}`}
            required
            hint="Yksi hinta näkyy tuotteella suoraan ilman variaatiovalintaa."
          >
            <Input
              id={`variant-price-${variants[0].key}`}
              value={variants[0].price}
              onChange={(event) =>
                setVariants((prev) =>
                  prev.map((current) =>
                    current.key === variants[0].key
                      ? { ...current, price: event.target.value }
                      : current,
                  ),
                )
              }
              disabled={paymentMode === 'FREE'}
              required
              inputMode="decimal"
              pattern="[0-9]+([.,][0-9]{1,2})?"
              title="Hinta euroina, esimerkiksi 16 tai 16,00"
              placeholder="16,00"
              aria-describedby={describedBy(`variant-price-${variants[0].key}`, { hint: true })}
            />
          </Field>
        ) : (
          <div className="space-y-2">
            {variants.map((variant, index) => (
              <div key={variant.key} className="flex items-end gap-2 rounded-md border bg-card p-3">
                <div className="flex-1 space-y-1.5">
                  <Label htmlFor={`variant-name-${variant.key}`}>Nimi {index + 1}</Label>
                  <Input
                    id={`variant-name-${variant.key}`}
                    value={variant.name}
                    onChange={(event) =>
                      setVariants((prev) =>
                        prev.map((current) =>
                          current.key === variant.key
                            ? { ...current, name: event.target.value }
                            : current,
                        ),
                      )
                    }
                    placeholder="Esimerkiksi pitkä leiri"
                    required
                  />
                </div>
                <div className="w-32 space-y-1.5">
                  <Label htmlFor={`variant-price-${variant.key}`}>Hinta</Label>
                  <Input
                    id={`variant-price-${variant.key}`}
                    value={variant.price}
                    onChange={(event) =>
                      setVariants((prev) =>
                        prev.map((current) =>
                          current.key === variant.key
                            ? { ...current, price: event.target.value }
                            : current,
                        ),
                      )
                    }
                    disabled={paymentMode === 'FREE'}
                    inputMode="decimal"
                    placeholder="40,00"
                  />
                </div>
                <button
                  type="button"
                  aria-label={`Poista variaatio ${index + 1}`}
                  className="mb-2 text-muted-foreground transition-colors hover:text-destructive"
                  onClick={() =>
                    setVariants((prev) => prev.filter((current) => current.key !== variant.key))
                  }
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Checkout questions */}
      <div className="space-y-3 rounded-md border bg-background p-4">
        <div className="flex items-center justify-between">
          <Label className="text-sm font-semibold">Kysymykset kassalla</Label>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => setQuestions((prev) => [...prev, emptyDraft()])}
          >
            <Plus /> Lisää kysymys
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Ostaja vastaa näihin ostoskorissa ennen maksua (esim. hupparin koko tai nimikyltin
          teksti). Vastaukset tallentuvat tilaukselle.
        </p>
        {isEvent && (
          <div className="space-y-2 rounded-md border border-primary/30 bg-primary/5 p-3">
            <p className="text-sm font-semibold">Tapahtuman pakolliset kysymykset</p>
            <p className="text-xs text-muted-foreground">
              Nämä kysytään aina ilmoittautumisen yhteydessä. Niitä ei tarvitse lisätä itse.
            </p>
            {[PARTICIPANT_NAME_QUESTION, DIETARY_REQUIREMENTS_QUESTION].map((question, index) => (
              <div key={question.id} className="rounded-md border bg-card p-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-muted-foreground">{index + 1}.</span>
                  <span className="text-sm font-medium">{question.prompt}</span>
                  <span className="ml-auto text-xs text-muted-foreground">
                    {question.required ? 'Vastaus pakollinen' : 'Vastaus valinnainen'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
        {questions.length === 0 && (
          <p className="rounded-md border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
            {eventMode
              ? 'Ei lisäkysymyksiä - tapahtuma ostetaan suoraan ilman lisätietoja.'
              : 'Ei kysymyksiä - tuote ostetaan suoraan ilman lisätietoja.'}
          </p>
        )}
        {questions.map((q, index) => (
          <div key={q.key} className="space-y-2 rounded-md border bg-card p-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="flex flex-1 items-center gap-2">
                <span className="text-xs font-medium text-muted-foreground">{index + 1}.</span>
                <Input
                  aria-label={`Kysymyksen ${index + 1} teksti`}
                  value={q.prompt}
                  onChange={(e) => updateQuestion(q.key, { prompt: e.target.value })}
                  placeholder="Kysymysteksti, esim. Hupparin koko"
                  className="flex-1"
                />
                <button
                  type="button"
                  aria-label="Poista kysymys"
                  className="tap-target text-muted-foreground transition-colors hover:text-destructive"
                  onClick={() => setQuestions((prev) => prev.filter((x) => x.key !== q.key))}
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
              <Select
                aria-label={`Kysymyksen ${index + 1} tyyppi`}
                value={q.type}
                onChange={(e) => updateQuestion(q.key, { type: e.target.value as QuestionType })}
                className="w-full sm:w-40"
              >
                {QUESTION_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type === 'TEXT'
                      ? 'Teksti'
                      : type === 'NUMBER'
                        ? 'Numero'
                        : type === 'RADIO'
                          ? 'Valinta (yksi)'
                          : 'Valinta (useita)'}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex items-center gap-4">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={q.required}
                  onChange={(e) => updateQuestion(q.key, { required: e.target.checked })}
                  className="size-4 accent-[hsl(244,51%,24%)]"
                />
                Pakollinen
              </label>
              {(q.type === 'RADIO' || q.type === 'CHECKBOX') && (
                <span className="text-xs text-muted-foreground">
                  Valintakysymys on aina pakollinen.
                </span>
              )}
            </div>
            {(q.type === 'RADIO' || q.type === 'CHECKBOX') && (
              <Textarea
                aria-label={`Kysymyksen ${index + 1} vaihtoehdot`}
                rows={3}
                value={q.optionsText}
                onChange={(e) => updateQuestion(q.key, { optionsText: e.target.value })}
                placeholder={'Yksi vaihtoehto per rivi, esim.\nS\nM\nL'}
              />
            )}
          </div>
        ))}
      </div>

      <div className="flex flex-col-reverse gap-3 border-t pt-5 sm:flex-row sm:items-center">
        <Link
          href={returnHref}
          className="inline-flex h-10 items-center justify-center rounded-md border border-input px-4 py-2 text-sm font-medium transition-colors hover:bg-accent"
        >
          Peruuta
        </Link>
        <Button type="submit" disabled={pending || invoiceBlocked}>
          {pending ? (
            <LoadingPill className="bg-current/25" />
          ) : item ? (
            eventMode ? (
              'Tallenna tapahtuma'
            ) : (
              'Tallenna tuote'
            )
          ) : eventMode ? (
            'Luo tapahtuma'
          ) : (
            'Luo tuote'
          )}
        </Button>
      </div>
    </form>
  );
}
