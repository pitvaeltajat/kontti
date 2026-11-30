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

export async function saveSiteSettings(
  _prev: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  if (!(await requireSuper())) return { error: 'Ei käyttöoikeutta.' };

  const bannerImageUrl = ((formData.get('bannerImageUrl') as string) ?? '').trim() || null;
  const bannerPosition = normalizeBannerPosition(formData.get('bannerPosition') as string);

  const current = await prisma.siteSettings.findUnique({ where: { id: 'singleton' } });

  const actor = await currentActor();
  await prisma.$transaction(async (tx) => {
    await tx.siteSettings.upsert({
      where: { id: 'singleton' },
      create: { id: 'singleton', bannerImageUrl, bannerPosition },
      update: { bannerImageUrl, bannerPosition },
    });

    if (actor) {
      await recordAudit(
        {
          actor,
          action: 'settings.site_update',
          entityType: 'settings',
          entityId: null,
          entityLabel: 'Etusivun banneri',
          summary: 'Etusivun banneria muutettiin.',
          changes: buildChanges(
            current
              ? { bannerImageUrl: current.bannerImageUrl, bannerPosition: current.bannerPosition }
              : null,
            { bannerImageUrl, bannerPosition },
            ['bannerImageUrl', 'bannerPosition'],
          ),
        },
        tx,
      );
    }
  });

  revalidatePath('/', 'layout');
  return { ok: true };
}

function normalizeBannerPosition(raw: string): string {
  const [x, y] = raw.split(/\s+/).map(Number);
  const clamp = (value: number) => Math.min(100, Math.max(0, Number.isFinite(value) ? value : 50));
  return `${clamp(x)}% ${clamp(y)}%`;
}
