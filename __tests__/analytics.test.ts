import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  centsToEuros,
  isConsentValue,
  isValidGtmId,
  redactTokenPath,
  toAnalyticsItem,
  trackEcommerce,
  trackEvent,
  updateConsent,
  writeConsentCookie,
} from '@/lib/analytics';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('isValidGtmId', () => {
  it('accepts a well-formed container id', () => {
    expect(isValidGtmId('GTM-ABC123')).toBe(true);
    expect(isValidGtmId('  GTM-ABC123  ')).toBe(true);
  });
  it('rejects empty, wrong-prefix, lowercase and truncated ids', () => {
    expect(isValidGtmId('')).toBe(false);
    expect(isValidGtmId('G-123')).toBe(false);
    expect(isValidGtmId('gtm-abc')).toBe(false);
    expect(isValidGtmId('GTM-')).toBe(false);
  });
  it('rejects null and undefined', () => {
    expect(isValidGtmId(null)).toBe(false);
    expect(isValidGtmId(undefined)).toBe(false);
  });
});

describe('redactTokenPath', () => {
  it('strips the token from the cancellation and payment link paths', () => {
    expect(redactTokenPath('/event-cancel/abc-123')).toBe('/event-cancel');
    expect(redactTokenPath('/event-payment/abc-123')).toBe('/event-payment');
    expect(redactTokenPath('/event-cancel/abc-123/')).toBe('/event-cancel');
  });
  it('leaves paths without a bearer token alone', () => {
    expect(redactTokenPath('/')).toBeNull();
    expect(redactTokenPath('/event-cancel')).toBeNull();
    expect(redactTokenPath('/event-payment/abc/extra')).toBeNull();
    expect(redactTokenPath('/shop/pitva-huvi')).toBeNull();
  });
});

describe('isConsentValue', () => {
  it('accepts only the two literals', () => {
    expect(isConsentValue('granted')).toBe(true);
    expect(isConsentValue('denied')).toBe(true);
  });
  it('rejects anything else', () => {
    expect(isConsentValue('GRANTED')).toBe(false);
    expect(isConsentValue('')).toBe(false);
    expect(isConsentValue(null)).toBe(false);
    expect(isConsentValue(undefined)).toBe(false);
    expect(isConsentValue(true)).toBe(false);
  });
});

describe('centsToEuros', () => {
  it('converts whole and zero amounts', () => {
    expect(centsToEuros(0)).toBe(0);
    expect(centsToEuros(7)).toBe(0.07);
    expect(centsToEuros(1234)).toBe(12.34);
  });
  it('rounds to the nearest cent', () => {
    expect(centsToEuros(1234.4)).toBe(12.34);
    expect(centsToEuros(1234.6)).toBe(12.35);
  });
});

describe('toAnalyticsItem', () => {
  it('defaults the quantity to 1 and converts the price', () => {
    expect(toAnalyticsItem({ id: 'pitva-huivi', name: 'PitVa-huivi', priceCents: 2500 })).toEqual({
      item_id: 'pitva-huivi',
      item_name: 'PitVa-huivi',
      price: 25,
      quantity: 1,
    });
  });
  it('keeps an explicit quantity', () => {
    expect(
      toAnalyticsItem({ id: 'huppari', name: 'Huppari', priceCents: 4500, quantity: 3 }),
    ).toEqual({
      item_id: 'huppari',
      item_name: 'Huppari',
      price: 45,
      quantity: 3,
    });
  });
});

describe('trackEvent', () => {
  it('pushes the event and params onto window.dataLayer', () => {
    vi.stubGlobal('window', { dataLayer: [] });
    trackEvent('view_item', { value: 1 });
    expect(window.dataLayer).toEqual([{ event: 'view_item', value: 1 }]);
  });
  it('is a no-op on the server', () => {
    expect(() => trackEvent('view_item', { value: 1 })).not.toThrow();
  });
});

describe('trackEcommerce', () => {
  it('wraps the e-commerce params in a nested ecommerce object', () => {
    vi.stubGlobal('window', { dataLayer: [] });
    trackEcommerce('add_to_cart', {
      currency: 'EUR',
      value: 1,
      items: [{ item_id: 'x', item_name: 'X', price: 1, quantity: 1 }],
    });
    expect(window.dataLayer).toEqual([
      { ecommerce: null },
      {
        event: 'add_to_cart',
        ecommerce: {
          currency: 'EUR',
          value: 1,
          items: [{ item_id: 'x', item_name: 'X', price: 1, quantity: 1 }],
        },
      },
    ]);
  });
  it('is a no-op on the server', () => {
    expect(() =>
      trackEcommerce('add_to_cart', {
        currency: 'EUR',
        value: 1,
        items: [{ item_id: 'x', item_name: 'X', price: 1, quantity: 1 }],
      }),
    ).not.toThrow();
  });
});

describe('updateConsent', () => {
  it('pushes a gtag-style Arguments command onto window.dataLayer', () => {
    vi.stubGlobal('window', { dataLayer: [] });
    updateConsent('granted');
    const pushed = window.dataLayer?.[0];
    expect(Object.prototype.toString.call(pushed)).toBe('[object Arguments]');
    expect(Array.isArray(pushed)).toBe(false);
    expect(Array.from(pushed as ArrayLike<unknown>)).toEqual([
      'consent',
      'update',
      { analytics_storage: 'granted' },
    ]);
  });
  it('is a no-op on the server', () => {
    expect(() => updateConsent('granted')).not.toThrow();
  });
});

describe('writeConsentCookie', () => {
  it('writes a Secure first-party cookie over https', () => {
    vi.stubGlobal('window', { location: { protocol: 'https:' } });
    vi.stubGlobal('document', { cookie: '' });
    writeConsentCookie('denied');
    expect(document.cookie).toContain('kontti_consent=denied');
    expect(document.cookie).toContain('Max-Age=');
    expect(document.cookie).toContain('Path=/');
    expect(document.cookie).toContain('SameSite=Lax');
    expect(document.cookie).toContain('Secure');
  });
  it('omits Secure over http', () => {
    vi.stubGlobal('window', { location: { protocol: 'http:' } });
    vi.stubGlobal('document', { cookie: '' });
    writeConsentCookie('denied');
    expect(document.cookie).toContain('kontti_consent=denied');
    expect(document.cookie).not.toContain('Secure');
  });
  it('is a no-op on the server', () => {
    expect(() => writeConsentCookie('denied')).not.toThrow();
  });
});
