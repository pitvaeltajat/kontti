// Server-only Holvi (bank) connection helpers. OAuth tokens are encrypted at
// rest with lib/crypto.ts; never import this from a client component.

import type { HolviConnectionStatus } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { decryptSecret, encryptSecret } from '@/lib/crypto';

export type SaveHolviTokensInput = {
  refreshToken: string;
  accessToken?: string | null;
  accessTokenExpiresAt?: Date | null;
  accountUuid?: string;
  companyUuid?: string | null;
  companyName?: string | null;
  iban?: string | null;
  workspaceHandle?: string | null;
  connectedByEmail?: string | null;
};

export type HolviTokens = {
  refreshToken: string;
  accessToken: string | null;
  accessTokenExpiresAt: Date | null;
};

/** The singleton connection row, or null if Holvi has never been connected. */
export async function getHolviConnection() {
  return prisma.holviConnection.findUnique({ where: { id: 'singleton' } });
}

/** Encrypt and persist the OAuth tokens on the singleton connection row. */
export async function saveHolviTokens(input: SaveHolviTokensInput): Promise<void> {
  const data = {
    refreshTokenEnc: encryptSecret(input.refreshToken),
    accessTokenEnc: input.accessToken ? encryptSecret(input.accessToken) : null,
    accessTokenExpiresAt: input.accessTokenExpiresAt ?? null,
    status: 'CONNECTED' as const,
    lastError: null,
    // Only overwrite the display metadata when the caller supplies it, so a
    // token refresh (which passes tokens only) never clears the company/IBAN.
    ...(input.companyName !== undefined ? { companyName: input.companyName } : {}),
    ...(input.iban !== undefined ? { iban: input.iban } : {}),
    // Reconnect must repoint the connection at the newly authorised account,
    // but a token-only refresh passes none of these and must leave them as-is.
    ...(input.accountUuid !== undefined ? { accountUuid: input.accountUuid } : {}),
    ...(input.companyUuid !== undefined ? { companyUuid: input.companyUuid } : {}),
    ...(input.workspaceHandle !== undefined ? { workspaceHandle: input.workspaceHandle } : {}),
    ...(input.connectedByEmail !== undefined ? { connectedByEmail: input.connectedByEmail } : {}),
  };

  await prisma.holviConnection.upsert({
    where: { id: 'singleton' },
    update: data,
    create: {
      id: 'singleton',
      accountUuid: input.accountUuid ?? '',
      companyUuid: input.companyUuid ?? null,
      workspaceHandle: input.workspaceHandle ?? null,
      connectedByEmail: input.connectedByEmail ?? null,
      ...data,
    },
  });
}

export type HolviMetadataInput = {
  companyName?: string | null;
  iban?: string | null;
  accountUuid?: string;
  companyUuid?: string | null;
  workspaceHandle?: string | null;
};

/** Update only the display metadata; never touches tokens or status. */
export async function updateHolviMetadata(input: HolviMetadataInput): Promise<void> {
  const data = {
    ...(input.companyName !== undefined ? { companyName: input.companyName } : {}),
    ...(input.iban !== undefined ? { iban: input.iban } : {}),
    ...(input.accountUuid !== undefined ? { accountUuid: input.accountUuid } : {}),
    ...(input.companyUuid !== undefined ? { companyUuid: input.companyUuid } : {}),
    ...(input.workspaceHandle !== undefined ? { workspaceHandle: input.workspaceHandle } : {}),
  };
  if (Object.keys(data).length === 0) return;
  await prisma.holviConnection.update({ where: { id: 'singleton' }, data });
}

/** Decrypt the stored tokens, or null when there is no live connection. */
export async function getDecryptedTokens(): Promise<HolviTokens | null> {
  const connection = await getHolviConnection();
  if (!connection || !connection.refreshTokenEnc) return null;
  return {
    refreshToken: decryptSecret(connection.refreshTokenEnc),
    accessToken: connection.accessTokenEnc ? decryptSecret(connection.accessTokenEnc) : null,
    accessTokenExpiresAt: connection.accessTokenExpiresAt,
  };
}

/** Update the connection status, optionally recording the last error. */
export async function setHolviStatus(
  status: HolviConnectionStatus,
  lastError?: string | null,
): Promise<void> {
  await prisma.holviConnection.update({
    where: { id: 'singleton' },
    data: { status, lastError: lastError ?? null },
  });
}

/** Record the time of the last successful reconciliation. */
export async function markReconciled(at: Date): Promise<void> {
  await prisma.holviConnection.update({
    where: { id: 'singleton' },
    data: { lastReconciledAt: at },
  });
}

/** Forget the stored tokens and mark the connection disconnected. */
export async function disconnectHolvi(): Promise<void> {
  await prisma.holviConnection.update({
    where: { id: 'singleton' },
    data: {
      refreshTokenEnc: '',
      accessTokenEnc: null,
      accessTokenExpiresAt: null,
      status: 'DISCONNECTED',
    },
  });
}
