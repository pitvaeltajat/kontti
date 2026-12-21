import { NextResponse } from 'next/server';

/**
 * Client ID Metadata Document for the treasurer's local Holvi tool (the rahis
 * repo). It is a separate OAuth client from Kontti, so its grants never touch
 * Kontti's stored tokens. Redirects only to the tool's loopback listener.
 */
export function GET() {
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  return NextResponse.json({
    client_id: `${appUrl}/api/holvi/oauth/rahis-client.json`,
    client_name: 'Rahis (rahastonhoitaja)',
    redirect_uris: ['http://localhost:8976/callback'],
    grant_types: ['authorization_code'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    scope: 'banking:read',
  });
}
