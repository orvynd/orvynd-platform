import { describe, expect, it } from 'vitest';

import {
  base32Encode,
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotpSecret,
  hashCsrfToken,
  hashSessionToken,
  keyedHash,
  normalizeRecoveryCode,
  randomToken,
  recoveryCode,
  recoveryCodeHash,
  safeEqual,
  totpCode,
  verifyTotpCode,
} from './auth.crypto.js';

const masterKey = randomToken(48);

describe('admin authentication cryptography', () => {
  it('round-trips AES-256-GCM TOTP seeds and rejects ciphertext tampering', () => {
    const secret = generateTotpSecret();
    const encrypted = encryptTotpSecret(secret, masterKey);
    expect(decryptTotpSecret(encrypted, masterKey)).toBe(secret);
    expect(encrypted.ciphertext).not.toContain(secret);
    expect(() =>
      decryptTotpSecret(
        {
          ...encrypted,
          ciphertext: Buffer.from('tampered').toString('base64url'),
        },
        masterKey,
      ),
    ).toThrow();
    expect(() => decryptTotpSecret(encrypted, randomToken(48))).toThrow();
  });

  it('implements RFC-style TOTP with bounded drift and replay evidence', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890', 'ascii'));
    const counter = 1_700_000_000;
    const now = counter * 30_000;
    const code = totpCode(secret, counter);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotpCode(secret, code, now)).toBe(counter);
    expect(verifyTotpCode(secret, code, now + 29_999)).toBe(counter);
    expect(verifyTotpCode(secret, code, now + 30_000)).toBe(counter);
    expect(verifyTotpCode(secret, code, now + 90_000)).toBeNull();
    expect(verifyTotpCode(secret, 'abcdef', now)).toBeNull();
  });

  it('uses domain-separated hashes and constant-time comparison', () => {
    const token = randomToken();
    expect(hashSessionToken(masterKey, token)).not.toBe(hashCsrfToken(masterKey, token));
    expect(hashSessionToken(masterKey, token)).toBe(hashSessionToken(masterKey, token));
    expect(keyedHash(masterKey, 'one', token)).not.toBe(keyedHash(masterKey, 'two', token));
    expect(safeEqual('same', 'same')).toBe(true);
    expect(safeEqual('same', 'different')).toBe(false);
  });

  it('normalizes single-use recovery codes before hashing', () => {
    const code = recoveryCode();
    expect(code).toMatch(/^[A-Z2-7]{4}(?:-[A-Z2-7]{4}){7}$/);
    const normalized = normalizeRecoveryCode(code.toLowerCase().replace(/-/g, ' '));
    expect(recoveryCodeHash(masterKey, normalized)).toBe(recoveryCodeHash(masterKey, code));
    expect(recoveryCodeHash(masterKey, code)).not.toBe(recoveryCodeHash(masterKey, recoveryCode()));
  });
});
