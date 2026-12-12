import { NextResponse } from 'next/server';
import { getSession } from '@/lib/session';
import { getUserRole, isSuperAdmin } from '@/lib/admin';
import { encryptSecret } from '@/lib/crypto';
import {
  buildAuthorizeUrl,
  codeChallengeS256,
  generateCodeVerifier,
  generateState,
  holviClientId,
  holviRedirectUri,
} from '@/lib/holviOauth';

export const dynamic = 'force-dynamic';

const OAUTH_COOKIE = 'holvi_oauth';

/** Begin the Holvi OAuth flow: stash state+verifier in an encrypted cookie. */
export async function GET() {
  const session = await getSession();
  const role = await getUserRole(session?.user?.email ?? null);
  if (!isSuperAdmin(role)) {
    return NextResponse.json({ error: 'Ei oikeuksia.' }, { status: 403 });
  }

  const state = generateState();
  const codeVerifier = generateCodeVerifier();
  const authorizeUrl = buildAuthorizeUrl({
    clientId: holviClientId(),
    redirectUri: holviRedirectUri(),
    state,
    codeChallenge: codeChallengeS256(codeVerifier),
  });

  const response = NextResponse.redirect(authorizeUrl);
  response.cookies.set(OAUTH_COOKIE, encryptSecret(JSON.stringify({ state, codeVerifier })), {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 600,
  });
  return response;
}
