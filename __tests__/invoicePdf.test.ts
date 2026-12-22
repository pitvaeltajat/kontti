import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { renderInvoicePdf, type InvoicePdfData } from '@/lib/invoicePdf';
import { formatReference, referenceForInvoice } from '@/lib/reference';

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
  invoiceNumber: '2026-0001',
  issuedAt: new Date('2026-11-30T00:00:00.000Z'),
  dueDate: new Date('2026-12-14T00:00:00.000Z'),
  billTo: { name: 'Maija Meikäläinen', email: 'maija@example.fi' },
  lines: [{ name: 'Syysretki 2026', quantity: 1, unitCents: 3500, totalCents: 3500 }],
  totalCents: 3500,
  payment: {
    accountHolder: 'Pitkäjärven Vaeltajat ry',
    iban: 'FI21 1234 5600 0007 85',
    bic: 'ABNANL2A',
    reference: formatReference(referenceForInvoice('2026-0001')),
    amountCents: 3500,
    dueDate: new Date('2026-12-14T00:00:00.000Z'),
  },
};

type Placement = { text: string; x: number; y: number };

/** Decode a PDF hex string (`<...>`) as WinAnsi/latin1 text. */
function decodeHex(hex: string): string {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return Buffer.from(bytes).toString('latin1');
}

/** Decode a PDF literal string (`(...)`) with its escape sequences. */
function decodeLiteral(literal: string): string {
  return literal.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, esc: string) => {
    switch (esc) {
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      case 'b':
        return '\b';
      case 'f':
        return '\f';
      case '(':
        return '(';
      case ')':
        return ')';
      case '\\':
        return '\\';
      default:
        return String.fromCharCode(parseInt(esc, 8));
    }
  });
}

/** Concatenate and decode every content stream of a page. */
function readPageContent(doc: PDFDocument, pageIndex: number): string {
  const contents = doc.getPage(pageIndex).node.Contents();
  if (!contents) return '';
  const streams: PDFRawStream[] = [];
  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i++) {
      const stream = contents.lookup(i);
      if (stream instanceof PDFRawStream) streams.push(stream);
    }
  } else if (contents instanceof PDFRawStream) {
    streams.push(contents);
  }
  return streams
    .map((stream) => Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1'))
    .join('\n');
}

/** Extract `{ text, x, y }` for every single-line `drawText` in a content stream. */
function extractPlacements(content: string): Placement[] {
  const tjs: { index: number; text: string }[] = [];
  const tjRe = /(?:<([0-9A-Fa-f]*)>|\(((?:\\.|[^\\()])*)\))\s*Tj/g;
  let match: RegExpExecArray | null;
  while ((match = tjRe.exec(content)) !== null) {
    tjs.push({
      index: match.index,
      text: match[1] !== undefined ? decodeHex(match[1]) : decodeLiteral(match[2]),
    });
  }

  const placements: Placement[] = [];
  const tmRe = /([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+Tm/g;
  let ti = 0;
  while ((match = tmRe.exec(content)) !== null) {
    while (ti < tjs.length && tjs[ti].index < match.index) ti++;
    if (ti >= tjs.length) break;
    placements.push({ text: tjs[ti].text, x: parseFloat(match[5]), y: parseFloat(match[6]) });
  }
  return placements;
}

/** Count filled rectangle paths (pdf-lib emits `m`/`l`/`h`/`f`, not `re`). */
function countRectangles(content: string): number {
  return (content.match(/^f$/gm) ?? []).length;
}

describe('renderInvoicePdf', () => {
  it('returns bytes starting with %PDF', async () => {
    const bytes = await renderInvoicePdf(fixture);
    expect(Buffer.from(bytes).subarray(0, 4).toString('latin1')).toBe('%PDF');
  });

  it('renders Finnish characters and the euro sign without throwing', async () => {
    await expect(renderInvoicePdf(fixture)).resolves.toBeInstanceOf(Uint8Array);
  });

  it('renders a single-line invoice as exactly one page', async () => {
    const bytes = await renderInvoicePdf(fixture);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
  });

  it('paginates a long invoice across multiple pages', async () => {
    const lines = Array.from({ length: 80 }, (_, i) => ({
      name: `Kesäleiri 2026 — osallistuja ${i + 1}`,
      quantity: 1,
      unitCents: 12000,
      totalCents: 12000,
    }));
    const totalCents = lines.reduce((sum, line) => sum + line.totalCents, 0);
    const bytes = await renderInvoicePdf({
      ...fixture,
      lines,
      totalCents,
      payment: { ...fixture.payment!, amountCents: totalCents },
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThan(1);
  });

  it('renders very long unbreakable text without throwing', async () => {
    const longName = 'A'.repeat(400);
    const bytes = await renderInvoicePdf({
      ...fixture,
      seller: {
        ...fixture.seller,
        legalName: longName,
        website: `https://example.fi/${'b'.repeat(300)}`,
      },
      lines: [{ name: longName, quantity: 1, unitCents: 3500, totalCents: 3500 }],
    });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
  });

  it('keeps the ALV status line clear of the bill-to block', async () => {
    const bytes = await renderInvoicePdf(fixture);
    const doc = await PDFDocument.load(bytes);
    const placements = extractPlacements(readPageContent(doc, 0));

    const alv = placements.find((p) => p.text === 'Ei ALV-rekisterissä');
    const billTo = placements.find((p) => p.text === 'LASKUTETTAVA');

    expect(alv).toBeDefined();
    expect(billTo).toBeDefined();
    // Fixed renderer leaves ~52pt; the old buggy renderer left ~7pt.
    expect(alv!.y - billTo!.y).toBeGreaterThanOrEqual(30);
    // Sanity: the ALV line was actually rendered below the top margin.
    expect(alv!.y).toBeLessThan(841.89 - 50);
  });

  it('shows the fallback when there is no IBAN', async () => {
    const bytes = await renderInvoicePdf({
      ...fixture,
      payment: { ...fixture.payment!, iban: '', bic: '' },
    });
    const doc = await PDFDocument.load(bytes);
    const placements = extractPlacements(readPageContent(doc, 0));
    expect(placements.some((p) => p.text === 'Maksutiedot toimitetaan erikseen.')).toBe(true);
  });

  it('labels the payment reference as Viitenumero, not RF-viite', async () => {
    const bytes = await renderInvoicePdf(fixture);
    const doc = await PDFDocument.load(bytes);
    const texts = extractPlacements(readPageContent(doc, 0)).map((p) => p.text);
    expect(texts).toContain('Viitenumero');
    expect(texts).not.toContain('RF-viite');
  });

  it('draws the payment barcode for a Finnish IBAN', async () => {
    const withBarcode = await renderInvoicePdf(fixture);
    const withoutBarcode = await renderInvoicePdf({
      ...fixture,
      payment: { ...fixture.payment!, iban: 'NL91 ABNA 0417 1643 00' },
    });
    const withDoc = await PDFDocument.load(withBarcode);
    const withoutDoc = await PDFDocument.load(withoutBarcode);
    expect(countRectangles(readPageContent(withDoc, 0))).toBeGreaterThan(
      countRectangles(readPageContent(withoutDoc, 0)),
    );
  });

  it('renders a normal invoice without throwing on a single page', async () => {
    const bytes = await renderInvoicePdf(fixture);
    expect(bytes).toBeInstanceOf(Uint8Array);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
  });

  it('paints a white page background so dark-mode viewers stay readable', async () => {
    const doc = await PDFDocument.load(await renderInvoicePdf(fixture));
    const firstFill = readPageContent(doc, 0).split(/^f$/m)[0];
    expect(firstFill).toContain('1 1 1 rg');
    expect(firstFill).toContain('595.28 841.89 l');
  });

  it('renders a reminder with the original and the new date and the interest term', async () => {
    const lateInterest = '10 % vuodessa 22.01.2027 alkaen (korkolaki)';
    const bytes = await renderInvoicePdf({
      ...fixture,
      reminder: true,
      payment: { ...fixture.payment!, dueDate: new Date('2027-01-17T10:00:00Z'), lateInterest },
    });
    const doc = await PDFDocument.load(bytes);
    const texts = extractPlacements(readPageContent(doc, 0)).map((p) => p.text);
    expect(texts).toEqual(
      expect.arrayContaining(['MUISTUTUS', 'Erääntyi 14.12.2026', '17.01.2027', lateInterest]),
    );
  });

  it('renders a receipt with KUITTI and no bank details', async () => {
    const bytes = await renderInvoicePdf({
      ...fixture,
      payment: null,
      receipt: { paidAt: new Date('2026-12-01T00:00:00.000Z'), method: 'Verkkomaksu' },
    });
    const doc = await PDFDocument.load(bytes);
    const texts = extractPlacements(readPageContent(doc, 0)).map((p) => p.text);
    expect(texts).toContain('KUITTI');
    expect(texts).toContain('Verkkomaksu');
    expect(texts).not.toContain('LASKU');
    expect(texts).not.toContain('IBAN');
  });
});
