import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

const base32Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export interface EncryptedSecret {
  readonly ciphertext: string;
  readonly iv: string;
  readonly tag: string;
  readonly keyVersion: number;
}

export function deriveAuthKey(secret: string, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.from('orvynd-admin-auth-v1'), purpose, 32));
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function keyedHash(secret: string, purpose: string, value: string): string {
  return createHmac('sha256', deriveAuthKey(secret, purpose)).update(value).digest('base64url');
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('base64url');
}

export function safeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

export function encryptTotpSecret(secret: string, masterKey: string, keyVersion = 1): EncryptedSecret {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveAuthKey(masterKey, `totp-key-v${keyVersion}`), iv);
  cipher.setAAD(Buffer.from(`orvynd-admin-totp:v${keyVersion}`, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return {
    ciphertext: ciphertext.toString('base64url'),
    iv: iv.toString('base64url'),
    tag: cipher.getAuthTag().toString('base64url'),
    keyVersion,
  };
}

export function decryptTotpSecret(encrypted: EncryptedSecret, masterKey: string): string {
  if (encrypted.keyVersion !== 1) throw new Error('Unsupported TOTP key version');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    deriveAuthKey(masterKey, `totp-key-v${encrypted.keyVersion}`),
    Buffer.from(encrypted.iv, 'base64url'),
  );
  decipher.setAAD(Buffer.from(`orvynd-admin-totp:v${encrypted.keyVersion}`, 'utf8'));
  decipher.setAuthTag(Buffer.from(encrypted.tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(encrypted.ciphertext, 'base64url')), decipher.final()]).toString(
    'utf8',
  );
}

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += base32Alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += base32Alphabet[(value << (5 - bits)) & 31];
  return output;
}

export function base32Decode(value: string): Buffer {
  const normalized = value.toUpperCase().replace(/=+$/g, '').replace(/\s+/g, '');
  if (!/^[A-Z2-7]+$/.test(normalized)) throw new Error('Invalid base32 value');
  let bits = 0;
  let accumulator = 0;
  const bytes: number[] = [];
  for (const character of normalized) {
    accumulator = (accumulator << 5) | base32Alphabet.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bytes.push((accumulator >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export function totpCode(secret: string, counter: number): string {
  if (!Number.isSafeInteger(counter) || counter < 0) throw new RangeError('Invalid TOTP counter');
  const counterBytes = Buffer.alloc(8);
  counterBytes.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', base32Decode(secret)).update(counterBytes).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const binary =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    (((digest[offset + 1] ?? 0) & 0xff) << 16) |
    (((digest[offset + 2] ?? 0) & 0xff) << 8) |
    ((digest[offset + 3] ?? 0) & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

export function currentTotpCounter(now = Date.now()): number {
  return Math.floor(now / 30_000);
}

/** Accepts one clock-step of drift and returns the matching counter for replay prevention. */
export function verifyTotpCode(secret: string, code: string, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = currentTotpCounter(now);
  for (const counter of [current - 1, current, current + 1]) {
    if (counter < 0) continue;
    if (safeEqual(totpCode(secret, counter), code)) return counter;
  }
  return null;
}

export function recoveryCode(): string {
  const compact = base32Encode(randomBytes(20));
  return compact.match(/.{1,4}/g)?.join('-') ?? compact;
}

export function normalizeRecoveryCode(value: string): string {
  return value.toUpperCase().replace(/[^A-Z2-7]/g, '');
}

export function recoveryCodeHash(masterKey: string, code: string): string {
  return keyedHash(masterKey, 'recovery-code', normalizeRecoveryCode(code));
}

export function totpUri(secret: string, username: string): string {
  const issuer = 'Orvynd Admin';
  const label = encodeURIComponent(`${issuer}:${username}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

export function hashSessionToken(sessionSecret: string, token: string): string {
  return keyedHash(sessionSecret, 'session-token', token);
}

export function hashCsrfToken(sessionSecret: string, token: string): string {
  return keyedHash(sessionSecret, 'csrf-token', token);
}
