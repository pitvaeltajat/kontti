// Finance Finland QR spec (EPC-compatible version 001) payload and QR layout
// for credit-transfer forms. The payload is one field per line in the exact
// spec order; the empty Purpose field keeps the RF reference in field 10
// (structured creditor reference).

import { create as createQrCode } from 'qrcode';
import { isValidRfReference } from '@/lib/rfReference';

export type EpcPayment = {
  accountHolder: string;
  iban: string;
  bic: string;
  reference: string;
  amountCents: number;
  dueDate?: Date;
};

const EPC_MAX = { name: 70, iban: 34, reference: 35, bic: 11 };
const EPC_MAX_AMOUNT_CENTS = 99_999_999_999;

/** An EPC QR is drawn only when every field is present, valid and within its
 * EPC limit. Otherwise the QR is omitted and the block falls back to text. */
export function isEpcQrEligible(payment: EpcPayment): boolean {
  const accountHolder = String(payment.accountHolder ?? '');
  const bic = String(payment.bic ?? '');
  const iban = String(payment.iban ?? '');
  const reference = String(payment.reference ?? '');
  // A newline would inject extra EPC fields, so reject it outright.
  if (
    /[\r\n]/.test(accountHolder) ||
    /[\r\n]/.test(bic) ||
    /[\r\n]/.test(iban) ||
    /[\r\n]/.test(reference)
  ) {
    return false;
  }
  const holder = accountHolder.trim();
  const compactBic = bic.replace(/\s+/g, '').toUpperCase();
  const compactIban = iban.replace(/\s+/g, '');
  const compactReference = reference.replace(/\s+/g, '');
  if (!compactIban) return false;
  if (!compactBic) return false;
  if (!isValidRfReference(compactReference)) return false;
  if (!(payment.amountCents > 0 && payment.amountCents <= EPC_MAX_AMOUNT_CENTS)) return false;
  if (!holder || holder.length > EPC_MAX.name) return false;
  if (compactIban.length > EPC_MAX.iban) return false;
  if (compactReference.length > EPC_MAX.reference) return false;
  if (compactBic.length > EPC_MAX.bic) return false;
  return true;
}

/** Finance Finland QR payload (EPC-compatible version 001), newline-separated
 * in the exact field order. Optional fields are kept as empty lines. */
export function buildEpcPayload(payment: EpcPayment): string {
  const accountHolder = String(payment.accountHolder ?? '')
    .replace(/[\r\n]+/g, '')
    .trim();
  const bic = String(payment.bic ?? '')
    .replace(/\s+/g, '')
    .toUpperCase();
  const iban = String(payment.iban ?? '')
    .replace(/\s+/g, '')
    .toUpperCase();
  const reference = String(payment.reference ?? '')
    .replace(/\s+/g, '')
    .toUpperCase();
  const fields = [
    'BCD', // 1 service tag
    '001', // 2 version (Finance Finland QR spec)
    '1', // 3 charset (UTF-8)
    'SCT', // 4 identification (SEPA credit transfer)
    bic, // 5 BIC
    accountHolder, // 6 beneficiary name
    iban, // 7 IBAN
    `EUR${(payment.amountCents / 100).toFixed(2)}`, // 8 amount
    '', // 9 purpose (empty)
    reference, // 10 structured creditor reference
  ];
  if (payment.dueDate) {
    fields.push(''); // 11 remittance information (empty)
    fields.push(`ReqdExctnDt/${payment.dueDate.toISOString().slice(0, 10)}`); // 12 information
  }
  return fields.join('\n');
}

/** Fixed 106 pt tile with a quiet zone of at least four modules. */
export function qrLayout(moduleCount: number): {
  tile: number;
  quiet: number;
  symbol: number;
  moduleSize: number;
} {
  const tile = 106;
  const quiet = Math.max(9, Math.ceil((4 * tile) / (moduleCount + 8)));
  const symbol = tile - 2 * quiet;
  const moduleSize = symbol / moduleCount;
  return { tile, quiet, symbol, moduleSize };
}

/** Encode the payload with ECC M and expose the module matrix for drawing. */
export function buildQrMatrix(payload: string): {
  size: number;
  version: number;
  isDark: (row: number, col: number) => boolean;
} {
  const qr = createQrCode(payload, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  return {
    size,
    version: qr.version,
    isDark: (row: number, col: number) => qr.modules.get(row, col) === 1,
  };
}
