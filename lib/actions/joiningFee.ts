'use server';

import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { getUserRole, isEventAdmin } from '@/lib/admin';
import { shortOrderId } from '@/lib/audit';
import { recordAudit, currentActor } from '@/lib/audit-record';
import { createEventInvoice, isInvoicePending } from '@/lib/eventInvoice';
import { getInvoiceSettings, isInvoicePaymentConfigured } from '@/lib/invoiceSettings';
import { createJoiningFeeOrder, JOINING_FEE_SLUG } from '@/lib/joiningFee';
import { sendEventInvoiceEmail } from '@/lib/emails';
import { reportError } from '@/lib/reportError';
import type { ActionResult } from '@/lib/actions/admin';

const NOT_ALLOWED = 'Sinulla ei ole tähän käyttöoikeutta. Kirjaudu sisään.';
const INVOICE_INTRO =
  'tervetuloa Pitkäjärven Vaeltajiin! Tässä on lasku uuden jäsenen liittymismaksusta.';

/** The member registry keeper is an ordinary troop account, hence event admin. */
async function allowedActor() {
  const session = await auth();
  if (!isEventAdmin(await getUserRole(session?.user?.email ?? null))) return null;
  return currentActor();
}

/** Number and email the invoice. Safe to retry: the number is allocated only once. */
async function sendInvoice(orderId: string): Promise<boolean> {
  const outcome = await createEventInvoice(orderId);
  if (!outcome.ok) return false;
  try {
    await sendEventInvoiceEmail(orderId, { intro: INVOICE_INTRO, replyToSeller: true });
  } catch (err) {
    await reportError('Liittymismaksun laskun lähetys epäonnistui:', err);
    return false;
  }
  await prisma.order.update({ where: { id: orderId }, data: { invoiceSentAt: new Date() } });
  return true;
}

export async function sendJoiningFeeInvoice(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const actor = await allowedActor();
  if (!actor) return { error: NOT_ALLOWED };

  const name = String(formData.get('name') ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  const email = String(formData.get('email') ?? '')
    .trim()
    .toLowerCase();
  if (!name || name.length > 120) return { error: 'Anna liittyneen nimi.' };
  if (email.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) {
    return { error: 'Anna toimiva laskutussähköposti.' };
  }
  if (!isInvoicePaymentConfigured(await getInvoiceSettings())) {
    return { error: 'Laskutusasetukset puuttuvat. Pyydä pääylläpitäjää täyttämään ne.' };
  }

  const orderId = await createJoiningFeeOrder(name, email);
  if (!orderId) {
    return { error: `${name} on jo laskutettu tähän osoitteeseen. Katso lista alta.` };
  }

  const sent = await sendInvoice(orderId);
  try {
    await recordAudit({
      actor,
      action: 'order.joining_fee_invoice',
      entityType: 'order',
      entityId: orderId,
      entityLabel: shortOrderId(orderId),
      summary: sent
        ? `Liittymismaksun lasku ${shortOrderId(orderId)} lähetettiin.`
        : `Liittymismaksun lasku ${shortOrderId(orderId)} luotiin, mutta lähetys epäonnistui.`,
    });
  } catch (err) {
    await reportError('Audit order.joining_fee_invoice epäonnistui:', err);
  }

  revalidatePath('/admin/joining-fees');
  revalidatePath('/admin/orders');
  return sent
    ? { ok: true, message: `Lasku lähetetty osoitteeseen ${email}` }
    : { error: 'Lasku luotiin, mutta sähköposti ei lähtenyt. Lähetä se uudelleen listasta.' };
}

/** Retry an invoice whose email never went out. Already sent ones are left alone. */
export async function retryJoiningFeeInvoice(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  if (!(await allowedActor())) return { error: NOT_ALLOWED };
  if (!isInvoicePaymentConfigured(await getInvoiceSettings())) {
    return { error: 'Laskutusasetukset puuttuvat. Pyydä pääylläpitäjää täyttämään ne.' };
  }
  const order = await prisma.order.findFirst({
    where: {
      id: String(formData.get('id') ?? ''),
      lines: { some: { item: { slug: JOINING_FEE_SLUG } } },
    },
    select: { id: true, status: true, invoiceAccessToken: true, invoiceSentAt: true },
  });
  if (!order || !isInvoicePending(order)) return { error: 'Laskua ei voi lähettää uudelleen.' };

  const sent = await sendInvoice(order.id);
  revalidatePath('/admin/joining-fees');
  return sent
    ? { ok: true, message: 'Lasku lähetetty' }
    : { error: 'Sähköposti ei lähtenyt. Yritä myöhemmin uudelleen.' };
}
