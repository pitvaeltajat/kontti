import { prisma } from '@/lib/prisma';
import { formatCents } from '@/lib/money';
import { orderLineTotalCents } from '@/lib/checkout';
import { formatEventDates } from '@/lib/catalog';
import { getStripe } from '@/lib/stripe';
import { renderInvoicePdf } from '@/lib/invoicePdf';
import { resolveInvoiceTerm } from '@/lib/invoiceTerm';
import { formatRfReference, referenceForInvoice } from '@/lib/rfReference';
import { formatAnswer, type AnswerValue } from '@/lib/questions';
import { renderEmail, renderButton, escapeHtml, publicUrl, type EmailContent } from './layout';
import { sendEmail } from './ses-client';

type Answer = { prompt?: string; answer?: AnswerValue };

export type OrderEmailData = {
  id: string;
  name: string | null;
  email: string | null;
  totalCents: number;
  notificationEmails?: string[];
  lines: {
    name: string;
    quantity: number;
    priceCents: number;
    imageUrl?: string | null;
    eventDates?: string;
    answers: Answer[];
    participants?: {
      name: string;
      answers: Answer[];
      priceCents: number;
      cancelledAt?: Date | null;
    }[];
  }[];
};

/** "#A1B2C3D4" is the same short id the admin order list shows. */
function orderNumber(id: string): string {
  return `#${id.slice(-8).toUpperCase()}`;
}

function emailImageUrl(imageUrl: string | null): string | null {
  if (!imageUrl) return null;
  if (/^https?:\/\//i.test(imageUrl)) return imageUrl;
  return `${publicUrl()}${imageUrl.startsWith('/') ? imageUrl : `/${imageUrl}`}`;
}

function renderAnswers(answers: Answer[]): string {
  const parts: string[] = [];
  for (const a of answers) {
    if (a.answer === undefined) continue;
    const value = formatAnswer(a.answer);
    if (!value) continue;
    const prompt = a.prompt ? `${escapeHtml(a.prompt)}: ` : '';
    parts.push(`${prompt}${escapeHtml(value)}`);
  }
  return parts.length ? `<div class="answers">${parts.join('<br>')}</div>` : '';
}

function renderLinesTable(data: OrderEmailData): string {
  const rows = data.lines
    .map((line) => {
      const participantDetails = (line.participants ?? [])
        .map(
          (participant) =>
            `<div class="answers">Osallistuja: ${escapeHtml(participant.name)} — ${formatCents(participant.priceCents)}${renderAnswers(participant.answers)}</div>`,
        )
        .join('');
      return `
      <tr>
        <td>${line.imageUrl ? `<img src="${escapeHtml(line.imageUrl)}" alt="" width="56" height="56" style="width:56px;height:56px;object-fit:cover;border-radius:6px;vertical-align:middle;margin-right:10px">` : ''}<strong>${escapeHtml(line.name)} × ${line.quantity}</strong>${line.eventDates ? `<br><span style="color:#5A5874">${escapeHtml(line.eventDates)}</span>` : ''}${participantDetails || renderAnswers(line.answers)}</td>
        <td class="num">${formatCents(orderLineTotalCents(line))}</td>
      </tr>`;
    })
    .join('');
  return `
    <table class="lines">
      <thead><tr><th>Tuote</th><th class="num">Yhteensä</th></tr></thead>
      <tbody>
        ${rows}
        <tr class="total-row"><td>Yhteensä</td><td class="num">${formatCents(data.totalCents)}</td></tr>
      </tbody>
    </table>`;
}

/** Receipt the buyer gets once a payment is confirmed. */
export function renderOrderReceiptEmail(data: OrderEmailData): EmailContent {
  const greeting = data.name ? `Hei ${escapeHtml(data.name)}!` : 'Hei!';
  const freeEvent = data.totalCents === 0;
  const html = renderEmail(`
    <h1>${freeEvent ? 'Ilmoittautuminen vastaanotettu' : 'Kiitos tilauksestasi'}</h1>
    <p>${greeting}</p>
    <p>${freeEvent ? `Maksuton tapahtumailmoittautumisesi on vastaanotettu. Ilmoittautumisnumero on <strong>${orderNumber(data.id)}</strong>.` : `Maksusi on vastaanotettu. Tässä on kuitti tilauksestasi <strong>${orderNumber(data.id)}</strong>.`}</p>
    ${renderLinesTable(data)}
    <div class="info-box">
      ${freeEvent ? 'Tapahtumailmoittautuminen on nyt vahvistettu. Saat tapahtuman tarkemmat ohjeet erikseen.' : 'Tuotteet noudetaan kokouksessa ryhmänjohtajalta tai erikseen sovittuna aikana kololta. Emme postita tuotteita. Tapahtumatuotteen ostaminen toimii samalla ilmoittautumisena.'}
    </div>
    ${renderButton(publicUrl(), 'Takaisin Konttiin')}
  `);
  return {
    subject: freeEvent
      ? `Ilmoittautuminen vastaanotettu ${orderNumber(data.id)}`
      : `Kuitti tilauksestasi ${orderNumber(data.id)}`,
    html,
  };
}

/** Heads-up to the troop when a new order is paid. */
export function renderNewOrderAdminEmail(data: OrderEmailData): EmailContent {
  const buyer = [data.name, data.email].filter(Boolean).join(' · ') || 'Yhteystietoja ei annettu';
  const html = renderEmail(`
    <h1>Uusi tilaus ${orderNumber(data.id)}</h1>
    <p>${escapeHtml(buyer)}</p>
    ${renderLinesTable(data)}
    ${renderButton(`${publicUrl()}/admin/orders`, 'Avaa hallinta')}
  `);
  return { subject: `Uusi tilaus ${orderNumber(data.id)}`, html };
}

/** Cancellation notice the buyer gets when an order or registration is cancelled. */
export function renderOrderCancellationEmail(data: OrderEmailData): EmailContent {
  const greeting = data.name ? `Hei ${escapeHtml(data.name)}!` : 'Hei!';
  const isEvent = data.lines.some(
    (line) => line.eventDates !== undefined || (line.participants?.length ?? 0) > 0,
  );
  const html = renderEmail(`
    <h1>${isEvent ? 'Ilmoittautumisesi on peruttu' : 'Tilauksesi on peruttu'}</h1>
    <p>${greeting}</p>
    <p>${isEvent ? `Ilmoittautumisesi <strong>${orderNumber(data.id)}</strong> on peruttu.` : `Tilauksesi <strong>${orderNumber(data.id)}</strong> on peruttu.`}</p>
    ${renderLinesTable(data)}
    <div class="info-box">
      Maksun palautuksesta voit sopia ylläpidon kanssa.
    </div>
    ${renderButton(publicUrl(), 'Takaisin Konttiin')}
  `);
  return {
    subject: isEvent ? 'Ilmoittautumisesi on peruttu' : 'Tilauksesi on peruttu',
    html,
  };
}

async function loadOrderEmailData(orderId: string): Promise<OrderEmailData | null> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      name: true,
      email: true,
      totalCents: true,
      lines: {
        select: {
          name: true,
          quantity: true,
          priceCents: true,
          item: { select: { imageUrl: true, isEvent: true, startsAt: true, endsAt: true } },
          answers: true,
          participants: {
            select: { name: true, answers: true, priceCents: true, cancelledAt: true },
            orderBy: { createdAt: 'asc' },
          },
        },
      },
    },
  });
  if (!order) return null;
  return {
    ...order,
    lines: order.lines.map((line) => ({
      name: line.name,
      quantity: line.quantity,
      priceCents: line.priceCents,
      imageUrl: emailImageUrl(line.item.imageUrl),
      eventDates: line.item.isEvent
        ? formatEventDates(line.item.startsAt, line.item.endsAt)
        : undefined,
      answers: Array.isArray(line.answers) ? (line.answers as Answer[]) : [],
      participants: line.participants.map((participant) => ({
        name: participant.name,
        answers: Array.isArray(participant.answers) ? (participant.answers as Answer[]) : [],
        priceCents: participant.priceCents,
        cancelledAt: participant.cancelledAt,
      })),
    })),
    notificationEmails: [],
  };
}

/** Send the buyer their receipt. No-op if the order has no email. */
export async function sendOrderReceiptEmail(orderId: string): Promise<void> {
  const data = await loadOrderEmailData(orderId);
  if (!data?.email) return;
  const { subject, html } = renderOrderReceiptEmail(data);
  await sendEmail(data.email, subject, html);
}

/** Send the buyer a cancellation notice. No-op if the order has no email. */
export async function sendOrderCancellationEmail(orderId: string): Promise<void> {
  const data = await loadOrderEmailData(orderId);
  if (!data?.email) return;
  const { subject, html } = renderOrderCancellationEmail(data);
  await sendEmail(data.email, subject, html);
}

/** Tell a child/parent link recipient that an event registration was cancelled. */
export async function sendEventCancellationEmail(
  orderId: string,
  participantName?: string,
): Promise<void> {
  const data = await loadOrderEmailData(orderId);
  if (!data?.email) return;
  const html = renderEmail(`
    <h1>Ilmoittautuminen peruttu</h1>
    <p>${
      participantName
        ? `Osallistujan ${escapeHtml(participantName)} ilmoittautuminen ${orderNumber(data.id)} on peruttu.`
        : `Ilmoittautuminen ${orderNumber(data.id)} on peruttu.`
    }</p>
    <p>Jos ilmoittautuminen oli maksettu, maksun palautuksesta voi sopia ylläpidon kanssa.</p>
    ${data.lines.length > 0 ? renderLinesTable(data) : ''}
    ${renderButton(publicUrl(), 'Avaa PitVa-kontti')}
  `);
  await sendEmail(data.email, `Ilmoittautuminen peruttu ${orderNumber(data.id)}`, html);
}

/** Notify the troop of a new order, if ORDER_NOTIFICATION_EMAILS is set. */
export async function sendNewOrderAdminEmail(orderId: string): Promise<void> {
  const globalRecipients = (process.env.ORDER_NOTIFICATION_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean);
  const data = await loadOrderEmailData(orderId);
  if (!data) return;
  const eventRecipients = await prisma.item.findMany({
    where: { isEvent: true, orderLines: { some: { orderId } } },
    select: { notificationEmails: true },
  });
  const recipients = [
    ...new Set([
      ...globalRecipients,
      ...eventRecipients.flatMap((item) => item.notificationEmails),
    ]),
  ];
  if (recipients.length === 0) return;
  const { subject, html } = renderNewOrderAdminEmail(data);
  await sendEmail(recipients, subject, html);
}

/** Send a child-created event payment link to the parent after signup. */
export async function sendEventPaymentLinkEmail(orderId: string, recipient: string): Promise<void> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      totalCents: true,
      paymentToken: true,
      lines: {
        select: {
          name: true,
          item: { select: { startsAt: true, endsAt: true } },
          participants: { select: { name: true }, orderBy: { createdAt: 'asc' } },
        },
      },
    },
  });
  if (!order?.paymentToken) return;
  const eventName = order.lines.map((line) => line.name).join(', ');
  const dates = formatEventDates(order.lines[0]?.item.startsAt, order.lines[0]?.item.endsAt);
  const participants = order.lines.flatMap((line) => line.participants.map((p) => p.name));
  const link = `${publicUrl()}/event-payment/${encodeURIComponent(order.paymentToken)}`;
  const html = renderEmail(`
    <h1>Tapahtumamaksu</h1>
    <p>Sinulle on lähetetty maksuohje tapahtumailmoittautumiseen.</p>
    <div class="info-box">
      <strong>${escapeHtml(eventName)}</strong>${dates ? `<br>${escapeHtml(dates)}` : ''}<br>
      ${participants.length ? `Osallistuja: ${escapeHtml(participants.join(', '))}<br>` : ''}
      Hinta: <strong>${formatCents(order.totalCents)}</strong>
    </div>
    <p>Ilmoittautuminen vahvistuu, kun maksu on suoritettu.</p>
    ${renderButton(link, 'Avaa maksuohjeet')}
  `);
  await sendEmail(recipient, `Maksuohje: ${eventName}`, html);
}

function formatInvoiceDate(date: Date): string {
  return new Intl.DateTimeFormat('fi-FI', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

/**
 * Email a PDF invoice for an event registration, repeating the virtual-account
 * details inline in the body. No-op without a buyer email and a Stripe customer
 * (the funding instructions need one).
 */
export async function sendEventInvoiceEmail(orderId: string): Promise<void> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      email: true,
      name: true,
      totalCents: true,
      stripeCustomerId: true,
      invoiceNumber: true,
      invoiceDueAt: true,
      lines: {
        select: {
          name: true,
          quantity: true,
          priceCents: true,
          participants: {
            select: { name: true, priceCents: true, cancelledAt: true },
            orderBy: { createdAt: 'asc' },
          },
        },
      },
    },
  });
  if (!order?.email || !order.stripeCustomerId) return;

  const settings = await prisma.invoiceSettings.findUnique({ where: { id: 'singleton' } });

  const funding = await getStripe().customers.createFundingInstructions(order.stripeCustomerId, {
    funding_type: 'bank_transfer',
    bank_transfer: { type: 'eu_bank_transfer', eu_bank_transfer: { country: 'NL' } },
    currency: 'eur',
  });
  const iban = funding.bank_transfer.financial_addresses.find((address) => address.iban)?.iban;

  const now = new Date();
  const term = resolveInvoiceTerm(
    { invoiceTermDays: null, invoiceDueDate: null },
    settings ? { termDays: settings.termDays } : null,
    now,
  );
  const dueDate =
    order.invoiceDueAt ??
    new Date(now.getTime() + (term.daysUntilDue ?? 14) * 24 * 60 * 60 * 1000);

  const invoiceNumber = order.invoiceNumber ?? orderNumber(order.id);
  const referenceBase = order.invoiceNumber?.trim() || order.id;
  const seller = {
    legalName: settings?.legalName ?? '',
    businessId: settings?.businessId ?? '',
    vatStatus: settings?.vatStatus ?? '',
    address: settings?.address ?? '',
    postal: settings?.postal ?? '',
    email: settings?.email ?? '',
    phone: settings?.phone ?? '',
    website: settings?.website ?? '',
    vatNote: settings?.vatNote ?? '',
    footer: settings?.footer ?? '',
  };
  const lines = order.lines.flatMap((line) => {
    const active = line.participants.filter((participant) => !participant.cancelledAt);
    if (active.length > 0) {
      return active.map((participant) => ({
        name: `${line.name} — ${participant.name}`,
        quantity: 1,
        unitCents: participant.priceCents,
        totalCents: participant.priceCents,
      }));
    }
    if (line.participants.length > 0) return [];
    return [
      {
        name: line.name,
        quantity: line.quantity,
        unitCents: line.priceCents,
        totalCents: line.priceCents * line.quantity,
      },
    ];
  });
  const payment = {
    accountHolder: iban?.account_holder_name ?? seller.legalName,
    iban: iban?.iban ?? '',
    bic: iban?.bic ?? '',
    reference: formatRfReference(referenceForInvoice(referenceBase)),
    amountCents: order.totalCents,
    dueDate,
  };

  const pdf = await renderInvoicePdf({
    seller,
    invoiceNumber,
    issuedAt: now,
    dueDate,
    billTo: { name: order.name, email: order.email },
    lines,
    totalCents: order.totalCents,
    payment,
  });

  const greeting = order.name ? `Hei ${escapeHtml(order.name)},` : 'Hei,';
  const html = renderEmail(`
    <h1>Lasku ${escapeHtml(invoiceNumber)}</h1>
    <p>${greeting}</p>
    <p>kiitos ilmoittautumisesta. Lasku on liitteenä (PDF). Voit maksaa sen tilisiirtona:</p>
    ${renderLinesTable({
      id: order.id,
      name: order.name,
      email: order.email,
      totalCents: order.totalCents,
      lines: order.lines.map((line) => ({
        name: line.name,
        quantity: line.quantity,
        priceCents: line.priceCents,
        answers: [],
        participants: line.participants.map((participant) => ({
          name: participant.name,
          answers: [],
          priceCents: participant.priceCents,
          cancelledAt: participant.cancelledAt,
        })),
      })),
    })}
    <div class="info-box">
      <strong>Maksutiedot</strong><br>
      Saaja: ${escapeHtml(payment.accountHolder)}<br>
      IBAN: ${escapeHtml(payment.iban)}<br>
      BIC: ${escapeHtml(payment.bic)}<br>
      RF-viite: ${escapeHtml(payment.reference)}<br>
      Eräpäivä: ${formatInvoiceDate(dueDate)}<br>
      Summa: ${formatCents(order.totalCents)}
    </div>
    ${renderButton(publicUrl(), 'Takaisin Konttiin')}
  `);

  await sendEmail(order.email, `Lasku ${invoiceNumber}`, html, [
    {
      filename: `lasku-${invoiceNumber}.pdf`,
      content: Buffer.from(pdf),
      contentType: 'application/pdf',
    },
  ]);
}
