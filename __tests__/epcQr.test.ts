import { describe, expect, it } from 'vitest';
import {
  buildEpcPayload,
  buildQrMatrix,
  isEpcQrEligible,
  qrLayout,
  type EpcPayment,
} from '@/lib/epcQr';

const payment: EpcPayment = {
  accountHolder: 'Pitkäjärven Vaeltajat ry',
  iban: 'NL91 ABNA 0417 1643 00',
  bic: 'ABNANL2A',
  reference: 'RF18 1234 5678 9',
  amountCents: 3500,
  dueDate: new Date('2026-12-14T00:00:00.000Z'),
};

describe('buildEpcPayload', () => {
  it('emits the Finance Finland QR fields in order with empty optional lines', () => {
    const fields = buildEpcPayload(payment).split('\n');
    expect(fields[0]).toBe('BCD');
    expect(fields[1]).toBe('001');
    expect(fields[2]).toBe('1');
    expect(fields[3]).toBe('SCT');
    expect(fields[4]).toBe('ABNANL2A');
    expect(fields[5]).toBe('Pitkäjärven Vaeltajat ry');
    expect(fields[6]).toBe('NL91ABNA0417164300');
    expect(fields[7]).toBe('EUR35.00');
    expect(fields[8]).toBe('');
    expect(fields[9]).toBe('RF18123456789');
    expect(fields[10]).toBe('');
    expect(fields[11]).toBe('ReqdExctnDt/2026-12-14');
  });

  it('ends at the RF field when no due date is given', () => {
    const fields = buildEpcPayload({ ...payment, dueDate: undefined }).split('\n');
    expect(fields).toHaveLength(10);
    expect(fields[9]).toBe('RF18123456789');
  });

  it('formats the amount with a dot and two decimals', () => {
    expect(buildEpcPayload({ ...payment, amountCents: 123456 }).split('\n')[7]).toBe('EUR1234.56');
  });

  it('uppercases a lower-case IBAN and reference and keeps field 9 empty', () => {
    const fields = buildEpcPayload({
      ...payment,
      iban: 'nl91 abna 0417 1643 00',
      reference: 'rf18 1234 5678 9',
    }).split('\n');
    expect(fields[6]).toBe('NL91ABNA0417164300');
    expect(fields[8]).toBe('');
    expect(fields[9]).toBe('RF18123456789');
  });
});

describe('isEpcQrEligible', () => {
  it('accepts a complete, valid payment', () => {
    expect(isEpcQrEligible(payment)).toBe(true);
  });

  it('rejects an empty BIC (BIC is mandatory)', () => {
    expect(isEpcQrEligible({ ...payment, bic: '' })).toBe(false);
  });

  it('accepts an 11-character BIC', () => {
    expect(isEpcQrEligible({ ...payment, bic: 'ABNANL2AXXX' })).toBe(true);
  });

  it('rejects a newline in a field', () => {
    expect(isEpcQrEligible({ ...payment, accountHolder: 'Foo\nBar' })).toBe(false);
    expect(isEpcQrEligible({ ...payment, bic: 'ABNA\nNL2A' })).toBe(false);
  });

  it('rejects a missing IBAN', () => {
    expect(isEpcQrEligible({ ...payment, iban: '' })).toBe(false);
  });

  it('rejects an invalid RF reference', () => {
    expect(isEpcQrEligible({ ...payment, reference: 'RF00 1234 5678 9' })).toBe(false);
    expect(isEpcQrEligible({ ...payment, reference: '' })).toBe(false);
  });

  it('rejects a zero or too-large amount', () => {
    expect(isEpcQrEligible({ ...payment, amountCents: 0 })).toBe(false);
    expect(isEpcQrEligible({ ...payment, amountCents: 100_000_000_000 })).toBe(false);
  });

  it('rejects over-length fields', () => {
    expect(isEpcQrEligible({ ...payment, accountHolder: 'A'.repeat(71) })).toBe(false);
    expect(isEpcQrEligible({ ...payment, iban: 'N'.repeat(35) })).toBe(false);
    expect(isEpcQrEligible({ ...payment, reference: `RF18${'1'.repeat(34)}` })).toBe(false);
    expect(isEpcQrEligible({ ...payment, bic: 'B'.repeat(12) })).toBe(false);
  });
});

describe('qrLayout', () => {
  it('keeps the quiet zone at four modules or more and the tile at most 106 pt', () => {
    for (const moduleCount of [21, 33, 37, 41, 57, 97]) {
      const layout = qrLayout(moduleCount);
      expect(layout.tile).toBeLessThanOrEqual(106);
      expect(layout.quiet / layout.moduleSize).toBeGreaterThanOrEqual(4);
    }
  });
});

describe('buildQrMatrix', () => {
  it('returns a square matrix with at least one dark module', () => {
    const matrix = buildQrMatrix(buildEpcPayload(payment));
    expect(Number.isInteger(matrix.size)).toBe(true);
    expect(matrix.size).toBeGreaterThan(0);
    expect(matrix.version).toBeGreaterThan(0);
    let dark = 0;
    for (let r = 0; r < matrix.size; r++) {
      for (let c = 0; c < matrix.size; c++) {
        if (matrix.isDark(r, c)) dark++;
      }
    }
    expect(dark).toBeGreaterThan(0);
    // The top-left finder pattern always starts with a dark module.
    expect(matrix.isDark(0, 0)).toBe(true);
  });
});
