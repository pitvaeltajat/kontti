import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ prisma: {} }));

import { kammiHostNoticeSubject } from '@/lib/emails/kammiBooking';

describe('kammiHostNoticeSubject', () => {
  const d = '16.7.2027–18.7.2027';
  it('tells an unpaid invoice booking from a paid one', () => {
    expect(kammiHostNoticeSubject({ status: 'PENDING', invoiceNumber: '1' }, d)).toBe(
      `Uusi Kammi-varaus ${d} – lasku lähetetty, odottaa maksua`,
    );
    expect(kammiHostNoticeSubject({ status: 'CONFIRMED', invoiceNumber: '1' }, d)).toBe(
      `Kammi-varaus ${d} – lasku maksettu`,
    );
  });
  it('flags bookings awaiting confirmation and keeps the plain subject otherwise', () => {
    expect(
      kammiHostNoticeSubject({ status: 'AWAITING_CONFIRMATION', invoiceNumber: null }, d),
    ).toBe(`Uusi Kammi-varaus ${d} – odottaa vahvistusta`);
    expect(kammiHostNoticeSubject({ status: 'CONFIRMED', invoiceNumber: null }, d)).toBe(
      `Uusi Kammi-varaus ${d}`,
    );
  });
});
