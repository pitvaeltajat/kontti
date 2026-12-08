import { describe, expect, it } from 'vitest';
import { resolveCartPaymentMethod } from '@/lib/cart-checkout';

describe('resolveCartPaymentMethod', () => {
  it('blocks the invoice flow while the price is unknown', () => {
    expect(
      resolveCartPaymentMethod({
        invoiceFlow: true,
        priceUnknown: true,
        totalCents: 0,
        deferred: false,
      }),
    ).toEqual({ blocked: 'price_unknown' });
  });

  it('uses invoice when the invoice flow has a known positive total', () => {
    expect(
      resolveCartPaymentMethod({
        invoiceFlow: true,
        priceUnknown: false,
        totalCents: 2500,
        deferred: false,
      }),
    ).toEqual({ method: 'invoice' });
  });

  it('falls back to card for a free invoice registration', () => {
    expect(
      resolveCartPaymentMethod({
        invoiceFlow: true,
        priceUnknown: false,
        totalCents: 0,
        deferred: false,
      }),
    ).toEqual({ method: 'card' });
  });

  it('uses deferred_event for a non-invoice deferred checkout', () => {
    expect(
      resolveCartPaymentMethod({
        invoiceFlow: false,
        priceUnknown: false,
        totalCents: 2500,
        deferred: true,
      }),
    ).toEqual({ method: 'deferred_event' });
  });

  it('uses card for a normal non-invoice checkout', () => {
    expect(
      resolveCartPaymentMethod({
        invoiceFlow: false,
        priceUnknown: false,
        totalCents: 2500,
        deferred: false,
      }),
    ).toEqual({ method: 'card' });
  });
});
