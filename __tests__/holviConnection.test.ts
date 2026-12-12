import { beforeEach, describe, expect, it, vi } from 'vitest';

const { upsert, findUnique, update } = vi.hoisted(() => ({
  upsert: vi.fn(),
  findUnique: vi.fn(),
  update: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: { holviConnection: { upsert, findUnique, update } },
}));

import { decryptSecret, encryptSecret } from '@/lib/crypto';
import { getDecryptedTokens, saveHolviTokens, updateHolviMetadata } from '@/lib/holviConnection';

const KEY = Buffer.alloc(32, 9).toString('base64');

beforeEach(() => {
  process.env.HOLVI_TOKEN_KEY = KEY;
  upsert.mockReset();
  findUnique.mockReset();
  update.mockReset();
});

describe('saveHolviTokens', () => {
  it('persists ciphertext, never the plaintext token', async () => {
    upsert.mockResolvedValue({});
    const expiresAt = new Date('2026-12-12T13:00:00.000Z');

    await saveHolviTokens({
      refreshToken: 'refresh-token-123',
      accessToken: 'access-token-456',
      accessTokenExpiresAt: expiresAt,
    });

    expect(upsert).toHaveBeenCalledTimes(1);
    const arg = upsert.mock.calls[0][0];
    expect(arg.where).toEqual({ id: 'singleton' });
    expect(arg.create.refreshTokenEnc).not.toContain('refresh-token-123');
    expect(arg.create.accessTokenEnc).not.toContain('access-token-456');
    expect(decryptSecret(arg.create.refreshTokenEnc)).toBe('refresh-token-123');
    expect(decryptSecret(arg.create.accessTokenEnc)).toBe('access-token-456');
    expect(arg.create.accessTokenExpiresAt).toBe(expiresAt);
    expect(arg.create.status).toBe('CONNECTED');
    expect(arg.create.lastError).toBeNull();
    expect(arg.update.refreshTokenEnc).toBe(arg.create.refreshTokenEnc);
  });
});

describe('updateHolviMetadata', () => {
  it('updates only the provided metadata fields', async () => {
    update.mockResolvedValue({});

    await updateHolviMetadata({ companyName: 'Acme Oy', iban: 'FI123' });

    expect(update).toHaveBeenCalledTimes(1);
    const arg = update.mock.calls[0][0];
    expect(arg.where).toEqual({ id: 'singleton' });
    expect(arg.data).toEqual({ companyName: 'Acme Oy', iban: 'FI123' });
    expect(arg.data).not.toHaveProperty('refreshTokenEnc');
    expect(arg.data).not.toHaveProperty('accessTokenEnc');
    expect(arg.data).not.toHaveProperty('status');
    expect(arg.data).not.toHaveProperty('lastError');
  });

  it('is a no-op when called with no fields', async () => {
    await updateHolviMetadata({});

    expect(update).not.toHaveBeenCalled();
  });
});

describe('getDecryptedTokens', () => {
  it('round-trips the stored tokens', async () => {
    const expiresAt = new Date('2026-12-12T13:00:00.000Z');
    findUnique.mockResolvedValue({
      id: 'singleton',
      refreshTokenEnc: encryptSecret('refresh-token-123'),
      accessTokenEnc: encryptSecret('access-token-456'),
      accessTokenExpiresAt: expiresAt,
    });

    await expect(getDecryptedTokens()).resolves.toEqual({
      refreshToken: 'refresh-token-123',
      accessToken: 'access-token-456',
      accessTokenExpiresAt: expiresAt,
    });
  });

  it('returns null when there is no connection', async () => {
    findUnique.mockResolvedValue(null);
    await expect(getDecryptedTokens()).resolves.toBeNull();
  });

  it('returns null when the connection has been disconnected', async () => {
    findUnique.mockResolvedValue({
      id: 'singleton',
      refreshTokenEnc: '',
      accessTokenEnc: null,
      accessTokenExpiresAt: null,
    });
    await expect(getDecryptedTokens()).resolves.toBeNull();
  });
});
