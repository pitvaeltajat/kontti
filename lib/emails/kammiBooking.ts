import { prisma } from '@/lib/prisma';
import { formatCents } from '@/lib/money';
import { formatIban } from '@/lib/iban';
import { toISODate, kammiTierLabel } from '@/lib/kammi';
import { renderInvoicePdf } from '@/lib/invoicePdf';
import { resolveInvoiceTerm } from '@/lib/invoiceTerm';
import { formatReference, referenceForInvoice } from '@/lib/reference';
import {
  getInvoiceSettings,
  isInvoicePaymentConfigured,
  isInvoiceSettingsConfigured,
} from '@/lib/invoiceSettings';
import { renderEmail, renderButton, escapeHtml, publicUrl, type EmailContent } from './layout';
import { sendEmail, defaultReplyTo } from './ses-client';

/** Where the post-stay feedback form lives (kept from the old automation). */
const FEEDBACK_URL = () => process.env.KAMMI_FEEDBACK_URL || 'https://bit.ly/kamminpalautelomake';
/** The cabin host who fields booking questions and signs the feedback mail. */
const HOST_EMAIL = defaultReplyTo;

/** Recipients of host notices: the addresses picked in Kammi settings, else HOST_EMAIL. */
export async function kammiHostRecipients(): Promise<string[]> {
  const settings = await prisma.kammiSettings.findUnique({
    where: { id: 'singleton' },
    select: { hostNotifyEmails: true },
  });
  return settings?.hostNotifyEmails.length ? settings.hostNotifyEmails : [HOST_EMAIL()];
}

/** Subject for a host notice; the same booking can notify twice (invoice sent, then paid). */
export function kammiHostNoticeSubject(
  booking: { status: string; invoiceNumber: string | null },
  dates: string,
): string {
  if (booking.status === 'AWAITING_CONFIRMATION')
    return `Uusi Kammi-varaus ${dates} – odottaa vahvistusta`;
  if (booking.invoiceNumber)
    return booking.status === 'CONFIRMED'
      ? `Kammi-varaus ${dates} – lasku maksettu`
      : `Uusi Kammi-varaus ${dates} – lasku lähetetty, odottaa maksua`;
  return `Uusi Kammi-varaus ${dates}`;
}

const HOST_CONTACT = `Paavali Keppo<br>Kämppäisäntä<br>Pitkäjärven Vaeltajat ry<br>044 9747446<br>paavali.keppo@pitkajarvenvaeltajat.fi`;
const HOST_SIGNATURE = `Terveisin,<br>${HOST_CONTACT}`;

export type KammiEmailData = {
  name: string | null;
  startISO: string;
  endISO: string;
  nights: number;
  totalCents: number;
  keycode: string;
  instructions: string;
};

/** 'YYYY-MM-DD' → 'D.M.YYYY' (Finnish date). */
function fi(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${Number(d)}.${Number(m)}.${y}`;
}

export function renderKammiConfirmationEmail(
  data: KammiEmailData,
  opts: { receiptAttached?: boolean } = {},
): EmailContent {
  const greeting = data.name ? `Hei ${escapeHtml(data.name)}!` : 'Hei!';
  const keycodeBlock = data.keycode
    ? `<div class="info-box"><strong>Avainkaapin koodi:</strong> ${escapeHtml(data.keycode)}</div>`
    : '';
  const instructionsBlock = data.instructions
    ? `<h2>Ohjeet</h2><p style="white-space:pre-line">${escapeHtml(data.instructions)}</p>`
    : '';
  // A free (zero-cent) booking had no payment, so don't claim one was received.
  const confirmationLine =
    data.totalCents > 0
      ? 'Varauksesi on vahvistettu ja maksu on vastaanotettu. Kammi on varattu sinulle:'
      : 'Varauksesi on vahvistettu. Kammi on varattu sinulle:';
  const html = renderEmail(`
    <h1>Kammi-varaus vahvistettu</h1>
    <p>${greeting}</p>
    <p>${confirmationLine}</p>
    <div class="info-box">
      <strong>${fi(data.startISO)} – ${fi(data.endISO)}</strong> (${data.nights} yötä)<br>
      Hinta: ${formatCents(data.totalCents)}
    </div>
    ${keycodeBlock}
    ${instructionsBlock}
    <p>Muistathan loppusiivouksen. Jos siivous jää tekemättä, siitä veloitetaan erikseen.</p>
    ${opts.receiptAttached ? '<p>Kuitti maksusta on liitteenä (PDF).</p>' : ''}
  `);
  return { subject: `Kammi-varaus vahvistettu ${fi(data.startISO)}–${fi(data.endISO)}`, html };
}

/**
 * Send the confirmation (keycode + instructions) to the booker. A paid booking
 * gets a PDF receipt attached; without configured seller details the mail goes
 * out without it rather than not at all.
 */
export async function sendKammiConfirmationEmail(bookingId: string): Promise<void> {
  const [booking, settings, invoiceSettings] = await Promise.all([
    prisma.kammiBooking.findUnique({ where: { id: bookingId } }),
    prisma.kammiSettings.findUnique({ where: { id: 'singleton' } }),
    getInvoiceSettings(),
  ]);
  if (!booking?.email) return;
  const startISO = toISODate(booking.startDate);
  const endISO = toISODate(booking.endDate);
  const receipt =
    booking.totalCents > 0 &&
    booking.paidAt &&
    invoiceSettings &&
    isInvoiceSettingsConfigured(invoiceSettings)
      ? await renderKammiReceiptPdf({
          seller: invoiceSettings,
          number: kammiReceiptNumber(booking.id),
          paidAt: booking.paidAt,
          method: booking.invoiceNumber ? 'Tilisiirto (lasku)' : 'Verkkomaksu',
          name: booking.name,
          email: booking.email,
          line: `Kammi ${startISO}–${endISO} (${booking.nights} yötä)`,
          totalCents: booking.totalCents,
        })
      : null;
  const { subject, html } = renderKammiConfirmationEmail(
    {
      name: booking.name,
      startISO,
      endISO,
      nights: booking.nights,
      totalCents: booking.totalCents,
      keycode: settings?.keycode ?? '',
      instructions: settings?.instructions ?? '',
    },
    { receiptAttached: receipt != null },
  );
  await sendEmail(
    booking.email,
    subject,
    html,
    receipt
      ? [
          {
            filename: `kuitti-${kammiReceiptNumber(booking.id)}.pdf`,
            content: Buffer.from(receipt),
            contentType: 'application/pdf',
          },
        ]
      : undefined,
  );
}

/** Receipt number for a Kammi booking: stable, derived from the booking id. */
export function kammiReceiptNumber(bookingId: string): string {
  return `K-${bookingId.slice(-8).toUpperCase()}`;
}

/** Render the PDF receipt for a paid Kammi booking. */
export function renderKammiReceiptPdf(r: {
  seller: Parameters<typeof renderInvoicePdf>[0]['seller'];
  number: string;
  paidAt: Date;
  method: string;
  name: string | null;
  email: string | null;
  line: string;
  totalCents: number;
}): Promise<Uint8Array> {
  return renderInvoicePdf({
    seller: r.seller,
    invoiceNumber: r.number,
    issuedAt: r.paidAt,
    dueDate: r.paidAt,
    billTo: { name: r.name, email: r.email },
    lines: [{ name: r.line, quantity: 1, unitCents: r.totalCents, totalCents: r.totalCents }],
    totalCents: r.totalCents,
    payment: null,
    receipt: { paidAt: r.paidAt, method: r.method },
  });
}

async function kammiRecipients(bookingId: string): Promise<{
  booking: KammiEmailData & {
    email: string | null;
    billingEmail: string | null;
    paid: boolean;
  };
} | null> {
  const [booking, settings] = await Promise.all([
    prisma.kammiBooking.findUnique({ where: { id: bookingId } }),
    prisma.kammiSettings.findUnique({ where: { id: 'singleton' } }),
  ]);
  if (!booking) return null;
  return {
    booking: {
      name: booking.name,
      startISO: toISODate(booking.startDate),
      endISO: toISODate(booking.endDate),
      nights: booking.nights,
      totalCents: booking.totalCents,
      keycode: settings?.keycode ?? '',
      instructions: settings?.instructions ?? '',
      email: booking.email,
      billingEmail: booking.billingEmail,
      paid: booking.totalCents > 0 && booking.paidAt != null,
    },
  };
}

/** Notify recipients when a Kammi booking is cancelled. */
export async function sendKammiCancellationEmail(bookingId: string): Promise<void> {
  const data = await kammiRecipients(bookingId);
  if (!data) return;
  const recipients = [
    ...new Set([data.booking.email, data.booking.billingEmail].filter(Boolean)),
  ] as string[];
  if (!recipients.length) return;
  const { subject, html } = renderKammiCancellationEmail(data.booking);
  await sendEmail(recipients, subject, html);
}

/** Tell the cabin host that a booking they were notified of was cancelled. */
export async function sendKammiHostCancellationEmail(bookingId: string): Promise<void> {
  const to = await kammiHostRecipients();
  const booking = await prisma.kammiBooking.findUnique({ where: { id: bookingId } });
  if (!booking) return;
  const { subject, html } = renderKammiHostCancellationEmail({
    name: booking.name,
    organization: booking.organization,
    email: booking.email,
    startISO: toISODate(booking.startDate),
    endISO: toISODate(booking.endDate),
    nights: booking.nights,
    totalCents: booking.totalCents,
    paid: booking.totalCents > 0 && booking.paidAt != null,
  });
  await sendEmail(to, subject, html, undefined, { replyTo: booking.email });
}

export function renderKammiHostCancellationEmail(b: {
  name: string | null;
  organization: string | null;
  email: string | null;
  startISO: string;
  endISO: string;
  nights: number;
  totalCents: number;
  paid: boolean;
}): EmailContent {
  const who = [b.name, b.organization, b.email]
    .filter(Boolean)
    .map((v) => escapeHtml(v!))
    .join(' · ');
  const html = renderEmail(`
    <h1>Kammin varaus peruttu</h1>
    <div class="info-box"><strong>${fi(b.startISO)} – ${fi(b.endISO)}</strong> (${b.nights} yötä) · ${formatCents(b.totalCents)}<br>${who || 'Ei varaajan tietoja'}</div>
    <p>Päivät on vapautettu ja kalenterimerkintä poistettu.</p>
    ${b.paid ? '<p><strong>Varaus oli maksettu.</strong> Tarkista, tarvitaanko maksun palautus Stripessä.</p>' : ''}
    <p><a href="${publicUrl()}/admin/kammi">Avaa Kammin varaukset</a></p>
  `);
  return { subject: `Kammin varaus peruttu ${fi(b.startISO)}–${fi(b.endISO)}`, html };
}

export function renderKammiCancellationEmail(b: KammiEmailData & { paid: boolean }): EmailContent {
  const greeting = b.name ? `Hei ${escapeHtml(b.name)}!` : 'Hei!';
  const reason = b.paid
    ? '<p>Varaus oli jo maksettu. Maksun palautuksesta sovitaan varausehtojen mukaisesti. Ota tarvittaessa yhteyttä kämppäisäntään.</p>'
    : b.totalCents > 0
      ? '<p>Varausta ei ollut maksettu, joten sinulta ei ole veloitettu mitään. Maksamaton varaus peruuntuu automaattisesti, jos maksua ei suoriteta varausajan kuluessa.</p>'
      : '';
  const html = renderEmail(`
    <h1>Kammin varaus peruttu</h1>
    <p>${greeting}</p>
    <p>Kammi-varauksesi on peruttu, ja päivät on vapautettu muille varaajille.</p>
    <div class="info-box"><strong>${fi(b.startISO)} – ${fi(b.endISO)}</strong> (${b.nights} yötä)<br>Hinta: ${formatCents(b.totalCents)}</div>
    ${reason}
    <p>Jos peruutus tuli yllätyksenä tai haluat varata uudet päivät, voit tehdä uuden varauksen osoitteessa <a href="${publicUrl()}/kammi">${publicUrl().replace(/^https?:\/\//, '')}/kammi</a> tai olla yhteydessä kämppäisäntään:</p>
    <p>${HOST_CONTACT}</p>
  `);
  return { subject: `Kammin varaus peruttu ${fi(b.startISO)}–${fi(b.endISO)}`, html };
}

/**
 * Post-stay feedback request, migrated from the old `palaute()` Apps Script.
 * Sent the day a stay ends, asking the booker to fill the feedback form.
 */
export function renderKammiFeedbackEmail(name: string | null): EmailContent {
  const greeting = name ? `Moi ${escapeHtml(name)}!` : 'Moi!';
  const html = renderEmail(`
    <h1>Kiitos vierailustasi Kammilla</h1>
    <p>${greeting}</p>
    <p>
      Kiitos vierailustasi Kammilla. Toivottavasti retki sujui hyvin! Kerro kokemuksestasi
      täyttämällä Kammin palautelomake. Vastaamiseen menee vain hetki, ja lomake toimii myös
      puhelimella.
    </p>
    ${renderButton(FEEDBACK_URL(), 'Täytä palautelomake')}
    <p>Kiitos palautteestasi jo etukäteen!</p>
    <p>${HOST_SIGNATURE}</p>
  `);
  return { subject: 'Kammin palautelomake', html };
}

export async function sendKammiFeedbackEmail(bookingId: string): Promise<void> {
  const booking = await prisma.kammiBooking.findUnique({ where: { id: bookingId } });
  if (!booking?.email) return;
  const { subject, html } = renderKammiFeedbackEmail(booking.name);
  await sendEmail(booking.email, subject, html);
}

/** Notify the cabin host of a new booking (or a paid invoice), with all the details. */
export async function sendKammiHostNotificationEmail(bookingId: string): Promise<void> {
  const to = await kammiHostRecipients();
  const booking = await prisma.kammiBooking.findUnique({ where: { id: bookingId } });
  if (!booking) return;
  const rows: [string, string | null][] = [
    ['Varaaja', booking.name],
    ['Yhteisö tai seura', booking.organization],
    ['Sähköposti', booking.email],
    ['Puhelin', booking.phone],
    ['Laskutus', booking.billingEmail],
    ['Hinnan peruste', kammiTierLabel(booking.tier)],
    ['Tapahtuman tiedot', booking.eventInfo],
    ['Kysymykset', booking.hostQuestions],
  ];
  const rowsHtml = rows
    .filter(([, v]) => v)
    .map(
      ([k, v]) =>
        `<tr><td style="padding:4px 10px 4px 0;color:#5A5874">${k}</td><td style="padding:4px 0;color:#221E5D">${escapeHtml(v ?? '')}</td></tr>`,
    )
    .join('');
  const { subject, html } = {
    subject: kammiHostNoticeSubject(
      booking,
      `${fi(toISODate(booking.startDate))}–${fi(toISODate(booking.endDate))}`,
    ),
    html: renderEmail(`
      <h1>Uusi Kammin varaus</h1>
      <div class="info-box"><strong>${fi(toISODate(booking.startDate))} – ${fi(toISODate(booking.endDate))}</strong> (${booking.nights} yötä) · ${formatCents(booking.totalCents)}</div>
      <table>${rowsHtml}</table>
      ${renderButton(`${publicUrl()}/admin/kammi`, 'Avaa hallinta')}
    `),
  };
  await sendEmail(to, subject, html);
}

/**
 * Email a PDF invoice for a Kammi booking, repeating the self-issued invoice
 * (troop's own IBAN + domestic reference) details inline in the body. No-op without a
 * recipient or configured invoice payment settings.
 */
export async function sendKammiInvoiceEmail(bookingId: string): Promise<void> {
  const booking = await prisma.kammiBooking.findUnique({
    where: { id: bookingId },
    select: {
      id: true,
      email: true,
      billingEmail: true,
      name: true,
      startDate: true,
      endDate: true,
      nights: true,
      totalCents: true,
      invoiceNumber: true,
      invoiceDueAt: true,
    },
  });
  const recipient = booking?.billingEmail ?? booking?.email;
  if (!booking || !recipient) return;

  const settings = await getInvoiceSettings();
  if (!settings || !isInvoicePaymentConfigured(settings)) return;

  const startISO = toISODate(booking.startDate);
  const endISO = toISODate(booking.endDate);

  const now = new Date();
  const term = resolveInvoiceTerm({ invoiceTermDays: null, invoiceDueDate: null }, settings, now);
  const dueDate =
    booking.invoiceDueAt ??
    new Date(now.getTime() + (term.daysUntilDue ?? 14) * 24 * 60 * 60 * 1000);

  const invoiceNumber = booking.invoiceNumber ?? booking.id.slice(-8).toUpperCase();
  const seller = {
    legalName: settings.legalName,
    businessId: settings.businessId,
    vatStatus: settings.vatStatus,
    address: settings.address,
    postal: settings.postal,
    email: settings.email,
    phone: settings.phone,
    website: settings.website,
    vatNote: settings.vatNote,
    footer: settings.footer,
  };
  const lines = [
    {
      name: `Kammi ${startISO}–${endISO} (${booking.nights} yötä)`,
      quantity: 1,
      unitCents: booking.totalCents,
      totalCents: booking.totalCents,
    },
  ];
  const payment = {
    accountHolder: settings.accountHolder?.trim() || seller.legalName,
    iban: settings.iban ?? '',
    bic: settings.bic ?? '',
    reference: formatReference(referenceForInvoice(invoiceNumber)),
    amountCents: booking.totalCents,
    dueDate,
  };

  const pdf = await renderInvoicePdf({
    seller,
    invoiceNumber,
    issuedAt: now,
    dueDate,
    billTo: { name: booking.name, email: recipient },
    lines,
    totalCents: booking.totalCents,
    payment,
  });

  const greeting = booking.name ? `Hei ${escapeHtml(booking.name)},` : 'Hei,';
  const html = renderEmail(`
    <h1>Lasku ${escapeHtml(invoiceNumber)}</h1>
    <p>${greeting}</p>
    <p>Kiitos Kammi-varauksesta. Lasku on liitteenä (PDF). Voit maksaa sen tilisiirtona:</p>
    <div class="info-box">
      <strong>Maksutiedot</strong><br>
      Saaja: ${escapeHtml(payment.accountHolder)}<br>
      IBAN: ${escapeHtml(formatIban(payment.iban))}<br>
      BIC: ${escapeHtml(payment.bic)}<br>
      ${payment.reference ? `Viitenumero: ${escapeHtml(payment.reference)}<br>` : ''}
      Eräpäivä: ${fi(toISODate(dueDate))}<br>
      Summa: ${formatCents(booking.totalCents)}
    </div>
  `);

  await sendEmail(recipient, `Lasku ${invoiceNumber}`, html, [
    {
      filename: `lasku-${invoiceNumber}.pdf`,
      content: Buffer.from(pdf),
      contentType: 'application/pdf',
    },
  ]);
}
