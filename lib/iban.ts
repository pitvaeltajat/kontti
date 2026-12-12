/** Group an IBAN in fours from the left, e.g. `FI21 1234 5600 0007 85`. */
export function formatIban(iban: string): string {
  const compact = String(iban ?? '')
    .replace(/\s+/g, '')
    .toUpperCase();
  return compact.replace(/(.{4})/g, '$1 ').trim();
}
