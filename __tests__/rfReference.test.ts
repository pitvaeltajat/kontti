import { describe, expect, it } from 'vitest';
import {
  formatRfReference,
  isValidRfReference,
  referenceForInvoice,
  toRfReference,
} from '@/lib/rfReference';

describe('rfReference', () => {
  it('computes the canonical ISO 11649 example', () => {
    expect(toRfReference('539007547034')).toBe('RF18539007547034');
  });

  it('formats a reference in groups of four from the left', () => {
    expect(formatRfReference('RF18539007547034')).toBe('RF18 5390 0754 7034');
    expect(formatRfReference('RF18 1234 5678 9')).toBe('RF18 1234 5678 9');
  });

  it('validates the shape and the mod-97 checksum', () => {
    expect(isValidRfReference('RF18 5390 0754 7034')).toBe(true);
    expect(isValidRfReference('RF18 1234 5678 9')).toBe(true);
    expect(isValidRfReference('RF00 1234 5678 9')).toBe(false);
  });

  it('derives a valid, stable reference from an invoice number', () => {
    const reference = referenceForInvoice('PITVA-2026-0001');
    expect(isValidRfReference(reference)).toBe(true);
    expect(referenceForInvoice('PITVA-2026-0001')).toBe(reference);
  });
});
