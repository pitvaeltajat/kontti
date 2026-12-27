// Client-side storage for the order-scoped payment access token. The token is a
// bearer capability for GET /api/orders/[id]/payment; it is kept in
// sessionStorage (never in the URL, analytics or logs) and sent as the
// X-Payment-Access-Token header.

const STORAGE_PREFIX = 'kauppa:payment-access:';

const PAYMENT_ACCESS_TOKEN_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when the value is a UUID-shaped payment access token. */
export function isPaymentAccessToken(value: unknown): value is string {
  return typeof value === 'string' && PAYMENT_ACCESS_TOKEN_RE.test(value);
}

export function rememberPaymentAccessToken(orderId: string, token: string): void {
  try {
    sessionStorage.setItem(`${STORAGE_PREFIX}${orderId}`, token);
  } catch {
    // sessionStorage can be unavailable (private mode, SSR); the payment page
    // then falls back to its "link incomplete" state.
  }
}

export function readPaymentAccessToken(orderId: string): string | null {
  try {
    return sessionStorage.getItem(`${STORAGE_PREFIX}${orderId}`);
  } catch {
    return null;
  }
}
