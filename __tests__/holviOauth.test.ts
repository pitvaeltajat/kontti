import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildAuthorizeUrl,
  codeChallengeS256,
  generateCodeVerifier,
  generateState,
  HolviOauthError,
  isInvalidGrant,
  refreshTokens,
} from '@/lib/holviOauth';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('PKCE', () => {
  it('matches the RFC 7636 S256 test vector', () => {
    expect(codeChallengeS256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('generates a base64url verifier of 43-128 characters', () => {
    const verifier = generateCodeVerifier();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(verifier.length).toBeLessThanOrEqual(128);
  });

  it('generates a fresh state each time', () => {
    expect(generateState()).not.toBe(generateState());
  });
});

describe('buildAuthorizeUrl', () => {
  it('carries the authorization-code + PKCE parameters', () => {
    const url = new URL(
      buildAuthorizeUrl({
        clientId: 'https://example.com/api/holvi/oauth/client.json',
        redirectUri: 'https://example.com/api/holvi/oauth/callback',
        state: 'state-123',
        codeChallenge: 'challenge-456',
      }),
    );

    expect(`${url.origin}${url.pathname}`).toBe('https://app.holvi.com/home/oauth/user/authorize/');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe(
      'https://example.com/api/holvi/oauth/client.json',
    );
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://example.com/api/holvi/oauth/callback',
    );
    expect(url.searchParams.get('scope')).toBe('banking:read');
    expect(url.searchParams.get('state')).toBe('state-123');
    expect(url.searchParams.get('code_challenge')).toBe('challenge-456');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  });
});

describe('refreshTokens', () => {
  it('surfaces invalid_grant as a typed error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 400,
        text: async () =>
          JSON.stringify({ error: 'invalid_grant', error_description: 'refresh token revoked' }),
      })),
    );

    const error = await refreshTokens({ refreshToken: 'dead', clientId: 'client' }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(HolviOauthError);
    expect(isInvalidGrant(error)).toBe(true);
    expect((error as HolviOauthError).code).toBe('invalid_grant');
  });

  it('returns the rotated token set', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            access_token: 'new-access',
            refresh_token: 'new-refresh',
            expires_in: 36000,
            scope: 'banking:read',
          }),
      })),
    );

    await expect(refreshTokens({ refreshToken: 'old', clientId: 'client' })).resolves.toEqual({
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      expiresIn: 36000,
      scope: 'banking:read',
    });
  });
});
