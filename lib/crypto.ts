// Server-only AES-256-GCM helpers for secrets at rest (e.g. Holvi OAuth
// tokens). Uses node:crypto, so it must never be imported by a client
// component.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Parse a 32-byte key from base64 or hex, or derive one from AUTH_SECRET. */
function loadKey(): Buffer {
  const raw = process.env.HOLVI_TOKEN_KEY?.trim();
  if (raw) {
    const key = /^[0-9a-fA-F]{64}$/.test(raw)
      ? Buffer.from(raw, 'hex')
      : Buffer.from(raw, 'base64');
    if (key.length !== KEY_BYTES) {
      throw new Error('HOLVI_TOKEN_KEY must decode to 32 bytes (base64 or hex).');
    }
    return key;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('HOLVI_TOKEN_KEY is required in production.');
  }

  console.warn(
    '[crypto] HOLVI_TOKEN_KEY is not set; deriving a key from AUTH_SECRET. ' +
      'This is for local development only - set HOLVI_TOKEN_KEY in production.',
  );
  return createHash('sha256')
    .update(process.env.AUTH_SECRET ?? '')
    .digest();
}

/** Encrypt a UTF-8 string into `v1.<iv>.<tag>.<ciphertext>` (base64url parts). */
export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, loadKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    VERSION,
    iv.toString('base64url'),
    tag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
}

/** Decrypt a payload from {@link encryptSecret}; throws on a bad version, tag or auth failure. */
export function decryptSecret(payload: string): string {
  const parts = payload.split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error('Unsupported encrypted payload.');
  }

  const iv = Buffer.from(parts[1], 'base64url');
  const tag = Buffer.from(parts[2], 'base64url');
  const ciphertext = Buffer.from(parts[3], 'base64url');
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new Error('Malformed encrypted payload.');
  }

  const decipher = createDecipheriv(ALGORITHM, loadKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

/** True when `payload` looks like a value produced by {@link encryptSecret}. */
export function isEncrypted(payload: string): boolean {
  const parts = payload.split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) return false;
  return (
    Buffer.from(parts[1], 'base64url').length === IV_BYTES &&
    Buffer.from(parts[2], 'base64url').length === TAG_BYTES
  );
}
