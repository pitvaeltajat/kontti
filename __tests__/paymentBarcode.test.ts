import { describe, expect, it } from 'vitest';
import { buildPaymentBarcode, code128cModules } from '@/lib/paymentBarcode';
import { formatRfReference, referenceForInvoice, toRfReference } from '@/lib/rfReference';

const IBAN = 'FI21 1234 5600 0007 85';
const REFERENCE = formatRfReference(referenceForInvoice('2026-0001'));
const DUE = new Date(2026, 11, 26);

describe('buildPaymentBarcode', () => {
  it('builds the 54-digit version 5 payload', () => {
    const payload = buildPaymentBarcode({
      iban: IBAN,
      reference: REFERENCE,
      amountCents: 21000,
      dueDate: DUE,
    });

    expect(payload).toMatch(/^\d{54}$/);
    expect(payload![0]).toBe('5');
    expect(payload!.slice(1, 17)).toBe('2112345600000785');
    expect(payload!.slice(17, 23)).toBe('000210');
    expect(payload!.slice(23, 25)).toBe('00');
    expect(payload!.slice(25, 48)).toBe('31000000000000020260001');
    expect(payload!.slice(48, 54)).toBe('261226');
  });

  it('matches the official Finanssiala guide test vector', () => {
    const payload = buildPaymentBarcode({
      iban: 'FI58 1017 1000 0001 22',
      reference: 'RF06 559582243294671',
      amountCents: 48299,
      dueDate: new Date(2010, 0, 31),
    });

    expect(payload).toBe('558101710000001220004829906000000559582243294671100131');
  });

  it('keeps the reference field at 23 digits for a maximum-length RF base', () => {
    const base = '123456789012345678901'; // 21 digits, the ISO 11649 maximum
    const reference = toRfReference(base);
    const payload = buildPaymentBarcode({
      iban: IBAN,
      reference,
      amountCents: 21000,
      dueDate: DUE,
    })!;

    expect(payload.slice(25, 48)).toHaveLength(23);
    expect(payload.slice(25, 48)).toBe(reference.slice(2, 4) + base);
  });

  it('returns null for a non-Finnish IBAN', () => {
    expect(
      buildPaymentBarcode({
        iban: 'NL91 ABNA 0417 1643 00',
        reference: REFERENCE,
        amountCents: 21000,
        dueDate: DUE,
      }),
    ).toBeNull();
  });

  it('returns null for an invalid RF reference', () => {
    expect(
      buildPaymentBarcode({
        iban: IBAN,
        reference: 'RF00 2026 0001',
        amountCents: 21000,
        dueDate: DUE,
      }),
    ).toBeNull();
  });

  it('returns null for a non-numeric RF reference', () => {
    expect(
      buildPaymentBarcode({
        iban: IBAN,
        reference: toRfReference('ABC'),
        amountCents: 21000,
        dueDate: DUE,
      }),
    ).toBeNull();
  });

  it('returns null for an out-of-range amount', () => {
    expect(
      buildPaymentBarcode({
        iban: IBAN,
        reference: REFERENCE,
        amountCents: 100_000_000,
        dueDate: DUE,
      }),
    ).toBeNull();
  });

  it('builds a payload for a zero amount', () => {
    const payload = buildPaymentBarcode({
      iban: IBAN,
      reference: REFERENCE,
      amountCents: 0,
      dueDate: DUE,
    });

    expect(payload).toMatch(/^\d{54}$/);
    expect(payload!.slice(17, 23)).toBe('000000');
    expect(payload!.slice(23, 25)).toBe('00');
  });

  it('builds a payload for the maximum amount', () => {
    const payload = buildPaymentBarcode({
      iban: IBAN,
      reference: REFERENCE,
      amountCents: 99_999_999,
      dueDate: DUE,
    });

    expect(payload).toMatch(/^\d{54}$/);
    expect(payload!.slice(17, 23)).toBe('999999');
    expect(payload!.slice(23, 25)).toBe('99');
  });

  it('returns null for an invalid due date', () => {
    expect(
      buildPaymentBarcode({
        iban: IBAN,
        reference: REFERENCE,
        amountCents: 21000,
        dueDate: new Date('not a date'),
      }),
    ).toBeNull();
  });
});

describe('code128cModules', () => {
  it('encodes a 54-digit payload as 332 modules', () => {
    const payload = buildPaymentBarcode({
      iban: IBAN,
      reference: REFERENCE,
      amountCents: 21000,
      dueDate: DUE,
    })!;
    const runs = code128cModules(payload);
    expect(runs.reduce((a, b) => a + b, 0)).toBe(332);
    expect(runs.slice(0, 6)).toEqual([2, 1, 1, 2, 3, 2]);
    expect(runs.slice(-7)).toEqual([2, 3, 3, 1, 1, 1, 2]);
  });

  it('computes the check symbol for the Finanssiala guide payload', () => {
    const payload = buildPaymentBarcode({
      iban: 'FI58 1017 1000 0001 22',
      reference: 'RF06 559582243294671',
      amountCents: 48299,
      dueDate: new Date(2010, 0, 31),
    })!;

    // Check symbol value 31 (pattern '212321'): START C occupies runs 0–5, the
    // 27 data symbols occupy runs 6–167, so the check symbol is runs 168–173.
    expect(code128cModules(payload).slice(168, 174)).toEqual([2, 1, 2, 3, 2, 1]);
  });

  it('computes the check symbol for a small known payload', () => {
    // digits '00' -> values [105, 0]; check = (105 + 0 * 1) % 103 = 2,
    // whose pattern is '222221'.
    const runs = code128cModules('00');
    expect(runs.slice(12, 18)).toEqual([2, 2, 2, 2, 2, 1]);
  });

  it('encodes a short payload as the full expected run-length array', () => {
    expect(code128cModules('00')).toEqual([
      2, 1, 1, 2, 3, 2, 2, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 2, 3, 3, 1, 1, 1, 2,
    ]);
  });

  it('rejects non-numeric and odd-length input', () => {
    expect(() => code128cModules('12A4')).toThrow();
    expect(() => code128cModules('123')).toThrow();
  });
});
