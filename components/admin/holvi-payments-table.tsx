'use client';

import { useActionState, useMemo, useRef, useState } from 'react';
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
};

export type HolviOrderOption = {
  id: string;
  name: string | null;
  email: string | null;
  totalCents: number;
  createdAt: Date;
};

function ReferenceLabel({ payment }: { payment: HolviPaymentRow }) {
  const reference = payment.structuredReference ?? payment.unstructuredReference;
  if (!reference) return <>Ei viitettä</>;
  return (
    <>
      Viite <span className="font-mono">{formatRfReference(reference)}</span>
    </>
  );
}

function OrderPickerDialog({
  payment,
  orders,
  open,
  onOpenChange,
}: {
  payment: HolviPaymentRow;
  orders: HolviOrderOption[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const toast = useToast();
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState('');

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

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter((order) => {
      return (
        shortOrderId(order.id).toLowerCase().includes(q) ||
        order.id.toLowerCase().includes(q) ||
        (order.name ?? '').toLowerCase().includes(q) ||
        (order.email ?? '').toLowerCase().includes(q)
      );
    });
  }, [orders, query]);

  function handleOpenChange(next: boolean) {
    if (!next) {
      setQuery('');
      setSelected('');
    }
    onOpenChange(next);
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={handleOpenChange}
      title="Yhdistä maksu tilaukseen"
      description={`Valitse tilaus, johon maksu ${formatCents(payment.amountCents)} (${
        payment.counterpartyName ?? 'tuntematon maksaja'
      }) kuuluu. Vain avoimet laskutilaukset näytetään.`}
      confirmLabel="Yhdistä tilaus"
      cancelLabel="Peruuta"
      onConfirm={() => formRef.current?.requestSubmit()}
      pending={pending}
      error={state.error}
    >
      <form ref={formRef} action={action}>
        <input type="hidden" name="paymentId" value={payment.id} />
        <Input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.preventDefault();
          }}
          placeholder="Hae tilausnumerolla, nimellä tai sähköpostilla"
          aria-label="Hae tilaus"
        />
        <fieldset className="mt-3 max-h-64 space-y-2 overflow-y-auto">
          <legend className="sr-only">Valitse tilaus</legend>
          {filtered.length === 0 ? (
            <p className="px-1 py-2 text-sm text-muted-foreground">Ei avoimia tilauksia.</p>
          ) : (
            filtered.map((order) => (
              <label
                key={order.id}
                className={cn(
                  'flex cursor-pointer items-start gap-3 rounded-md border p-3',
                  selected === order.id ? 'border-primary bg-accent' : 'hover:bg-muted/40',
                )}
              >
                <input
                  type="radio"
                  name="orderId"
                  value={order.id}
                  checked={selected === order.id}
                  onChange={() => setSelected(order.id)}
                  className="mt-1"
                />
                <span className="min-w-0 flex-1 text-sm">
                  <span className="font-semibold">{shortOrderId(order.id)}</span>
                  <span className="ml-2 text-muted-foreground">
                    {format(order.createdAt, 'd.M.yyyy', { locale: fi })}
                  </span>
                  <span className="mt-0.5 block text-muted-foreground">
                    {order.name ?? 'Ei nimeä'} {order.email ? `· ${order.email}` : ''}
                  </span>
                  <span className="mt-0.5 block font-medium">{formatCents(order.totalCents)}</span>
                </span>
                <StatusBadge status="RECEIVED" kind="order" />
              </label>
            ))
          )}
        </fieldset>
      </form>
    </ConfirmDialog>
  );
}

function PaymentRow({
  payment,
  orders,
}: {
  payment: HolviPaymentRow;
  orders: HolviOrderOption[];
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
        {payment.status === 'PARTIAL' && payment.matchedOrderId ? (
          <p className="mt-0.5 text-muted-foreground">
            Osittainen maksu · Tilaus {shortOrderId(payment.matchedOrderId)}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="cta" size="sm" onClick={() => setPickerOpen(true)}>
          Yhdistä tilaukseen
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setDismissOpen(true)}>
          Hylkää
        </Button>
      </div>

      <OrderPickerDialog
        payment={payment}
        orders={orders}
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
}: {
  payments: HolviPaymentRow[];
  recent: HolviPaymentRow[];
  orders: HolviOrderOption[];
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
              <PaymentRow key={payment.id} payment={payment} orders={orders} />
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
                    <p className="mt-0.5 text-muted-foreground">
                      <ReferenceLabel payment={payment} />
                      {payment.matchedOrderId
                        ? ` · Tilaus ${shortOrderId(payment.matchedOrderId)}`
                        : ''}
                    </p>
                  </div>
                  <StatusBadge status="PAID" kind="order" />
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
