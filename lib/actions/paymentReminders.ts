'use server';

import { revalidatePath } from 'next/cache';
import { auth } from '@/lib/auth';
import { getUserRole, isSuperAdmin } from '@/lib/admin';
import { currentActor, recordAudit } from '@/lib/audit-record';
import { getInvoiceSettings, isInvoicePaymentConfigured } from '@/lib/invoiceSettings';
import { reconcileHolviPayments } from '@/lib/holviReconcile';
import { formatCents } from '@/lib/money';
import {
  claimReminder,
  listOverdueInvoices,
  nextReminderFeeCents,
  releaseReminder,
} from '@/lib/paymentReminders';
import { sendPaymentReminderEmail } from '@/lib/emails';
import { reportError } from '@/lib/reportError';
import type { ActionResult } from '@/lib/actions/admin';

/**
 * Send the reminders a superadmin ticked on /admin/reminders. Holvi is read
 * first, so nobody who has already paid gets one; if that fails, nothing is sent.
 */
export async function sendPaymentReminders(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const session = await auth();
  const actor = await currentActor();
  if (!actor || !isSuperAdmin(await getUserRole(session?.user?.email ?? null))) {
    return { error: 'Sinulla ei ole tähän käyttöoikeutta. Kirjaudu sisään.' };
  }
  const selected = new Set(formData.getAll('invoice').map(String));
  if (selected.size === 0) return { error: 'Valitse vähintään yksi lasku.' };
  if (!isInvoicePaymentConfigured(await getInvoiceSettings())) {
    return { error: 'Täytä ensin laskutusasetukset (Ylläpito → Laskutus).' };
  }

  try {
    const { skipped } = await reconcileHolviPayments({});
    if (skipped) {
      return { error: 'Holvi-yhteys ei ole kunnossa. Muistutuksia ei lähetetty.' };
    }
  } catch (err) {
    await reportError('Holvi-täsmäytys ennen muistutuksia epäonnistui:', err);
    return { error: 'Maksujen haku Holvista epäonnistui. Muistutuksia ei lähetetty.' };
  }

  const now = new Date();
  const rows = (await listOverdueInvoices(now)).filter(
    (row) => row.sendable && selected.has(`${row.kind}:${row.id}`),
  );
  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    if (!(await claimReminder(row, now))) continue;
    try {
      await sendPaymentReminderEmail(row, now);
    } catch (err) {
      await reportError('Maksumuistutuksen lähetys epäonnistui:', err);
      await releaseReminder(row);
      failed += 1;
      continue;
    }
    sent += 1;
    const fee = nextReminderFeeCents(row.reminderCount);
    try {
      await recordAudit({
        actor,
        action: row.kind === 'order' ? 'order.payment_reminder' : 'kammi.payment_reminder',
        entityType: row.kind === 'order' ? 'order' : 'kammi_booking',
        entityId: row.id,
        entityLabel: row.invoiceNumber,
        summary: `${row.reminderCount + 1}. maksumuistutus laskusta ${row.invoiceNumber} lähetettiin${
          fee ? ` (muistutusmaksu ${formatCents(fee)})` : ''
        }.`,
      });
    } catch (err) {
      await reportError('Audit payment_reminder epäonnistui:', err);
    }
  }

  revalidatePath('/admin/reminders');
  revalidatePath('/admin');
  const skippedCount = selected.size - sent - failed;
  const message = [
    `${sent} ${sent === 1 ? 'muistutus' : 'muistutusta'} lähetetty`,
    failed ? `${failed} epäonnistui, yritä uudelleen` : '',
    skippedCount ? `${skippedCount} ohitettu, koska laskun tilanne oli muuttunut` : '',
  ]
    .filter(Boolean)
    .join('. ');
  return failed ? { error: message } : { ok: true, message };
}
