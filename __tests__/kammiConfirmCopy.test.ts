import { describe, expect, it } from 'vitest';
import { kammiConfirmCopy } from '@/lib/kammi';

describe('kammiConfirmCopy', () => {
  it('says "mark paid" for an unpaid invoice booking and mentions the receipt', () => {
    const c = kammiConfirmCopy(
      { status: 'PENDING', invoiceNumber: '2026-0005' },
      '16.07.2027–18.07.2027',
    );
    expect(c.button).toBe('Merkitse maksetuksi');
    expect(c.confirm.title).toBe('Merkitse lasku maksetuksi');
    expect(c.confirm.description).toContain('2026-0005');
    expect(c.confirm.description).toContain('kuitti');
  });

  it('keeps plain "Vahvista" for a booking awaiting confirmation', () => {
    const c = kammiConfirmCopy({ status: 'AWAITING_CONFIRMATION', invoiceNumber: null }, 'x');
    expect(c.button).toBe('Vahvista');
    expect(c.confirm.description).not.toContain('kuitti');
  });
});
