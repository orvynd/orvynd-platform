import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const DATA_RUNTIME_IDENTITIES = ['api-public', 'api-admin', 'worker'] as const;

export type DataRuntimeIdentity = (typeof DATA_RUNTIME_IDENTITIES)[number];

export type DatabaseRole = 'api_public' | 'api_admin' | 'worker';

export interface RuntimeDataConfig {
  readonly identity: DataRuntimeIdentity;
  readonly database: {
    readonly url: string;
    readonly username: DatabaseRole;
    readonly database: 'orvynd';
  };
  readonly redis: {
    readonly url: string;
    readonly username: DatabaseRole;
    readonly database: 0;
  };
}

export class RuntimeDataConfigError extends Error {
  override readonly name = 'RuntimeDataConfigError';
}

const identityRoles: Record<DataRuntimeIdentity, DatabaseRole> = {
  'api-public': 'api_public',
  'api-admin': 'api_admin',
  worker: 'worker',
};

const directSecretEnvironment = ['ORVYND_DATABASE_URL', 'DATABASE_URL', 'ORVYND_REDIS_URL', 'REDIS_URL'] as const;

const maxSecretBytes = 16 * 1024;

function fail(message: string): never {
  throw new RuntimeDataConfigError(`Runtime data configuration ${message}`);
}

function readSecretFile(label: string, filePath: string | undefined): string {
  if (!filePath) {
    fail(`requires ${label}`);
  }
  if (!path.isAbsolute(filePath)) {
    fail(`requires ${label} to be an absolute file path`);
  }

  let stat;
  try {
    stat = lstatSync(filePath);
  } catch {
    fail(`cannot access ${label}`);
  }
  if (stat.isSymbolicLink()) {
    fail(`must not use a symbolic link for ${label}`);
  }
  if (!stat.isFile()) {
    fail(`requires ${label} to reference a regular file`);
  }
  if (stat.size < 1 || stat.size > maxSecretBytes) {
    fail(`requires ${label} to contain between 1 and ${maxSecretBytes} bytes`);
  }

  const bytes = (() => {
    try {
      return readFileSync(filePath);
    } catch {
      return fail(`cannot read ${label}`);
    }
  })();
  if (bytes.includes(0)) {
    fail(`contains a NUL byte in ${label}`);
  }
  const value = bytes.toString('utf8').replace(/[\r\n]+$/, '');
  if (!value || /[\r\n]/.test(value)) {
    fail(`contains an empty or multiline value in ${label}`);
  }
  return value;
}

function parseUrl(label: string, value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    fail(`contains an invalid ${label} URL`);
  }
  if (url.username.length === 0 || url.password.length === 0) {
    fail(`requires a username and password in ${label}`);
  }
  if (url.hostname.length === 0) {
    fail(`requires a host in ${label}`);
  }
  if (url.hash) {
    fail(`must not contain a fragment in ${label}`);
  }
  return url;
}

function assertNoInlineSecrets(env: Record<string, string | undefined>): void {
  for (const name of directSecretEnvironment) {
    if (env[name] !== undefined && env[name] !== '') {
      fail(`must use file-based credentials; ${name} is forbidden`);
    }
  }
}

function validateRuntimeIdentity(identity: DataRuntimeIdentity, env: Record<string, string | undefined>): DatabaseRole {
  if (!DATA_RUNTIME_IDENTITIES.includes(identity)) {
    fail(`does not recognize runtime identity ${String(identity)}`);
  }
  if (env.ORVYND_RUNTIME_IDENTITY !== identity) {
    fail(`requires ORVYND_RUNTIME_IDENTITY=${identity}`);
  }
  return identityRoles[identity];
}

function decodeUsername(url: URL, label: string): string {
  try {
    return decodeURIComponent(url.username);
  } catch {
    fail(`contains an invalid ${label} username`);
  }
}

function validateDatabaseUrl(value: string, expectedRole: DatabaseRole): RuntimeDataConfig['database'] {
  const url = parseUrl('database', value);
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    fail('requires a PostgreSQL database URL');
  }
  if (decodeUsername(url, 'database') !== expectedRole) {
    fail('requires the database credential assigned to this runtime');
  }
  if (url.pathname !== '/orvynd') {
    fail('requires the orvynd database');
  }
  return Object.freeze({ url: value, username: expectedRole, database: 'orvynd' as const });
}

function validateRedisUrl(value: string, expectedRole: DatabaseRole): RuntimeDataConfig['redis'] {
  const url = parseUrl('Redis', value);
  if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') {
    fail('requires a Redis URL');
  }
  if (decodeUsername(url, 'Redis') !== expectedRole) {
    fail('requires the Redis credential assigned to this runtime');
  }
  if (url.pathname !== '' && url.pathname !== '/' && url.pathname !== '/0') {
    fail('requires Redis logical database 0');
  }
  return Object.freeze({ url: value, username: expectedRole, database: 0 as const });
}

/**
 * Reads an opaque secret file without logging its value. Exported for the
 * migration/provisioning job, which is intentionally not a runtime identity.
 */
export function readSecretFileValue(label: string, filePath: string | undefined): string {
  return readSecretFile(label, filePath);
}

/**
 * Reads and validates the credential files for one backend runtime.
 *
 * Values are deliberately not included in errors so callers can log a failed
 * configuration without disclosing a DSN or password.
 */
export function readRuntimeDataConfig(
  identity: DataRuntimeIdentity,
  env: Record<string, string | undefined> = process.env,
): RuntimeDataConfig {
  assertNoInlineSecrets(env);
  const expectedRole = validateRuntimeIdentity(identity, env);
  const databaseValue = readSecretFile('ORVYND_DATABASE_URL_FILE', env.ORVYND_DATABASE_URL_FILE);
  const redisValue = readSecretFile('ORVYND_REDIS_URL_FILE', env.ORVYND_REDIS_URL_FILE);

  return Object.freeze({
    identity,
    database: validateDatabaseUrl(databaseValue, expectedRole),
    redis: validateRedisUrl(redisValue, expectedRole),
  });
}
