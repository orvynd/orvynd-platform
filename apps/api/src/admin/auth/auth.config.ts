import { readRuntimeDataConfig, readSecretFileValue } from '@orvynd/config';

export interface AdminAuthConfig {
  readonly databaseUrl: string;
  readonly redisUrl: string;
  readonly sessionSecret: string;
  readonly mfaMasterKey: string;
  readonly setupToken: string | null;
  readonly webauthn: {
    readonly rpId: string;
    readonly rpName: string;
    readonly origin: string;
  };
  readonly cookie: {
    readonly name: string;
    readonly secure: boolean;
  };
  readonly session: {
    readonly pendingSeconds: number;
    readonly idleSeconds: number;
    readonly absoluteSeconds: number;
  };
  readonly lockout: {
    readonly maxFailures: number;
    readonly lockSeconds: number;
    readonly rateWindowSeconds: number;
    readonly rateLimit: number;
  };
}

const directSecretEnvironment = [
  'ORVYND_ADMIN_SESSION_SECRET',
  'ORVYND_MFA_MASTER_KEY',
  'ORVYND_ADMIN_SETUP_TOKEN',
] as const;

function fail(message: string): never {
  throw new Error(`Admin authentication configuration ${message}`);
}

function readOptionalFile(label: string, filePath: string | undefined): string | null {
  if (filePath === undefined || filePath === '') return null;
  return readSecretFileValue(label, filePath);
}

export function readAdminAuthConfig(env: Record<string, string | undefined> = process.env): AdminAuthConfig {
  for (const name of directSecretEnvironment) {
    if (env[name] !== undefined && env[name] !== '') {
      fail(`must use a file-backed value; ${name} is forbidden`);
    }
  }
  const data = readRuntimeDataConfig('api-admin', env);
  const testEnvironment = env.NODE_ENV === 'test' && env.ORVYND_TEST_ENVIRONMENT === '1';
  const configuredRpId = env.ORVYND_ADMIN_WEBAUTHN_RP_ID;
  const configuredOrigin = env.ORVYND_ADMIN_WEBAUTHN_ORIGIN;

  if (!testEnvironment) {
    if (configuredRpId !== undefined && configuredRpId !== 'admin.orvynd.com') {
      fail('requires the fixed production WebAuthn RP ID');
    }
    if (configuredOrigin !== undefined && configuredOrigin !== 'https://admin.orvynd.com') {
      fail('requires the fixed production WebAuthn origin');
    }
  }

  const rpId = testEnvironment ? (configuredRpId ?? 'localhost') : 'admin.orvynd.com';
  const origin = testEnvironment ? (configuredOrigin ?? 'http://localhost:3010') : 'https://admin.orvynd.com';
  if (!/^https?:\/\//.test(origin)) fail('contains an invalid WebAuthn origin');

  const sessionSecret = readSecretFileValue('ORVYND_ADMIN_SESSION_FILE', env.ORVYND_ADMIN_SESSION_FILE);
  const mfaMasterKey = readSecretFileValue('ORVYND_MFA_KEY_FILE', env.ORVYND_MFA_KEY_FILE);
  const setupToken = readOptionalFile('ORVYND_ADMIN_SETUP_FILE', env.ORVYND_ADMIN_SETUP_FILE);
  if (Buffer.byteLength(sessionSecret, 'utf8') < 32) {
    fail('requires an admin session secret of at least 32 bytes');
  }
  if (Buffer.byteLength(mfaMasterKey, 'utf8') < 32) {
    fail('requires an MFA master key of at least 32 bytes');
  }
  if (setupToken !== null && Buffer.byteLength(setupToken, 'utf8') < 32) {
    fail('requires an admin setup token of at least 32 bytes');
  }

  return Object.freeze({
    databaseUrl: data.database.url,
    redisUrl: data.redis.url,
    sessionSecret,
    mfaMasterKey,
    setupToken,
    webauthn: Object.freeze({
      rpId,
      rpName: 'Orvynd Admin',
      origin,
    }),
    cookie: Object.freeze({
      name: 'orvynd_admin_session',
      secure: !testEnvironment,
    }),
    session: Object.freeze({
      pendingSeconds: 5 * 60,
      idleSeconds: 15 * 60,
      absoluteSeconds: 12 * 60 * 60,
    }),
    lockout: Object.freeze({
      maxFailures: 5,
      lockSeconds: 15 * 60,
      rateWindowSeconds: 60,
      rateLimit: 12,
    }),
  });
}
