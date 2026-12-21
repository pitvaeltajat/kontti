import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getUserRole: vi.fn(),
  isSuperAdmin: vi.fn(),
  encryptSecret: vi.fn(),
  decryptSecret: vi.fn(),
  generateState: vi.fn(),
  generateCodeVerifier: vi.fn(),
  codeChallengeS256: vi.fn(),
  exchangeCode: vi.fn(),
  getMe: vi.fn(),
  listAccounts: vi.fn(),
  saveHolviTokens: vi.fn(),
  recordAudit: vi.fn(),
  reportError: vi.fn(),
}));

vi.mock('@/lib/session', () => ({ getSession: mocks.getSession }));
vi.mock('@/lib/admin', () => ({
  getUserRole: mocks.getUserRole,
  isSuperAdmin: mocks.isSuperAdmin,
}));
vi.mock('@/lib/crypto', () => ({
  encryptSecret: mocks.encryptSecret,
  decryptSecret: mocks.decryptSecret,
}));
vi.mock('@/lib/holviOauth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/holviOauth')>();
  return {
    ...actual,
    generateState: mocks.generateState,
    generateCodeVerifier: mocks.generateCodeVerifier,
    codeChallengeS256: mocks.codeChallengeS256,
    exchangeCode: mocks.exchangeCode,
  };
});
vi.mock('@/lib/holviMcp', () => ({
  getMe: mocks.getMe,
  listAccounts: mocks.listAccounts,
}));
vi.mock('@/lib/holviConnection', () => ({ saveHolviTokens: mocks.saveHolviTokens }));
vi.mock('@/lib/audit-record', () => ({ recordAudit: mocks.recordAudit }));
vi.mock('@/lib/reportError', () => ({ reportError: mocks.reportError }));

import { NextRequest } from 'next/server';
import { GET as start } from '@/app/api/holvi/oauth/start/route';
import { GET as callback } from '@/app/api/holvi/oauth/callback/route';
import { GET as clientJson } from '@/app/api/holvi/oauth/client.json/route';
import { GET as rahisClientJson } from '@/app/api/holvi/oauth/rahis-client.json/route';

const APP_URL = 'http://localhost:3000';
const CLIENT_ID = `${APP_URL}/api/holvi/oauth/client.json`;
const REDIRECT_URI = `${APP_URL}/api/holvi/oauth/callback`;
const OAUTH_COOKIE = 'holvi_oauth=encrypted-cookie';

function callbackRequest(query: string, cookie?: string) {
  return new NextRequest(`${REDIRECT_URI}${query}`, {
    headers: cookie ? { cookie } : {},
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXT_PUBLIC_APP_URL = APP_URL;
  delete process.env.HOLVI_CLIENT_ID_URL;

  mocks.getSession.mockResolvedValue({ user: { email: 'admin@example.com' } });
  mocks.getUserRole.mockResolvedValue('SUPERADMIN');
  mocks.isSuperAdmin.mockReturnValue(true);

  mocks.generateState.mockReturnValue('state-123');
  mocks.generateCodeVerifier.mockReturnValue('verifier-456');
  mocks.codeChallengeS256.mockReturnValue('challenge-789');

  mocks.encryptSecret.mockReturnValue('encrypted-cookie');
  mocks.decryptSecret.mockReturnValue(
    JSON.stringify({ state: 'state-123', codeVerifier: 'verifier-456' }),
  );

  mocks.exchangeCode.mockResolvedValue({
    accessToken: 'access-token',
    refreshToken: 'refresh-token',
    expiresIn: 3600,
    scope: 'banking:read',
  });
  mocks.getMe.mockResolvedValue({
    companyUuid: 'company-1',
    companyName: 'Kontti Oy',
    workspaceHandle: 'ws-1',
  });
  mocks.listAccounts.mockResolvedValue([
    { uuid: 'acct-1', name: 'Main', iban: 'FI21 1234 5600 0007 85', currency: 'EUR' },
  ]);
  mocks.saveHolviTokens.mockResolvedValue(undefined);
  mocks.recordAudit.mockResolvedValue(undefined);
  mocks.reportError.mockResolvedValue(undefined);
});

afterEach(() => {
  delete process.env.NEXT_PUBLIC_APP_URL;
  delete process.env.HOLVI_CLIENT_ID_URL;
});

describe('GET /api/holvi/oauth/start', () => {
  it('rejects a non-superadmin with 403 and no cookie', async () => {
    mocks.isSuperAdmin.mockReturnValue(false);

    const res = await start();

    expect(res.status).toBe(403);
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(mocks.encryptSecret).not.toHaveBeenCalled();
  });

  it('redirects a superadmin to the Holvi authorize URL with PKCE params and a cookie', async () => {
    const res = await start();

    expect(res.status).toBe(307);
    const location = res.headers.get('location');
    expect(location).not.toBeNull();
    const url = new URL(location!);
    expect(`${url.origin}${url.pathname}`).toBe('https://app.holvi.com/home/oauth/user/authorize/');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT_URI);
    expect(url.searchParams.get('scope')).toBe('banking:read');
    expect(url.searchParams.get('state')).toBe('state-123');
    expect(url.searchParams.get('code_challenge')).toBe('challenge-789');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');

    expect(mocks.encryptSecret).toHaveBeenCalledWith(
      JSON.stringify({ state: 'state-123', codeVerifier: 'verifier-456' }),
    );
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('holvi_oauth=encrypted-cookie');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie.toLowerCase()).toContain('samesite=lax');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain('Max-Age=600');
  });
});

describe('GET /api/holvi/oauth/callback', () => {
  it('rejects a non-superadmin with 403', async () => {
    mocks.isSuperAdmin.mockReturnValue(false);

    const res = await callback(callbackRequest('?code=code-1&state=state-123', OAUTH_COOKIE));

    expect(res.status).toBe(403);
    expect(mocks.exchangeCode).not.toHaveBeenCalled();
  });

  it('redirects with an error when the cookie is missing', async () => {
    const res = await callback(callbackRequest('?code=code-1&state=state-123'));

    expect(res.status).toBe(307);
    expect(new URL(res.headers.get('location')!).search).toBe('?error=state');
    expect(mocks.exchangeCode).not.toHaveBeenCalled();
  });

  it('rejects a state mismatch without exchanging the code', async () => {
    const res = await callback(
      callbackRequest('?code=code-1&state=other-state', OAUTH_COOKIE),
    );

    expect(res.status).toBe(307);
    expect(new URL(res.headers.get('location')!).search).toBe('?error=state');
    expect(mocks.exchangeCode).not.toHaveBeenCalled();
  });

  it('reports an authorization error from Holvi', async () => {
    const res = await callback(callbackRequest('?error=access_denied', OAUTH_COOKIE));

    expect(res.status).toBe(307);
    expect(new URL(res.headers.get('location')!).search).toBe('?error=authorization');
    expect(mocks.reportError).toHaveBeenCalled();
    expect(mocks.exchangeCode).not.toHaveBeenCalled();
  });

  it('exchanges the code, persists tokens and audits the connection', async () => {
    const res = await callback(callbackRequest('?code=code-1&state=state-123', OAUTH_COOKIE));

    expect(res.status).toBe(307);
    const location = new URL(res.headers.get('location')!);
    expect(location.pathname).toBe('/admin/holvi');
    expect(location.search).toBe('?saved=connected');
    expect(res.headers.get('set-cookie')).toContain('holvi_oauth');

    expect(mocks.exchangeCode).toHaveBeenCalledWith({
      code: 'code-1',
      codeVerifier: 'verifier-456',
      redirectUri: REDIRECT_URI,
      clientId: CLIENT_ID,
    });

    expect(mocks.saveHolviTokens).toHaveBeenCalledTimes(1);
    const saved = mocks.saveHolviTokens.mock.calls[0][0];
    expect(saved).toMatchObject({
      refreshToken: 'refresh-token',
      accessToken: 'access-token',
      accountUuid: 'acct-1',
      companyUuid: 'company-1',
      companyName: 'Kontti Oy',
      iban: 'FI21 1234 5600 0007 85',
      workspaceHandle: 'ws-1',
      connectedByEmail: 'admin@example.com',
    });
    expect(saved.accessTokenExpiresAt).toBeInstanceOf(Date);

    expect(mocks.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: { type: 'USER', email: 'admin@example.com' },
        action: 'holvi.connect',
        entityType: 'holvi_connection',
        entityId: 'singleton',
        entityLabel: 'Kontti Oy',
      }),
    );
  });
});

describe('GET /api/holvi/oauth/client.json', () => {
  it('serves the CIMD document with no secrets', async () => {
    const res = clientJson();

    expect(res.headers.get('content-type')).toContain('application/json');
    const body = await res.json();
    expect(body.client_id).toBe(CLIENT_ID);
    expect(body.token_endpoint_auth_method).toBe('none');
    expect(body.scope).toBe('banking:read');
    expect(body).not.toHaveProperty('client_secret');
    expect(JSON.stringify(body)).not.toContain('secret');
  });
});

describe('GET /api/holvi/oauth/rahis-client.json', () => {
  it('serves a separate loopback-only client with no secrets', async () => {
    const body = await rahisClientJson().json();
    expect(body.client_id).toBe(`${APP_URL}/api/holvi/oauth/rahis-client.json`);
    expect(body.client_id).not.toBe(CLIENT_ID);
    expect(body.redirect_uris).toEqual(['http://localhost:8976/callback']);
    expect(body.scope).toBe('banking:read');
    expect(JSON.stringify(body)).not.toContain('secret');
  });
});
