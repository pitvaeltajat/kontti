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
import { FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
  return { year: Math.floor(index / 12), month: ((index % 12) + 12) % 12 + 1 };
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
  const [tier, setTier] = useState<KammiTier>('OTHER');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [organization, setOrganization] = useState('');
  const [eventInfo, setEventInfo] = useState('');
  const [hostQuestions, setHostQuestions] = useState('');
  const [billingEmail, setBillingEmail] = useState('');
  const [paymentMode, setPaymentMode] = useState<'now' | 'request'>('now');
  const [error, setError] = useState<string | null>(null);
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
  // A logged-in pitva member's scout stay is free (the server enforces this too).
  const isFree = pitvaMember && tier === 'SCOUT';
  const forcedOrganization = pitvaMember && tier === 'SCOUT';

  async function book() {
    setError(null);
    if (!start || !end) return setError('Valitse tulo- ja lähtöpäivä kalenterista.');
    if (nights < minNights) return setError(`Vähimmäisvaraus on ${minNights} yötä.`);
    if (!name.trim()) return setError('Anna nimi.');
    if (!email.includes('@')) return setError('Anna sähköposti.');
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
          billingEmail,
          paymentMode,
          requestKey: bookingRequestKey.current,
        }),
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        bookingRequestKey.current = null;
        setError(data.error ?? 'Varauksen aloitus epäonnistui.');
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

  function dayCellStyle(iso: string): React.CSSProperties {
    const inRange = !!(start && ((end && iso >= start && iso < end) || iso === start));
    if (inRange) return { background: 'hsl(var(--cta))' };
    const s = statuses[iso];
    const busy = 'hsl(var(--destructive) / 0.28)';
    if (s?.m && s?.n) return { background: busy };
    if (s?.m) return { background: `linear-gradient(135deg, ${busy} 0 50%, transparent 50% 100%)` };
    if (s?.n) return { background: `linear-gradient(135deg, transparent 0 50%, ${busy} 50% 100%)` };
    return {};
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
            <span
              className="inline-block size-3.5 rounded-sm"
              style={{ background: 'hsl(var(--destructive) / 0.28)' }}
            />
            Varattu
          </span>
          <span className="flex items-center gap-1.5">
            <span
              className="inline-block size-3.5 rounded-sm border"
              style={{
                background:
                  'linear-gradient(135deg, hsl(var(--destructive) / 0.28) 0 50%, transparent 50% 100%)',
              }}
            />
            Vaihtopäivä (osittain vapaa)
          </span>
          <span className="flex items-center gap-1.5">
            <span
              className="inline-block size-3.5 rounded-sm"
              style={{ background: 'hsl(var(--cta))' }}
            />{' '}
            Valittu
          </span>
        </div>

        {selectionError && (
          <div
            role="alert"
            aria-live="polite"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            <span>{selectionError}</span>
            <button
              type="button"
              onClick={resetSelection}
              className="shrink-0 rounded-md border border-destructive/30 px-2.5 py-1.5 font-medium text-destructive transition-colors hover:bg-destructive/10"
            >
              Aloita valinta alusta
            </button>
          </div>
        )}

        <p className="mb-4 text-sm text-muted-foreground">
          Vähintään {minNights} yötä, enintään {maxNights} yötä.
        </p>

        <div className="mb-3 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={showPrev}
            disabled={prevDisabled}
            aria-label="Edelliset kuukaudet"
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border bg-card text-foreground transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-40"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
          <p className="text-center text-sm font-semibold capitalize" aria-live="polite">
            {MONTHS[viewStart.month - 1]} {viewStart.year}
            <span className="hidden sm:inline">
              {' '}
              · {MONTHS[secondMonth.month - 1]} {secondMonth.year}
            </span>
          </p>
          <button
            type="button"
            onClick={showNext}
            disabled={loadingMore}
            aria-label="Seuraavat kuukaudet"
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border bg-card text-foreground transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-40"
          >
            {loadingMore ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-4" aria-hidden="true" />
            )}
          </button>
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
                    return (
                      <button
                        key={iso}
                        type="button"
                        disabled={past}
                        onClick={() => {
                          if (canManageBookings && bookingIds[iso]) {
                            router.push(`/admin/kammi/${bookingIds[iso]}`);
                            return;
                          }
                          handleDay(iso);
                        }}
                        style={dayCellStyle(iso)}
                        className={`flex aspect-square flex-col items-center justify-center overflow-hidden rounded-md border text-sm leading-none transition-colors ${
                          past
                            ? 'cursor-not-allowed text-muted-foreground/40'
                            : 'hover:border-primary'
                        } ${selected ? 'font-bold text-cta-foreground ring-2 ring-primary' : ''} ${
                          currentDay && !selected
                            ? 'font-semibold ring-1 ring-primary/40 ring-inset'
                            : ''
                        }`}
                        title={labels[iso] ? `${fiDate(iso)}: ${labels[iso]}` : undefined}
                        aria-current={currentDay ? 'date' : undefined}
                        aria-label={`${fiDate(iso)}${labels[iso] ? ` – varattu: ${labels[iso]}` : statuses[iso]?.n ? ' (varattu)' : ''}`}
                      >
                        <span>{day}</span>
                        {labels[iso] && (
                          <span
                            className={`mt-0.5 w-full truncate px-0.5 text-[8px] font-medium leading-none opacity-80 ${canManageBookings && bookingIds[iso] ? 'cursor-pointer underline' : ''}`}
                            onClick={(event) => {
                              if (!canManageBookings || !bookingIds[iso]) return;
                              event.stopPropagation();
                              router.push(`/admin/kammi/${bookingIds[iso]}`);
                            }}
                          >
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
              <button
                type="button"
                onClick={resetSelection}
                className="shrink-0 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-accent"
              >
                Tyhjennä valinta
              </button>
            </div>
          ) : start ? (
            <div className="space-y-2">
              <p className="text-muted-foreground">Valitse seuraavaksi lähtöpäivä.</p>
              <button
                type="button"
                onClick={() => selectSingleNight(start)}
                disabled={minNights > 1}
                className="w-full rounded-md border px-3 py-2 text-left text-sm font-medium transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
              >
                Varaa tämä päivä (1 yö)
              </button>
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

        <div className="space-y-1.5">
          <Label>Hinnoittelu</Label>
          <div className="flex gap-2" role="radiogroup" aria-label="Hinnoittelu">
            {(['SCOUT', 'OTHER'] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="radio"
                aria-checked={tier === t}
                onClick={() => {
                  setTier(t);
                  if (t === 'SCOUT' && pitvaMember) setOrganization('PitVa');
                }}
                className={`flex-1 rounded-md border px-3 py-2 text-sm font-medium transition-colors ${
                  tier === t
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'hover:bg-accent'
                }`}
              >
                {t === 'SCOUT' ? 'Partiolainen' : 'Muu varaaja'}
              </button>
            ))}
          </div>
        </div>

        {price && (
          <div className="space-y-1 border-t pt-3 text-sm">
            {!isFree && price.weekendNights > 0 && (
              <div className="flex items-center justify-between text-muted-foreground">
                <span>Viikonloppupaketti (pe–su)</span>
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
                <span className="text-lg font-bold text-success">Maksuton (PitVa-jäsen)</span>
              ) : (
                <span className="text-lg font-bold">{formatCents(price.totalCents)}</span>
              )}
            </div>
          </div>
        )}
        {pitvaMember && (
          <p className="text-xs text-muted-foreground">
            PitVa-jäsenen partiolaisvaraus on maksuton. Muille partiolaisille alennettu hinta.
          </p>
        )}

        <div className="space-y-3 border-t pt-3">
          <div className="space-y-1.5">
            <Label htmlFor="k-name">Nimi</Label>
            <Input
              id="k-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Etunimi Sukunimi"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="k-email">Sähköposti (ohjeet ja ovikoodi tähän)</Label>
            <Input
              id="k-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="etunimi@example.com"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="k-phone">Puhelinnumero</Label>
            <Input
              id="k-phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="040 1234567"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="k-org">Edustamasi taho</Label>
            <Input
              id="k-org"
              value={forcedOrganization ? 'PitVa' : organization}
              onChange={(e) => setOrganization(e.target.value)}
              readOnly={forcedOrganization}
              placeholder="esim. lippukunta tai yksityinen"
            />
            {forcedOrganization && (
              <p className="text-xs text-muted-foreground">
                Partiohinnalla kirjautuneen PitVa-jäsenen edustama taho on PitVa.
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="k-info">Tapahtuman tiedot</Label>
            <Textarea
              id="k-info"
              rows={3}
              value={eventInfo}
              onChange={(e) => setEventInfo(e.target.value)}
              placeholder="Millainen tapahtuma, osallistujamäärä…"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="k-q">Kysymykset kämppäisännälle (valinnainen)</Label>
            <Textarea
              id="k-q"
              rows={2}
              value={hostQuestions}
              onChange={(e) => setHostQuestions(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="k-bill">Laskutussähköposti (valinnainen)</Label>
            <Input
              id="k-bill"
              type="email"
              value={billingEmail}
              onChange={(e) => setBillingEmail(e.target.value)}
              placeholder="jos eri kuin yllä"
            />
          </div>
          {!isFree && (
            <fieldset className="space-y-2 border-t pt-3">
              <legend className="text-sm font-medium">Maksu</legend>
              <label className="flex cursor-pointer items-start gap-2 text-sm">
                <input
                  type="radio"
                  className="mt-0.5 size-4"
                  checked={paymentMode === 'now'}
                  onChange={() => setPaymentMode('now')}
                />
                <span>
                  <span className="font-medium">Maksa nyt itse</span>
                  <span className="block text-xs text-muted-foreground">Maksu avautuu heti.</span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-2 text-sm">
                <input
                  type="radio"
                  className="mt-0.5 size-4"
                  checked={paymentMode === 'request'}
                  onChange={() => setPaymentMode('request')}
                />
                <span>
                  <span className="font-medium">Jaa maksuohje maksajalle</span>
                  <span className="block text-xs text-muted-foreground">
                    Saat linkin, jonka voi jakaa sähköpostilla tai puhelimen jakovalikosta.
                  </span>
                </span>
              </label>
            </fieldset>
          )}
        </div>

        <FormError className="rounded-md bg-destructive/10 px-3 py-2 text-sm">{error}</FormError>

        <Button
          variant="cta"
          size="lg"
          className="w-full"
          disabled={loading || !start || !end}
          onClick={book}
        >
          {loading ? (
            <LoadingPill className="bg-current/25" />
          ) : isFree ? (
            'Varaa (maksuton)'
          ) : paymentMode === 'request' ? (
            'Varaa ja jaa maksuohje'
          ) : (
            'Varaa ja maksa'
          )}
        </Button>
        <p className="text-center text-xs text-muted-foreground">
          {isFree
            ? 'Avainkaapin koodi ja ohjeet tulevat sähköpostiisi heti varauksen jälkeen.'
            : paymentMode === 'request'
              ? 'Varaus pidetään voimassa, kunnes maksaja maksaa tai ylläpito peruu sen. Se vahvistuu maksun jälkeen.'
              : 'Vuoro varmistuu maksamalla. Avainkaapin koodi ja ohjeet tulevat sähköpostiin maksun jälkeen.'}
        </p>
      </div>

      {/* Mobile: confirm the picked dates, then scroll to the form. */}
      {confirmOpen && start && end && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
          onClick={() => setConfirmOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Vahvista päivämäärät"
        >
          <div
            className="w-full max-w-sm rounded-xl border bg-card p-5 shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold">Vahvista päivämäärät</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Tulo {fiDate(start)} – lähtö {fiDate(end)} ({nights} yötä). Täytä vielä varauslomake.
            </p>
            <div className="mt-4 flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => setConfirmOpen(false)}>
                Muuta
              </Button>
              <Button variant="cta" className="flex-1" onClick={confirmDates}>
                Jatka lomakkeeseen
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
