import type { Order } from '@prisma/client';
import { reportError } from '@/lib/reportError';
import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { getStripe, CHECKOUT_PAYMENT_METHOD_TYPES } from '@/lib/stripe';
import { buildCheckout, orderTotalCents, type CheckoutRequestItem } from '@/lib/checkout';
import {
  validateAndBuildAnswers,
  resolveEventQuestions,
  normalizeOptions,
  toStoredCondition,
  type AnswersByItem,
  type ItemQuestionLike,
} from '@/lib/questions';
import { loadValidDiscount } from '@/lib/discountCodes';
import {
  discountApplies,
  discountUsableForItems,
  leaderDiscountUnusableMessage,
  normalizeCode,
} from '@/lib/discount';
import { priceEventLine } from '@/lib/question-pricing';
import {
  sendNewOrderAdminEmail,
  sendOrderReceiptEmail,
  sendEventInvoiceEmail,
  trySendEmail,
} from '@/lib/emails';
import { createEventInvoice } from '@/lib/eventInvoice';
import { getInvoiceSettings, isInvoicePaymentConfigured } from '@/lib/invoiceSettings';
import { recordAudit } from '@/lib/audit-record';
import { shortOrderId } from '@/lib/audit';
import { formatCents } from '@/lib/money';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

type ReplayableOrder = {
  id: string;
  status: string;
  paymentToken: string | null;
  paymentAccessToken: string | null;
  stripeSessionId: string | null;
  totalCents: number;
  invoiceUrl: string | null;
  invoiceAccessToken: string | null;
  invoicePdfUrl: string | null;
  lines: { item: { isEvent: boolean } }[];
};

/**
 * Replays the response for an order that already exists for a checkout key.
 * Returns the response to send, or null when the caller should continue and
 * create a fresh order (a deliberate payment-method switch cancelled the old
 * one and released the key).
 */
async function replayExistingOrder(
  existing: ReplayableOrder,
  payload: { paymentMethod?: unknown },
  checkoutKey: string | null,
): Promise<NextResponse | null> {
  if (payload.paymentMethod === 'deferred_event' && existing.paymentToken) {
    return NextResponse.json({
      paymentMethod: 'deferred_event',
      orderId: existing.id,
      paymentToken: existing.paymentToken,
    });
  }

  const isEventOrder =
    existing.lines.length > 0 && existing.lines.every((line) => line.item.isEvent);
  const switchingToDeferred =
    payload.paymentMethod === 'deferred_event' &&
    isEventOrder &&
    existing.status === 'RECEIVED' &&
    !existing.paymentToken &&
    Boolean(existing.stripeSessionId);
  const switchingToCard =
    payload.paymentMethod !== 'deferred_event' &&
    isEventOrder &&
    existing.status === 'RECEIVED' &&
    Boolean(existing.paymentToken) &&
    !existing.stripeSessionId;

  if (switchingToDeferred || switchingToCard) {
    if (existing.stripeSessionId) {
      const session = await getStripe().checkout.sessions.retrieve(existing.stripeSessionId);
      if (session.status === 'complete') {
        if (existing.paymentAccessToken === null) {
          return NextResponse.json(
            { error: 'Maksulinkki on vanhentunut. Aloita maksu uudelleen.' },
            { status: 409 },
          );
        }
        return NextResponse.json(
          {
            paymentMethod: 'elements',
            orderId: existing.id,
            clientSecret: session.client_secret,
            checkoutSessionId: session.id,
            paymentAccessToken: existing.paymentAccessToken,
          },
          { headers: NO_STORE },
        );
      }
      if (session.status === 'open') await getStripe().checkout.sessions.expire(session.id);
    }

    const cancelled = await prisma.order.updateMany({
      where: {
        id: existing.id,
        status: 'RECEIVED',
        checkoutKey,
        stripeSessionId: existing.stripeSessionId,
      },
      data: {
        status: 'CANCELLED',
        stripeSessionId: null,
        paymentToken: null,
        paymentAccessToken: null,
        checkoutKey: null,
        paymentLinkEmailSentAt: null,
      },
    });
    if (cancelled.count !== 1) {
      return NextResponse.json(
        { error: 'Maksutavan vaihto epäonnistui. Yritä uudelleen.' },
        { status: 409 },
      );
    }
    return null;
  }

  if (existing.stripeSessionId) {
    if (existing.paymentAccessToken === null) {
      return NextResponse.json(
        {
          error:
            existing.status === 'PAID' || existing.status === 'COMPLETED'
              ? 'Tilaus on jo maksettu.'
              : 'Maksulinkki on vanhentunut. Aloita maksu uudelleen.',
        },
        { status: 409 },
      );
    }
    const session = await getStripe().checkout.sessions.retrieve(existing.stripeSessionId);
    return NextResponse.json(
      {
        paymentMethod: 'elements',
        orderId: existing.id,
        clientSecret: session.client_secret,
        checkoutSessionId: session.id,
        paymentAccessToken: existing.paymentAccessToken,
      },
      { headers: NO_STORE },
    );
  } else if (existing.status === 'PAID' && existing.totalCents === 0) {
    return NextResponse.json({ paymentMethod: 'free', orderId: existing.id });
  } else if (existing.invoiceUrl || existing.invoiceAccessToken) {
    return NextResponse.json({
      paymentMethod: 'invoice',
      orderId: existing.id,
      invoiceAccessToken: existing.invoiceAccessToken,
      invoiceUrl: existing.invoiceUrl,
      invoicePdfUrl: existing.invoicePdfUrl,
    });
  } else {
    return NextResponse.json(
      { error: 'Maksu on jo käynnistymässä. Yritä hetken kuluttua uudelleen.' },
      { status: 409 },
    );
  }
}

/**
 * Creates an Order row and a Stripe Checkout Session for the cart. Prices,
 * stock and any item question answers are re-validated against the database.
 * nothing the browser sent is trusted. In test mode this needs
 * STRIPE_SECRET_KEY (sk_test_) set.
 */
export async function POST(req: Request) {
  let payload: {
    items?: unknown;
    email?: unknown;
    name?: unknown;
    answers?: unknown;
    discountCode?: unknown;
    paymentMethod?: unknown;
    requestKey?: unknown;
  };
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: 'Virheellinen pyyntö.' }, { status: 400 });
  }

  const checkoutKey =
    typeof payload.requestKey === 'string' && /^[A-Za-z0-9:_-]{16,100}$/.test(payload.requestKey)
      ? payload.requestKey
      : null;
  if (checkoutKey) {
    const existing = await prisma.order.findUnique({
      where: { checkoutKey },
      include: { lines: { select: { item: { select: { isEvent: true } } } } },
    });
    if (existing) {
      const replay = await replayExistingOrder(existing, payload, checkoutKey);
      if (replay) return replay;
    }
  }

  const raw = Array.isArray(payload.items) ? payload.items : [];
  const requested: CheckoutRequestItem[] = [];
  for (const entry of raw) {
    if (
      typeof entry === 'object' &&
      entry !== null &&
      typeof (entry as { id?: unknown }).id === 'string' &&
      typeof (entry as { quantity?: unknown }).quantity === 'number'
    ) {
      requested.push({
        id: (entry as { id: string }).id,
        quantity: (entry as { quantity: number }).quantity,
        variantId:
          typeof (entry as { variantId?: unknown }).variantId === 'string'
            ? (entry as { variantId: string }).variantId
            : undefined,
      });
    }
  }

  const items = await prisma.item.findMany({
    where: {
      id: { in: requested.map((r) => r.id).filter((id): id is string => typeof id === 'string') },
    },
    include: { variants: true },
  });
  // Resolve the optional discount code. A typed-but-invalid code is rejected so
  // the buyer isn't silently charged full price; an empty field is fine.
  const typedCode =
    typeof payload.discountCode === 'string' ? normalizeCode(payload.discountCode) : '';
  const discount = typedCode ? await loadValidDiscount(typedCode) : null;
  if (typedCode && !discount) {
    return NextResponse.json({ error: 'Alennuskoodi ei kelpaa.' }, { status: 400 });
  }

  const result = buildCheckout(requested, items, discount);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  const itemById = new Map(items.map((item) => [item.id, item]));

  // A leader-only code is only valid when at least one ordered line opted into
  // the leaders' discount; otherwise reject it rather than silently charging
  // full. buildCheckout drops quantity < 1 entries, so eligibility must come
  // from the lines actually ordered, not every id in the request.
  if (
    discount &&
    !discountUsableForItems(
      discount,
      result.lines
        .map((line) => itemById.get(line.itemId))
        .filter((item): item is (typeof items)[number] => Boolean(item)),
    )
  ) {
    return NextResponse.json(
      { error: leaderDiscountUnusableMessage(discount.code) },
      { status: 400 },
    );
  }

  // Item questions: validate the cart-supplied answers and snapshot them.
  const itemIds = result.lines.map((line) => line.itemId);
  const questionRows = await prisma.itemQuestion.findMany({
    where: { itemId: { in: itemIds } },
    orderBy: { sortOrder: 'asc' },
  });
  const sectionRows = await prisma.questionSection.findMany({
    where: { itemId: { in: itemIds } },
    select: { id: true, showIf: true },
  });
  const sectionShowIfById = new Map(
    sectionRows.map((section) => [section.id, toStoredCondition(section.showIf)]),
  );
  const eventItemIds = new Set(items.filter((i) => i.isEvent).map((i) => i.id));
  const eventItems = result.lines
    .map((line) => items.find((item) => item.id === line.itemId))
    .filter((item): item is (typeof items)[number] => Boolean(item?.isEvent));
  const invoiceRequested = payload.paymentMethod === 'invoice';
  const deferredEventPayment = payload.paymentMethod === 'deferred_event';
  const eventOnly = result.lines.every((line) => eventItemIds.has(line.itemId));
  if (invoiceRequested && !eventOnly) {
    return NextResponse.json(
      { error: 'Laskulla voi ilmoittautua vain tapahtumiin. Poista muut tuotteet korista.' },
      { status: 400 },
    );
  }
  if (deferredEventPayment && !eventOnly) {
    return NextResponse.json(
      { error: 'Vanhemman maksu-linkki toimii vain tapahtumailmoittautumisissa.' },
      { status: 400 },
    );
  }
  // The requested flow must match the event's stored payment mode; the client
  // is never trusted to pick a method the event did not opt into.
  if (invoiceRequested && eventItems.some((item) => item.paymentMode !== 'INVOICE')) {
    return NextResponse.json(
      { error: 'Tapahtuman maksutapa ei vastaa valittua maksutapaa.' },
      { status: 400 },
    );
  }
  if (deferredEventPayment && eventItems.some((item) => item.paymentMode !== 'INSTANT')) {
    return NextResponse.json(
      { error: 'Tapahtuman maksutapa ei vastaa valittua maksutapaa.' },
      { status: 400 },
    );
  }
  if (
    !invoiceRequested &&
    !deferredEventPayment &&
    result.totalCents > 0 &&
    eventItems.some((item) => item.paymentMode !== 'INSTANT' && item.paymentMode !== 'FREE')
  ) {
    return NextResponse.json(
      { error: 'Tapahtuman maksutapa ei vastaa valittua maksutapaa.' },
      { status: 400 },
    );
  }
  const invoiceSendMode = eventItems[0]?.invoiceSendMode ?? 'IMMEDIATE';
  if (invoiceRequested && eventItems.some((item) => item.invoiceSendMode !== invoiceSendMode)) {
    return NextResponse.json(
      { error: 'Tapahtuman laskutustapa ei vastaa valittua tapaa.' },
      { status: 400 },
    );
  }
  const questionsByItem: Record<string, ItemQuestionLike[]> = {};
  for (const itemId of itemIds) questionsByItem[itemId] = [];
  for (const q of questionRows) {
    questionsByItem[q.itemId]?.push({
      id: q.id,
      prompt: q.prompt,
      type: q.type,
      required: q.required,
      options: normalizeOptions(q.options),
      helpText: q.helpText,
      minSelections: q.minSelections,
      maxSelections: q.maxSelections,
      unitPriceCents: q.unitPriceCents,
      showIf: toStoredCondition(q.showIf),
      sectionShowIf: q.sectionId ? (sectionShowIfById.get(q.sectionId) ?? null) : null,
      sectionId: q.sectionId,
      defaultKey: q.defaultKey,
    });
  }
  for (const item of items) {
    const existing = questionsByItem[item.id];
    if (!existing) continue;
    questionsByItem[item.id] = resolveEventQuestions(
      item.isEvent,
      item.questionsInitialized,
      existing,
    );
  }
  const answers =
    typeof payload.answers === 'object' && payload.answers !== null
      ? (payload.answers as AnswersByItem)
      : undefined;
  const quantityByItem = Object.fromEntries(
    result.lines.map((line) => [line.itemId, line.quantity]),
  );
  // Keyed by itemId like quantityByItem, so several lines of the same item
  // collapse to the last one. A cart holding the same item in two variants is a
  // pre-existing limitation; the last line's variant wins.
  const variantNameByItem = Object.fromEntries(
    result.lines.map((line) => [line.itemId, line.variantName]),
  );
  const answerResult = validateAndBuildAnswers(
    questionsByItem,
    answers,
    quantityByItem,
    variantNameByItem,
  );
  if (!answerResult.ok) {
    return NextResponse.json({ error: answerResult.error }, { status: 400 });
  }

  // Event lines are priced per participant from the database: the base price
  // plus each participant's question deltas, then the discount on the full
  // participant line. The browser's prices are never trusted.
  const eventLinePricing = result.lines.map((line) => {
    if (!line.isEvent) return null;
    const item = itemById.get(line.itemId);
    const percentOff =
      discount && item && discountApplies(discount, item) ? discount.percentOff : 0;
    return priceEventLine({
      basePriceCents: line.priceCents,
      questions: item?.paymentMode === 'FREE' ? [] : (questionsByItem[line.itemId] ?? []),
      snapshots: answerResult.snapshotsByItem[line.itemId] ?? [],
      quantity: line.quantity,
      discountPercent: percentOff,
    });
  });
  const eventDiscountCents = eventLinePricing.reduce(
    (sum, priced) => sum + (priced?.discountCents ?? 0),
    0,
  );
  const totalCents = orderTotalCents(
    result.lines,
    eventLinePricing.map((priced) => priced?.lineTotalCents ?? null),
  );
  const discountCents = result.discountCents + eventDiscountCents;
  const appliedCode =
    result.appliedCode ?? (eventDiscountCents > 0 ? (discount?.code ?? null) : null);

  const rawEmail = typeof payload.email === 'string' ? payload.email.trim() : '';
  const email =
    rawEmail.length > 0 &&
    rawEmail.length <= 254 &&
    !/[\r\n]/.test(rawEmail) &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)
      ? rawEmail
      : null;
  const name =
    typeof payload.name === 'string' && payload.name.trim()
      ? payload.name.trim().slice(0, 200)
      : null;
  if (invoiceRequested && !email) {
    return NextResponse.json(
      { error: 'Anna vanhemman sähköpostiosoite, johon lasku lähetetään.' },
      { status: 400 },
    );
  }
  if (invoiceRequested && totalCents <= 0) {
    return NextResponse.json(
      { error: 'Maksuttomaan ilmoittautumiseen ei tarvita laskua.' },
      { status: 400 },
    );
  }
  if (invoiceRequested && !isInvoicePaymentConfigured(await getInvoiceSettings())) {
    return NextResponse.json(
      { error: 'Laskutus ei ole käytössä. Ota yhteyttä ylläpitoon.' },
      { status: 400 },
    );
  }

  let order: Order;
  try {
    order = await prisma.order.create({
      data: {
        status: 'RECEIVED',
        email,
        name,
        totalCents,
        checkoutKey: checkoutKey ?? undefined,
        invoiceAccessToken: invoiceRequested ? randomUUID() : undefined,
        paymentToken: deferredEventPayment ? randomUUID() : undefined,
        // Every order that contains an event line gets a customer order-page
        // capability. It is never returned in the checkout response.
        orderAccessToken: eventItems.length > 0 ? randomUUID() : undefined,
        paymentAccessToken: randomUUID(),
        lines: {
          create: result.lines.map((line, index) => {
            const snapshots = answerResult.snapshotsByItem[line.itemId] ?? [];
            const isEvent = line.isEvent;
            const priced = eventLinePricing[index];
            return {
              itemId: line.itemId,
              variantId: line.variantId,
              variantName: line.variantName,
              name: line.name,
              priceCents: line.priceCents,
              quantity: line.quantity,
              answers: isEvent ? [] : snapshots,
              ...(isEvent && priced
                ? {
                    participants: {
                      create: priced.participants.map((participant) => ({
                        name: participant.name,
                        answers: participant.snapshots,
                        priceCents: participant.priceCents,
                      })),
                    },
                  }
                : {}),
            };
          }),
        },
      },
    });
  } catch (err) {
    // A concurrent request with the same checkout key won the insert race.
    // Replay its order instead of surfacing the unique-constraint error.
    if (checkoutKey && (err as { code?: string }).code === 'P2002') {
      const existing = await prisma.order.findUnique({
        where: { checkoutKey },
        include: { lines: { select: { item: { select: { isEvent: true } } } } },
      });
      if (existing) {
        const replay = await replayExistingOrder(existing, payload, checkoutKey);
        if (replay) return replay;
      }
      return NextResponse.json(
        { error: 'Maksu on jo käynnistymässä. Yritä hetken kuluttua uudelleen.' },
        { status: 409 },
      );
    }
    throw err;
  }

  const auditOrderCreated = async () => {
    try {
      await recordAudit({
        actor: { type: 'CUSTOMER' },
        action: 'order.created',
        entityType: 'order',
        entityId: order.id,
        entityLabel: shortOrderId(order.id),
        summary: `Asiakas loi tilauksen (${formatCents(totalCents)}).`,
        changes: [
          { field: 'status', before: null, after: 'RECEIVED' },
          { field: 'totalCents', before: null, after: totalCents },
          { field: 'discountCents', before: null, after: discountCents },
          { field: 'appliedCode', before: null, after: appliedCode },
        ],
      });
    } catch (err) {
      await reportError('Audit order.created epäonnistui:', err);
    }
  };

  const auditOrderPaid = async () => {
    try {
      await recordAudit({
        actor: { type: 'CUSTOMER' },
        action: 'order.paid',
        entityType: 'order',
        entityId: order.id,
        entityLabel: shortOrderId(order.id),
        summary: `Maksuton tilaus ${shortOrderId(order.id)} vahvistettiin.`,
        changes: [
          { field: 'status', before: 'RECEIVED', after: 'PAID' },
          { field: 'paidAt', before: null, after: new Date() },
        ],
      });
    } catch (err) {
      await reportError('Audit order.paid epäonnistui:', err);
    }
  };

  try {
    if (
      eventOnly &&
      (totalCents === 0 || eventItems.every((item) => item.paymentMode === 'FREE'))
    ) {
      await prisma.$transaction(async (tx) => {
        const lines = await tx.orderLine.findMany({
          where: { orderId: order.id },
          select: { itemId: true, quantity: true },
        });
        const itemRows = await tx.item.findMany({
          where: { id: { in: lines.map((line) => line.itemId) } },
          select: { id: true, stock: true },
        });
        const stockById = new Map(itemRows.map((item) => [item.id, item.stock]));
        for (const line of lines) {
          if (stockById.get(line.itemId) === null) continue;
          const updated = await tx.item.updateMany({
            where: { id: line.itemId, stock: { gte: line.quantity } },
            data: { stock: { decrement: line.quantity } },
          });
          if (updated.count !== 1)
            throw new Error('Tapahtuman paikat muuttuivat ilmoittautumisen aikana.');
        }
        await tx.order.update({
          where: { id: order.id },
          data: { status: 'PAID', paidAt: new Date() },
        });
      });
      await auditOrderCreated();
      await auditOrderPaid();
      await trySendEmail(`free order receipt ${order.id}`, () => sendOrderReceiptEmail(order.id));
      await trySendEmail(`free new-order notice ${order.id}`, () =>
        sendNewOrderAdminEmail(order.id),
      );
      return NextResponse.json({ paymentMethod: 'free', orderId: order.id });
    }
    if (deferredEventPayment) {
      await auditOrderCreated();
      await trySendEmail(`deferred event notice ${order.id}`, () =>
        sendNewOrderAdminEmail(order.id),
      );
      return NextResponse.json({
        paymentMethod: 'deferred_event',
        orderId: order.id,
        paymentToken: order.paymentToken,
      });
    }
    if (invoiceRequested) {
      const batchInvoicing = eventItems.every((item) => item.invoiceSendMode === 'BATCH');
      if (batchInvoicing) {
        await auditOrderCreated();
        return NextResponse.json({
          paymentMethod: 'invoice',
          orderId: order.id,
          invoiceAccessToken: order.invoiceAccessToken,
        });
      }
      const outcome = await createEventInvoice(order.id);
      if (!outcome.ok) throw new Error(outcome.error);
      await auditOrderCreated();
      await trySendEmail('event invoice', () => sendEventInvoiceEmail(order.id));
      await prisma.order.update({
        where: { id: order.id },
        data: { invoiceSentAt: new Date() },
      });
      return NextResponse.json({
        paymentMethod: 'invoice',
        orderId: order.id,
        invoiceAccessToken: order.invoiceAccessToken,
      });
    }

    const stripe = getStripe();
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? new URL(req.url).origin).replace(/\/$/, '');
    const session = await stripe.checkout.sessions.create(
      {
        mode: 'payment',
        ui_mode: 'elements',
        allowed_payment_method_types: [...CHECKOUT_PAYMENT_METHOD_TYPES],
        line_items: result.lines.flatMap((line, index) => {
          const priced = eventLinePricing[index];
          if (priced) {
            // Stripe rejects a zero unit_amount; the participant row still
            // stores the zero price, only the payload omits it.
            return priced.participants
              .filter((participant) => participant.priceCents > 0)
              .map((participant) => ({
                quantity: 1,
                price_data: {
                  currency: 'eur',
                  unit_amount: participant.priceCents,
                  product_data: { name: `${line.name} — ${participant.name}` },
                },
              }));
          }
          if (line.priceCents <= 0) return [];
          return [
            {
              quantity: line.quantity,
              price_data: {
                currency: 'eur',
                unit_amount: line.priceCents,
                product_data: { name: line.name },
              },
            },
          ];
        }),
        customer_email: email ?? undefined,
        metadata: { orderId: order.id },
        return_url: `${appUrl}/success?session_id={CHECKOUT_SESSION_ID}`,
        locale: 'fi',
      },
      { idempotencyKey: checkoutKey ?? `checkout:${order.id}` },
    );
    if (!session.client_secret) throw new Error('Stripe ei palauttanut checkout-avainta.');

    await prisma.order.update({
      where: { id: order.id },
      data: { stripeSessionId: session.id },
    });
    await auditOrderCreated();
    return NextResponse.json(
      {
        paymentMethod: 'elements',
        orderId: order.id,
        clientSecret: session.client_secret,
        checkoutSessionId: session.id,
        paymentAccessToken: order.paymentAccessToken,
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    // A concurrent request is already creating this order's Stripe session.
    // Keep the order and replay the stored session if it has landed.
    if ((err as { code?: string }).code === 'idempotency_key_in_use') {
      const current = await prisma.order.findUnique({ where: { id: order.id } });
      if (current?.stripeSessionId) {
        const session = await getStripe().checkout.sessions.retrieve(current.stripeSessionId);
        return NextResponse.json(
          {
            paymentMethod: 'elements',
            orderId: order.id,
            clientSecret: session.client_secret,
            checkoutSessionId: session.id,
            paymentAccessToken: current.paymentAccessToken,
          },
          { headers: NO_STORE },
        );
      }
      return NextResponse.json(
        { error: 'Maksu on jo käynnistymässä. Yritä hetken kuluttua uudelleen.' },
        { status: 409 },
      );
    }
    // Roll the order back so an unconfigured/errored Stripe does not litter
    // the admin with abandoned orders.
    await prisma.order.delete({ where: { id: order.id } }).catch(() => {});
    await reportError('Checkout-sessionin luonti epäonnistui:', err);
    return NextResponse.json(
      { error: 'Maksua ei voitu aloittaa. Yritä uudelleen tai ota yhteyttä ylläpitoon.' },
      { status: 500 },
    );
  }
}
