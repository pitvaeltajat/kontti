import { describe, expect, it } from 'vitest';
import { formatInvoiceNumber, resolveDueDate, resolveInvoiceTerm } from '@/lib/invoiceTerm';

const NOW = new Date('2026-11-30T12:00:00.000Z');

function tomorrow(from: Date): Date {
  const next = new Date(from);
  next.setDate(next.getDate() + 1);
  return next;
}

describe('resolveInvoiceTerm', () => {
  it('lets a fixed due date win over term days and the default', () => {
    const fixed = new Date('2026-12-24T00:00:00.000Z');
    const term = resolveInvoiceTerm(
      { invoiceTermDays: 30, invoiceDueDate: fixed },
      { termDays: 14 },
      NOW,
    );
    expect(term).toEqual({ dueDate: fixed });
  });

  it('lets per-item term days win over the settings default', () => {
    const term = resolveInvoiceTerm(
      { invoiceTermDays: 7, invoiceDueDate: null },
      { termDays: 14 },
      NOW,
    );
    expect(term).toEqual({ daysUntilDue: 7 });
  });

  it('uses the settings default when the item has neither', () => {
    const term = resolveInvoiceTerm({ invoiceTermDays: null, invoiceDueDate: null }, { termDays: 21 }, NOW);
    expect(term).toEqual({ daysUntilDue: 21 });
  });

  it('falls back to 14 days when nothing is configured', () => {
    const term = resolveInvoiceTerm({ invoiceTermDays: null, invoiceDueDate: null }, null, NOW);
    expect(term).toEqual({ daysUntilDue: 14 });
  });

  it('clamps a past due date to tomorrow', () => {
    const past = new Date('2026-11-01T00:00:00.000Z');
    const term = resolveInvoiceTerm({ invoiceTermDays: null, invoiceDueDate: past }, null, NOW);
    expect(term.dueDate?.getTime()).toBe(tomorrow(NOW).getTime());
  });

  it('keeps a future due date unchanged', () => {
    const future = new Date('2026-12-31T00:00:00.000Z');
    const term = resolveInvoiceTerm({ invoiceTermDays: null, invoiceDueDate: future }, null, NOW);
    expect(term.dueDate).toBe(future);
  });

  it('clamps a past fixed due date to tomorrow for a batch send and passes term days through', () => {
    const sendNow = new Date('2026-12-08T09:00:00.000Z');
    const past = new Date('2026-11-01T00:00:00.000Z');
    const clamped = resolveInvoiceTerm(
      { invoiceTermDays: null, invoiceDueDate: past },
      null,
      sendNow,
    );
    expect(clamped.dueDate?.getTime()).toBe(tomorrow(sendNow).getTime());

    const termDays = resolveInvoiceTerm(
      { invoiceTermDays: 10, invoiceDueDate: null },
      { termDays: 14 },
      sendNow,
    );
    expect(termDays).toEqual({ daysUntilDue: 10 });
  });
});

describe('resolveDueDate', () => {
  it('returns a fixed due date unchanged', () => {
    const fixed = new Date('2026-12-24T00:00:00.000Z');
    expect(resolveDueDate({ dueDate: fixed }, NOW)).toBe(fixed);
  });

  it('adds daysUntilDue to now', () => {
    expect(resolveDueDate({ daysUntilDue: 7 }, NOW).getTime()).toBe(
      NOW.getTime() + 7 * 86_400_000,
    );
  });

  it('falls back to 14 days when the term is empty', () => {
    expect(resolveDueDate({}, NOW).getTime()).toBe(NOW.getTime() + 14 * 86_400_000);
  });
});

describe('formatInvoiceNumber', () => {
  it('pads the sequence to four digits', () => {
    expect(formatInvoiceNumber('PITVA', 1, 2026)).toBe('PITVA-2026-0001');
    expect(formatInvoiceNumber('PITVA', 42, 2026)).toBe('PITVA-2026-0042');
  });
  it('does not truncate a longer sequence', () => {
    expect(formatInvoiceNumber('PITVA', 12345, 2026)).toBe('PITVA-2026-12345');
  });
});
