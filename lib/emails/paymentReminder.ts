import { formatCents } from '@/lib/money';
import { formatIban } from '@/lib/iban';
import { formatDate } from '@/lib/dates';
import { isInvoicePaymentConfigured } from '@/lib/invoiceSettings';
import { buildKammiInvoice, buildOrderInvoice } from '@/lib/invoiceDocuments';
import { nextReminderFeeCents, type OverdueInvoice } from '@/lib/paymentReminders';
import { renderEmail, escapeHtml } from './layout';
import { sendEmail } from './ses-client';

/**
 * Email the reminder an admin approved: the original reference (so the Holvi
 * reconciliation still matches the payment), a new last payment day and, on the
 * second reminder, the reminder fee.
 * Late interest is mentioned but not added to the sum, because nobody knows the
 * payment day yet. Throws when it cannot be sent, so the caller can undo.
 */
export async function sendPaymentReminderEmail(row: OverdueInvoice, now: Date): Promise<void> {
  const feeCents = nextReminderFeeCents(row.reminderCount);
  const built =
    row.kind === 'order'
      ? await buildOrderInvoice({ id: row.id }, now, { reminder: true, feeCents })
      : await buildKammiInvoice(row.id, now, { reminder: true, feeCents });
  if (!built || !row.email || !isInvoicePaymentConfigured(built.settings)) {
    throw new Error('Muistutusta ei voi muodostaa.');
  }
  const { payment, invoiceNumber, pdf } = built;
  const title = row.reminderCount === 0 ? 'Maksumuistutus' : 'Toinen maksumuistutus';

  const html = renderEmail(`
    <h1>${title}</h1>
    <p>Hei,</p>
    <p>emme ole vielä saaneet maksua laskusta ${escapeHtml(invoiceNumber)}, joka erääntyi ${formatDate(row.dueAt)}. Maksathan sen viimeistään <strong>${formatDate(payment.dueDate)}</strong>. Jos olet jo maksanut laskun, tämä viesti ei vaadi toimia.</p>
    <div class="info-box">
      <strong>${escapeHtml(row.description)}</strong><br>
      ${row.name ? `Laskutettava: ${escapeHtml(row.name)}<br>` : ''}
      Saaja: ${escapeHtml(payment.accountHolder)}<br>
      IBAN: ${escapeHtml(formatIban(payment.iban))}<br>
      BIC: ${escapeHtml(payment.bic)}<br>
      Viitenumero: ${escapeHtml(payment.reference)}<br>
      Maksettava viimeistään: ${formatDate(payment.dueDate)}<br>
      Summa: ${formatCents(payment.amountCents)}${feeCents ? ` (sisältää muistutusmaksun ${formatCents(feeCents)})` : ''}
    </div>
    <p>Maksulle kertyy viivästyskorkoa ${escapeHtml(payment.lateInterest ?? '')}. Korko ei sisälly summaan. Voimme laskuttaa sen erikseen, kun maksu on saapunut.</p>
    <p>Muistutus on liitteenä (PDF). Jos laskussa on jotain epäselvää tai maksun kanssa on hankaluuksia, vastaa tähän viestiin.</p>
  `);

  await sendEmail(
    row.email,
    `${title}: lasku ${invoiceNumber}`,
    html,
    [
      {
        filename: `muistutus-${invoiceNumber}.pdf`,
        content: Buffer.from(pdf),
        contentType: 'application/pdf',
      },
    ],
    { replyTo: built.settings?.email || undefined },
  );
}
