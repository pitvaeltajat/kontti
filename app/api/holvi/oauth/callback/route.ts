import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { getUserRole, isSuperAdmin } from '@/lib/admin';
import { decryptSecret } from '@/lib/crypto';
import { exchangeCode, holviClientId, holviRedirectUri } from '@/lib/holviOauth';
import { getMe, listAccounts } from '@/lib/holviMcp';
import { saveHolviTokens } from '@/lib/holviConnection';
import { recordAudit } from '@/lib/audit-record';
import type { AuditActor } from '@/lib/audit';
import { reportError } from '@/lib/reportError';

export const dynamic = 'force-dynamic';

const OAUTH_COOKIE = 'holvi_oauth';

function constantTimeEqual(a: string, b: string): boolean {
  const left = createHash('sha256').update(a).digest();
  const right = createHash('sha256').update(b).digest();
  return timingSafeEqual(left, right);
}

function redirectTo(request: NextRequest, query: string): NextResponse {
  const url = new URL('/admin/holvi', request.url);
  url.search = query;
  const response = NextResponse.redirect(url);
  response.cookies.delete(OAUTH_COOKIE);
  return response;
}

/** Finish the Holvi OAuth flow: verify state, exchange the code, store tokens. */
export async function GET(request: NextRequest) {
  const session = await getSession();
  const email = session?.user?.email ?? null;
  const role = await getUserRole(email);
  if (!isSuperAdmin(role)) {
    return NextResponse.json({ error: 'Ei oikeuksia.' }, { status: 403 });
  }

  const params = request.nextUrl.searchParams;
  const code = params.get('code');
  const state = params.get('state');
  const oauthError = params.get('error');
  const rawCookie = request.cookies.get(OAUTH_COOKIE)?.value;

  if (oauthError) {
    await reportError(
      'holvi.oauth.callback',
      new Error(`Holvi authorization failed: ${oauthError}`),
    );
    return redirectTo(request, 'error=authorization');
  }
  if (!code || !state || !rawCookie) {
    return redirectTo(request, 'error=state');
  }

  let stored: { state?: string; codeVerifier?: string };
  try {
    stored = JSON.parse(decryptSecret(rawCookie)) as { state?: string; codeVerifier?: string };
  } catch {
    return redirectTo(request, 'error=state');
  }
  if (!stored.state || !stored.codeVerifier || !constantTimeEqual(stored.state, state)) {
    return redirectTo(request, 'error=state');
  }

  try {
    const tokens = await exchangeCode({
      code,
      codeVerifier: stored.codeVerifier,
      redirectUri: holviRedirectUri(),
      clientId: holviClientId(),
    });

    const me = await getMe(tokens.accessToken);
    const accounts = await listAccounts(tokens.accessToken);
    const account = accounts[0];

    await saveHolviTokens({
      refreshToken: tokens.refreshToken,
      accessToken: tokens.accessToken,
      accessTokenExpiresAt: new Date(Date.now() + tokens.expiresIn * 1000),
      accountUuid: account?.uuid ?? '',
      companyUuid: me.companyUuid,
      companyName: me.companyName,
      iban: account?.iban ?? null,
      workspaceHandle: me.workspaceHandle,
      connectedByEmail: email,
    });

    const actor: AuditActor = email ? { type: 'USER', email } : { type: 'SYSTEM' };
    await recordAudit({
      actor,
      action: 'holvi.connect',
      entityType: 'holvi_connection',
      entityId: 'singleton',
      entityLabel: me.companyName,
      summary: 'Holvi-tili yhdistetty.',
    });

    return redirectTo(request, 'saved=connected');
  } catch (error) {
    await reportError('holvi.oauth.callback', error);
    return redirectTo(request, 'error=exchange');
  }
}
