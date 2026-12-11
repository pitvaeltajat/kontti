'use client';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { formatCents } from '@/lib/money';
import {
  addDays,
  nightsBetween,
  computeKammiPrice,
  type KammiPrices,
  type KammiTier,
} from '@/lib/kammi';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { LoadingPill } from '@/components/ui/loading-pill';

type DayStatus = { m: boolean; n: boolean }; // morningBusy, nightBusy

const WEEKDAYS = ['Ma', 'Ti', 'Ke', 'To', 'Pe', 'La', 'Su'];
const MONTHS = [
  'tammikuu',
  'helmikuu',
  'maaliskuu',
  'huhtikuu',
  'toukokuu',
  'kesäkuu',
  'heinäkuu',
  'elokuu',
  'syyskuu',
  'lokakuu',
  'marraskuu',
  'joulukuu',
];

const TIER_OPTIONS: { value: KammiTier; label: string; description: string }[] = [
  { value: 'SCOUT', label: 'Partiotoiminta', description: 'Alennettu hinta.' },
  { value: 'OTHER', label: 'Muu varaaja', description: 'Normaali hinta.' },
  {
    value: 'PITVA',
    label: 'PitVan käyttöön',
    description: 'Maksuton. Kämppäisäntä vahvistaa varauksen.',
  },
];

const TERMS_ERROR = 'Hyväksy varausehdot ennen varausta.';

/** Monday-first weekday index (Mon=0 … Sun=6) for a UTC date. */
function mondayIndex(iso: string): number {
  return (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
}

function fiDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${Number(d)}.${Number(m)}.${y}`;
}

type MonthRef = { year: number; month: number };

function monthOf(iso: string): MonthRef {
  const [year, month] = iso.split('-').map(Number);
  return { year, month };
}

function addMonths({ year, month }: MonthRef, delta: number): MonthRef {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (((index % 12) + 12) % 12) + 1 };
}

function monthNumber({ year, month }: MonthRef): number {
  return year * 12 + (month - 1);
}

function firstISOOf({ year, month }: MonthRef): string {
  return `${year}-${String(month).padStart(2, '0')}-01`;
}

export function KammiBooking({
  today,
  windowEnd: initialWindowEnd,
  statuses: initialStatuses,
  prices,
  minNights,
  maxNights,
  pitvaMember,
  labels: initialLabels,
  bookingIds: initialBookingIds,
  canManageBookings,
  invoiceConfigured,
  bookingTermsUrl,
}: {
  today: string;
  windowEnd: string;
  statuses: Record<string, DayStatus>;
  prices: KammiPrices;
  minNights: number;
  maxNights: number;
  pitvaMember: boolean;
  /** iso → who holds that night (shown to logged-in viewers only). */
  labels: Record<string, string>;
  bookingIds: Record<string, string>;
  canManageBookings: boolean;
  invoiceConfigured: boolean;
  bookingTermsUrl: string | null;
}) {
  const router = useRouter();
  // Availability grows as the visitor loads further months (see loadMore).
  const [windowEnd, setWindowEnd] = useState(initialWindowEnd);
  const [statuses, setStatuses] = useState(initialStatuses);
  const [labels, setLabels] = useState(initialLabels);
  const [bookingIds, setBookingIds] = useState(initialBookingIds);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [viewStart, setViewStart] = useState<MonthRef>(() => monthOf(today));
  const [start, setStart] = useState<string | null>(null);
  const [end, setEnd] = useState<string | null>(null);
  const [tier, setTier] = useState<KammiTier>(pitvaMember ? 'PITVA' : 'OTHER');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [organization, setOrganization] = useState('');
  const [eventInfo, setEventInfo] = useState('');
  const [hostQuestions, setHostQuestions] = useState('');
  const [billingEmail, setBillingEmail] = useState('');
  const [paymentMode, setPaymentMode] = useState<'now' | 'invoice'>('now');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [termsError, setTermsError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; email?: string }>({});
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const bookingRequestKey = useRef<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);

  const nightFree = (iso: string) => !statuses[iso]?.n;
  const rangeFree = (s: string, e: string) => {
    for (let d = s; d < e; d = addDays(d, 1)) if (!nightFree(d)) return false;
    return true;
  };

  function handleDay(iso: string) {
    setError(null);
    setSelectionError(null);
    if (iso < today || iso >= windowEnd) return;
    // Clicking the current start day again clears the selection.
    if (start && !end && iso === start) {
      resetSelection();
      return;
    }
    // Start (or restart) a selection.
    if (!start || end || iso <= start) {
      if (!nightFree(iso)) {
        setSelectionError('Tämä yö on jo varattu. Valitse toinen tulopäivä.');
        return;
      }
      setStart(iso);
      setEnd(null);
      return;
    }
    // Choosing the checkout day.
    if (!rangeFree(start, iso)) {
      setSelectionError('Valitulla ajalla on jo varattuja öitä. Valitse toinen lähtöpäivä.');
      return;
    }
    const nights = nightsBetween(start, iso);
    if (nights > maxNights) {
      setSelectionError(`Valitse enintään ${maxNights} yötä kerrallaan.`);
      return;
    }
    setEnd(iso);
    // On stacked (mobile) layout the form is far below the calendar, so confirm
    // the dates and scroll down to it. Desktop keeps the form visible alongside.
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches) {
      setConfirmOpen(true);
    }
  }

  function resetSelection() {
    setStart(null);
    setEnd(null);
    setSelectionError(null);
    setError(null);
  }

  function selectSingleNight(iso: string) {
    setError(null);
    setSelectionError(null);
    if (!nightFree(iso)) {
      setSelectionError('Tämä yö on jo varattu. Valitse toinen päivä.');
      return;
    }
    if (minNights > 1) {
      setSelectionError(`Yhden yön varausta ei voi tehdä. Vähimmäisvaraus on ${minNights} yötä.`);
      return;
    }
    setEnd(addDays(iso, 1));
  }

  function confirmDates() {
    setConfirmOpen(false);
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const price = useMemo(
    () => (start && end ? computeKammiPrice(start, end, tier, prices) : null),
    [start, end, tier, prices],
  );
  const nights = start && end ? nightsBetween(start, end) : 0;
  const weekendFlat = tier === 'SCOUT' ? prices.weekendScoutCents : prices.weekendOtherCents;
  const weekdayRate = tier === 'SCOUT' ? prices.weekdayScoutCents : prices.weekdayOtherCents;
  // A PitVan käyttöön stay is free (the server enforces this too).
  const isFree = tier === 'PITVA';
  const forcedOrganization = tier === 'PITVA';

  async function book() {
    setError(null);
    setFieldErrors({});
    setTermsError(null);
    if (!start || !end) return setError('Valitse tulo- ja lähtöpäivä kalenterista.');
    if (nights < minNights) return setError(`Vähimmäisvaraus on ${minNights} yötä.`);
    if (!name.trim()) {
      setFieldErrors({ name: 'Anna nimi.' });
      return;
    }
    if (!email.includes('@')) {
      setFieldErrors({ email: 'Anna sähköposti.' });
      return;
    }
    if (!acceptTerms) {
      setTermsError(TERMS_ERROR);
      return;
    }
    setLoading(true);
    try {
      bookingRequestKey.current ??= crypto.randomUUID();
      const res = await fetch('/api/kammi/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          startDate: start,
          endDate: end,
          tier,
          name,
          email,
          phone,
          organization: forcedOrganization ? 'PitVa' : organization,
          eventInfo,
          hostQuestions,
          billingEmail: isFree ? '' : billingEmail,
          paymentMode,
          acceptTerms: true,
          requestKey: bookingRequestKey.current,
        }),
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        bookingRequestKey.current = null;
        if (data.error === TERMS_ERROR) {
          setTermsError(data.error);
        } else {
          setError(data.error ?? 'Varauksen aloitus epäonnistui.');
        }
        return;
      }
      window.location.assign(data.url);
    } catch {
      setError('Yhteysvirhe. Yritä uudelleen.');
    } finally {
      setLoading(false);
    }
  }

  // Fetch the next few months' availability and extend the calendar.
  async function loadMore(): Promise<boolean> {
    setLoadingMore(true);
    setLoadMoreError(null);
    const to = addDays(windowEnd, 6 * 31);
    try {
      const res = await fetch(`/api/kammi/availability?from=${windowEnd}&to=${to}`);
      const data = (await res.json()) as {
        statuses?: Record<string, DayStatus>;
        labels?: Record<string, string>;
        bookingIds?: Record<string, string>;
      };
      if (res.ok && data.statuses) {
        setStatuses((prev) => ({ ...prev, ...data.statuses }));
        setLabels((prev) => ({ ...prev, ...data.labels }));
        setBookingIds((prev) => ({ ...prev, ...data.bookingIds }));
        setWindowEnd(to);
        return true;
      }
      setLoadMoreError('Kuukausien lataus epäonnistui. Yritä uudelleen.');
      return false;
    } catch {
      setLoadMoreError('Kuukausien lataus epäonnistui. Yritä uudelleen.');
      return false;
    } finally {
      setLoadingMore(false);
    }
  }

  // The two-month viewport: [viewStart, viewStart + 1].
  const secondMonth = addMonths(viewStart, 1);
  const prevDisabled = monthNumber(viewStart) <= monthNumber(monthOf(today));

  function showPrev() {
    if (prevDisabled) return;
    setLoadMoreError(null);
    setViewStart((current) => addMonths(current, -1));
  }

  async function showNext() {
    if (loadingMore) return;
    setLoadMoreError(null);
    const nextStart = addMonths(viewStart, 1);
    // The second month of the next view is beyond what we've loaded: fetch first.
    if (monthNumber(addMonths(nextStart, 1)) > monthNumber(monthOf(windowEnd))) {
      const ok = await loadMore();
      if (!ok) return;
    }
    setViewStart(nextStart);
  }

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
      <div>
        {/* Legend */}
        <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="inline-block size-3.5 rounded-sm border" /> Vapaa
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block size-3.5 rounded-sm bg-destructive/30" />
            Varattu
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block size-3.5 rounded-sm border bg-[linear-gradient(135deg,hsl(var(--destructive)_/_0.3)_0_50%,transparent_50%_100%)]" />
            Vaihtopäivä (osittain vapaa)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block size-3.5 rounded-sm bg-cta" /> Valittu
          </span>
        </div>

        {selectionError && (
          <div
            role="alert"
            aria-live="polite"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            <span>{selectionError}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0 border-destructive/30 text-destructive hover:bg-destructive/10"
              onClick={resetSelection}
            >
              Aloita valinta alusta
            </Button>
          </div>
        )}

        <p className="mb-4 text-sm text-muted-foreground">
          Vähintään {minNights} yötä, enintään {maxNights} yötä.
        </p>

        <div className="mb-3 flex items-center justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={showPrev}
            disabled={prevDisabled}
            aria-label="Edelliset kuukaudet"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </Button>
          <p className="text-center text-sm font-semibold capitalize" aria-live="polite">
            {MONTHS[viewStart.month - 1]} {viewStart.year}
            <span className="hidden sm:inline">
              {' '}
              · {MONTHS[secondMonth.month - 1]} {secondMonth.year}
            </span>
          </p>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={showNext}
            disabled={loadingMore}
            aria-label="Seuraavat kuukaudet"
          >
            {loadingMore ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-4" aria-hidden="true" />
            )}
          </Button>
        </div>

        {loadMoreError && (
          <p role="alert" className="mb-3 text-center text-sm text-destructive">
            {loadMoreError}
          </p>
        )}

        <div className="grid gap-6 sm:grid-cols-2">
          {[viewStart, secondMonth].map((monthRef, index) => {
            const { year, month } = monthRef;
            const firstISO = firstISOOf(monthRef);
            const lead = mondayIndex(firstISO);
            const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
            return (
              <div key={firstISO} className={index === 1 ? 'hidden sm:block' : undefined}>
                <p className="mb-2 text-sm font-semibold capitalize">
                  {MONTHS[month - 1]} {year}
                </p>
                <div className="grid grid-cols-7 gap-1 text-center text-xs">
                  {WEEKDAYS.map((w) => (
                    <div key={w} className="pb-1 font-medium text-muted-foreground">
                      {w}
                    </div>
                  ))}
                  {Array.from({ length: lead }).map((_, i) => (
                    <div key={`b${i}`} />
                  ))}
                  {Array.from({ length: daysInMonth }).map((_, i) => {
                    const day = i + 1;
                    const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                    const past = iso < today || iso >= windowEnd;
                    const selected = !!(start && iso === start) || !!(end && iso === end);
                    const currentDay = iso === today;
                    const inRange = !!(
                      start &&
                      ((end && iso >= start && iso < end) || iso === start)
                    );
                    const s = statuses[iso];
                    const busyClass = inRange
                      ? 'bg-cta'
                      : s?.m && s?.n
                        ? 'bg-destructive/30'
                        : s?.m
                          ? 'bg-[linear-gradient(135deg,hsl(var(--destructive)_/_0.3)_0_50%,transparent_50%_100%)]'
                          : s?.n
                            ? 'bg-[linear-gradient(135deg,transparent_0_50%,hsl(var(--destructive)_/_0.3)_50%_100%)]'
                            : '';
                    const manage = canManageBookings && bookingIds[iso];
                    return (
                      <button
                        key={iso}
                        type="button"
                        disabled={past}
                        onClick={() => {
                          if (manage) {
                            router.push(`/admin/kammi/${bookingIds[iso]}`);
                            return;
                          }
                          handleDay(iso);
                        }}
                        className={`flex aspect-square flex-col items-center justify-center overflow-hidden rounded-md border text-sm leading-none transition-colors ${busyClass} ${
                          past
                            ? 'cursor-not-allowed text-muted-foreground/40'
                            : 'hover:border-primary'
                        } ${selected ? 'font-bold text-cta-foreground ring-2 ring-primary' : ''} ${
                          currentDay && !selected
                            ? 'font-semibold ring-1 ring-primary/40 ring-inset'
                            : ''
                        }`}
                        title={
                          manage
                            ? 'Avaa varaus'
                            : labels[iso]
                              ? `${fiDate(iso)}: ${labels[iso]}`
                              : undefined
                        }
                        aria-current={currentDay ? 'date' : undefined}
                        aria-label={
                          manage
                            ? `Avaa varaus ${fiDate(iso)}`
                            : `${fiDate(iso)}${labels[iso] ? ` – varattu: ${labels[iso]}` : statuses[iso]?.n ? ' (varattu)' : ''}`
                        }
                      >
                        <span>{day}</span>
                        {labels[iso] && (
                          <span className="mt-0.5 w-full truncate px-0.5 text-[10px] font-medium leading-none opacity-80">
                            {labels[iso]}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Booking panel - floats alongside the calendar on desktop as you scroll. */}
      <div
        ref={formRef}
        className="h-fit scroll-mt-4 space-y-4 rounded-lg border bg-card p-5 shadow-sm lg:sticky lg:top-[calc(3.5rem+1rem)] lg:self-start"
      >
        <h2 className="text-lg font-bold">Varaus</h2>

        <div className="rounded-md bg-background p-3 text-sm">
          {start && end ? (
            <div className="flex items-start justify-between gap-3">
              <div>
                <p>
                  <span className="text-muted-foreground">Tulo:</span> {fiDate(start)}
                </p>
                <p>
                  <span className="text-muted-foreground">Lähtö:</span> {fiDate(end)} ({nights}{' '}
                  yötä)
                </p>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={resetSelection}>
                Tyhjennä valinta
              </Button>
            </div>
          ) : start ? (
            <div className="space-y-2">
              <p className="text-muted-foreground">Valitse seuraavaksi lähtöpäivä.</p>
              <Button
                type="button"
                variant="outline"
                className="w-full justify-start"
                onClick={() => selectSingleNight(start)}
                disabled={minNights > 1}
              >
                Varaa tämä päivä (1 yö)
              </Button>
              {minNights > 1 && (
                <p className="text-xs text-muted-foreground">
                  Yhden yön varausta ei voi tehdä: vähimmäisvaraus on {minNights} yötä.
                </p>
              )}
            </div>
          ) : (
            <p className="text-muted-foreground">Valitse tulopäivä kalenterista.</p>
          )}
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Hinnoittelu</legend>
          {TIER_OPTIONS.map((option) => (
            <label key={option.value} className="flex cursor-pointer items-start gap-2 text-sm">
              <input
                type="radio"
                name="tier"
                value={option.value}
                className="mt-0.5 size-4 accent-primary"
                checked={tier === option.value}
                onChange={() => {
                  setTier(option.value);
                  if (option.value === 'PITVA') setOrganization('PitVa');
                }}
              />
              <span>
                <span className="font-medium">{option.label}</span>
                <span className="block text-xs text-muted-foreground">{option.description}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {price && (
          <div className="space-y-1 border-t pt-3 text-sm">
            {!isFree && price.weekendNights > 0 && (
              <div className="flex items-center justify-between text-muted-foreground">
                <span>Viikonloppu (pe–su)</span>
                <span>{formatCents(weekendFlat)}</span>
              </div>
            )}
            {!isFree && price.weekdayNights > 0 && (
              <div className="flex items-center justify-between text-muted-foreground">
                <span>
                  {price.weekdayNights} arkiyö(tä) × {formatCents(weekdayRate)} =
                </span>
                <span>{formatCents(price.weekdayNights * weekdayRate)}</span>
              </div>
            )}
            <div className="flex items-center justify-between font-bold">
              <span>Hinta yhteensä</span>
              {isFree ? (
                <span className="text-lg font-bold text-success">Maksuton</span>
              ) : (
                <span className="text-lg font-bold">{formatCents(price.totalCents)}</span>
              )}
            </div>
          </div>
        )}
        {pitvaMember && (
          <p className="text-xs text-muted-foreground">
            Käyttö PitVan toimintaan maksutonta. Muille partiolaisille alennettu hinta.
          </p>
        )}

        <div className="space-y-3 border-t pt-3">
          <Field label="Nimi" htmlFor="k-name" required error={fieldErrors.name}>
            <Input
              id="k-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Etunimi Sukunimi"
            />
          </Field>
          <Field
            label="Sähköposti (ohjeet ja ovikoodi tähän)"
            htmlFor="k-email"
            required
            error={fieldErrors.email}
          >
            <Input
              id="k-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="etunimi@example.com"
            />
          </Field>
          <Field label="Puhelinnumero" htmlFor="k-phone">
            <Input
              id="k-phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="040 1234567"
            />
          </Field>
          <Field
            label="Edustamasi taho"
            htmlFor="k-org"
            hint={
              forcedOrganization ? 'PitVan käyttöön -varauksen edustama taho on PitVa.' : undefined
            }
          >
            <Input
              id="k-org"
              value={forcedOrganization ? 'PitVa' : organization}
              onChange={(e) => setOrganization(e.target.value)}
              readOnly={forcedOrganization}
              placeholder="esim. lippukunta tai yksityinen"
            />
          </Field>
          <Field label="Tapahtuman tiedot" htmlFor="k-info">
            <Textarea
              id="k-info"
              rows={3}
              value={eventInfo}
              onChange={(e) => setEventInfo(e.target.value)}
              placeholder="Millainen tapahtuma, osallistujamäärä…"
            />
          </Field>
          <Field label="Kysymykset kämppäisännälle (valinnainen)" htmlFor="k-q">
            <Textarea
              id="k-q"
              rows={2}
              value={hostQuestions}
              onChange={(e) => setHostQuestions(e.target.value)}
            />
          </Field>
          {!isFree && (
            <Field label="Laskutussähköposti (valinnainen)" htmlFor="k-bill">
              <Input
                id="k-bill"
                type="email"
                value={billingEmail}
                onChange={(e) => setBillingEmail(e.target.value)}
                placeholder="jos eri kuin yllä"
              />
            </Field>
          )}
          {!isFree && (
            <fieldset className="space-y-2 border-t pt-3">
              <legend className="text-sm font-medium">Maksu</legend>
              <label className="flex cursor-pointer items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="payment-mode"
                  className="mt-0.5 size-4"
                  checked={paymentMode === 'now'}
                  onChange={() => setPaymentMode('now')}
                />
                <span>
                  <span className="font-medium">Maksa nyt</span>
                  <span className="block text-xs text-muted-foreground">
                    Maksu avautuu heti Stripe-maksusivulla.
                  </span>
                </span>
              </label>
              <label
                className={`flex items-start gap-2 text-sm ${
                  invoiceConfigured ? 'cursor-pointer' : 'cursor-not-allowed'
                }`}
              >
                <input
                  type="radio"
                  name="payment-mode"
                  className="mt-0.5 size-4"
                  checked={paymentMode === 'invoice'}
                  aria-disabled={!invoiceConfigured ? true : undefined}
                  aria-describedby={!invoiceConfigured ? 'invoice-disabled-note' : undefined}
                  onChange={() => {
                    if (!invoiceConfigured) return;
                    setPaymentMode('invoice');
                  }}
                />
                <span>
                  <span
                    className={`font-medium ${invoiceConfigured ? '' : 'text-muted-foreground'}`}
                  >
                    Lasku sähköpostiin
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    Lasku lähetetään sähköpostiin PDF-liitteenä.
                  </span>
                </span>
              </label>
              {!invoiceConfigured && (
                <FormError
                  id="invoice-disabled-note"
                  className="rounded-md bg-destructive/10 px-3 py-2 text-sm"
                >
                  Laskutus ei ole käytössä. Ota yhteyttä ylläpitoon.
                </FormError>
              )}
            </fieldset>
          )}
        </div>

        <div className="space-y-1.5 border-t pt-3">
          <label className="flex cursor-pointer items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              checked={acceptTerms}
              onChange={(e) => {
                setAcceptTerms(e.target.checked);
                if (e.target.checked) setTermsError(null);
              }}
              aria-invalid={termsError ? true : undefined}
              aria-describedby={termsError ? 'terms-error' : undefined}
            />
            <span>
              Olen lukenut ja hyväksyn{' '}
              {bookingTermsUrl ? (
                <a
                  href={bookingTermsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary underline underline-offset-2"
                >
                  varausehdot
                </a>
              ) : (
                'varausehdot'
              )}
              <span aria-hidden="true" className="text-destructive">
                {' '}
                *
              </span>
              <span className="sr-only"> (pakollinen)</span>.
            </span>
          </label>
          {termsError && (
            <FormError id="terms-error" className="rounded-md bg-destructive/10 px-3 py-2 text-sm">
              {termsError}
            </FormError>
          )}
        </div>

        <FormError className="rounded-md bg-destructive/10 px-3 py-2 text-sm">{error}</FormError>

        <Button
          variant="cta"
          size="lg"
          className="w-full"
          disabled={loading || !start || !end || !acceptTerms}
          onClick={book}
        >
          {loading ? (
            <LoadingPill className="bg-current/25" />
          ) : isFree ? (
            'Varaa (maksuton)'
          ) : paymentMode === 'invoice' ? (
            'Varaa ja lähetä lasku'
          ) : (
            'Varaa ja maksa'
          )}
        </Button>
        <p className="text-center text-xs text-muted-foreground">
          {isFree
            ? 'Varaus vahvistetaan heti. Avainkaapin koodi ja ohjeet tulevat sähköpostiisi.'
            : paymentMode === 'invoice'
              ? 'Varaus vahvistuu, kun maksu on kirjautunut tilille. Lasku lähetetään sähköpostiisi.'
              : 'Vuoro varmistuu maksamalla. Avainkaapin koodi ja ohjeet tulevat sähköpostiin maksun jälkeen.'}
        </p>
      </div>

      {/* Mobile: confirm the picked dates, then scroll to the form. */}
      {start && end && (
        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title="Vahvista päivämäärät"
          description={`Tulo ${fiDate(start)} – lähtö ${fiDate(end)} (${nights} yötä). Täytä vielä varauslomake.`}
          confirmLabel="Jatka lomakkeeseen"
          cancelLabel="Muuta"
          onConfirm={confirmDates}
        />
      )}
    </div>
  );
}
