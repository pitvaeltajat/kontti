import { describe, expect, it } from 'vitest';
import { formatIban } from '@/lib/iban';

describe('formatIban', () => {
  it('groups an unspaced IBAN in fours', () => {
    expect(formatIban('FI2112345600000785')).toBe('FI21 1234 5600 0007 85');
  });
  it('is idempotent on an already-spaced value', () => {
    expect(formatIban('FI21 1234 5600 0007 85')).toBe('FI21 1234 5600 0007 85');
  });
  it('uppercases lowercase input', () => {
    expect(formatIban('fi2112345600000785')).toBe('FI21 1234 5600 0007 85');
  });
  it('returns an empty string for empty input', () => {
    expect(formatIban('')).toBe('');
  });
  it('groups a non-multiple-of-4 tail correctly', () => {
    expect(formatIban('FI211234560000078')).toBe('FI21 1234 5600 0007 8');
  });
});
