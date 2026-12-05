import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DATA_RUNTIME_IDENTITIES, readRuntimeDataConfig, RuntimeDataConfigError } from './index.js';

const temporaryDirectories: string[] = [];

function secretFile(name: string, value: string): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'orvynd-config-'));
  temporaryDirectories.push(directory);
  const file = path.join(directory, name);
  writeFileSync(file, value, { encoding: 'utf8', mode: 0o600 });
  return file;
}

function envFor(identity: 'api-public' | 'api-admin' | 'worker') {
  const role = identity === 'api-public' ? 'api_public' : identity === 'api-admin' ? 'api_admin' : 'worker';
  return {
    ORVYND_RUNTIME_IDENTITY: identity,
    ORVYND_DATABASE_URL_FILE: secretFile(
      'database-url',
      `postgresql://${role}:database-password@172.24.0.10:5432/orvynd\n`,
    ),
    ORVYND_REDIS_URL_FILE: secretFile('redis-url', `redis://${role}:redis-password@172.24.0.20:6379/0\n`),
  };
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('runtime data configuration', () => {
  it('declares only backend runtime identities', () => {
    expect(DATA_RUNTIME_IDENTITIES).toEqual(['api-public', 'api-admin', 'worker']);
  });

  it.each([
    ['api-public', 'api_public'],
    ['api-admin', 'api_admin'],
    ['worker', 'worker'],
  ] as const)('accepts the assigned credential files for %s', (identity, role) => {
    const config = readRuntimeDataConfig(identity, envFor(identity));
    expect(config.identity).toBe(identity);
    expect(config.database.username).toBe(role);
    expect(config.database.database).toBe('orvynd');
    expect(config.redis.username).toBe(role);
    expect(config.redis.database).toBe(0);
  });

  it('fails fast when a required credential file is missing', () => {
    const env: Record<string, string> = { ...envFor('api-public') };
    delete env.ORVYND_DATABASE_URL_FILE;
    expect(() => readRuntimeDataConfig('api-public', env)).toThrow('requires ORVYND_DATABASE_URL_FILE');
  });

  it('rejects inline connection strings so secrets cannot move into env', () => {
    const env = {
      ...envFor('api-public'),
      ORVYND_DATABASE_URL: 'postgresql://api_public:inline@172.24.0.10/orvynd',
    };
    expect(() => readRuntimeDataConfig('api-public', env)).toThrow('must use file-based credentials');
  });

  it('rejects a credential assigned to another runtime', () => {
    const env = envFor('api-public');
    env.ORVYND_DATABASE_URL_FILE = secretFile(
      'admin-url',
      'postgresql://api_admin:database-password@172.24.0.10:5432/orvynd\n',
    );
    expect(() => readRuntimeDataConfig('api-public', env)).toThrow(
      'requires the database credential assigned to this runtime',
    );
  });

  it('rejects a runtime identity mismatch', () => {
    const env = { ...envFor('worker'), ORVYND_RUNTIME_IDENTITY: 'api-public' };
    expect(() => readRuntimeDataConfig('worker', env)).toThrow('requires ORVYND_RUNTIME_IDENTITY=worker');
  });

  it('rejects the wrong database and Redis logical database', () => {
    const databaseEnv = envFor('api-admin');
    databaseEnv.ORVYND_DATABASE_URL_FILE = secretFile(
      'other-database',
      'postgresql://api_admin:database-password@172.24.0.10:5432/postgres\n',
    );
    expect(() => readRuntimeDataConfig('api-admin', databaseEnv)).toThrow('requires the orvynd database');

    const redisEnv = envFor('api-admin');
    redisEnv.ORVYND_REDIS_URL_FILE = secretFile('other-redis', 'redis://api_admin:redis-password@172.24.0.20:6379/3\n');
    expect(() => readRuntimeDataConfig('api-admin', redisEnv)).toThrow('requires Redis logical database 0');
  });

  it('rejects empty, multiline, NUL-containing and oversized files', () => {
    for (const [name, value, message] of [
      ['empty', '\n', 'empty or multiline'],
      ['multiline', 'postgresql://api_public:one@172.24.0.10/orvynd\ninvalid\n', 'multiline'],
      ['nul', 'postgresql://api_public:one@172.24.0.10/orvynd\0\n', 'NUL'],
      ['large', 'x'.repeat(16 * 1024 + 1), 'between 1'],
    ] as const) {
      const env = envFor('api-public');
      env.ORVYND_DATABASE_URL_FILE = secretFile(name, value);
      expect(() => readRuntimeDataConfig('api-public', env)).toThrow(message);
    }
  });

  it('rejects symbolic links and non-absolute paths', () => {
    const env = envFor('api-public');
    const target = secretFile('target', 'postgresql://api_public:p@172.24.0.10/orvynd\n');
    const link = path.join(path.dirname(target), 'link');
    let symlinkCreated = false;
    try {
      symlinkSync(target, link);
      symlinkCreated = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    }
    if (symlinkCreated) {
      env.ORVYND_DATABASE_URL_FILE = link;
      expect(() => readRuntimeDataConfig('api-public', env)).toThrow('symbolic link');
    }

    env.ORVYND_DATABASE_URL_FILE = 'relative/database-url';
    expect(() => readRuntimeDataConfig('api-public', env)).toThrow('absolute file path');
  });

  it('does not include a DSN or password in configuration errors', () => {
    const env = envFor('api-public');
    const secret = 'do-not-disclose-this-password';
    env.ORVYND_REDIS_URL_FILE = secretFile('bad-redis', `redis://wrong:${secret}@172.24.0.20:6379/0\n`);
    try {
      readRuntimeDataConfig('api-public', env);
      expect.unreachable('configuration should fail');
    } catch (error) {
      expect(error).toBeInstanceOf(RuntimeDataConfigError);
      expect(String(error)).not.toContain(secret);
      expect(String(error)).not.toContain('172.24.0.20');
    }
  });
});
