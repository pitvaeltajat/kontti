import type { KammiBooking } from '@prisma/client';
import { reportError } from '@/lib/reportError';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getStripe, CHECKOUT_PAYMENT_METHOD_TYPES } from '@/lib/stripe';
import { auth } from '@/lib/auth';
import { getUserRole, isEventAdmin } from '@/lib/admin';
import { createKammiHold, cancelKammiBooking } from '@/lib/kammiBookings';
import { createKammiInvoice } from '@/lib/kammiInvoice';
import { getInvoiceSettings, isInvoicePaymentConfigured } from '@/lib/invoiceSettings';
import {
  trySendEmail,
  sendKammiConfirmationEmail,
  sendKammiHostNotificationEmail,
  sendKammiInvoiceEmail,
} from '@/lib/emails';
import { HOLD_MINUTES, toISODate, resolveKammiBookingStatus, type KammiTier } from '@/lib/kammi';
import { recordAudit } from '@/lib/audit-record';
import { formatDateRange } from '@/lib/dates';

/**
 * Replays the landing response for a booking that already exists for a
 * requestKey, so a retry or a concurrent double-submit resolves to the same
 * URL instead of creating a second booking or session.
 */
async function replayKammiBooking(existing: KammiBooking): Promise<NextResponse> {
  if (existing.status === 'CANCELLED') {
    return NextResponse.json({ error: 'Varaus on jo peruttu.' }, { status: 409 });
  }
  if (existing.status === 'CONFIRMED') {
    return NextResponse.json({
      url:
        existing.totalCents > 0
          ? `/kammi/kiitos?status=paid&booking=${encodeURIComponent(existing.id)}`
          : `/kammi/kiitos?status=free&booking=${encodeURIComponent(existing.id)}`,
    });
  }
  if (existing.status === 'AWAITING_CONFIRMATION') {
    return NextResponse.json({
      url: `/kammi/kiitos?status=pending&booking=${encodeURIComponent(existing.id)}`,
    });
  }
  if (existing.stripeSessionId) {
    const existingSession = await getStripe().checkout.sessions.retrieve(existing.stripeSessionId);
    return NextResponse.json({ url: existingSession.url });
  }
  if (existing.invoiceNumber) {
    return NextResponse.json({
      url: `/kammi/kiitos?status=invoice&booking=${encodeURIComponent(existing.id)}`,
    });
  }
  return NextResponse.json(
    { error: 'Varaus on jo käynnistymässä. Yritä hetken kuluttua uudelleen.' },
    { status: 409 },
  );
}

/**
 * Reserve a kammi hold for the chosen dates and open a Stripe Checkout Session.
 * The webhook (metadata.kammiBookingId) confirms the booking and sends the
 * keycode on payment. Needs STRIPE_SECRET_KEY.
 */
export async function POST(req: Request) {
  let payload: Record<string, unknown>;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: 'Virheellinen pyyntö.' }, { status: 400 });
  }

  const str = (v: unknown, max: number): string | null =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

  const startISO = typeof payload.startDate === 'string' ? payload.startDate : '';
  const endISO = typeof payload.endDate === 'string' ? payload.endDate : '';
  const tier: KammiTier =
    payload.tier === 'SCOUT' ? 'SCOUT' : payload.tier === 'PITVA' ? 'PITVA' : 'OTHER';
  const email =
    typeof payload.email === 'string' && payload.email.includes('@')
      ? payload.email.trim().slice(0, 254)
      : null;
  const name = str(payload.name, 200);
  const phone = str(payload.phone, 60);
  const submittedOrganization = str(payload.organization, 200);
  const eventInfo = str(payload.eventInfo, 2000);
  const hostQuestions = str(payload.hostQuestions, 2000);
  const billingEmail =
    tier !== 'PITVA' &&
    typeof payload.billingEmail === 'string' &&
    payload.billingEmail.includes('@')
      ? payload.billingEmail.trim().slice(0, 254)
      : null;
  const paymentMode = payload.paymentMode === 'invoice' ? 'invoice' : 'now';
  const requestKey =
    typeof payload.requestKey === 'string' && /^[A-Za-z0-9:_-]{16,100}$/.test(payload.requestKey)
      ? payload.requestKey
      : null;

  if (!email)
    return NextResponse.json({ error: 'Anna sähköpostiosoite kuittia varten.' }, { status: 400 });
  if (!name) return NextResponse.json({ error: 'Anna nimesi.' }, { status: 400 });
  if (payload.acceptTerms !== true)
    return NextResponse.json({ error: 'Hyväksy varausehdot ennen varausta.' }, { status: 400 });

  // Eligibility is decided server-side from the session, never from the client.
  const session = await auth();
  const pitvaMember = isEventAdmin(await getUserRole(session?.user?.email ?? null));
  const isPitva = tier === 'PITVA';
  const status = resolveKammiBookingStatus(tier, pitvaMember);
  const organization = isPitva ? 'PitVa' : submittedOrganization;

  if (requestKey) {
    const existing = await prisma.kammiBooking.findUnique({ where: { requestKey } });
    if (existing) return replayKammiBooking(existing);
  }

  // Invoicing needs seller details; refuse before creating a hold so a
  // misconfigured deployment never leaves a dangling booking. This runs after
  // the replay block so a retry of an already-created invoice booking still
  // resolves to its stored landing URL.
  if (paymentMode === 'invoice' && !isInvoicePaymentConfigured(await getInvoiceSettings()))
    return NextResponse.json(
      { error: 'Laskutus ei ole käytössä. Ota yhteyttä ylläpitoon.' },
      { status: 400 },
    );

  const holdInput = {
    startISO,
    endISO,
    tier,
    email,
    name,
    phone,
    organization,
    eventInfo,
    hostQuestions,
    billingEmail,
    requestKey,
    termsAccepted: true,
  };

  if (status !== 'PENDING') {
    const result = await createKammiHold(holdInput, { status });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    if (result.replayed) return replayKammiBooking(result.booking);
    try {
      await recordAudit({
        actor: { type: 'CUSTOMER' },
        action: 'kammi.booking_created',
        entityType: 'kammi_booking',
        entityId: result.booking.id,
        entityLabel: formatDateRange(
          toISODate(result.booking.startDate),
          toISODate(result.booking.endDate),
        ),
        summary: `Kammi-varaus luotiin (${formatDateRange(toISODate(result.booking.startDate), toISODate(result.booking.endDate))}).`,
        changes: [
          { field: 'status', before: null, after: status },
          { field: 'totalCents', before: null, after: result.booking.totalCents },
        ],
      });
    } catch (err) {
      await reportError('Audit kammi.booking_created epäonnistui:', err);
    }
    if (status === 'CONFIRMED') {
      // Confirmed immediately - send the keycode and notify the host.
      await trySendEmail(`kammi confirmation ${result.booking.id}`, () =>
        sendKammiConfirmationEmail(result.booking.id),
      );
      await trySendEmail(`kammi host notice ${result.booking.id}`, () =>
        sendKammiHostNotificationEmail(result.booking.id),
      );
      return NextResponse.json({
        url: `/kammi/kiitos?status=free&booking=${encodeURIComponent(result.booking.id)}`,
      });
    }
    // AWAITING_CONFIRMATION: the host must act, so only notify the host.
    await trySendEmail(`kammi host notice ${result.booking.id}`, () =>
      sendKammiHostNotificationEmail(result.booking.id),
    );
    return NextResponse.json({
      url: `/kammi/kiitos?status=pending&booking=${encodeURIComponent(result.booking.id)}`,
    });
  }

  const hold = await createKammiHold(holdInput, {
    status: 'PENDING',
    holdMinutes: paymentMode === 'invoice' ? null : undefined,
  });
  if (!hold.ok) return NextResponse.json({ error: hold.error }, { status: 400 });
  if (hold.replayed) return replayKammiBooking(hold.booking);
  const booking = hold.booking;

  const auditBookingCreated = async () => {
    try {
      await recordAudit({
        actor: { type: 'CUSTOMER' },
        action: 'kammi.booking_created',
        entityType: 'kammi_booking',
        entityId: booking.id,
        entityLabel: formatDateRange(toISODate(booking.startDate), toISODate(booking.endDate)),
        summary: `Kammi-varaus luotiin (${formatDateRange(toISODate(booking.startDate), toISODate(booking.endDate))}).`,
        changes: [
          { field: 'status', before: null, after: 'PENDING' },
          { field: 'totalCents', before: null, after: booking.totalCents },
        ],
      });
    } catch (err) {
      await reportError('Audit kammi.booking_created epäonnistui:', err);
    }
  };

  if (paymentMode === 'invoice') {
    const invoice = await createKammiInvoice(booking.id);
    if (!invoice.ok) {
      await cancelKammiBooking(booking.id).catch(() => {});
      return NextResponse.json({ error: invoice.error }, { status: 500 });
    }
    await trySendEmail(`kammi invoice ${booking.id}`, () => sendKammiInvoiceEmail(booking.id));
    await prisma.kammiBooking.update({
      where: { id: booking.id },
      data: { invoiceSentAt: new Date() },
    });
    await trySendEmail(`kammi host notice ${booking.id}`, () =>
      sendKammiHostNotificationEmail(booking.id),
    );
    await auditBookingCreated();
    return NextResponse.json({
      url: `/kammi/kiitos?status=invoice&booking=${encodeURIComponent(booking.id)}`,
    });
  }

  try {
    const stripe = getStripe();
    const appUrl = (
      process.env.NEXT_PUBLIC_APP_URL ??
      (process.env.NODE_ENV === 'development' ? 'http://localhost:3000' : '')
    ).replace(/\/$/, '');
    if (!appUrl) throw new Error('NEXT_PUBLIC_APP_URL puuttuu.');

    const label = `Kammi ${formatDateRange(toISODate(booking.startDate), toISODate(booking.endDate))} (${booking.nights} yötä)`;
    const session = await stripe.checkout.sessions.create(
      {
        mode: 'payment',
        allowed_payment_method_types: [...CHECKOUT_PAYMENT_METHOD_TYPES],
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: 'eur',
              unit_amount: booking.totalCents,
              product_data: { name: label },
            },
          },
        ],
        customer_email: email,
        metadata: { kammiBookingId: booking.id },
        success_url: `${appUrl}/kammi/kiitos?status=paid&booking=${encodeURIComponent(booking.id)}`,
        cancel_url: `${appUrl}/kammi`,
        locale: 'fi',
        expires_at: Math.floor(Date.now() / 1000) + HOLD_MINUTES * 60,
      },
      { idempotencyKey: requestKey ?? `kammi-checkout:${booking.id}` },
    );

    await prisma.kammiBooking.update({
      where: { id: booking.id },
      data: { stripeSessionId: session.id },
    });
    await auditBookingCreated();
    return NextResponse.json({ url: session.url });
  } catch (err) {
    // A concurrent request is already creating this booking's Stripe session.
    // Keep the hold and replay the stored session if it has landed.
    if ((err as { code?: string }).code === 'idempotency_key_in_use') {
      const current = await prisma.kammiBooking.findUnique({ where: { id: booking.id } });
      if (current) return replayKammiBooking(current);
      return NextResponse.json(
        { error: 'Varaus on jo käynnistymässä. Yritä hetken kuluttua uudelleen.' },
        { status: 409 },
      );
    }
    // Release the hold so a failed Stripe init doesn't block the dates.
    await cancelKammiBooking(booking.id).catch(() => {});
    await reportError('Kammi-checkoutin luonti epäonnistui:', err);
    return NextResponse.json(
      { error: 'Maksua ei voitu aloittaa. Yritä uudelleen.' },
      { status: 500 },
    );
  }
}
