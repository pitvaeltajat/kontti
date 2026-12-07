'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { getUserRole, isSuperAdmin } from '@/lib/admin';
import { buildChanges } from '@/lib/audit';
import { recordAudit, currentActor } from '@/lib/audit-record';
import { parseQuestionSchema } from '@/lib/questions';
import type { ActionResult } from '@/lib/actions/admin';

async function requireSuper(): Promise<boolean> {
  const session = await auth();
  return isSuperAdmin(await getUserRole(session?.user?.email ?? null));
}

/** Question count of a stored template payload, tolerating malformed JSON. */
function payloadQuestionCount(payload: unknown): number {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return 0;
  const questions = (payload as { questions?: unknown }).questions;
  return Array.isArray(questions) ? questions.length : 0;
}

export async function saveQuestionTemplate(
  _prev: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  if (!(await requireSuper())) return { error: 'Ei käyttöoikeutta.' };

  const id = ((formData.get('id') as string) ?? '').trim() || undefined;
  const name = ((formData.get('name') as string) ?? '').trim().slice(0, 120);
  if (!name) return { error: 'Anna kysymyssarjalle nimi.' };
  const description = ((formData.get('description') as string) ?? '').trim().slice(0, 500);

  const schemaRaw = ((formData.get('questionSchema') as string) ?? '').trim();
  if (!schemaRaw) return { error: 'Kysymysten tiedot ovat virheelliset.' };
  const parsed = parseQuestionSchema(schemaRaw);
  if (!parsed.ok) return { error: parsed.error };
  const schema = parsed.schema;
  if (schema.questions.length === 0) {
    return { error: 'Kysymyssarjassa on oltava vähintään yksi kysymys.' };
  }

  const actor = await currentActor();
  if (!actor) return { error: 'Ei käyttöoikeutta.' };
  const createdByEmail = actor.type === 'USER' ? actor.email : null;

  let before: { name: string; description: string; questionCount: number } | null = null;
  if (id) {
    const current = await prisma.questionTemplate.findUnique({ where: { id } });
    if (!current) return { error: 'Kysymyssarjaa ei löytynyt.' };
    before = {
      name: current.name,
      description: current.description,
      questionCount: payloadQuestionCount(current.payload),
    };
  }

  const after = { name, description, questionCount: schema.questions.length };

  await prisma.$transaction(async (tx) => {
    let entityId: string;
    if (id) {
      await tx.questionTemplate.update({
        where: { id },
        data: { name, description, payload: schema },
      });
      entityId = id;
    } else {
      const created = await tx.questionTemplate.create({
        data: { name, description, payload: schema, createdByEmail },
      });
      entityId = created.id;
    }

    await recordAudit(
      {
        actor,
        action: id ? 'question_template.update' : 'question_template.create',
        entityType: 'question_template',
        entityId,
        entityLabel: name,
        summary: id ? `Kysymyssarjaa ${name} muokattiin.` : `Kysymyssarja ${name} luotiin.`,
        changes: buildChanges(before, after, ['name', 'description', 'questionCount']),
      },
      tx,
    );
  });

  revalidatePath('/admin/question-templates');
  revalidatePath('/', 'layout');
  return { ok: true };
}

export async function deleteQuestionTemplate(formData: FormData): Promise<void> {
  if (!(await requireSuper())) return;

  const id = ((formData.get('id') as string) ?? '').trim();
  if (!id) return;

  const target = await prisma.questionTemplate.findUnique({
    where: { id },
    select: { name: true },
  });
  if (!target) return;

  const actor = await currentActor();
  await prisma.$transaction(async (tx) => {
    await tx.questionTemplate.delete({ where: { id } });
    if (actor) {
      await recordAudit(
        {
          actor,
          action: 'question_template.delete',
          entityType: 'question_template',
          entityId: id,
          entityLabel: target.name,
          summary: `Kysymyssarja ${target.name} poistettiin.`,
          changes: null,
        },
        tx,
      );
    }
  });

  revalidatePath('/admin/question-templates');
  revalidatePath('/', 'layout');
  redirect('/admin/question-templates');
}
