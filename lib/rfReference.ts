// ISO 11649 RF creditor references. Pure helpers so the PDF, the EPC QR
// payload, the invoice email and the success page all derive the same
// reference from the invoice number.

const RF_BASE_MAX = 21;

/** Strip everything but [A-Za-z0-9], uppercase and cap at 21 characters. */
export function normalizeRfBase(base: string): string {
  return String(base ?? '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, RF_BASE_MAX);
}

/** ISO 11649 mod-97 over a string, mapping A=10 … Z=35. */
function mod97(input: string): number {
  let remainder = 0;
  for (const ch of input) {
    const value = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const digit of value) {
      remainder = (remainder * 10 + Number(digit)) % 97;
    }
  }
  return remainder;
}

/** Two check digits for a base: `98 − (base + 'RF00') mod 97`, zero-padded. */
export function computeRfCheckDigits(base: string): string {
  const normalized = normalizeRfBase(base);
  const remainder = mod97(`${normalized}RF00`);
  return String(98 - remainder).padStart(2, '0');
}

/** Compact RF reference, e.g. `RF18539007547034`. Throws on an empty base. */
export function toRfReference(base: string): string {
  const normalized = normalizeRfBase(base);
  if (!normalized) throw new Error('RF reference base is empty');
  return `RF${computeRfCheckDigits(normalized)}${normalized}`;
}

/** Validate the shape and the ISO 11649 mod-97 checksum (remainder === 1). */
export function isValidRfReference(reference: string): boolean {
  const compact = String(reference ?? '')
    .replace(/\s+/g, '')
    .toUpperCase();
  if (!/^RF\d{2}[A-Z0-9]{1,21}$/.test(compact)) return false;
  return mod97(compact.slice(4) + compact.slice(0, 4)) === 1;
}

/** Group from the left in fours: `RF18 5390 0754 7034`. */
export function formatRfReference(reference: string): string {
  const compact = String(reference ?? '')
    .replace(/\s+/g, '')
    .toUpperCase();
  return compact.replace(/(.{4})/g, '$1 ').trim();
}

/** The RF reference for an invoice number, e.g. `PITVA-2026-0001`. */
export function referenceForInvoice(invoiceNumber: string): string {
  return toRfReference(invoiceNumber);
}
