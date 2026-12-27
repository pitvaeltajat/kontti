/**
 * Strict email validator shared by the public endpoints. Rejects whitespace,
 * commas, semicolons and angle brackets so an address can never smuggle a
 * second recipient or a header into an outgoing message.
 */
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

export function isValidEmailAddress(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length > 0 && value.length <= 254 && EMAIL_RE.test(value)
  );
}

/** Trim and validate; returns null when the value is not a usable address. */
export function normalizeEmailAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return isValidEmailAddress(trimmed) ? trimmed : null;
}
