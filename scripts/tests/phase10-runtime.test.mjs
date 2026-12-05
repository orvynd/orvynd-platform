import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import YAML from 'yaml';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (relative) => readFile(path.join(root, relative), 'utf8');

const compose = YAML.parse(await read('infra/runtime/compose.yaml'));
const migrationCompose = YAML.parse(await read('infra/database/compose.migration.yaml'));
const dataTestCompose = YAML.parse(await read('infra/data/compose.phase10-test.yaml'));
const databasePackage = JSON.parse(await read('packages/database/package.json'));
const configPackage = JSON.parse(await read('packages/config/package.json'));
const configSource = await read('packages/config/src/index.ts');
const schema = await read('packages/database/src/schema.ts');
const roles = await read('packages/database/src/roles.ts');
const redisAcl = await read('packages/database/src/redis-acl.ts');
const provision = await read('packages/database/src/provision.ts');
const migrate = await read('packages/database/src/migrate.ts');
const baseline = await read('packages/database/drizzle/0000_baseline.sql');
const audit = await read('packages/database/drizzle/0001_audit_foundation.sql');
const migrationDockerfile = await read('infra/database/Dockerfile');
const migrationCli = await read('packages/database/src/cli/database.ts');
const integration = await read('scripts/tests/phase10-integration.test.mjs');
const nodeImage = 'node:24.18.0-alpine3.23@sha256:595398b0081eacda8e1c4c5b97b76cd1020e4d58a8ebcb4843b9bca1e79e7436';
const dataBackends = ['api-public', 'api-admin', 'worker'];

test('runtime config is file-only, identity-bound and fail-fast', () => {
  for (const token of [
    'ORVYND_DATABASE_URL_FILE',
    'ORVYND_REDIS_URL_FILE',
    'ORVYND_RUNTIME_IDENTITY',
    'must use file-based credentials',
    'isSymbolicLink()',
    'cannot read',
    'RuntimeDataConfigError',
    'api_public',
    'api_admin',
    'worker',
  ]) {
    assert.ok(configSource.includes(token), `config validation missing ${token}`);
  }
  assert.match(configSource, /postgresql:/);
  assert.match(configSource, /postgres:/);
  assert.match(configSource, /redis:/);
  assert.doesNotMatch(configSource, /console\.(log|debug)\(/);
  assert.equal(configPackage.main, './dist/index.js');
  assert.deepEqual(configPackage.dependencies ?? {}, {});
});

test('backend runtimes alone receive data-network access and file-backed DSNs', () => {
  for (const service of ['web', 'api-public', 'admin', 'api-admin', 'worker']) {
    const configured = compose.services[service].networks;
    const networks = Array.isArray(configured) ? configured : Object.keys(configured);
    if (dataBackends.includes(service)) {
      assert.ok(networks.includes('data'), `${service} must use the data network`);
      const targets = (compose.services[service].secrets ?? []).map((secret) => secret.target);
      assert.ok(targets.includes('database_url'));
      assert.ok(targets.includes('redis_url'));
    } else {
      assert.ok(!networks.includes('data'), `${service} must not use the data network`);
      assert.ok(!JSON.stringify(compose.services[service]).includes('database_url'));
    }
  }
  assert.equal(compose.networks.data.name, 'orvynd-data-data');
  assert.equal(compose.networks.data.external, true);
});

test('database package has pinned migration tooling and separate command entrypoints', () => {
  assert.equal(databasePackage.dependencies['drizzle-orm'], '0.45.4');
  assert.equal(databasePackage.dependencies.pg, '8.23.1');
  assert.equal(databasePackage.devDependencies['drizzle-kit'], '0.31.11');
  assert.match(databasePackage.scripts['db:migrate'], /dist\/cli\/database\.js migrate/);
  assert.match(databasePackage.scripts['db:provision-roles'], /provision-roles/);
  for (const token of ['migrate', 'provision-roles', 'render-redis-acl']) {
    assert.ok(migrationCli.includes(token));
  }
  assert.match(migrate, /pg_advisory_lock/);
  assert.match(migrate, /pg_advisory_unlock/);
});

test('migration, runtime and backup PostgreSQL roles are explicit and bounded', () => {
  for (const role of ['orvynd_migration', 'api_public', 'api_admin', 'worker', 'orvynd_backup']) {
    assert.ok(roles.includes(role), `missing ${role}`);
  }
  for (const token of [
    'NOSUPERUSER',
    'NOCREATEDB',
    'NOCREATEROLE',
    'NOREPLICATION',
    'NOBYPASSRLS',
    'CONNECTION LIMIT 10',
    'idle_in_transaction_session_timeout',
    'statement_timeout',
    'lock_timeout',
    "isMigration ? '15min' : '20s'",
    'pg_advisory_xact_lock',
    'GRANT CREATE ON DATABASE',
    'public, pg_catalog',
    'pg_catalog, public',
    'REVOKE ALL ON SCHEMA public FROM PUBLIC',
  ]) {
    assert.ok(provision.includes(token), `role provisioning missing ${token}`);
  }
  assert.match(provision, /NOLOGIN/);
});

test('schema migrations grant least privilege and make audit append-only in depth', () => {
  assert.match(schema, /schemaMetadata/);
  assert.match(schema, /auditLogs/);
  assert.match(baseline, /GRANT SELECT ON TABLE "schema_metadata" TO "api_public", "api_admin", "worker"/);
  assert.match(baseline, /REVOKE ALL ON TABLE "schema_metadata" FROM "api_public", "api_admin", "worker"/);
  assert.match(audit, /GRANT SELECT, INSERT ON TABLE "audit_logs" TO "api_admin", "worker"/);
  assert.doesNotMatch(audit, /GRANT[^\n]*audit_logs[^\n]*api_public/i);
  assert.match(audit, /BEFORE UPDATE OR DELETE ON "audit_logs"/);
  assert.match(audit, /BEFORE TRUNCATE ON "audit_logs"/);
  assert.match(audit, /insufficient_privilege/);
});

test('Redis ACL rendering uses verifiers, default-deny and per-runtime key spaces', () => {
  for (const token of [
    'user default off',
    '+@all',
    '-@dangerous',
    'orvynd:public:*',
    'orvynd:download:*',
    'orvynd:queue:*',
    'orvynd:jobs:*',
    'orvynd:cache:*',
    'assertSha256Verifier',
  ]) {
    assert.ok(redisAcl.includes(token), `Redis ACL contract missing ${token}`);
  }
  assert.doesNotMatch(redisAcl, /on\s+>[^\s]/);
});

test('migration jobs are isolated, non-root and use external file secrets only', () => {
  assert.deepEqual(Object.keys(migrationCompose.services).sort(), ['migrate', 'provision-roles']);
  for (const service of Object.values(migrationCompose.services)) {
    assert.equal(service.user, '1000:1000');
    assert.equal(service.read_only, true);
    assert.deepEqual(service.cap_drop, ['ALL']);
    assert.deepEqual(service.security_opt, ['no-new-privileges:true']);
    assert.equal(service.ports, undefined);
    const serviceNetworks = service.networks;
    const networks = Array.isArray(serviceNetworks) ? serviceNetworks : Object.keys(serviceNetworks);
    assert.deepEqual(networks, ['data']);
    assert.ok(!JSON.stringify(service).includes('/etc/orvynd/data'));
  }
  assert.deepEqual(Object.keys(migrationCompose.networks), ['data']);
  assert.equal(migrationCompose.networks.data.name, 'orvynd-data-data');
  assert.equal(migrationCompose.networks.data.external, true);
  assert.deepEqual(dataTestCompose.networks.data, {
    name: 'orvynd-phase10-data-data',
  });

  const fromLines = migrationDockerfile.split(/\r?\n/).filter((line) => line.startsWith('FROM '));
  const localAliases = new Set(
    fromLines.map((line) => /^FROM\s+\S+\s+AS\s+(\S+)$/.exec(line)?.[1]).filter((alias) => alias !== undefined),
  );
  for (const line of fromLines) {
    const source = /^FROM\s+(\S+)/.exec(line)?.[1];
    if (localAliases.has(source)) continue;
    assert.equal(source, nodeImage);
  }
  assert.match(migrationDockerfile, /^USER node$/m);
  assert.doesNotMatch(migrationDockerfile, /COPY .*\.env/);
  assert.doesNotMatch(migrationDockerfile, /PASSWORD|PRIVATE|TOKEN|HMAC/);
});

test('ephemeral integration exercises fresh/upgrade migrations, role denial and Redis ACLs', () => {
  for (const token of [
    'fresh',
    'upgrade',
    'provisionRuntimeRoles',
    'runMigrations',
    'renderRedisAcl',
    'append-only',
    'NOPERM',
    'must not',
    'refusing to run alongside',
    'ORVYND_REQUIRE_PHASE10_DOCKER',
    'phase10-integration: PASS',
  ]) {
    assert.ok(integration.includes(token), `integration harness missing ${token}`);
  }
  assert.doesNotMatch(integration, /\/etc\/orvynd\/data/);
  assert.doesNotMatch(integration, /docker\s+(system|volume|image|builder|container)\s+prune/);
  assert.doesNotMatch(integration, /docker\s+compose[^\n]*\bdown\b/);
});
