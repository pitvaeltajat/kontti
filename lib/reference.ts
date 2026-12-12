// Finnish domestic payment references (viitenumero). Pure helpers so the PDF,
// the pankkiviivakoodi, the invoice email and the success page all derive the
// same reference from the invoice number.

const REFERENCE_MAX = 20; // the pankkiviivakoodi reference field is 20 digits

/** Strip everything but digits, cap so base + check digit fits 20 digits. */
export function normalizeReferenceBase(base: string): string {
  return String(base ?? '').replace(/\D/g, '').slice(0, REFERENCE_MAX - 1);
}

/** 7-3-1 check digit for a base. Throws on an empty base. */
export function computeCheckDigit(base: string): string {
  const normalized = normalizeReferenceBase(base);
  if (!normalized) throw new Error('Reference base is empty');
  const weights = [7, 3, 1];
  let sum = 0;
  for (let i = 0; i < normalized.length; i++) {
    sum += Number(normalized[normalized.length - 1 - i]) * weights[i % 3];
  }
  return String((10 - (sum % 10)) % 10);
}

/** Domestic reference: base digits + 7-3-1 check digit. Throws on an empty base. */
export function toReference(base: string): string {
  const normalized = normalizeReferenceBase(base);
  if (!normalized) throw new Error('Reference base is empty');
  return normalized + computeCheckDigit(normalized);
}

/** Validate a domestic reference: 4-20 digits with a correct 7-3-1 check digit. */
export function isValidReference(reference: string): boolean {
  const compact = String(reference ?? '').replace(/\s+/g, '');
  if (!/^\d{4,20}$/.test(compact)) return false;
  return computeCheckDigit(compact.slice(0, -1)) === compact.slice(-1);
}

/** Display form: whitespace stripped, no grouping. */
export function formatReference(reference: string): string {
  return String(reference ?? '').replace(/\s+/g, '');
}

/**
 * The domestic reference for an invoice number, e.g. "2026-0001" -> "202600017".
 * Returns '' when the invoice number contains no digits (e.g. a cuid fallback
 * made only of letters), so callers can skip the reference instead of throwing.
 */
export function referenceForInvoice(invoiceNumber: string): string {
  const normalized = normalizeReferenceBase(invoiceNumber);
  if (!normalized) return '';
  return normalized + computeCheckDigit(normalized);
}
