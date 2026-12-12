// Server-only Holvi OAuth 2.0 (authorization code + PKCE S256) helpers.
// Holvi is a public client: there is no client secret, and the client_id is an
// HTTPS URL that serves the client metadata document (see the CIMD route).

import { createHash, randomBytes } from 'node:crypto';

export const HOLVI_AUTHORIZE_URL = 'https://app.holvi.com/home/oauth/user/authorize/';
export const HOLVI_TOKEN_URL = 'https://app.holvi.com/home/oauth/user/token/';
export const HOLVI_SCOPE = 'banking:read';

/** A typed OAuth failure; `code` carries the RFC 6749 error code when present. */
export class HolviOauthError extends Error {
  readonly code: string | null;
  readonly status: number;

  constructor(message: string, options: { code?: string | null; status?: number } = {}) {
    super(message);
    this.name = 'HolviOauthError';
    this.code = options.code ?? null;
    this.status = options.status ?? 0;
  }
}

/** True when `error` is a Holvi OAuth `invalid_grant` (the refresh token is dead). */
export function isInvalidGrant(error: unknown): error is HolviOauthError {
  return error instanceof HolviOauthError && error.code === 'invalid_grant';
}

export type HolviTokenSet = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  scope: string;
};

/** A fresh PKCE code verifier: 32 random bytes as base64url (43 chars). */
export function generateCodeVerifier(): string {
  return randomBytes(32).toString('base64url');
}

/** The S256 code challenge for a verifier: base64url(sha256(verifier)). */
export function codeChallengeS256(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

/** A fresh, unguessable OAuth `state` value. */
export function generateState(): string {
  return randomBytes(32).toString('base64url');
}

/** The CIMD client_id: an HTTPS URL serving the client metadata document. */
export function holviClientId(): string {
  const override = process.env.HOLVI_CLIENT_ID_URL?.trim();
  if (override) return override;
  return `${appUrl()}/api/holvi/oauth/client.json`;
}

/** The OAuth redirect URI registered in the client metadata document. */
export function holviRedirectUri(): string {
  return `${appUrl()}/api/holvi/oauth/callback`;
}

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
}

/** Build the Holvi authorize URL for the authorization-code + PKCE flow. */
export function buildAuthorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL(HOLVI_AUTHORIZE_URL);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('scope', HOLVI_SCOPE);
  url.searchParams.set('state', input.state);
  url.searchParams.set('code_challenge', input.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
};

async function requestToken(
  body: Record<string, string>,
  fallbackRefreshToken?: string,
): Promise<HolviTokenSet> {
  const response = await fetch(HOLVI_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams(body).toString(),
  });

  const text = await response.text();
  let payload: TokenResponse;
  try {
    payload = text ? (JSON.parse(text) as TokenResponse) : {};
  } catch {
    throw new HolviOauthError('Holvi token endpoint returned an unparseable response.', {
      status: response.status,
    });
  }

  if (!response.ok || payload.error) {
    throw new HolviOauthError(
      payload.error_description ??
        payload.error ??
        `Holvi token request failed (${response.status}).`,
      { code: payload.error ?? null, status: response.status },
    );
  }

  const refreshToken = payload.refresh_token ?? fallbackRefreshToken;
  if (!payload.access_token || !refreshToken) {
    throw new HolviOauthError('Holvi token response was missing tokens.', {
      status: response.status,
    });
  }

  return {
    accessToken: payload.access_token,
    refreshToken,
    expiresIn: payload.expires_in ?? 36000,
    scope: payload.scope ?? HOLVI_SCOPE,
  };
}

/** Exchange an authorization code for tokens (PKCE). */
export async function exchangeCode(input: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  clientId: string;
}): Promise<HolviTokenSet> {
  return requestToken({
    grant_type: 'authorization_code',
    code: input.code,
    redirect_uri: input.redirectUri,
    client_id: input.clientId,
    code_verifier: input.codeVerifier,
  });
}

/** Exchange a refresh token for a new token set (the refresh token rotates). */
export async function refreshTokens(input: {
  refreshToken: string;
  clientId: string;
}): Promise<HolviTokenSet> {
  return requestToken(
    {
      grant_type: 'refresh_token',
      refresh_token: input.refreshToken,
      client_id: input.clientId,
    },
    input.refreshToken,
  );
}
