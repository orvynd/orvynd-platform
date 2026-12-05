import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { readAdminAuthConfig } from './auth.config.js';

const directories: string[] = [];

function secret(directory: string, name: string, value: string): string {
  const file = path.join(directory, name);
  writeFileSync(file, `${value}\n`, { encoding: 'utf8', mode: 0o400 });
  return file;
}

function validEnv(): Record<string, string> {
  const directory = mkdtempSync(path.join(tmpdir(), 'orvynd-auth-config-'));
  directories.push(directory);
  return {
    NODE_ENV: 'test',
    ORVYND_TEST_ENVIRONMENT: '1',
    ORVYND_RUNTIME_IDENTITY: 'api-admin',
    ORVYND_DATABASE_URL_FILE: secret(directory, 'database', 'postgresql://api_admin:password@127.0.0.1:5432/orvynd'),
    ORVYND_REDIS_URL_FILE: secret(directory, 'redis', 'redis://api_admin:password@127.0.0.1:6379/0'),
    ORVYND_ADMIN_SESSION_FILE: secret(directory, 'session', 's'.repeat(48)),
    ORVYND_MFA_KEY_FILE: secret(directory, 'mfa', 'm'.repeat(48)),
    ORVYND_ADMIN_SETUP_FILE: secret(directory, 'setup', 't'.repeat(40)),
    ORVYND_ADMIN_WEBAUTHN_RP_ID: 'localhost',
    ORVYND_ADMIN_WEBAUTHN_ORIGIN: 'http://localhost:3010',
  };
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('admin auth runtime configuration', () => {
  it('reads only file-backed secrets and permits localhost WebAuthn only in explicit tests', () => {
    const config = readAdminAuthConfig(validEnv());
    expect(config.webauthn).toEqual({
      rpId: 'localhost',
      rpName: 'Orvynd Admin',
      origin: 'http://localhost:3010',
    });
    expect(config.cookie.secure).toBe(false);
    expect(config.session).toEqual({ pendingSeconds: 300, idleSeconds: 900, absoluteSeconds: 43_200 });
  });

  it('rejects inline secrets and non-test WebAuthn origins', () => {
    const inline = validEnv();
    inline.ORVYND_ADMIN_SESSION_SECRET = 'inline-secret';
    expect(() => readAdminAuthConfig(inline)).toThrow(/file-backed/);

    const production = validEnv();
    production.NODE_ENV = 'production';
    delete production.ORVYND_TEST_ENVIRONMENT;
    production.ORVYND_ADMIN_WEBAUTHN_RP_ID = 'admin.orvynd.com';
    production.ORVYND_ADMIN_WEBAUTHN_ORIGIN = 'http://localhost:3010';
    expect(() => readAdminAuthConfig(production)).toThrow(/fixed production WebAuthn origin/);
  });

  it('requires high-entropy session, MFA and setup secrets', () => {
    const env = validEnv();
    const directory = path.dirname(env.ORVYND_ADMIN_SESSION_FILE!);
    env.ORVYND_ADMIN_SESSION_FILE = secret(directory, 'short-session', 'short');
    expect(() => readAdminAuthConfig(env)).toThrow(/at least 32 bytes/);
  });
});
