'use server';

import { reportError } from '@/lib/reportError';
import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { getUserRole, isSuperAdmin } from '@/lib/admin';
import { parseEurosInput } from '@/lib/money';
import { buildChanges } from '@/lib/audit';
import { recordAudit, currentActor } from '@/lib/audit-record';
import { formatEventDates } from '@/lib/catalog';
import {
  cancelKammiBooking,
  confirmKammiBooking,
  KAMMI_ACCOUNTING_CLASS_ID,
} from '@/lib/kammiBookings';
import {
  sendKammiCancellationEmail,
  sendKammiConfirmationEmail,
  sendKammiHostCancellationEmail,
  trySendEmail,
} from '@/lib/emails';
import type { ActionResult } from '@/lib/actions/admin';

async function requireSuper(): Promise<boolean> {
  const session = await auth();
  return isSuperAdmin(await getUserRole(session?.user?.email ?? null));
}

export async function saveKammiSettings(
  _prev: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  if (!(await requireSuper())) return { error: 'Sinulla ei ole tähän käyttöoikeutta.' };

  const euros = (name: string) => parseEurosInput((formData.get(name) as string) ?? '');
  const weekendScoutCents = euros('weekendScout');
  const weekendOtherCents = euros('weekendOther');
  const weekdayScoutCents = euros('weekdayScout');
  const weekdayOtherCents = euros('weekdayOther');
  if (
    weekendScoutCents === null ||
    weekendOtherCents === null ||
    weekdayScoutCents === null ||
    weekdayOtherCents === null
  ) {
    return { error: 'Tarkista hinnat. Käytä esimerkiksi muotoa 200 tai 200,00.' };
  }

  const minNights = Math.max(1, Number((formData.get('minNights') as string) ?? '1') || 1);
  const maxNights = Math.max(
    minNights,
    Number((formData.get('maxNights') as string) ?? '14') || 14,
  );
  const keycode = ((formData.get('keycode') as string) ?? '').trim();
  const instructions = ((formData.get('instructions') as string) ?? '').trim();
  const heroImageUrl = ((formData.get('heroImageUrl') as string) ?? '').trim() || null;
  const bookingTermsUrl = ((formData.get('bookingTermsUrl') as string) ?? '').trim() || null;
  const active = formData.get('active') === 'on';
  const accountingClassId =
    ((formData.get('accountingClassId') as string) ?? '').trim() || KAMMI_ACCOUNTING_CLASS_ID;
  const accountingClass = await prisma.accountingClass.findUnique({
    where: { id: accountingClassId },
    select: { id: true },
  });
  if (!accountingClass) return { error: 'Valittu kirjanpitoluokka ei ole käytettävissä.' };

  // Only addresses of live users (the Workspace-synced directory) are accepted.
  const pickedEmails = formData
    .getAll('hostNotifyEmails')
    .map((v) => String(v).trim().toLowerCase());
  const hostNotifyEmails = (
    await prisma.user.findMany({
      where: { email: { in: pickedEmails }, deletedAt: null },
      select: { email: true },
    })
  )
    .map((u) => u.email)
    .sort();

  const actor = await currentActor();
  if (!actor) return { error: 'Sinulla ei ole tähän käyttöoikeutta.' };

  const current = await prisma.kammiSettings.findUnique({ where: { id: 'singleton' } });
  const before = current
    ? {
        active: current.active,
        weekendScoutCents: current.weekendScoutCents,
        weekendOtherCents: current.weekendOtherCents,
        weekdayScoutCents: current.weekdayScoutCents,
        weekdayOtherCents: current.weekdayOtherCents,
        minNights: current.minNights,
        maxNights: current.maxNights,
        heroImageUrl: current.heroImageUrl,
        bookingTermsUrl: current.bookingTermsUrl,
        accountingClassId: current.accountingClassId,
        instructions: current.instructions,
        keycode: current.keycode,
        hostNotifyEmails: current.hostNotifyEmails,
      }
    : null;
  const after = {
    active,
    weekendScoutCents,
    weekendOtherCents,
    weekdayScoutCents,
    weekdayOtherCents,
    minNights,
    maxNights,
    heroImageUrl,
    bookingTermsUrl,
    accountingClassId,
    instructions,
    keycode,
    hostNotifyEmails,
  };

  await prisma.$transaction(async (tx) => {
    await tx.kammiSettings.upsert({
      where: { id: 'singleton' },
      create: {
        id: 'singleton',
        heroImageUrl,
        bookingTermsUrl,
        active,
        weekendScoutCents,
        weekendOtherCents,
        weekdayScoutCents,
        weekdayOtherCents,
        minNights,
        maxNights,
        keycode,
        instructions,
        accountingClassId,
        hostNotifyEmails,
      },
      update: {
        heroImageUrl,
        bookingTermsUrl,
        active,
        weekendScoutCents,
        weekendOtherCents,
        weekdayScoutCents,
        weekdayOtherCents,
        minNights,
        maxNights,
        keycode,
        instructions,
        accountingClassId,
        hostNotifyEmails,
      },
    });
    await tx.kammiBooking.updateMany({ data: { accountingClassId } });
    await recordAudit(
      {
        actor,
        action: 'kammi.settings_update',
        entityType: 'settings',
        entityId: null,
        entityLabel: 'Kammi',
        summary: 'Kammi-asetuksia muutettiin.',
        changes: buildChanges(
          before,
          after,
          [
            'active',
            'weekendScoutCents',
            'weekendOtherCents',
            'weekdayScoutCents',
            'weekdayOtherCents',
            'minNights',
            'maxNights',
            'heroImageUrl',
            'bookingTermsUrl',
            'accountingClassId',
            'instructions',
            'keycode',
            'hostNotifyEmails',
          ],
          { secretFields: ['keycode'] },
        ),
      },
      tx,
    );
  });

  revalidatePath('/admin/kammi');
  revalidatePath('/kammi');
  return { ok: true };
}

/** Admin cancels a booking, freeing the dates and removing its calendar event. */
export async function cancelKammiBookingAction(formData: FormData): Promise<void> {
  if (!(await requireSuper())) return;
  const id = ((formData.get('id') as string) ?? '').trim();
  if (!id) return;
  const booking = await prisma.kammiBooking.findUnique({
    where: { id },
    select: { startDate: true, endDate: true, status: true },
  });
  const actor = await currentActor();
  await cancelKammiBooking(id);
  await trySendEmail(`kammi cancellation ${id}`, () => sendKammiCancellationEmail(id));
  // The host was told about confirmed/awaiting bookings, so tell them it's off.
  if (booking?.status === 'CONFIRMED' || booking?.status === 'AWAITING_CONFIRMATION') {
    await trySendEmail(`kammi host cancellation ${id}`, () => sendKammiHostCancellationEmail(id));
  }
  if (actor && booking && booking.status !== 'CANCELLED') {
    const dates = formatEventDates(booking.startDate, booking.endDate);
    try {
      await recordAudit({
        actor,
        action: 'kammi.booking_cancelled',
        entityType: 'kammi_booking',
        entityId: id,
        entityLabel: dates,
        summary: `Kammi-varaus ${dates} peruttiin.`,
        changes: [{ field: 'status', before: booking.status, after: 'CANCELLED' }],
      });
    } catch (err) {
      await reportError('Audit kammi.booking_cancelled epäonnistui:', err);
    }
  }
  revalidatePath('/admin/kammi');
  revalidatePath('/kammi');
}

/** Admin confirms an awaiting booking, sending the keycode. */
export async function confirmKammiBookingAction(formData: FormData): Promise<void> {
  if (!(await requireSuper())) return;
  const id = ((formData.get('id') as string) ?? '').trim();
  if (!id) return;
  const booking = await prisma.kammiBooking.findUnique({
    where: { id },
    select: { startDate: true, endDate: true, status: true, invoiceNumber: true },
  });
  if (
    !booking ||
    (booking.status !== 'AWAITING_CONFIRMATION' &&
      !(booking.status === 'PENDING' && booking.invoiceNumber))
  )
    return;
  const actor = await currentActor();
  const confirmed = await confirmKammiBooking(id, null);
  if (!confirmed) return;
  await trySendEmail(`kammi confirmation ${id}`, () => sendKammiConfirmationEmail(id));
  if (actor) {
    const dates = formatEventDates(booking.startDate, booking.endDate);
    try {
      await recordAudit({
        actor,
        action: 'kammi.booking_confirmed',
        entityType: 'kammi_booking',
        entityId: id,
        entityLabel: dates,
        summary: `Kammi-varaus ${dates} vahvistettiin.`,
        changes: [{ field: 'status', before: booking.status, after: 'CONFIRMED' }],
      });
    } catch (err) {
      await reportError('Audit kammi.booking_confirmed epäonnistui:', err);
    }
  }
  revalidatePath('/admin/kammi');
  revalidatePath('/kammi');
}
