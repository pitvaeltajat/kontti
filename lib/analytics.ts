// Analytics helpers shared by the consent UI and the GA4 e-commerce funnel.
//
// Dependency-free (no React, no DOM at module scope) so the test suite can run
// them without a browser. Everything that touches `window`/`document` is
// guarded and only runs client-side.

import { centsToEuros } from '@/lib/money';
import type { KammiTier } from '@/lib/kammi';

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

/**
 * Paths whose final segment is a bearer token that must never reach analytics.
 * The cancellation and deferred-payment links carry a secret in the URL path,
 * which GTM would otherwise send to GA as `page_location`.
 */
const TOKEN_PATH_RE = /^\/(event-cancel|event-payment)\/[^/]+\/?$/;

/**
 * Strip the bearer token from a path before it reaches analytics. Returns the
 * token-free path (e.g. `/event-cancel/abc` → `/event-cancel`), or null when the
 * path carries no token and needs no override.
 */
export function redactTokenPath(pathname: string): string | null {
  if (!TOKEN_PATH_RE.test(pathname)) return null;
  return pathname.replace(/\/[^/]+\/?$/, '');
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

/** The GA4 `reservation` event payload for a non-cancelled Kammi booking. */
export type ReservationParams = {
  transaction_id: string;
  currency: 'EUR';
  value: number;
  nights: number;
  check_in: string;
  check_out: string;
  tier: KammiTier;
};

/** Build the GA4 `reservation` params from a non-cancelled Kammi booking. */
export function buildReservationParams(input: {
  transactionId: string;
  valueCents: number;
  nights: number;
  checkIn: string;
  checkOut: string;
  tier: KammiTier;
}): ReservationParams {
  return {
    transaction_id: input.transactionId,
    currency: 'EUR',
    value: centsToEuros(input.valueCents),
    nights: input.nights,
    check_in: input.checkIn,
    check_out: input.checkOut,
    tier: input.tier,
  };
}

/** Whether a Kammi booking should fire the GA4 `reservation` event. */
export function shouldTrackReservation(status: string): boolean {
  return status !== 'CANCELLED';
}

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

/**
 * The standard gtag shim: push the call's `arguments` object onto the
 * dataLayer. GTM only processes this Arguments form, not a plain array, so
 * consent updates must go through it.
 */
const gtag: (...args: unknown[]) => void = function () {
  if (typeof window === 'undefined') return;
  window.dataLayer = window.dataLayer || [];
  // eslint-disable-next-line prefer-rest-params
  window.dataLayer.push(arguments);
};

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
  gtag('consent', 'update', { analytics_storage: value });
}

/** Persist the choice in the first-party consent cookie. No-op on the server. */
export function writeConsentCookie(value: ConsentValue): void {
  if (typeof window === 'undefined') return;
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${CONSENT_COOKIE}=${value}; Max-Age=${CONSENT_MAX_AGE_SECONDS}; Path=/; SameSite=Lax${secure}`;
}
