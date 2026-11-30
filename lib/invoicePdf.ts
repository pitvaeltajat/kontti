import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { formatCents } from '@/lib/money';

export type InvoicePdfData = {
  seller: {
    legalName: string;
    businessId: string;
    vatStatus: string;
    address: string;
    postal: string;
    email: string;
    phone: string;
    website: string;
    vatNote: string;
    footer: string;
  };
  invoiceNumber: string;
  issuedAt: Date;
  dueDate: Date;
  billTo: { name: string | null; email: string | null };
  lines: { name: string; quantity: number; unitCents: number; totalCents: number }[];
  totalCents: number;
  payment: {
    accountHolder: string;
    iban: string;
    bic: string;
    reference: string;
    amountCents: number;
    dueDate: Date;
  };
};

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 50;
const PRIMARY = rgb(0.133, 0.118, 0.365);
const MUTED = rgb(0.35, 0.34, 0.45);
const BORDER = rgb(0.87, 0.85, 0.84);
const WASH = rgb(0.945, 0.949, 0.996);

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat('fi-FI', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

/** Truncate with an ellipsis so a long line never runs off the page. */
function fit(text: string, font: PDFFont, size: number, maxWidth: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && font.widthOfTextAtSize(`${cut}…`, size) > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut}…`;
}

/**
 * Render a single-page A4 invoice PDF. Pure: it only reads its argument and
 * returns bytes, so it can be unit-tested without a database.
 */
export async function renderInvoicePdf(data: InvoicePdfData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const page: PDFPage = doc.addPage(A4);
  const { width, height } = page.getSize();
  const left = MARGIN;
  const right = width - MARGIN;
  let y = height - MARGIN;

  const line = (at: number) =>
    page.drawLine({ start: { x: left, y: at }, end: { x: right, y: at }, thickness: 1, color: BORDER });

  const text = (
    value: string,
    opts: { x?: number; size?: number; f?: PDFFont; color?: ReturnType<typeof rgb>; align?: 'left' | 'right' } = {},
  ) => {
    const size = opts.size ?? 9;
    const usedFont = opts.f ?? font;
    const value2 = fit(value, usedFont, size, right - left);
    const x = opts.align === 'right' ? (opts.x ?? right) - usedFont.widthOfTextAtSize(value2, size) : (opts.x ?? left);
    page.drawText(value2, { x, y, size, font: usedFont, color: opts.color ?? PRIMARY });
  };

  // ── Header: seller top-left, invoice meta top-right ────────────────────────
  text(data.seller.legalName || ' ', { size: 13, f: bold });
  y -= 17;
  if (data.seller.businessId) {
    text(`Y-tunnus ${data.seller.businessId}`, { size: 9, color: MUTED });
    y -= 12;
  }
  if (data.seller.address || data.seller.postal) {
    text([data.seller.address, data.seller.postal].filter(Boolean).join(', '), { size: 9, color: MUTED });
    y -= 12;
  }
  if (data.seller.email || data.seller.phone) {
    text([data.seller.email, data.seller.phone].filter(Boolean).join(' · '), { size: 9, color: MUTED });
    y -= 12;
  }
  if (data.seller.website) {
    text(data.seller.website, { size: 9, color: MUTED });
    y -= 12;
  }
  if (data.seller.vatStatus) {
    text(data.seller.vatStatus, { size: 9, color: MUTED });
    y -= 12;
  }

  const metaY = height - MARGIN;
  y = metaY;
  text('LASKU', { align: 'right', size: 20, f: bold });
  y -= 20;
  text(`Nro ${data.invoiceNumber}`, { align: 'right', size: 9, color: MUTED });
  y -= 12;
  text(`Päiväys ${formatDate(data.issuedAt)}`, { align: 'right', size: 9, color: MUTED });
  y -= 12;
  text(`Eräpäivä ${formatDate(data.dueDate)}`, { align: 'right', size: 9, color: MUTED });
  y -= 14;

  line(y);
  y -= 26;

  // ── Bill-to ────────────────────────────────────────────────────────────────
  text('LASKUTETTAVA', { size: 8, f: bold, color: MUTED });
  y -= 13;
  text(data.billTo.name || ' ', { size: 11, f: bold });
  y -= 13;
  if (data.billTo.email) {
    text(data.billTo.email, { size: 9, color: MUTED });
    y -= 13;
  }
  y -= 12;

  // ── Line items table ───────────────────────────────────────────────────────
  const colQty = right - 210;
  const colUnit = right - 120;
  const colTotal = right;
  const colNameMax = colQty - left - 100;

  const row = (
    name: string,
    qty: string,
    unit: string,
    total: string,
    opts: { header?: boolean } = {},
  ) => {
    const usedFont = opts.header ? bold : font;
    const size = opts.header ? 8 : 9;
    const color = opts.header ? MUTED : PRIMARY;
    page.drawText(fit(name, usedFont, size, colNameMax), { x: left, y, size, font: usedFont, color });
    page.drawText(qty, { x: colQty - usedFont.widthOfTextAtSize(qty, size), y, size, font: usedFont, color });
    page.drawText(unit, { x: colUnit - usedFont.widthOfTextAtSize(unit, size), y, size, font: usedFont, color });
    page.drawText(total, { x: colTotal - usedFont.widthOfTextAtSize(total, size), y, size, font: usedFont, color });
  };

  row('Tuote', 'Määrä', 'A-hinta', 'Yhteensä', { header: true });
  y -= 6;
  line(y);
  y -= 16;
  for (const item of data.lines) {
    row(item.name, String(item.quantity), formatCents(item.unitCents), formatCents(item.totalCents));
    y -= 15;
  }
  y -= 2;
  line(y);
  y -= 16;
  row('Yhteensä', '', '', formatCents(data.totalCents), { header: true });
  y -= 30;

  // ── Maksutiedot ────────────────────────────────────────────────────────────
  const boxHeight = 118;
  page.drawRectangle({
    x: left,
    y: y - boxHeight,
    width: right - left,
    height: boxHeight,
    color: WASH,
    borderColor: BORDER,
    borderWidth: 1,
  });
  let payY = y - 18;
  page.drawText('Maksutiedot', { x: left + 14, y: payY, size: 11, font: bold, color: PRIMARY });
  payY -= 20;
  const rows: [string, string][] = [
    ['Saaja', data.payment.accountHolder],
    ['IBAN', data.payment.iban],
    ['BIC', data.payment.bic],
    ['Viitenumero', data.payment.reference],
    ['Eräpäivä', formatDate(data.payment.dueDate)],
    ['Summa', formatCents(data.payment.amountCents)],
  ];
  for (const [label, value] of rows) {
    page.drawText(label, { x: left + 14, y: payY, size: 9, font: font, color: MUTED });
    page.drawText(fit(value, bold, 9, right - left - 130), {
      x: left + 130,
      y: payY,
      size: 9,
      font: bold,
      color: PRIMARY,
    });
    payY -= 14;
  }
  y -= boxHeight + 22;

  // ── Notes / footer ─────────────────────────────────────────────────────────
  if (data.seller.vatNote) {
    page.drawText(fit(data.seller.vatNote, font, 8, right - left), {
      x: left,
      y,
      size: 8,
      font,
      color: MUTED,
    });
    y -= 13;
  }
  if (data.seller.footer) {
    page.drawText(fit(data.seller.footer, font, 8, right - left), {
      x: left,
      y,
      size: 8,
      font,
      color: MUTED,
    });
  }

  return doc.save();
}
