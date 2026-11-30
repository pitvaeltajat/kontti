import { describe, expect, it } from 'vitest';
import { renderInvoicePdf, type InvoicePdfData } from '@/lib/invoicePdf';

const fixture: InvoicePdfData = {
  seller: {
    legalName: 'Pitkäjärven Vaeltajat ry',
    businessId: '1234567-8',
    vatStatus: 'Ei ALV-rekisterissä',
    address: 'Metsätie 1',
    postal: '00000 Esimerkki',
    email: 'laskutus@esimerkki.fi',
    phone: '040 123 4567',
    website: 'https://esimerkki.fi',
    vatNote: 'Ei arvonlisäveroa (vähäinen toiminta).',
    footer: 'Maksun viivästyessä perimme korkolain mukaisen viivästyskoron.',
  },
  invoiceNumber: 'PITVA-2026-0001',
  issuedAt: new Date('2026-11-30T00:00:00.000Z'),
  dueDate: new Date('2026-12-14T00:00:00.000Z'),
  billTo: { name: 'Maija Meikäläinen', email: 'maija@example.fi' },
  lines: [{ name: 'Syysretki 2026', quantity: 1, unitCents: 3500, totalCents: 3500 }],
  totalCents: 3500,
  payment: {
    accountHolder: 'Pitkäjärven Vaeltajat ry',
    iban: 'FI00 0000 0000 0000 00',
    bic: 'NDEAFIHH',
    reference: 'PITVA-2026-0001',
    amountCents: 3500,
    dueDate: new Date('2026-12-14T00:00:00.000Z'),
  },
};

describe('renderInvoicePdf', () => {
  it('returns bytes starting with %PDF', async () => {
    const bytes = await renderInvoicePdf(fixture);
    expect(Buffer.from(bytes).subarray(0, 4).toString('latin1')).toBe('%PDF');
  });

  it('renders Finnish characters and the euro sign without throwing', async () => {
    await expect(renderInvoicePdf(fixture)).resolves.toBeInstanceOf(Uint8Array);
  });
});
