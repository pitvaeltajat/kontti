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
import { getAccessToken, getMe, listAccounts, listTransactions } from '@/lib/holviMcp';

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

function stubToolResult(result: unknown) {
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { id: number; method: string };
    if (body.method === 'initialize') {
      return jsonResponse({ jsonrpc: '2.0', id: body.id, result: {} });
    }
    return jsonResponse({
      jsonrpc: '2.0',
      id: body.id,
      result: { content: [{ type: 'text', text: JSON.stringify(result) }] },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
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

describe('getMe', () => {
  it('extracts the company name and uuid from a nested company object', async () => {
    stubToolResult({ company: { uuid: 'company-1', name: 'Acme Oy' } });

    await expect(getMe('token')).resolves.toEqual({
      companyUuid: 'company-1',
      companyName: 'Acme Oy',
      workspaceHandle: null,
    });
  });

  it('extracts the company name from a data envelope', async () => {
    stubToolResult({ data: { company: { name: 'Envelope Oy' } } });

    await expect(getMe('token')).resolves.toEqual({
      companyUuid: null,
      companyName: 'Envelope Oy',
      workspaceHandle: null,
    });
  });

  it('extracts the company name and uuid from a companies array', async () => {
    stubToolResult({ companies: [{ uuid: 'company-2', name: 'Array Oy' }] });

    await expect(getMe('token')).resolves.toEqual({
      companyUuid: 'company-2',
      companyName: 'Array Oy',
      workspaceHandle: null,
    });
  });

  it('extracts the company name from a display_name field', async () => {
    stubToolResult({ company: { display_name: 'Display Oy' } });

    await expect(getMe('token')).resolves.toEqual({
      companyUuid: null,
      companyName: 'Display Oy',
      workspaceHandle: null,
    });
  });
});

describe('listAccounts', () => {
  it('extracts the IBAN from an accounts array', async () => {
    stubToolResult({ accounts: [{ uuid: 'acct-1', iban: 'FI123' }] });

    await expect(listAccounts('token')).resolves.toEqual([
      { uuid: 'acct-1', name: null, iban: 'FI123', currency: null },
    ]);
  });

  it('extracts the IBAN from a data envelope with iban_number', async () => {
    stubToolResult({ data: { accounts: [{ uuid: 'acct-2', iban_number: 'FI456' }] } });

    await expect(listAccounts('token')).resolves.toEqual([
      { uuid: 'acct-2', name: null, iban: 'FI456', currency: null },
    ]);
  });

  it('extracts the IBAN from a top-level array', async () => {
    stubToolResult([{ uuid: 'acct-3', iban: 'FI789' }]);

    await expect(listAccounts('token')).resolves.toEqual([
      { uuid: 'acct-3', name: null, iban: 'FI789', currency: null },
    ]);
  });
});

describe('listTransactions', () => {
  beforeEach(() => {
    mocks.getDecryptedTokens.mockResolvedValue({
      accessToken: 'tx-token',
      refreshToken: 'r',
      accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
    });
  });

  it('reads the live Holvi response shape', async () => {
    stubToolResult({
      results: [
        {
          uuid: 'tx-1',
          amount: { amount: '300.00', currency: 'EUR' },
          direction: 'in',
          booking_date: '2026-12-28',
          value_date: '2026-12-28',
          structured_reference: '202600059',
          counterparty: { name: 'MAKSAJA MAIJA' },
        },
      ],
      next_cursor: 'next',
      has_more: true,
    });
    const page = await listTransactions({ accountUuid: 'acc' });
    expect(page.nextCursor).toBe('next');
    expect(page.transactions).toHaveLength(1);
    const [tx] = page.transactions;
    expect(tx).toMatchObject({
      uuid: 'tx-1',
      currency: 'EUR',
      direction: 'in',
      bookingDate: '2026-12-28',
      structuredReference: '202600059',
      counterpartyName: 'MAKSAJA MAIJA',
    });
    // The reconciler reads the decimal amount from `raw`.
    expect(tx.raw).toMatchObject({ amount: { amount: '300.00' } });
  });

  it('throws on an unknown shape instead of reporting no payments', async () => {
    stubToolResult({ items: [] });
    await expect(listTransactions({ accountUuid: 'acc' })).rejects.toThrow('no results array');
  });
});
