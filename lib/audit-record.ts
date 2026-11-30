// Server-only write path for the append-only audit log. Kept apart from
// lib/audit.ts so the taxonomy and formatters stay client-safe.

import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/session';
import type { AuditActor, AuditChange, AuditEntityType } from '@/lib/audit';

export type RecordAuditInput = {
  actor: AuditActor;
  action: string;
  entityType: AuditEntityType;
  entityId?: string | null;
  entityLabel?: string | null;
  summary: string;
  changes?: AuditChange[] | null;
};

export async function recordAudit(
  input: RecordAuditInput,
  tx?: Prisma.TransactionClient,
): Promise<void> {
  const client = tx ?? prisma;
  const { actor, action, entityType, entityId, entityLabel, summary, changes } = input;

  await client.auditLog.create({
    data: {
      actorType: actor.type,
      actorEmail: actor.type === 'USER' ? actor.email : null,
      action,
      entityType,
      entityId: entityId ?? null,
      entityLabel: entityLabel ?? null,
      summary,
      changes: changes?.length ? (changes as Prisma.InputJsonValue) : Prisma.DbNull,
    },
  });
}

export async function currentActor(): Promise<AuditActor | null> {
  const session = await getSession();
  const email = session?.user?.email;
  return email ? { type: 'USER', email } : null;
}
