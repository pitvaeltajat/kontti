import { prisma } from '@/lib/prisma';
import { formatCents } from '@/lib/money';
import { formatIban } from '@/lib/iban';
import { orderLineTotalCents } from '@/lib/checkout';
import { formatEventDates } from '@/lib/catalog';
import { isInvoicePaymentConfigured } from '@/lib/invoiceSettings';
import { formatAnswer, type AnswerValue } from '@/lib/questions';
import { renderEmail, renderButton, escapeHtml, publicUrl, type EmailContent } from './layout';
import { sendEmail } from './ses-client';
import { formatDate } from '@/lib/dates';
import { buildOrderInvoice } from '@/lib/invoiceDocuments';

type Answer = { prompt?: string; answer?: AnswerValue };

export type OrderEmailData = {
  id: string;
  name: string | null;
  email: string | null;
  totalCents: number;
  /// Customer order-page capability. Only rendered into the buyer's receipt,
  /// never into an admin email.
  orderAccessToken?: string | null;
  notificationEmails?: string[];
  lines: {
    name: string;
    quantity: number;
    priceCents: number;
    imageUrl?: string | null;
    isEvent?: boolean;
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
  // The order page is only meaningful for an order with an event line, and only
  // when the capability was minted. Built from server data, never a request host.
  const orderUrl =
    data.lines.some((line) => line.isEvent) && data.orderAccessToken
      ? `${publicUrl()}/event-payment/${encodeURIComponent(data.orderAccessToken)}`
      : null;
  const html = renderEmail(`
    <h1>${freeEvent ? 'Ilmoittautuminen vastaanotettu' : 'Kiitos tilauksestasi'}</h1>
    <p>${greeting}</p>
    <p>${freeEvent ? `Maksuton tapahtumailmoittautumisesi on vastaanotettu. Ilmoittautumisnumero on <strong>${orderNumber(data.id)}</strong>.` : `Maksusi on vastaanotettu. Tässä on kuitti tilauksestasi <strong>${orderNumber(data.id)}</strong>.`}</p>
    ${renderLinesTable(data)}
    <div class="info-box">
      ${freeEvent ? 'Tapahtumailmoittautuminen on nyt vahvistettu. Saat tapahtuman tarkemmat ohjeet erikseen.' : 'Tuotteet noudetaan kokouksessa ryhmänjohtajalta tai erikseen sovittuna aikana kololta. Emme postita tuotteita. Tapahtumatuotteen ostaminen toimii samalla ilmoittautumisena.'}
    </div>
    ${orderUrl ? `<p>Näet ilmoittautumisen tiedot ja voit pyytää peruutusta täältä:</p>${renderButton(orderUrl, 'Avaa ilmoittautuminen')}` : ''}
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
      orderAccessToken: true,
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
      isEvent: line.item.isEvent,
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

export type EventCancellationLinkEmailData = {
  orderId: string;
  eventName: string;
  dates?: string;
  participants?: string[];
  cancellationUrl: string;
  mode: 'stripe' | 'invoice';
};

/**
 * Reusable cancellation-link email. Unlike the one-time payment link, the same
 * link can be used to cancel several participants over time. The refund wording
 * depends on how the registration was paid.
 */
export function renderEventCancellationLinkEmail(
  data: EventCancellationLinkEmailData,
): EmailContent {
  const refundNote =
    data.mode === 'stripe'
      ? 'Kun peruutus on käsitelty, maksu palautetaan alkuperäiselle maksutavalle.'
      : 'Kun peruutus on käsitelty, ylläpito hyvittää laskun.';
  const html = renderEmail(`
    <h1>Peru ilmoittautuminen</h1>
    <p>Voit perua ilmoittautumisen tästä linkistä. Linkkiä voi käyttää useamman osallistujan perumiseen.</p>
    <div class="info-box">
      <strong>${escapeHtml(data.eventName)}</strong>${data.dates ? `<br>${escapeHtml(data.dates)}` : ''}
      ${data.participants?.length ? `<br>Osallistujat: ${escapeHtml(data.participants.join(', '))}` : ''}
    </div>
    <p>${refundNote}</p>
    ${renderButton(data.cancellationUrl, 'Avaa peruutuslinkki')}
  `);
  return { subject: `Peru ilmoittautuminen ${orderNumber(data.orderId)}`, html };
}

/** Send the reusable cancellation link to the buyer. No-op without an email. */
export async function sendEventCancellationLinkEmail(
  orderId: string,
  cancellationUrl: string,
  mode: 'stripe' | 'invoice',
): Promise<void> {
  const data = await loadOrderEmailData(orderId);
  if (!data?.email) return;
  const eventLines = data.lines.filter((line) => line.isEvent);
  const eventName = eventLines.map((line) => line.name).join(', ') || 'Tapahtuma';
  const dates = eventLines[0]?.eventDates;
  const participants = eventLines.flatMap((line) =>
    (line.participants ?? [])
      .filter((participant) => !participant.cancelledAt)
      .map((participant) => participant.name),
  );
  const { subject, html } = renderEventCancellationLinkEmail({
    orderId: data.id,
    eventName,
    dates,
    participants,
    cancellationUrl,
    mode,
  });
  await sendEmail(data.email, subject, html);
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

/**
 * Tell the troop that a self-service cancellation needs an invoice credit. Sent
 * to the same recipients as the new-order notice.
 */
export async function sendInvoiceCreditRequestAdminEmail(
  orderId: string,
  participantNames: string[],
): Promise<void> {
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
  const names = participantNames.length ? participantNames.join(', ') : '—';
  const html = renderEmail(`
    <h1>Hyvitettävä lasku ${orderNumber(data.id)}</h1>
    <p>Asiakas perui ilmoittautumisen itse. Hyvitä lasku <strong>${orderNumber(data.id)}</strong>.</p>
    <div class="info-box">Osallistujat: ${escapeHtml(names)}</div>
    ${renderButton(`${publicUrl()}/admin/orders`, 'Avaa hallinta')}
  `);
  await sendEmail(recipients, `Hyvitettävä lasku ${orderNumber(data.id)}`, html);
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

const formatInvoiceDate = formatDate;

/**
 * Email a PDF invoice for an event registration, repeating the self-issued
 * invoice (troop's own IBAN + domestic reference) details inline in the body. No-op
 * without a buyer email or configured invoice payment settings.
 */
export async function sendEventInvoiceEmail(
  orderId: string,
  options: { intro?: string; replyToSeller?: boolean } = {},
): Promise<void> {
  const built = await buildOrderInvoice({ id: orderId });
  const to = built?.order.email;
  if (!built || !to || !isInvoicePaymentConfigured(built.settings)) return;
  const { order, invoiceNumber, payment, dueDate, pdf } = built;

  const greeting = order.name ? `Hei ${escapeHtml(order.name)},` : 'Hei,';
  const html = renderEmail(`
    <h1>Lasku ${escapeHtml(invoiceNumber)}</h1>
    <p>${greeting}</p>
    <p>${escapeHtml(options.intro ?? 'kiitos ilmoittautumisesta.')} Lasku on liitteenä (PDF). Voit maksaa sen tilisiirtona:</p>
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
      IBAN: ${escapeHtml(formatIban(payment.iban))}<br>
      BIC: ${escapeHtml(payment.bic)}<br>
      ${payment.reference ? `Viitenumero: ${escapeHtml(payment.reference)}<br>` : ''}
      Eräpäivä: ${formatInvoiceDate(dueDate)}<br>
      Summa: ${formatCents(order.totalCents)}
      ${payment.lateInterest ? `<br>Viivästyskorko: ${escapeHtml(payment.lateInterest)}` : ''}
    </div>
    ${renderButton(publicUrl(), 'Takaisin Konttiin')}
  `);

  await sendEmail(
    to,
    `Lasku ${invoiceNumber}`,
    html,
    [
      {
        filename: `lasku-${invoiceNumber}.pdf`,
        content: Buffer.from(pdf),
        contentType: 'application/pdf',
      },
    ],
    options.replyToSeller ? { replyTo: built.settings?.email || undefined } : {},
  );
}
