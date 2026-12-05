import { readSecretFileValue } from '@orvynd/config';
import path from 'node:path';

import { DATABASE_NAME } from '../roles.js';
import { runMigrations } from '../migrate.js';
import { provisionRuntimeRoles, type RuntimeRolePasswords } from '../provision.js';
import { renderRedisAcl, type RedisAclVerifiers } from '../redis-acl.js';

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function migrationsFolder(): string {
  return process.env.ORVYND_MIGRATIONS_DIR
    ? path.resolve(process.env.ORVYND_MIGRATIONS_DIR)
    : path.resolve(import.meta.dirname, '../../drizzle');
}

async function main(): Promise<void> {
  const command = process.argv[2];
  if (command !== 'migrate' && command !== 'provision-roles' && command !== 'render-redis-acl') {
    throw new Error('Usage: node dist/cli/database.js <migrate|provision-roles|render-redis-acl>');
  }

  if (command === 'render-redis-acl') {
    const directory = requiredEnv('ORVYND_REDIS_ACL_VERIFIER_DIRECTORY');
    const verifiers: RedisAclVerifiers = {
      bootstrap: readSecretFileValue('orvynd_bootstrap Redis verifier', path.join(directory, 'bootstrap')),
      apiPublic: readSecretFileValue('api_public Redis verifier', path.join(directory, 'api-public')),
      apiAdmin: readSecretFileValue('api_admin Redis verifier', path.join(directory, 'api-admin')),
      worker: readSecretFileValue('worker Redis verifier', path.join(directory, 'worker')),
    };
    process.stdout.write(renderRedisAcl(verifiers));
    return;
  }

  if (command === 'provision-roles') {
    const bootstrapUrl = readSecretFileValue(
      'ORVYND_BOOTSTRAP_DATABASE_URL_FILE',
      requiredEnv('ORVYND_BOOTSTRAP_DATABASE_URL_FILE'),
    );
    const passwords: RuntimeRolePasswords = {
      migration: readSecretFileValue(
        'ORVYND_MIGRATION_ROLE_PASSWORD_FILE',
        requiredEnv('ORVYND_MIGRATION_ROLE_PASSWORD_FILE'),
      ),
      apiPublic: readSecretFileValue(
        'ORVYND_PUBLIC_ROLE_PASSWORD_FILE',
        requiredEnv('ORVYND_PUBLIC_ROLE_PASSWORD_FILE'),
      ),
      apiAdmin: readSecretFileValue('ORVYND_ADMIN_ROLE_PASSWORD_FILE', requiredEnv('ORVYND_ADMIN_ROLE_PASSWORD_FILE')),
      worker: readSecretFileValue('ORVYND_WORKER_ROLE_PASSWORD_FILE', requiredEnv('ORVYND_WORKER_ROLE_PASSWORD_FILE')),
    };
    const { Client } = await import('pg');
    const client = new Client({ connectionString: bootstrapUrl });
    await client.connect();
    try {
      await provisionRuntimeRoles(client, passwords);
    } finally {
      await client.end();
    }
    return;
  }

  const role = requiredEnv('ORVYND_MIGRATION_DATABASE_URL_FILE');
  const connectionString = readSecretFileValue('ORVYND_MIGRATION_DATABASE_URL_FILE', role);
  const parsed = new URL(connectionString);
  if (
    (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') ||
    decodeURIComponent(parsed.username) !== 'orvynd_migration' ||
    parsed.pathname !== `/${DATABASE_NAME}` ||
    parsed.password.length === 0
  ) {
    throw new Error('Migration requires the orvynd_migration credential for the orvynd database');
  }

  const countValue = process.env.ORVYND_MIGRATION_COUNT;
  const toMigrationCount = countValue === undefined ? undefined : Number(countValue);
  if (toMigrationCount !== undefined && (!Number.isInteger(toMigrationCount) || toMigrationCount < 1)) {
    throw new Error('ORVYND_MIGRATION_COUNT must be a positive integer');
  }

  await runMigrations({
    connectionString,
    migrationsFolder: migrationsFolder(),
    ...(toMigrationCount === undefined ? {} : { toMigrationCount }),
  });
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'unknown database command failure';
  process.stderr.write(`Database command failed: ${message}\n`);
  process.exitCode = 1;
});
