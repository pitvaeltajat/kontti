import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { formatCents } from '@/lib/money';
import { formatIban } from '@/lib/iban';
import { buildPaymentBarcode, code128cModules } from '@/lib/paymentBarcode';
import { PITVA_LOGO_PNG_BASE64 } from '@/lib/assets/pitvaLogo';
import { formatDate } from '@/lib/dates';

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
  /** Ignored for a receipt. */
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
    /** Late-interest term, e.g. "9,5 % vuodessa 21.01.2027 alkaen (korkolaki)". */
    lateInterest?: string | null;
  } | null;
  /** Render a payment reminder: `dueDate` stays the original, `payment.dueDate` is the new one. */
  reminder?: boolean;
  /** Render a paid receipt (KUITTI) instead of an invoice: no due date, no bank details. */
  receipt?: { paidAt: Date; method: string };
};

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 50;
const LEFT = MARGIN;
const RIGHT = A4[0] - MARGIN;
const CONTENT_W = RIGHT - LEFT;

const PRIMARY = rgb(0.133, 0.118, 0.365);
const MUTED = rgb(0.35, 0.34, 0.45);
const BORDER = rgb(0.87, 0.85, 0.84);
const WASH = rgb(0.945, 0.949, 0.996);

// Troop emblem in the top-left corner; the seller block sits to its right.
const LOGO_SIZE = 64;
const LOGO_GAP = 14;
const SELLER_X = LEFT + LOGO_SIZE + LOGO_GAP;
const LEFT_COL_MAX = 285 - LOGO_SIZE - LOGO_GAP;
const RIGHT_COL_MAX = 195;

const NAME_MAX = 290;
const COL_QTY = 390;
const COL_UNIT = 465;
const COL_TOTAL = RIGHT;

const ROW_LINE_H = 12;
const PAYMENT_H_INVOICE = 204;
/** A receipt has three rows and no barcode, so its box is shorter. */
const PAYMENT_H_RECEIPT = 95;
const TOTALS_H = 48;
const FOOTER_LINE_H = 10;

// Pankkiviivakoodi geometry (points): 100 mm bars, 12 mm tall, 20 mm quiet
// zones on each side (140 mm footprint), centred in the content column.
const BARCODE_BAR_W = 283.46;
const BARCODE_H = 34.02;
const BARCODE_QUIET = 56.69;
const BARCODE_FOOTPRINT_W = BARCODE_BAR_W + 2 * BARCODE_QUIET;
const BARCODE_X = LEFT + (CONTENT_W - BARCODE_FOOTPRINT_W) / 2;
const BARCODE_BARS_X = BARCODE_X + BARCODE_QUIET;
const BARCODE_Y_OFFSET = 184;

/** Truncate with an ellipsis so a long line never runs off the page. */
function fit(text: string, font: PDFFont, size: number, maxWidth: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && font.widthOfTextAtSize(`${cut}…`, size) > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut}…`;
}

/** Hard-split a single token wider than maxWidth (long URLs, product codes). */
function breakWord(word: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const parts: string[] = [];
  let current = '';
  for (const ch of word) {
    const test = current + ch;
    if (current && font.widthOfTextAtSize(test, size) > maxWidth) {
      parts.push(current);
      current = ch;
    } else {
      current = test;
    }
  }
  if (current) parts.push(current);
  return parts;
}

/** Word-wrap, hard-splitting any token that is itself wider than maxWidth. */
function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const pieces =
      font.widthOfTextAtSize(word, size) > maxWidth
        ? breakWord(word, font, size, maxWidth)
        : [word];
    for (const piece of pieces) {
      const test = current ? `${current} ${piece}` : piece;
      if (!current || font.widthOfTextAtSize(test, size) <= maxWidth) {
        current = test;
      } else {
        lines.push(current);
        current = piece;
      }
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}

/**
 * Render an A4 invoice PDF. Pure: it only reads its argument and returns bytes,
 * so it can be unit-tested without a database.
 */
export async function renderInvoicePdf(data: InvoicePdfData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const courier = await doc.embedFont(StandardFonts.Courier);
  const courierBold = await doc.embedFont(StandardFonts.CourierBold);
  const PAYMENT_H = data.receipt ? PAYMENT_H_RECEIPT : PAYMENT_H_INVOICE;
  const logo = await doc.embedPng(Buffer.from(PITVA_LOGO_PNG_BASE64, 'base64'));

  const height = A4[1];

  type DrawOpts = {
    x?: number;
    y: number;
    size?: number;
    font?: PDFFont;
    color?: ReturnType<typeof rgb>;
    align?: 'left' | 'right';
    maxWidth?: number;
  };

  const draw = (page: PDFPage, value: string, opts: DrawOpts) => {
    const size = opts.size ?? 9;
    const usedFont = opts.font ?? font;
    const display = opts.maxWidth != null ? fit(value, usedFont, size, opts.maxWidth) : value;
    const x =
      opts.align === 'right'
        ? (opts.x ?? RIGHT) - usedFont.widthOfTextAtSize(display, size)
        : (opts.x ?? LEFT);
    page.drawText(display, { x, y: opts.y, size, font: usedFont, color: opts.color ?? PRIMARY });
  };

  const hLine = (page: PDFPage, at: number) =>
    page.drawLine({
      start: { x: LEFT, y: at },
      end: { x: RIGHT, y: at },
      thickness: 1,
      color: BORDER,
    });

  // ── Header (page 1): seller left, invoice meta right ───────────────────────
  const drawHeader = (page: PDFPage) => {
    let ly = height - MARGIN;
    let ry = height - MARGIN;
    let leftBottom = ly;
    let rightBottom = ry;

    const putLeft = (
      value: string,
      size: number,
      color: ReturnType<typeof rgb>,
      leading: number,
      usedFont: PDFFont = font,
    ) => {
      const lines = wrapText(value, usedFont, size, LEFT_COL_MAX);
      lines.forEach((ln, i) => {
        draw(page, ln, { x: SELLER_X, y: ly - i * leading, size, font: usedFont, color });
        leftBottom = ly - i * leading;
      });
      ly -= lines.length * leading;
    };

    // Top edge level with the cap height of the 13pt seller name.
    const logoY = ly + 10 - LOGO_SIZE;
    page.drawImage(logo, { x: LEFT, y: logoY, width: LOGO_SIZE, height: LOGO_SIZE });

    putLeft(data.seller.legalName || ' ', 13, PRIMARY, 17, bold);
    if (data.seller.businessId) putLeft(`Y-tunnus ${data.seller.businessId}`, 9, MUTED, 12);
    if (data.seller.address || data.seller.postal) {
      putLeft([data.seller.address, data.seller.postal].filter(Boolean).join(', '), 9, MUTED, 12);
    }
    if (data.seller.email || data.seller.phone) {
      putLeft([data.seller.email, data.seller.phone].filter(Boolean).join(' · '), 9, MUTED, 12);
    }
    if (data.seller.website) putLeft(data.seller.website, 9, MUTED, 12);
    if (data.seller.vatStatus) putLeft(data.seller.vatStatus, 9, MUTED, 12);
    if (data.seller.vatNote) putLeft(data.seller.vatNote, 8, MUTED, 11);

    const putRight = (
      value: string,
      size: number,
      usedFont: PDFFont,
      color: ReturnType<typeof rgb>,
      leading: number,
    ) => {
      draw(page, value, {
        x: RIGHT,
        y: ry,
        size,
        font: usedFont,
        color,
        align: 'right',
        maxWidth: RIGHT_COL_MAX,
      });
      rightBottom = ry;
      ry -= leading;
    };

    putRight(data.receipt ? 'KUITTI' : data.reminder ? 'MUISTUTUS' : 'LASKU', 20, bold, PRIMARY, 20);
    putRight(`${data.reminder ? 'Lasku' : 'Nro'} ${data.invoiceNumber}`, 9, courier, MUTED, 12);
    putRight(`Päiväys ${formatDate(data.issuedAt)}`, 9, font, MUTED, 12);
    if (data.receipt) putRight(`Maksettu ${formatDate(data.receipt.paidAt)}`, 9, font, MUTED, 12);
    else putRight(`${data.reminder ? 'Erääntyi' : 'Eräpäivä'} ${formatDate(data.dueDate)}`, 9, font, MUTED, 12);

    // The divider sits below the TALLER column so the seller block can never
    // collide with the bill-to block.
    const dividerY = Math.min(leftBottom, rightBottom, logoY) - 14;
    hLine(page, dividerY);
    return dividerY - 26;
  };

  // ── Compact running header for pages 2+ ────────────────────────────────────
  const drawRunningHeader = (page: PDFPage) => {
    let y = height - MARGIN;
    draw(page, data.seller.legalName, { x: LEFT, y, size: 10, font: bold, maxWidth: 280 });
    draw(page, `${data.receipt ? 'Kuitti' : data.reminder ? 'Muistutus, lasku' : 'Lasku'} ${data.invoiceNumber}`, {
      x: RIGHT,
      y,
      size: 9,
      font: courier,
      color: MUTED,
      align: 'right',
      maxWidth: 195,
    });
    y -= 12;
    hLine(page, y);
    return y - 20;
  };

  // ── Bill-to ────────────────────────────────────────────────────────────────
  const drawBillTo = (page: PDFPage, startY: number) => {
    let y = startY;
    draw(page, data.receipt ? 'ASIAKAS' : 'LASKUTETTAVA', {
      x: LEFT,
      y,
      size: 8,
      font: bold,
      color: MUTED,
    });
    y -= 13;
    draw(page, data.billTo.name || ' ', { x: LEFT, y, size: 11, font: bold, maxWidth: 300 });
    y -= 13;
    if (data.billTo.email) {
      draw(page, data.billTo.email, { x: LEFT, y, size: 9, color: MUTED, maxWidth: 300 });
      y -= 13;
    }
    return y - 12;
  };

  // ── Line items table ───────────────────────────────────────────────────────
  const drawRowCells = (
    page: PDFPage,
    cells: { name: string; qty: string; unit: string; total: string },
    y: number,
    header: boolean,
  ) => {
    const size = header ? 8 : 9;
    const usedFont = header ? bold : font;
    const color = header ? MUTED : PRIMARY;
    draw(page, cells.name, { x: LEFT, y, size, font: usedFont, color, maxWidth: NAME_MAX });
    draw(page, cells.qty, {
      x: COL_QTY,
      y,
      size,
      font: usedFont,
      color,
      align: 'right',
      maxWidth: 45,
    });
    draw(page, cells.unit, {
      x: COL_UNIT,
      y,
      size,
      font: usedFont,
      color,
      align: 'right',
      maxWidth: 70,
    });
    draw(page, cells.total, {
      x: COL_TOTAL,
      y,
      size,
      font: usedFont,
      color,
      align: 'right',
      maxWidth: 80,
    });
  };

  const drawTableHeader = (page: PDFPage, startY: number) => {
    drawRowCells(
      page,
      { name: 'Tuote', qty: 'Määrä', unit: 'A-hinta', total: 'Yhteensä' },
      startY,
      true,
    );
    const y = startY - 6;
    hLine(page, y);
    return y - 16;
  };

  const rowHeight = (name: string) => {
    const lines = wrapText(name, font, 9, NAME_MAX);
    return Math.max(15, lines.length * ROW_LINE_H + 3);
  };

  // Draw a row, capping the wrapped name to the lines that actually fit above
  // the safe bottom so an absurdly long name can never reach the footer. Returns
  // the effective vertical advance.
  const drawRow = (
    page: PDFPage,
    item: InvoicePdfData['lines'][number],
    y: number,
    maxLines: number,
  ) => {
    const allLines = wrapText(item.name, font, 9, NAME_MAX);
    const truncated = allLines.length > maxLines;
    const lines = truncated ? allLines.slice(0, maxLines) : allLines;
    if (truncated) {
      lines[lines.length - 1] = fit(`${lines[lines.length - 1]}…`, font, 9, NAME_MAX);
    }
    lines.forEach((ln, i) => draw(page, ln, { x: LEFT, y: y - i * ROW_LINE_H, size: 9 }));
    draw(page, String(item.quantity), { x: COL_QTY, y, size: 9, align: 'right', maxWidth: 45 });
    draw(page, formatCents(item.unitCents), {
      x: COL_UNIT,
      y,
      size: 9,
      align: 'right',
      maxWidth: 70,
    });
    draw(page, formatCents(item.totalCents), {
      x: COL_TOTAL,
      y,
      size: 9,
      align: 'right',
      maxWidth: 80,
    });
    return Math.max(15, lines.length * ROW_LINE_H + 3);
  };

  const drawTotals = (page: PDFPage, startY: number) => {
    let y = startY - 2;
    hLine(page, y);
    y -= 16;
    draw(page, 'Yhteensä', { x: LEFT, y, size: 8, font: bold, color: MUTED });
    draw(page, formatCents(data.totalCents), {
      x: RIGHT,
      y,
      size: 8,
      font: bold,
      color: MUTED,
      align: 'right',
    });
    return y - 30;
  };

  // ── Maksutiedot ────────────────────────────────────────────────────────────
  const drawPayment = (page: PDFPage, startY: number) => {
    page.drawRectangle({
      x: LEFT,
      y: startY - PAYMENT_H,
      width: CONTENT_W,
      height: PAYMENT_H,
      color: WASH,
      borderColor: BORDER,
      borderWidth: 1,
    });

    draw(page, data.receipt ? 'Maksettu' : 'Maksutiedot', {
      x: LEFT + 14,
      y: startY - 18,
      size: 11,
      font: bold,
    });

    const valueX = LEFT + 130;
    const valueMax = CONTENT_W - 130 - 8;
    const rows: [string, string, PDFFont][] = data.receipt
      ? [
          ['Maksupäivä', formatDate(data.receipt.paidAt), bold],
          ['Maksutapa', data.receipt.method, bold],
          ['Summa', formatCents(data.totalCents), bold],
        ]
      : !data.payment
        ? []
        : [
            ['Saaja', data.payment.accountHolder, bold],
            ['IBAN', formatIban(data.payment.iban), courierBold],
            ['BIC', data.payment.bic, courierBold],
            ['Viitenumero', data.payment.reference, courierBold],
            [
              data.reminder ? 'Maksettava viimeistään' : 'Eräpäivä',
              formatDate(data.payment.dueDate),
              bold,
            ],
            ['Summa', formatCents(data.payment.amountCents), bold],
            ['Viivästyskorko', data.payment.lateInterest ?? '', font],
          ];
    let py = startY - 38;
    for (const [label, value, valueFont] of rows) {
      if (!String(value).trim()) continue;
      draw(page, label, { x: LEFT + 14, y: py, size: 9, color: MUTED });
      draw(page, value, { x: valueX, y: py, size: 9, font: valueFont, maxWidth: valueMax });
      py -= 14;
    }
    // The fallback copy depends on whether there is a usable account at all.
    if (!data.receipt && !data.payment?.iban.trim()) {
      draw(page, 'Maksutiedot toimitetaan erikseen.', {
        x: LEFT + 14,
        y: py,
        size: 9,
        color: MUTED,
      });
    }

    // Pankkiviivakoodi (version 4, Code 128 subset C) beneath the rows.
    if (!data.receipt && data.payment) {
      const payload = buildPaymentBarcode({
        iban: data.payment.iban,
        reference: data.payment.reference,
        amountCents: data.payment.amountCents,
        dueDate: data.payment.dueDate,
      });
      if (payload) {
        const barcodeY = startY - BARCODE_Y_OFFSET;
        hLine(page, barcodeY + BARCODE_H + 14);
        // White rectangle so the quiet zones are pure white, not the WASH fill.
        page.drawRectangle({
          x: BARCODE_X,
          y: barcodeY,
          width: BARCODE_FOOTPRINT_W,
          height: BARCODE_H,
          color: rgb(1, 1, 1),
        });
        const runs = code128cModules(payload);
        const moduleW = BARCODE_BAR_W / runs.reduce((a, b) => a + b, 0);
        let x = BARCODE_BARS_X;
        for (let i = 0; i < runs.length; i++) {
          const run = runs[i];
          if (i % 2 === 0) {
            page.drawRectangle({
              x,
              y: barcodeY,
              width: run * moduleW,
              height: BARCODE_H,
              color: rgb(0, 0, 0),
            });
          }
          x += run * moduleW;
        }
      }
    }
    return startY - PAYMENT_H - 22;
  };

  // ── Footer (two-pass: page count known only after layout) ──────────────────
  const footerLines = (): string[] => {
    const raw = String(data.seller.footer || '');
    if (!raw.trim()) return [];
    const out: string[] = [];
    for (const line of raw.split('\n')) {
      for (const wrapped of wrapText(line, font, 8, CONTENT_W - 90)) out.push(wrapped);
    }
    return out;
  };

  const fLines = footerLines();
  const contentBottom = MARGIN + (fLines.length ? fLines.length * FOOTER_LINE_H + 14 : 24);

  const drawFooter = (page: PDFPage, pageNum: number, pageCount: number) => {
    fLines.forEach((ln, i) => {
      draw(page, ln, {
        x: LEFT,
        y: MARGIN + (fLines.length - 1 - i) * FOOTER_LINE_H,
        size: 8,
        color: MUTED,
      });
    });
    draw(page, `Sivu ${pageNum} / ${pageCount}`, {
      x: RIGHT,
      y: MARGIN,
      size: 8,
      color: MUTED,
      align: 'right',
    });
  };

  // Paint the paper white: a PDF page is transparent, and a viewer in dark mode
  // would otherwise show our dark text on its own dark background.
  const addPage = () => {
    const p = doc.addPage(A4);
    p.drawRectangle({ x: 0, y: 0, width: A4[0], height: A4[1], color: rgb(1, 1, 1) });
    return p;
  };

  // ── Paginated layout ───────────────────────────────────────────────────────
  const pages: PDFPage[] = [];
  let page = addPage();
  let y = height - MARGIN;

  y = drawHeader(page);
  y = drawBillTo(page, y);
  y = drawTableHeader(page, y);

  const startNewPage = () => {
    pages.push(page);
    page = addPage();
    y = drawRunningHeader(page);
    y = drawTableHeader(page, y);
  };

  for (const item of data.lines) {
    const h = rowHeight(item.name);
    if (y - h < contentBottom) startNewPage();
    // Cap the wrapped lines to what fits above the safe bottom on this page.
    const maxLines = Math.max(1, Math.floor((y - contentBottom) / ROW_LINE_H) + 1);
    y -= drawRow(page, item, y, maxLines);
  }

  // Totals + payment are one atomic unit: never orphan the totals row.
  if (y - TOTALS_H - PAYMENT_H < contentBottom) {
    pages.push(page);
    page = addPage();
    y = drawRunningHeader(page);
  }
  y = drawTotals(page, y);
  y = drawPayment(page, y);

  pages.push(page);

  pages.forEach((p, i) => drawFooter(p, i + 1, pages.length));

  return doc.save();
}
