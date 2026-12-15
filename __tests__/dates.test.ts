import { describe, expect, it } from 'vitest';
import { formatDate, formatDateRange, formatDatesInText, formatDateTime } from '@/lib/dates';

describe('lib/dates', () => {
  it('zero-pads day and month', () => {
    expect(formatDate('2027-07-06')).toBe('06.07.2027');
    expect(formatDate(new Date(2027, 0, 5))).toBe('05.01.2027');
    expect(formatDateTime(new Date(2026, 11, 3, 9, 7))).toBe('03.12.2026 09:07');
  });
  it('takes an ISO date string as-is, without a timezone shift', () => {
    expect(formatDate('2026-12-31')).toBe('31.12.2026');
    expect(formatDateRange('2027-07-16', '2027-07-18')).toBe('16.07.2027 – 18.07.2027');
  });

  it('rewrites ISO dates inside stored text', () => {
    expect(formatDatesInText('Kammi-varaus luotiin (2027-07-16–2027-07-18).')).toBe(
      'Kammi-varaus luotiin (16.07.2027–18.07.2027).',
    );
    expect(formatDatesInText('Lasku 2026-0005 lähetetty')).toBe('Lasku 2026-0005 lähetetty');
  });
});
