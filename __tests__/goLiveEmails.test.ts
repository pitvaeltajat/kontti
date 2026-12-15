import { describe, expect, it } from 'vitest';
import { buildRawEmail } from '@/lib/emails/ses-client';
import { renderKammiHostCancellationEmail } from '@/lib/emails';
import { shouldMail, renderErrorReport } from '@/lib/reportError';

describe('Reply-To header', () => {
  const base = {
    from: 'kontti@example.fi',
    to: ['a@example.fi'],
    subject: 'Hei',
    html: '<p>x</p>',
  };

  it('is written when given and stripped of CR/LF', () => {
    const mime = buildRawEmail({ ...base, replyTo: 'host@example.fi\r\nBcc: evil@x' });
    expect(mime).toContain('Reply-To: host@example.fiBcc: evil@x\r\n');
    expect(mime).not.toMatch(/^Bcc:/m);
  });

  it('is omitted when null', () => {
    expect(buildRawEmail({ ...base, replyTo: null })).not.toContain('Reply-To:');
  });
});

describe('host cancellation email', () => {
  const b = {
    name: 'Maija',
    organization: 'Siniset',
    email: 'maija@example.fi',
    startISO: '2027-01-26',
    endISO: '2027-01-27',
    nights: 1,
    totalCents: 10000,
    paid: true,
  };

  it('names the booker and flags a paid booking for refund', () => {
    const { subject, html } = renderKammiHostCancellationEmail(b);
    expect(subject).toContain('26.01.2027–27.01.2027');
    expect(html).toContain('Maija · Siniset · maija@example.fi');
    expect(html).toContain('Varaus oli maksettu');
    expect(renderKammiHostCancellationEmail({ ...b, paid: false }).html).not.toContain(
      'Varaus oli maksettu',
    );
  });
});

describe('error reports', () => {
  it('throttles the same label for 15 minutes', () => {
    const t = 1_000_000;
    expect(shouldMail('x', t)).toBe(true);
    expect(shouldMail('x', t + 60_000)).toBe(false);
    expect(shouldMail('y', t + 60_000)).toBe(true);
    expect(shouldMail('x', t + 15 * 60_000)).toBe(true);
  });

  it('escapes the message', () => {
    const { subject, html } = renderErrorReport('Kammi-checkout', new Error('<b>boom</b>'));
    expect(subject).toBe('Virhe: Kammi-checkout');
    expect(html).toContain('&lt;b&gt;boom&lt;/b&gt;');
  });
});
