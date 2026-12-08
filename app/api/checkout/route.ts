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
import { discountApplies, normalizeCode } from '@/lib/discount';
import { priceEventLine } from '@/lib/question-pricing';
import {
  sendNewOrderAdminEmail,
  sendOrderReceiptEmail,
  sendEventInvoiceEmail,
  trySendEmail,
} from '@/lib/emails';
import { getInvoiceSettings } from '@/lib/invoiceSettings';
import { nextInvoiceNumber, resolveInvoiceTerm } from '@/lib/invoiceTerm';
import { recordAudit } from '@/lib/audit-record';
import { shortOrderId } from '@/lib/audit';
import { formatCents } from '@/lib/money';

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
    let existing = await prisma.order.findUnique({
      where: { checkoutKey },
      include: { lines: { select: { item: { select: { isEvent: true } } } } },
    });
    if (existing) {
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
            return NextResponse.json({
              paymentMethod: 'elements',
              clientSecret: session.client_secret,
              checkoutSessionId: session.id,
            });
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
        existing = null;
      }

      if (!existing) {
        // The cancelled order has released the idempotency key. Continue by
        // creating a fresh order for the newly selected payment method.
      } else if (existing.stripeSessionId) {
        const session = await getStripe().checkout.sessions.retrieve(existing.stripeSessionId);
        return NextResponse.json({
          paymentMethod: 'elements',
          orderId: existing.id,
          clientSecret: session.client_secret,
          checkoutSessionId: session.id,
        });
      } else if (existing.status === 'PAID' && existing.totalCents === 0) {
        return NextResponse.json({ paymentMethod: 'free', orderId: existing.id });
      } else if (existing.invoiceUrl) {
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

  // Item questions: validate the cart-supplied answers and snapshot them.
  const itemIds = result.lines.map((line) => line.itemId);
  const questionRows = await prisma.itemQuestion.findMany({
    where: { itemId: { in: itemIds } },
    orderBy: { sortOrder: 'asc' },
  });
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
  const answerResult = validateAndBuildAnswers(questionsByItem, answers, quantityByItem);
  if (!answerResult.ok) {
    return NextResponse.json({ error: answerResult.error }, { status: 400 });
  }

  // Event lines are priced per participant from the database: the base price
  // plus each participant's question deltas, then the discount on the full
  // participant line. The browser's prices are never trusted.
  const itemById = new Map(items.map((item) => [item.id, item]));
  const eventLinePricing = result.lines.map((line) => {
    if (!line.isEvent) return null;
    const item = itemById.get(line.itemId);
    const percentOff =
      discount && item && discountApplies(discount, item) ? discount.percentOff : 0;
    return priceEventLine({
      basePriceCents: line.priceCents,
      questions: questionsByItem[line.itemId] ?? [],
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

  const order = await prisma.order.create({
    data: {
      status: 'RECEIVED',
      email,
      name,
      totalCents,
      checkoutKey: checkoutKey ?? undefined,
      invoiceAccessToken: invoiceRequested ? randomUUID() : undefined,
      paymentToken: deferredEventPayment ? randomUUID() : undefined,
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
      console.error('Audit order.created epäonnistui:', err);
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
      console.error('Audit order.paid epäonnistui:', err);
    }
  };

  let createdCustomerId: string | null = null;
  let createdInvoiceId: string | null = null;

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
    const stripe = getStripe();
    if (invoiceRequested) {
      const customer = await stripe.customers.create(
        {
          email: email ?? undefined,
          name: name ?? undefined,
          metadata: { orderId: order.id },
        },
        { idempotencyKey: `${checkoutKey ?? order.id}:customer` },
      );
      createdCustomerId = customer.id;
      for (const [index, line] of result.lines.entries()) {
        const priced = eventLinePricing[index];
        if (priced) {
          for (const [participantIndex, participant] of priced.participants.entries()) {
            // Stripe rejects a zero amount; the participant row still stores it.
            if (participant.priceCents <= 0) continue;
            await stripe.invoiceItems.create(
              {
                customer: customer.id,
                amount: participant.priceCents,
                currency: 'eur',
                description: `${line.name} — ${participant.name}`,
                metadata: {
                  orderId: order.id,
                  itemId: line.itemId,
                  ...(line.variantId ? { variantId: line.variantId } : {}),
                },
              },
              {
                idempotencyKey: `${checkoutKey ?? order.id}:item:${index}:${participantIndex}`,
              },
            );
          }
          continue;
        }
        const amount = line.priceCents * line.quantity;
        if (amount <= 0) continue;
        await stripe.invoiceItems.create(
          {
            customer: customer.id,
            amount,
            currency: 'eur',
            description: `${line.name} × ${line.quantity}`,
            metadata: {
              orderId: order.id,
              itemId: line.itemId,
              ...(line.variantId ? { variantId: line.variantId } : {}),
            },
          },
          { idempotencyKey: `${checkoutKey ?? order.id}:item:${index}` },
        );
      }
      // The payment term comes from the event item; when several event lines
      // disagree, the first one wins.
      const settings = await getInvoiceSettings();
      const termItem = result.lines
        .map((line) => items.find((item) => item.id === line.itemId))
        .find((item) => item?.isEvent);
      const term = resolveInvoiceTerm(
        {
          invoiceTermDays: termItem?.invoiceTermDays ?? null,
          invoiceDueDate: termItem?.invoiceDueDate ?? null,
        },
        settings ? { termDays: settings.termDays } : null,
      );

      const invoice = await stripe.invoices.create(
        {
          customer: customer.id,
          collection_method: 'send_invoice',
          auto_advance: false,
          pending_invoice_items_behavior: 'include',
          ...(term.dueDate
            ? { due_date: Math.floor(term.dueDate.getTime() / 1000) }
            : { days_until_due: term.daysUntilDue }),
          payment_settings: {
            payment_method_options: {
              customer_balance: {
                funding_type: 'bank_transfer',
                bank_transfer: {
                  type: 'eu_bank_transfer',
                  eu_bank_transfer: { country: 'NL' },
                },
              },
            },
          },
          description: `Pitkäjärven Vaeltajat -tapahtumailmoittautuminen ${order.id.slice(-8).toUpperCase()}`,
          footer: 'Ilmoittautuminen vahvistuu, kun lasku on maksettu.',
          metadata: { orderId: order.id },
        },
        { idempotencyKey: `${checkoutKey ?? order.id}:invoice` },
      );
      createdInvoiceId = invoice.id;
      const finalized = await stripe.invoices.finalizeInvoice(invoice.id);

      // Stripe creates a per-invoice virtual account; the app renders and emails
      // the PDF itself instead of letting Stripe send the invoice.
      const funding = await stripe.customers.createFundingInstructions(customer.id, {
        funding_type: 'bank_transfer',
        bank_transfer: { type: 'eu_bank_transfer', eu_bank_transfer: { country: 'NL' } },
        currency: 'eur',
      });
      const iban = funding.bank_transfer.financial_addresses.find((address) => address.iban)?.iban;
      if (!iban) throw new Error('Stripe ei palauttanut laskun virtuaalitilin tietoja.');

      const invoiceNumber = await nextInvoiceNumber(settings?.refPrefix || 'PITVA');
      await prisma.order.update({
        where: { id: order.id },
        data: {
          stripeCustomerId: customer.id,
          stripeInvoiceId: finalized.id,
          invoiceUrl: finalized.hosted_invoice_url,
          invoicePdfUrl: finalized.invoice_pdf,
          invoiceDueAt: finalized.due_date ? new Date(finalized.due_date * 1000) : null,
          invoiceAccessTokenExpiresAt: finalized.due_date
            ? new Date(finalized.due_date * 1000)
            : null,
          invoiceNumber,
        },
      });
      await auditOrderCreated();
      await trySendEmail('event invoice', () => sendEventInvoiceEmail(order.id));
      return NextResponse.json({
        paymentMethod: 'invoice',
        orderId: order.id,
        invoiceAccessToken: order.invoiceAccessToken,
      });
    }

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
    return NextResponse.json({
      paymentMethod: 'elements',
      orderId: order.id,
      clientSecret: session.client_secret,
      checkoutSessionId: session.id,
    });
  } catch (err) {
    // Roll the order back so an unconfigured/errored Stripe does not litter
    // the admin with abandoned orders. Clean up the Stripe objects first, each
    // best-effort so a cleanup failure never masks the original error.
    if (createdInvoiceId) {
      try {
        await getStripe().invoices.voidInvoice(createdInvoiceId);
      } catch {
        try {
          await getStripe().invoices.del(createdInvoiceId);
        } catch {}
      }
    }
    if (createdCustomerId) {
      try {
        await getStripe().customers.del(createdCustomerId);
      } catch {}
    }
    await prisma.order.delete({ where: { id: order.id } }).catch(() => {});
    console.error('Checkout-sessionin luonti epäonnistui:', err);
    return NextResponse.json(
      { error: 'Maksua ei voitu aloittaa. Yritä uudelleen tai ota yhteyttä ylläpitoon.' },
      { status: 500 },
    );
  }
}
