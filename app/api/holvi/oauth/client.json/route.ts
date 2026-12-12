import { NextResponse } from 'next/server';
import { holviClientId, holviRedirectUri } from '@/lib/holviOauth';

/**
 * Client ID Metadata Document (CIMD). Holvi fetches this URL as the OAuth
 * `client_id`; the document must be served as `application/json` and its
 * `client_id` must equal the URL it is served from. Public client: no secret.
 */
export function GET() {
  return NextResponse.json({
    client_id: holviClientId(),
    client_name: 'Kontti',
    redirect_uris: [holviRedirectUri(), 'http://localhost:3000/api/holvi/oauth/callback'],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    scope: 'banking:read',
  });
}
