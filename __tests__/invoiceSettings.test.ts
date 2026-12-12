import { describe, expect, it } from 'vitest';
import { isInvoicePaymentConfigured, isInvoiceSettingsConfigured } from '@/lib/invoiceSettings';

const SELLER = { legalName: 'Pitkäjärven Vaeltajat ry', businessId: '1234567-8' };

describe('isInvoiceSettingsConfigured', () => {
  it('is true with a legal name and a business id', () => {
    expect(isInvoiceSettingsConfigured(SELLER)).toBe(true);
  });

  it('is false when either field is missing or blank', () => {
    expect(isInvoiceSettingsConfigured(null)).toBe(false);
    expect(isInvoiceSettingsConfigured({ legalName: '', businessId: '1234567-8' })).toBe(false);
    expect(isInvoiceSettingsConfigured({ legalName: 'Ry', businessId: '   ' })).toBe(false);
  });
});

describe('isInvoicePaymentConfigured', () => {
  it('is true when the seller details and an IBAN are present', () => {
    expect(isInvoicePaymentConfigured({ ...SELLER, iban: 'FI00 0000 0000 0000 00' })).toBe(true);
  });

  it('is false without an IBAN', () => {
    expect(isInvoicePaymentConfigured({ ...SELLER, iban: '' })).toBe(false);
    expect(isInvoicePaymentConfigured({ ...SELLER, iban: '   ' })).toBe(false);
  });

  it('is false without the seller details even with an IBAN', () => {
    expect(
      isInvoicePaymentConfigured({ legalName: '', businessId: '1234567-8', iban: 'FI00' }),
    ).toBe(false);
    expect(isInvoicePaymentConfigured(null)).toBe(false);
  });
});
