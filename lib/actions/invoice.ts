'use server';

import { revalidatePath } from 'next/cache';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { getUserRole, isSuperAdmin } from '@/lib/admin';
import { buildChanges } from '@/lib/audit';
import { recordAudit, currentActor } from '@/lib/audit-record';
import type { ActionResult } from '@/lib/actions/admin';

async function requireSuper(): Promise<boolean> {
  const session = await auth();
  return isSuperAdmin(await getUserRole(session?.user?.email ?? null));
}

export async function saveInvoiceSettings(
  _prev: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  if (!(await requireSuper())) return { error: 'Ei käyttöoikeutta.' };

  const text = (name: string) => ((formData.get(name) as string) ?? '').trim();

  const rawTermDays = text('termDays');
  const termDays = rawTermDays === '' ? 14 : Number(rawTermDays);
  if (!Number.isInteger(termDays) || termDays < 1) {
    return { error: 'Maksuajan on oltava vähintään 1 päivä.' };
  }

  const legalName = text('legalName');
  const businessId = text('businessId');
  if (!legalName || !businessId) {
    return { error: 'Anna yhdistyksen virallinen nimi ja Y-tunnus.' };
  }

  const data = {
    legalName,
    businessId,
    vatStatus: text('vatStatus'),
    address: text('address'),
    postal: text('postal'),
    email: text('email'),
    phone: text('phone'),
    website: text('website'),
    vatNote: text('vatNote'),
    refPrefix: text('refPrefix'),
    termDays,
    footer: text('footer'),
    iban: text('iban'),
    bic: text('bic'),
    accountHolder: text('accountHolder'),
  };

  const current = await prisma.invoiceSettings.findUnique({ where: { id: 'singleton' } });

  const actor = await currentActor();
  await prisma.$transaction(async (tx) => {
    await tx.invoiceSettings.upsert({
      where: { id: 'singleton' },
      create: { id: 'singleton', ...data },
      update: data,
    });

    if (actor) {
      await recordAudit(
        {
          actor,
          action: 'settings.invoice_update',
          entityType: 'settings',
          entityId: null,
          entityLabel: 'Laskutus',
          summary: 'Laskutusasetuksia muutettiin.',
          changes: buildChanges(
            current
              ? {
                  legalName: current.legalName,
                  businessId: current.businessId,
                  vatStatus: current.vatStatus,
                  address: current.address,
                  postal: current.postal,
                  email: current.email,
                  phone: current.phone,
                  website: current.website,
                  vatNote: current.vatNote,
                  refPrefix: current.refPrefix,
                  termDays: current.termDays,
                  footer: current.footer,
                  iban: current.iban,
                  bic: current.bic,
                  accountHolder: current.accountHolder,
                }
              : null,
            data,
            [
              'legalName',
              'businessId',
              'vatStatus',
              'address',
              'postal',
              'email',
              'phone',
              'website',
              'vatNote',
              'refPrefix',
              'termDays',
              'footer',
              'iban',
              'bic',
              'accountHolder',
            ],
            { secretFields: ['iban', 'bic'] },
          ),
        },
        tx,
      );
    }
  });

  revalidatePath('/', 'layout');
  return { ok: true };
}
