import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, isEncrypted } from '@/lib/crypto';

const KEY_A = Buffer.alloc(32, 1).toString('base64');
const KEY_B = Buffer.alloc(32, 2).toString('base64');

beforeEach(() => {
  process.env.HOLVI_TOKEN_KEY = KEY_A;
});

afterEach(() => {
  delete process.env.HOLVI_TOKEN_KEY;
});

describe('encryptSecret / decryptSecret', () => {
  it('round-trips a secret and never stores it in clear', () => {
    const payload = encryptSecret('refresh-token-123');
    expect(payload.startsWith('v1.')).toBe(true);
    expect(payload).not.toContain('refresh-token-123');
    expect(decryptSecret(payload)).toBe('refresh-token-123');
  });

  it('uses a fresh IV so the same plaintext encrypts differently', () => {
    expect(encryptSecret('same')).not.toBe(encryptSecret('same'));
  });

  it('rejects a tampered tag', () => {
    const parts = encryptSecret('secret').split('.');
    const tag = Buffer.from(parts[2], 'base64url');
    tag[0] ^= 0xff;
    parts[2] = tag.toString('base64url');
    expect(() => decryptSecret(parts.join('.'))).toThrow();
  });

  it('rejects a wrong key', () => {
    const payload = encryptSecret('secret');
    process.env.HOLVI_TOKEN_KEY = KEY_B;
    expect(() => decryptSecret(payload)).toThrow();
  });

  it('rejects an unknown version', () => {
    const payload = encryptSecret('secret');
    expect(() => decryptSecret(payload.replace(/^v1\./, 'v2.'))).toThrow();
  });
});

describe('isEncrypted', () => {
  it('recognises its own payloads', () => {
    expect(isEncrypted(encryptSecret('secret'))).toBe(true);
  });

  it('rejects plaintext and malformed values', () => {
    expect(isEncrypted('plain-token')).toBe(false);
    expect(isEncrypted('v1.only.two')).toBe(false);
    expect(isEncrypted('v2.a.b.c')).toBe(false);
  });
});
