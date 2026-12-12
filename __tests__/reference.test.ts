import { describe, expect, it } from 'vitest';
import {
  computeCheckDigit,
  formatReference,
  isValidReference,
  normalizeReferenceBase,
  referenceForInvoice,
  toReference,
} from '@/lib/reference';

describe('reference', () => {
  it('computes the 7-3-1 check digit', () => {
    expect(computeCheckDigit('123456')).toBe('1');
    expect(computeCheckDigit('55958224329467')).toBe('1');
    expect(computeCheckDigit('20260001')).toBe('7');
  });

  it('builds a domestic reference from a base', () => {
    expect(toReference('123456')).toBe('1234561');
  });

  it('derives a valid, stable reference from an invoice number', () => {
    expect(referenceForInvoice('2026-0001')).toBe('202600017');
    expect(referenceForInvoice('PITVA-2026-0001')).toBe('202600017');
  });

  it('validates the shape and the 7-3-1 check digit', () => {
    expect(isValidReference('202600017')).toBe(true);
    expect(isValidReference('202600018')).toBe(false);
    expect(isValidReference('2026 0001 7')).toBe(true);
    expect(isValidReference('RF18539007547034')).toBe(false);
    expect(isValidReference('')).toBe(false);
  });

  it('accepts references at the length boundaries', () => {
    expect(isValidReference('1232')).toBe(true);
    expect(isValidReference('12345678901234567894')).toBe(true);
    expect(isValidReference('123456789012345678901')).toBe(false);
  });

  it('truncates a base longer than 19 digits to 19 digits', () => {
    expect(normalizeReferenceBase('12345678901234567890123')).toBe('1234567890123456789');
  });

  it('returns an empty reference when the invoice number has no digits', () => {
    expect(referenceForInvoice('')).toBe('');
    expect(referenceForInvoice('ABC')).toBe('');
  });

  it('formats a reference by stripping whitespace', () => {
    expect(formatReference('2026 0001 7')).toBe('202600017');
  });

  it('throws on an empty base', () => {
    expect(() => toReference('')).toThrow();
    expect(() => computeCheckDigit('')).toThrow();
  });
});
