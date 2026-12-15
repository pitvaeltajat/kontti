// Analytics helpers shared by the consent UI and the GA4 e-commerce funnel.
//
// Dependency-free (no React, no DOM at module scope) so the test suite can run
// them without a browser. Everything that touches `window`/`document` is
// guarded and only runs client-side.

import { centsToEuros } from '@/lib/money';

// Re-exported so callers can pull the whole analytics surface from one module.
export { centsToEuros };

/** First-party cookie that stores the visitor's analytics consent. */
export const CONSENT_COOKIE = 'kontti_consent';

/** Consent lifetime, ~6 months. */
export const CONSENT_MAX_AGE_SECONDS = 60 * 60 * 24 * 180;

export type ConsentValue = 'granted' | 'denied';

/** True only for the two consent literals, so a stale cookie value is ignored. */
export function isConsentValue(value: unknown): value is ConsentValue {
  return value === 'granted' || value === 'denied';
}

/** True for a well-formed GTM container id ("GTM-" plus uppercase alphanumerics). */
export function isValidGtmId(id: string | null | undefined): boolean {
  return typeof id === 'string' && /^GTM-[A-Z0-9]+$/.test(id.trim());
}

/** A single GA4 e-commerce line item; `price` is in euros, not cents. */
export type AnalyticsItem = {
  item_id: string;
  item_name: string;
  price: number;
  quantity: number;
};

/** Map a catalog row (cents) to a GA4 item (euros). */
export function toAnalyticsItem(input: {
  id: string;
  name: string;
  priceCents: number;
  quantity?: number;
}): AnalyticsItem {
  return {
    item_id: input.id,
    item_name: input.name,
    price: centsToEuros(input.priceCents),
    quantity: input.quantity ?? 1,
  };
}

declare global {
  interface Window {
    dataLayer?: unknown[];
  }
}

/** Push a GA4 event onto the dataLayer. No-op on the server. */
export function trackEvent(event: string, params?: Record<string, unknown>): void {
  if (typeof window === 'undefined') return;
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({ event, ...params });
}

/**
 * Push a GA4 e-commerce event onto the dataLayer. GTM's GA4 Event tag (data
 * source "Data Layer") reads the nested `ecommerce` object, so the e-commerce
 * parameters must be wrapped in it. The previous ecommerce object is cleared
 * first so a tag never reads stale item data. No-op on the server.
 */
export function trackEcommerce(event: string, ecommerce: Record<string, unknown>): void {
  if (typeof window === 'undefined') return;
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push({ ecommerce: null });
  window.dataLayer.push({ event, ecommerce });
}

/** Push a Consent Mode v2 update after the visitor changes their choice. */
export function updateConsent(value: ConsentValue): void {
  if (typeof window === 'undefined') return;
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push(['consent', 'update', { analytics_storage: value }]);
}

/** Persist the choice in the first-party consent cookie. No-op on the server. */
export function writeConsentCookie(value: ConsentValue): void {
  if (typeof window === 'undefined') return;
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${CONSENT_COOKIE}=${value}; Max-Age=${CONSENT_MAX_AGE_SECONDS}; Path=/; SameSite=Lax${secure}`;
}
