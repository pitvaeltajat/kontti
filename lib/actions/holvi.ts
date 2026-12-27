'use server';

import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { getUserRole, isSuperAdmin } from '@/lib/admin';
import { recordAudit } from '@/lib/audit-record';
import { reportError } from '@/lib/reportError';
import { disconnectHolvi } from '@/lib/holviConnection';
import { reconcileHolviPayments } from '@/lib/holviReconcile';
import { markOrderPaid } from '@/lib/orders';
import { confirmKammiBooking } from '@/lib/kammiBookings';
import {
  sendKammiConfirmationEmail,
  sendKammiHostNotificationEmail,
  sendOrderReceiptEmail,
  trySendEmail,
} from '@/lib/emails';
import { shortOrderId } from '@/lib/audit';
import type { ActionResult } from '@/lib/actions/admin';

const NO_ACCESS = 'Sinulla ei ole tähän käyttöoikeutta. Kirjaudu sisään.';

/** Re-check superadmin inside every action; the UI is never enough. */
async function superAdminEmail(): Promise<string | null> {
  const session = await auth();
  const email = session?.user?.email?.trim().toLowerCase() ?? null;
  if (!email) return null;
  return isSuperAdmin(await getUserRole(email)) ? email : null;
}

/** Forget the stored Holvi tokens and mark the connection disconnected. */
export async function disconnectHolviAction(
  _prev: ActionResult,
  _formData: FormData,
): Promise<ActionResult> {
  const email = await superAdminEmail();
  if (!email) return { error: NO_ACCESS };

  try {
    await disconnectHolvi();
    await recordAudit({
      actor: { type: 'USER', email },
      action: 'holvi.disconnect',
      entityType: 'holvi_connection',
      entityId: 'singleton',
      entityLabel: null,
      summary: 'Holvi-yhteys katkaistiin.',
      changes: null,
    });
  } catch (error) {
    await reportError('Holvi-yhteyden katkaisu epäonnistui:', error);
    return { error: 'Yhteyden katkaisu epäonnistui. Yritä uudelleen.' };
  }

  revalidatePath('/admin/holvi');
  return { ok: true, message: 'Holvi-yhteys katkaistu.' };
}

/** Run the reconciliation on demand; the audit row is written inside it. */
export async function syncHolviNowAction(
  _prev: ActionResult,
  _formData: FormData,
): Promise<ActionResult> {
  const email = await superAdminEmail();
  if (!email) return { error: NO_ACCESS };

  try {
    const result = await reconcileHolviPayments({});
    revalidatePath('/admin/holvi');

    if (result.skipped) {
      const reasons: Record<string, string> = {
        'no-connection': 'Holvi-yhteyttä ei ole. Yhdistä tili ensin.',
        'needs-reauth': 'Holvi-yhteys on vanhentunut. Yhdistä tili uudelleen.',
        disconnected: 'Holvi-yhteys on katkaistu. Yhdistä tili uudelleen.',
        'no-account': 'Holvi-tiliä ei löytynyt. Yhdistä tili uudelleen.',
      };
      return { error: reasons[result.reason ?? ''] ?? 'Maksuja ei voitu hakea.' };
    }

    return {
      ok: true,
      message: `Haettu ${result.scanned} maksua: ${result.matched} täsmäytetty, ${result.partial} osittaista, ${result.unmatched} käsittelemätöntä.`,
    };
  } catch (error) {
    await reportError('Holvi-täsmäytys epäonnistui:', error);
    return { error: 'Maksujen haku epäonnistui. Yritä uudelleen.' };
  }
}

/** Attach a queued Holvi payment to an open invoice order or Kammi booking. */
export async function matchHolviPaymentAction(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const email = await superAdminEmail();
  if (!email) return { error: NO_ACCESS };

  const paymentId = ((formData.get('paymentId') as string) ?? '').trim();
  const targetId = ((formData.get('targetId') as string) ?? '').trim();
  const targetKind = ((formData.get('targetKind') as string) ?? '').trim();
  if (!paymentId || !targetId || (targetKind !== 'order' && targetKind !== 'kammi')) {
    return { error: 'Valitse tilaus tai varaus.' };
  }

  const payment = await prisma.holviPayment.findUnique({ where: { id: paymentId } });
  if (!payment) return { error: 'Maksua ei löytynyt.' };
  if (payment.status === 'MATCHED' || payment.status === 'DISMISSED') {
    return { error: 'Maksu on jo käsitelty.' };
  }

  const now = new Date();
  try {
    if (targetKind === 'order') {
      const order = await prisma.order.findUnique({
        where: { id: targetId },
        select: { id: true, status: true },
      });
      if (!order) return { error: 'Tilausta ei löytynyt.' };
      if (order.status !== 'RECEIVED') return { error: 'Tilaus ei ole enää avoin.' };

      const newlyPaid = await markOrderPaid(targetId, null);
      if (newlyPaid) {
        await trySendEmail(`order receipt ${targetId}`, () => sendOrderReceiptEmail(targetId));
      }
      await prisma.holviPayment.update({
        where: { id: paymentId },
        data: {
          status: 'MATCHED',
          matchedOrderId: targetId,
          matchedAt: now,
          matchedByEmail: email,
        },
      });
      await recordAudit({
        actor: { type: 'USER', email },
        action: 'holvi.payment_match',
        entityType: 'holvi_payment',
        entityId: paymentId,
        entityLabel: shortOrderId(targetId),
        summary: `Holvi-maksu yhdistettiin tilaukseen ${shortOrderId(targetId)}.`,
        changes: [
          { field: 'status', before: payment.status, after: 'MATCHED' },
          { field: 'matchedOrderId', before: payment.matchedOrderId, after: targetId },
        ],
      });
    } else {
      const booking = await prisma.kammiBooking.findUnique({
        where: { id: targetId },
        select: { id: true, status: true, invoiceNumber: true },
      });
      if (!booking) return { error: 'Varausta ei löytynyt.' };
      if (booking.status !== 'PENDING' || !booking.invoiceNumber) {
        return { error: 'Varaus ei ole enää avoin.' };
      }

      const newlyConfirmed = await confirmKammiBooking(targetId, null);
      await prisma.holviPayment.update({
        where: { id: paymentId },
        data: {
          status: 'MATCHED',
          matchedKammiBookingId: targetId,
          matchedAt: now,
          matchedByEmail: email,
        },
      });
      if (newlyConfirmed) {
        await trySendEmail(`kammi confirmation ${targetId}`, () =>
          sendKammiConfirmationEmail(targetId),
        );
        await trySendEmail(`kammi host notice ${targetId}`, () =>
          sendKammiHostNotificationEmail(targetId),
        );
      }
      await recordAudit({
        actor: { type: 'USER', email },
        action: 'holvi.payment_match',
        entityType: 'holvi_payment',
        entityId: paymentId,
        entityLabel: booking.invoiceNumber,
        summary: `Holvi-maksu yhdistettiin varaukseen ${booking.invoiceNumber}.`,
        changes: [
          { field: 'status', before: payment.status, after: 'MATCHED' },
          { field: 'matchedKammiBookingId', before: payment.matchedKammiBookingId, after: targetId },
        ],
      });
      if (newlyConfirmed) {
        try {
          await recordAudit({
            actor: { type: 'USER', email },
            action: 'kammi.booking_confirmed',
            entityType: 'kammi_booking',
            entityId: targetId,
            entityLabel: null,
            summary: 'Holvi-täsmäytys: Kammi-varaus vahvistettiin laskun maksun jälkeen.',
            changes: [{ field: 'status', before: 'PENDING', after: 'CONFIRMED' }],
          });
        } catch (err) {
          await reportError('Audit kammi.booking_confirmed epäonnistui:', err);
        }
      }
      revalidatePath('/admin/kammi');
      revalidatePath('/kammi');
    }
  } catch (error) {
    await reportError('Holvi-maksun yhdistäminen epäonnistui:', error);
    return { error: 'Maksun yhdistäminen epäonnistui. Yritä uudelleen.' };
  }

  revalidatePath('/admin/holvi');
  return { ok: true, message: 'Maksu yhdistetty.' };
}

/** Dismiss a queued Holvi payment so it leaves the reconciliation queue. */
export async function dismissHolviPaymentAction(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const email = await superAdminEmail();
  if (!email) return { error: NO_ACCESS };

  const paymentId = ((formData.get('paymentId') as string) ?? '').trim();
  if (!paymentId) return { error: 'Maksua ei löytynyt.' };

  const payment = await prisma.holviPayment.findUnique({ where: { id: paymentId } });
  if (!payment) return { error: 'Maksua ei löytynyt.' };
  if (payment.status === 'MATCHED') return { error: 'Maksu on jo käsitelty.' };
  if (payment.status === 'DISMISSED') return { ok: true, message: 'Maksu on jo hylätty.' };

  const now = new Date();
  try {
    await prisma.holviPayment.update({
      where: { id: paymentId },
      data: { status: 'DISMISSED', dismissedAt: now, dismissedByEmail: email },
    });
    await recordAudit({
      actor: { type: 'USER', email },
      action: 'holvi.payment_dismiss',
      entityType: 'holvi_payment',
      entityId: paymentId,
      entityLabel: null,
      summary: 'Holvi-maksu hylättiin.',
      changes: [{ field: 'status', before: payment.status, after: 'DISMISSED' }],
    });
  } catch (error) {
    await reportError('Holvi-maksun hylkääminen epäonnistui:', error);
    return { error: 'Maksun hylkääminen epäonnistui. Yritä uudelleen.' };
  }

  revalidatePath('/admin/holvi');
  return { ok: true, message: 'Maksu hylätty.' };
}
