import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getDecryptedTokens: vi.fn(),
  saveHolviTokens: vi.fn(),
  setHolviStatus: vi.fn(),
  refreshTokens: vi.fn(),
}));

vi.mock('@/lib/holviConnection', () => ({
  getDecryptedTokens: mocks.getDecryptedTokens,
  saveHolviTokens: mocks.saveHolviTokens,
  setHolviStatus: mocks.setHolviStatus,
}));

vi.mock('@/lib/holviOauth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/holviOauth')>();
  return {
    ...actual,
    refreshTokens: mocks.refreshTokens,
    holviClientId: () => 'https://example.com/api/holvi/oauth/client.json',
  };
});

import { HolviOauthError } from '@/lib/holviOauth';
import { getAccessToken, getMe } from '@/lib/holviMcp';

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

beforeEach(() => {
  mocks.getDecryptedTokens.mockReset();
  mocks.saveHolviTokens.mockReset();
  mocks.setHolviStatus.mockReset();
  mocks.refreshTokens.mockReset();
});

afterEach(() => vi.unstubAllGlobals());

describe('getAccessToken', () => {
  it('refreshes when the stored access token is expiring', async () => {
    mocks.getDecryptedTokens.mockResolvedValue({
      refreshToken: 'expiry-r1',
      accessToken: 'expiry-a1',
      accessTokenExpiresAt: new Date(Date.now() - 1000),
    });
    mocks.refreshTokens.mockResolvedValue({
      accessToken: 'expiry-a2',
      refreshToken: 'expiry-r2',
      expiresIn: 36000,
      scope: 'banking:read',
    });
    mocks.saveHolviTokens.mockResolvedValue(undefined);

    await expect(getAccessToken()).resolves.toBe('expiry-a2');
    expect(mocks.refreshTokens).toHaveBeenCalledTimes(1);
    expect(mocks.saveHolviTokens).toHaveBeenCalledWith(
      expect.objectContaining({ refreshToken: 'expiry-r2', accessToken: 'expiry-a2' }),
    );
  });

  it('returns a still-valid access token without refreshing', async () => {
    mocks.getDecryptedTokens.mockResolvedValue({
      refreshToken: 'valid-r1',
      accessToken: 'valid-a1',
      accessTokenExpiresAt: new Date(Date.now() + 3600_000),
    });

    await expect(getAccessToken()).resolves.toBe('valid-a1');
    expect(mocks.refreshTokens).not.toHaveBeenCalled();
  });

  it('marks the connection NEEDS_REAUTH on invalid_grant', async () => {
    mocks.getDecryptedTokens.mockResolvedValue({
      refreshToken: 'dead-r1',
      accessToken: null,
      accessTokenExpiresAt: null,
    });
    mocks.refreshTokens.mockRejectedValue(
      new HolviOauthError('revoked', { code: 'invalid_grant', status: 400 }),
    );
    mocks.setHolviStatus.mockResolvedValue(undefined);

    await expect(getAccessToken()).rejects.toBeInstanceOf(HolviOauthError);
    expect(mocks.setHolviStatus).toHaveBeenCalledWith('NEEDS_REAUTH', 'invalid_grant');
  });
});

describe('withAuth', () => {
  it('forces exactly one refresh and retry on a 401', async () => {
    mocks.getDecryptedTokens.mockResolvedValue({
      refreshToken: 'retry-r1',
      accessToken: 'retry-a1',
      accessTokenExpiresAt: new Date(Date.now() + 3600_000),
    });
    mocks.refreshTokens.mockResolvedValue({
      accessToken: 'retry-a2',
      refreshToken: 'retry-r2',
      expiresIn: 36000,
      scope: 'banking:read',
    });
    mocks.saveHolviTokens.mockResolvedValue(undefined);

    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { id: number; method: string };
      if (body.method === 'initialize') {
        return jsonResponse({ jsonrpc: '2.0', id: body.id, result: {} });
      }
      return jsonResponse({
        jsonrpc: '2.0',
        id: body.id,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ company: { uuid: 'company-1' } }) }],
        },
      });
    });
    fetchMock.mockImplementationOnce(async () => ({
      ok: false,
      status: 401,
      text: async () => '',
    }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(getMe()).resolves.toEqual({
      companyUuid: 'company-1',
      companyName: null,
      workspaceHandle: null,
    });
    expect(mocks.refreshTokens).toHaveBeenCalledTimes(1);
    expect(mocks.saveHolviTokens).toHaveBeenCalledWith(
      expect.objectContaining({ refreshToken: 'retry-r2' }),
    );
  });
});
