import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  renderKammiConfirmationEmail,
  renderKammiCancellationEmail,
  renderKammiReceiptPdf,
  type KammiEmailData,
} from '@/lib/emails';

const data: KammiEmailData = {
  name: 'Maija',
  startISO: '2027-01-26',
  endISO: '2027-01-27',
  nights: 1,
  totalCents: 10000,
  keycode: '1234',
  instructions: '',
};

describe('Kammi emails', () => {
  it('confirmation has no button and mentions the receipt only when attached', () => {
    const plain = renderKammiConfirmationEmail(data).html;
    expect(plain).not.toContain('class="button"');
    expect(plain).not.toContain('Kuitti maksusta');
    expect(renderKammiConfirmationEmail(data, { receiptAttached: true }).html).toContain(
      'Kuitti maksusta on liitteenä',
    );
  });

  it('cancellation has no button, Finnish dates and the host contact', () => {
    const { subject, html } = renderKammiCancellationEmail({ ...data, paid: true });
    expect(html).not.toContain('class="button"');
    expect(subject).toContain('26.01.2027–27.01.2027');
    expect(html).toContain('044 9747446');
    expect(html).toContain('Maksun palautuksesta');
  });

  it('cancellation of an unpaid booking says nothing was charged', () => {
    const { html } = renderKammiCancellationEmail({ ...data, paid: false });
    expect(html).toContain('ei ole veloitettu');
    expect(html).not.toContain('Maksun palautuksesta');
  });

  it('renders a one-page receipt PDF', async () => {
    const bytes = await renderKammiReceiptPdf({
      seller: {
        legalName: 'Pitkäjärven Vaeltajat ry',
        businessId: '1234567-8',
        vatStatus: '',
        address: '',
        postal: '',
        email: '',
        phone: '',
        website: '',
        vatNote: '',
        footer: '',
      },
      number: 'K-ABCDEFGH',
      paidAt: new Date('2026-12-11T10:00:00Z'),
      method: 'Verkkomaksu',
      name: 'Maija',
      email: 'maija@example.fi',
      line: 'Kammi 2027-01-26–2027-01-27 (1 yötä)',
      totalCents: 10000,
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
  });
});
