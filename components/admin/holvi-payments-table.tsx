'use client';

import { useActionState, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { format } from 'date-fns';
import { fi } from 'date-fns/locale';
import { Inbox } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import { formatCents } from '@/lib/money';
import { formatRfReference } from '@/lib/rfReference';
import { shortOrderId } from '@/lib/audit';
import { dismissHolviPaymentAction, matchHolviPaymentAction } from '@/lib/actions/holvi';
import type { ActionResult } from '@/lib/actions/admin';

export type HolviPaymentRow = {
  id: string;
  amountCents: number;
  bookingDate: Date;
  structuredReference: string | null;
  unstructuredReference: string | null;
  counterpartyName: string | null;
  status: 'UNMATCHED' | 'PARTIAL' | 'MATCHED' | 'DISMISSED';
  matchedOrderId: string | null;
  matchedKammiBookingId: string | null;
  matchedKammiBooking: { invoiceNumber: string | null } | null;
};

export type HolviOrderOption = {
  id: string;
  name: string | null;
  email: string | null;
  totalCents: number;
  createdAt: Date;
};

export type HolviBookingOption = {
  id: string;
  invoiceNumber: string;
  name: string | null;
  email: string | null;
  totalCents: number;
  startDate: Date;
  endDate: Date;
};

type MatchOption =
  | {
      kind: 'order';
      id: string;
      name: string | null;
      email: string | null;
      totalCents: number;
      createdAt: Date;
    }
  | {
      kind: 'kammi';
      id: string;
      invoiceNumber: string;
      name: string | null;
      email: string | null;
      totalCents: number;
      startDate: Date;
      endDate: Date;
    };

/** Neutral outline label distinguishing an order from a Kammi booking. */
function TypeBadge({ children }: { children: ReactNode }) {
  return <Badge variant="outline">{children}</Badge>;
}

function ReferenceLabel({ payment }: { payment: HolviPaymentRow }) {
  const reference = payment.structuredReference ?? payment.unstructuredReference;
  if (!reference) return <>Ei viitettä</>;
  return (
    <>
      Viite <span className="font-mono">{formatRfReference(reference)}</span>
    </>
  );
}

/** The order/booking a payment was matched to, as `[Tilaus] #…` / `[Varaus] …`. */
function MatchTargetLabel({ payment }: { payment: HolviPaymentRow }) {
  if (payment.matchedOrderId) {
    return (
      <>
        <TypeBadge>Tilaus</TypeBadge>
        <span className="text-foreground">{shortOrderId(payment.matchedOrderId)}</span>
      </>
    );
  }
  if (payment.matchedKammiBookingId) {
    return (
      <>
        <TypeBadge>Varaus</TypeBadge>
        <span className="font-mono text-foreground">
          {payment.matchedKammiBooking?.invoiceNumber ?? '—'}
        </span>
      </>
    );
  }
  return null;
}

function MatchPickerDialog({
  payment,
  orders,
  bookings,
  open,
  onOpenChange,
}: {
  payment: HolviPaymentRow;
  orders: HolviOrderOption[];
  bookings: HolviBookingOption[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const toast = useToast();
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<{ kind: 'order' | 'kammi'; id: string } | null>(null);

  const [state, action, pending] = useActionState(
    async (prev: ActionResult, formData: FormData) => {
      const result = await matchHolviPaymentAction(prev, formData);
      if (result.ok) {
        onOpenChange(false);
        toast.success('Maksu yhdistetty', { description: result.message });
        router.refresh();
      }
      return result;
    },
    {},
  );

  const options = useMemo<MatchOption[]>(
    () => [
      ...orders.map((order) => ({ kind: 'order' as const, ...order })),
      ...bookings.map((booking) => ({ kind: 'kammi' as const, ...booking })),
    ],
    [orders, bookings],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((option) => {
      if (option.kind === 'order') {
        return (
          shortOrderId(option.id).toLowerCase().includes(q) ||
          option.id.toLowerCase().includes(q) ||
          (option.name ?? '').toLowerCase().includes(q) ||
          (option.email ?? '').toLowerCase().includes(q)
        );
      }
      return (
        option.invoiceNumber.toLowerCase().includes(q) ||
        (option.name ?? '').toLowerCase().includes(q) ||
        (option.email ?? '').toLowerCase().includes(q)
      );
    });
  }, [options, query]);

  function handleOpenChange(next: boolean) {
    if (!next) {
      setQuery('');
      setSelected(null);
    }
    onOpenChange(next);
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={handleOpenChange}
      title="Yhdistä maksu"
      description="Valitse tilaus tai varaus, johon maksu kuuluu. Vain avoimet laskulliset tilaukset ja varaukset näytetään."
      confirmLabel="Yhdistä"
      cancelLabel="Peruuta"
      onConfirm={() => formRef.current?.requestSubmit()}
      pending={pending}
      error={state.error}
    >
      <form ref={formRef} action={action}>
        <input type="hidden" name="paymentId" value={payment.id} />
        <input type="hidden" name="targetKind" value={selected?.kind ?? ''} />
        <Input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.preventDefault();
          }}
          placeholder="Hae laskunumerolla, nimellä tai sähköpostilla"
          aria-label="Hae tilaus tai varaus"
        />
        <fieldset className="mt-3 max-h-64 space-y-2 overflow-y-auto">
          <legend className="sr-only">Valitse tilaus tai varaus</legend>
          {filtered.length === 0 ? (
            <p className="px-1 py-2 text-sm text-muted-foreground">
              Ei avoimia tilauksia tai varauksia.
            </p>
          ) : (
            filtered.map((option) => {
              const isSelected = selected?.kind === option.kind && selected.id === option.id;
              return (
                <label
                  key={`${option.kind}:${option.id}`}
                  className={cn(
                    'flex cursor-pointer items-start gap-3 rounded-md border p-3',
                    isSelected ? 'border-primary bg-accent' : 'hover:bg-muted/40',
                  )}
                >
                  <input
                    type="radio"
                    name="targetId"
                    value={option.id}
                    checked={isSelected}
                    onChange={() => setSelected({ kind: option.kind, id: option.id })}
                    className="mt-1"
                  />
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="flex flex-wrap items-center gap-2">
                      <TypeBadge>{option.kind === 'order' ? 'Tilaus' : 'Varaus'}</TypeBadge>
                      {option.kind === 'order' ? (
                        <span className="font-semibold">{shortOrderId(option.id)}</span>
                      ) : (
                        <span className="font-mono font-semibold">{option.invoiceNumber}</span>
                      )}
                      <span className="text-muted-foreground">
                        {option.kind === 'order'
                          ? format(option.createdAt, 'd.M.yyyy', { locale: fi })
                          : `${format(option.startDate, 'd.M.yyyy', { locale: fi })} – ${format(
                              option.endDate,
                              'd.M.yyyy',
                              { locale: fi },
                            )}`}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-muted-foreground">
                      {option.name ?? 'Ei nimeä'} {option.email ? `· ${option.email}` : ''}
                    </span>
                    <span className="mt-0.5 block font-medium">
                      {formatCents(option.totalCents)}
                    </span>
                  </span>
                  {option.kind === 'order' ? (
                    <StatusBadge status="RECEIVED" kind="order" />
                  ) : (
                    <StatusBadge status="PENDING" kind="kammi" />
                  )}
                </label>
              );
            })
          )}
        </fieldset>
      </form>
    </ConfirmDialog>
  );
}

function PaymentRow({
  payment,
  orders,
  bookings,
}: {
  payment: HolviPaymentRow;
  orders: HolviOrderOption[];
  bookings: HolviBookingOption[];
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [dismissOpen, setDismissOpen] = useState(false);
  const dismissFormRef = useRef<HTMLFormElement>(null);
  const toast = useToast();
  const router = useRouter();
  const [state, action, pending] = useActionState(
    async (prev: ActionResult, formData: FormData) => {
      const result = await dismissHolviPaymentAction(prev, formData);
      if (result.ok) {
        setDismissOpen(false);
        toast.success('Maksu hylätty');
        router.refresh();
      }
      return result;
    },
    {},
  );

  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
      <div className="min-w-0 text-sm">
        <p className="font-semibold">
          {formatCents(payment.amountCents)}
          <span className="ml-2 font-normal text-muted-foreground">
            {format(payment.bookingDate, 'd.M.yyyy', { locale: fi })}
          </span>
        </p>
        <p className="mt-0.5 text-muted-foreground">
          <ReferenceLabel payment={payment} />
        </p>
        <p className="mt-0.5 text-muted-foreground">
          Maksaja: {payment.counterpartyName ?? 'Tuntematon'}
        </p>
        {payment.status === 'PARTIAL' &&
        (payment.matchedOrderId || payment.matchedKammiBookingId) ? (
          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-muted-foreground">
            <span>Osittainen maksu ·</span>
            <MatchTargetLabel payment={payment} />
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="cta" size="sm" onClick={() => setPickerOpen(true)}>
          Yhdistä tilaukseen tai varaukseen
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setDismissOpen(true)}>
          Hylkää
        </Button>
      </div>

      <MatchPickerDialog
        payment={payment}
        orders={orders}
        bookings={bookings}
        open={pickerOpen}
        onOpenChange={setPickerOpen}
      />
      <ConfirmDialog
        open={dismissOpen}
        onOpenChange={setDismissOpen}
        title="Hylkää maksu"
        description={`Hylätäänkö maksu ${formatCents(payment.amountCents)} (${
          payment.counterpartyName ?? 'tuntematon maksaja'
        })? Maksu poistuu käsittelemättömien listalta eikä sitä voi enää yhdistää tilaukseen. Maksua ei palauteta eikä siirretä.`}
        confirmLabel="Hylkää maksu"
        cancelLabel="Älä hylkää"
        tone="destructive"
        onConfirm={() => dismissFormRef.current?.requestSubmit()}
        pending={pending}
        error={state.error}
      >
        <form ref={dismissFormRef} action={action}>
          <input type="hidden" name="paymentId" value={payment.id} />
        </form>
      </ConfirmDialog>
    </Card>
  );
}

export function HolviPaymentsTable({
  payments,
  recent,
  orders,
  bookings,
}: {
  payments: HolviPaymentRow[];
  recent: HolviPaymentRow[];
  orders: HolviOrderOption[];
  bookings: HolviBookingOption[];
}) {
  return (
    <>
      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">Käsittelemättömät maksut</h2>
          {payments.length > 0 && <Badge variant="secondary">{payments.length}</Badge>}
        </div>
        <p className="text-sm text-muted-foreground">
          Maksut, joiden viite on Kontin muodossa mutta joita ei voitu yhdistää laskuun
          automaattisesti. Yhdistä maksu tilaukseen tai hylkää se.
        </p>

        {payments.length === 0 ? (
          <EmptyState
            icon={<Inbox className="size-6" />}
            title="Ei käsittelemättömiä maksuja."
            description="Kaikki saapuneet maksut on täsmäytetty laskuihin."
          />
        ) : (
          <div className="space-y-3">
            {payments.map((payment) => (
              <PaymentRow
                key={payment.id}
                payment={payment}
                orders={orders}
                bookings={bookings}
              />
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">Täsmäytetyt automaattisesti</h2>
          {recent.length > 0 && <Badge variant="secondary">{recent.length} viimeisintä</Badge>}
        </div>
        <p className="text-sm text-muted-foreground">
          Maksut, jotka Kontti yhdisti laskuun viitteen perusteella.
        </p>

        {recent.length === 0 ? (
          <p className="text-sm text-muted-foreground">Ei vielä täsmäytettyjä maksuja.</p>
        ) : (
          <Card>
            <ul className="divide-y">
              {recent.map((payment) => (
                <li
                  key={payment.id}
                  className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm"
                >
                  <div>
                    <p className="font-semibold">
                      {formatCents(payment.amountCents)}
                      <span className="ml-2 font-normal text-muted-foreground">
                        {format(payment.bookingDate, 'd.M.yyyy', { locale: fi })}
                      </span>
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-muted-foreground">
                      <ReferenceLabel payment={payment} />
                      {payment.matchedOrderId || payment.matchedKammiBookingId ? (
                        <>
                          <span>·</span>
                          <MatchTargetLabel payment={payment} />
                        </>
                      ) : null}
                    </p>
                  </div>
                  {payment.matchedKammiBookingId ? (
                    <StatusBadge status="CONFIRMED" kind="kammi" />
                  ) : (
                    <StatusBadge status="PAID" kind="order" />
                  )}
                </li>
              ))}
            </ul>
            <p className="border-t px-4 py-3 text-xs text-muted-foreground">
              Näytetään viimeisimmät {recent.length} täsmäytystä.
            </p>
          </Card>
        )}
      </section>
    </>
  );
}
