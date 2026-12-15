// Money helpers. Prices are stored in cents everywhere in the database.
//
// These functions are dependency-free so the test suite can run them without
// touching Prisma.

/**
 * Convert integer cents to a euro amount (e.g. 1234 -> 12.34). Rounds to the
 * nearest cent first, so a fractional input cannot leak sub-cent precision into
 * an analytics payload.
 */
export function centsToEuros(cents: number): number {
  return Math.round(cents) / 100;
}

/** Format cents as EUR the way a Finnish shop would: "16,00 €". */
export function formatCents(cents: number): string {
  return new Intl.NumberFormat('fi-FI', { style: 'currency', currency: 'EUR' }).format(
    cents / 100,
  );
}

/**
 * Format cents as a plain Finnish decimal string for admin price inputs, e.g.
 * "40,00". No currency symbol, so the input's `pattern` accepts the value.
 */
export function formatCentsInput(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}

/**
 * Normalize an admin-entered euro amount to a plain decimal string. Accepts a
 * Finnish or English decimal separator ("," or ".") and tolerates a thousands
 * separator: "1.234,56", "1,234.56", "1 234,56" and "1234,56" all normalize to
 * "1234.56". When both separators appear the last one is the decimal separator.
 */
function normalizeEurosInput(input: string): string {
  const cleaned = input.trim().replace(/[€\s]/g, '');
  if (cleaned === '') return '';
  const lastDot = cleaned.lastIndexOf('.');
  const lastComma = cleaned.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    return lastDot > lastComma
      ? cleaned.replace(/,/g, '')
      : cleaned.replace(/\./g, '').replace(',', '.');
  }
  if (lastComma >= 0) return cleaned.replace(',', '.');
  return cleaned;
}

/**
 * Parse an admin-entered euro amount into cents. Accepts "16,00", "16.00",
 * "16 €", a thousands separator ("1.234,56", "1,234.56", "1 234,56") and a
 * leading minus for signed deltas ("-5,00"). Returns null when the input is
 * not a finite, non-negative amount.
 */
export function parseEurosInput(input: string): number | null {
  const cleaned = normalizeEurosInput(input);
  if (cleaned === '') return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

/**
 * Like `parseEurosInput` but allows a leading minus, for signed price deltas
 * ("-5,00", "-5.00", "-5 €", "-1.234,56"). Returns null when the input is empty
 * or not a finite amount.
 */
export function parseSignedEurosInput(input: string): number | null {
  const cleaned = normalizeEurosInput(input);
  if (cleaned === '') return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 100);
}
