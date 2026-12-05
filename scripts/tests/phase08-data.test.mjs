import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import YAML from 'yaml';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (relative) => readFile(path.join(root, relative), 'utf8');

const compose = YAML.parse(await read('infra/data/compose.yaml'));
const testCompose = YAML.parse(await read('infra/data/compose.test.yaml'));
const redis = await read('infra/data/redis.conf');
const redisTest = await read('infra/data/redis.test.conf');
const dataScript = await read('infra/scripts/phase08-data.sh');
const postcheck = await read('infra/scripts/phase08-postcheck.sh');
const provision = await read('infra/scripts/phase08-provision-secrets.sh');
const integration = await read('scripts/tests/phase08-integration.test.mjs');
const externalScript = await read('scripts/phase08-external-negative.ps1');
const runbook = await read('docs/runbooks/isolated-postgresql-redis.md');
const baseline = await read('docs/phase-evidence/phase-08/pre-phase-inventory.txt');
const validator = await read('scripts/validate-phase-08.ps1');

const postgresImage =
  'postgres:18.7-alpine3.23@sha256:339a86bf416979bb4d3d2e30a1f9e096e7302564faff4151b804cf53463059d5';
const redisImage = 'redis:8.8.5-alpine3.23@sha256:83d8462d991ddfb50e6d9602c6b04392599574d3a7c29285b8e39736b1c59d75';

test('isolated data project has exactly two digest-pinned services and explicit volumes', () => {
  assert.equal(compose.name, 'orvynd-data');
  assert.deepEqual(Object.keys(compose.services).sort(), ['postgres', 'redis']);
  assert.equal(compose.services.postgres.image, postgresImage);
  assert.equal(compose.services.redis.image, redisImage);
  assert.match(compose.services.postgres.image, /@sha256:[a-f0-9]{64}$/);
  assert.match(compose.services.redis.image, /@sha256:[a-f0-9]{64}$/);
  assert.equal(compose.volumes['postgres-data'].name, 'orvynd-data-postgres');
  assert.equal(compose.volumes['redis-data'].name, 'orvynd-data-redis');
  assert.deepEqual(testCompose.volumes, {
    'postgres-data': { name: 'orvynd-data-test-postgres' },
    'redis-data': { name: 'orvynd-data-test-redis' },
  });
  assert.notEqual(testCompose.name, compose.name);
  assert.notEqual(testCompose.volumes['postgres-data'].name, compose.volumes['postgres-data'].name);
  assert.notEqual(testCompose.volumes['redis-data'].name, compose.volumes['redis-data'].name);
});

test('data network is internal, IPv4-only and isolated from existing subnets', () => {
  assert.equal(compose.networks.data.name, 'orvynd-data-data');
  assert.equal(compose.networks.data.internal, true);
  assert.equal(compose.networks.data.enable_ipv6, false);
  assert.equal(compose.networks.data.driver, 'bridge');
  assert.deepEqual(compose.networks.data.ipam.config, [{ subnet: '172.24.0.0/24', gateway: '172.24.0.1' }]);
  assert.equal(compose.services.postgres.networks.data.ipv4_address, '172.24.0.10');
  assert.equal(compose.services.redis.networks.data.ipv4_address, '172.24.0.20');
  for (const service of Object.values(compose.services)) {
    assert.deepEqual(Object.keys(service.networks), ['data']);
  }
  const serialized = JSON.stringify(compose);
  assert.ok(!serialized.includes('172.22.0.0/24'));
  assert.ok(!serialized.includes('172.23.0.0/24'));
});

test('no host port, public fallback or wildcard listener is exposed', () => {
  for (const service of Object.values(compose.services)) {
    assert.equal(service.ports, undefined);
    assert.equal(service.network_mode, undefined);
    assert.equal(service.privileged, undefined);
  }
  assert.ok(!redis.split(/\r?\n/).includes('bind 0.0.0.0'));
  assert.ok(redis.split(/\r?\n/).includes('bind 127.0.0.1 172.24.0.20'));
  assert.ok(redisTest.split(/\r?\n/).includes('bind 127.0.0.1 172.24.0.20'));
  assert.ok(compose.services.postgres.command.includes('listen_addresses=127.0.0.1,172.24.0.10'));
  for (const text of [redis, redisTest]) {
    assert.ok(!text.includes('0.0.0.0'));
    assert.ok(!text.includes('[::]'));
    assert.ok(!/^port\s+0\s*$/m.test(text));
  }
});

test('container privileges, resources, health and log rotation are bounded', () => {
  for (const [name, service] of Object.entries(compose.services)) {
    assert.equal(service.restart, 'unless-stopped');
    assert.equal(service.init, true);
    assert.equal(service.read_only, true);
    assert.deepEqual(service.cap_drop, ['ALL']);
    assert.deepEqual(service.security_opt, ['no-new-privileges:true']);
    assert.equal(service.logging.driver, 'json-file');
    assert.equal(service.logging.options['max-size'], '10m');
    assert.equal(service.logging.options['max-file'], '3');
    assert.ok(service.healthcheck.test.length >= 2);
    assert.ok(service.pids_limit > 0);
    assert.ok(!JSON.stringify(service.volumes).includes('docker.sock'));
    assert.ok(!JSON.stringify(service).includes('privileged'));
    assert.ok(service.stop_grace_period);
    assert.ok(name);
  }
  assert.equal(compose.services.postgres.user, '70:70');
  assert.equal(compose.services.postgres.mem_limit, '1g');
  assert.equal(compose.services.postgres.pids_limit, 256);
  assert.equal(compose.services.postgres.shm_size, '64m');
  assert.equal(compose.services.redis.user, '999:1000');
  assert.equal(compose.services.redis.mem_limit, '256m');
  assert.equal(compose.services.redis.pids_limit, 128);
});

test('PostgreSQL initializes with SCRAM on the PG18 persistent volume path', () => {
  const postgres = compose.services.postgres;
  assert.equal(postgres.environment.PGDATA, '/var/lib/postgresql/18/docker');
  assert.equal(postgres.environment.POSTGRES_USER, 'orvynd_bootstrap');
  assert.equal(postgres.environment.POSTGRES_DB, 'orvynd');
  assert.equal(postgres.environment.POSTGRES_PASSWORD_FILE, '/run/secrets/postgres_password');
  assert.equal(postgres.environment.POSTGRES_INITDB_ARGS, '--auth-host=scram-sha-256 --auth-local=scram-sha-256');
  assert.equal(postgres.environment.POSTGRES_PASSWORD, undefined);
  assert.ok(postgres.volumes.includes('postgres-data:/var/lib/postgresql'));
  assert.ok(postgres.command.includes('shared_buffers=256MB'));
  assert.ok(postgres.command.includes('max_connections=50'));
  assert.ok(postgres.command.includes('password_encryption=scram-sha-256'));
});

test('Redis persists with AOF and RDB, no eviction, and protected bootstrap ACL', () => {
  assert.ok(redis.split(/\r?\n/).includes('aclfile /etc/redis/users.acl'));
  assert.ok(redis.split(/\r?\n/).includes('appendonly yes'));
  assert.ok(redis.split(/\r?\n/).includes('appendfsync everysec'));
  assert.ok(redis.split(/\r?\n/).includes('save 900 1'));
  assert.ok(redis.split(/\r?\n/).includes('maxmemory 192mb'));
  assert.ok(redis.split(/\r?\n/).includes('maxmemory-policy noeviction'));
  assert.ok(redis.split(/\r?\n/).includes('enable-debug-command no'));
  assert.ok(redis.split(/\r?\n/).includes('enable-module-command no'));
  assert.ok(redisTest.split(/\r?\n/).includes('save ""'));
  assert.ok(redisTest.split(/\r?\n/).includes('maxmemory 8mb'));
  assert.ok(redisTest.split(/\r?\n/).includes('maxmemory-policy noeviction'));
  assert.ok(redis.split(/\r?\n/).includes('hide-user-data-from-log yes'));
  assert.equal(compose.services.redis.environment, undefined);
  assert.deepEqual(compose.services.redis.entrypoint, ['/usr/local/bin/redis-server']);
  assert.deepEqual(compose.services.redis.command, ['/etc/redis/redis.conf']);
  assert.match(compose.services.redis.healthcheck.test[1], /--user orvynd_bootstrap/);
  assert.match(compose.services.redis.healthcheck.test[1], /REDISCLI_AUTH/);
  assert.ok(compose.services.redis.healthcheck.test[1].includes('cat /run/secrets/redis_password'));
});

test('production secrets are external, root-provisioned and never inlined', () => {
  for (const text of [compose, testCompose]) {
    assert.ok(!JSON.stringify(text).match(/PASSWORD:\s*['"]?[A-Za-z0-9]/));
  }
  const serialized = JSON.stringify(compose);
  assert.ok(serialized.includes('/etc/orvynd/data'));
  assert.ok(serialized.includes('postgres_password'));
  assert.ok(serialized.includes('redis_password'));
  assert.ok(serialized.includes('redis.acl'));
  assert.ok(!serialized.includes('user default on'));
  assert.match(provision, /openssl rand -hex 48/);
  assert.match(provision, /0:70:440|root -g 70 -m 0440/);
  assert.match(provision, /root -g 1000 -m 0440/);
  assert.match(provision, /user default off/);
  assert.match(provision, /openssl dgst -sha256/);
  assert.ok(!/printf '\$\{postgres_password\}/.test(provision));
});

test('execution is owner-gated, additive and has no prune or compose-down path', () => {
  for (const gate of [
    'ORVYND_PHASE08_OWNER_CONFIRMED',
    'ORVYND_PHASE08_SCOPE',
    'ORVYND_PHASE08_CONFIGURATION',
    'ORVYND_PHASE08_WINDOW_CONFIRMED',
    'ORVYND_PHASE08_REBOOT_ACCEPTED',
    '2c-2v-1n-0hostports',
    'pg18.7-redis8.8.5-aof-192mb',
  ]) {
    assert.ok(dataScript.includes(gate), `missing gate ${gate}`);
  }
  assert.doesNotMatch(dataScript, /docker\s+(system|volume|image|builder|container)\s+prune/);
  assert.doesNotMatch(dataScript, /docker\s+compose\s+down/);
  assert.doesNotMatch(dataScript, /docker\s+(rm|rmi|stop|kill|volume\s+rm|network\s+rm|image\s+rm)\b/);
  assert.doesNotMatch(dataScript, /docker\s+compose[^\n]*\bdown\b/);
  assert.match(dataScript, /ORVYND_DATA_SECRET_DIR="\$\{SECRET_DIR\}"/);
  const executeBody = dataScript.slice(dataScript.indexOf('execute_baseline()'));
  assert.ok(executeBody.indexOf('require_execution_confirmation') >= 0);
  assert.ok(
    executeBody.indexOf('require_execution_confirmation') < executeBody.indexOf('compose up'),
    'owner gate must precede resource creation',
  );
  assert.ok(
    executeBody.indexOf('verify_preconditions') < executeBody.indexOf('compose up'),
    'fresh baseline verification must precede resource creation',
  );
  assert.ok(executeBody.indexOf('verify_pulled_images') < executeBody.indexOf('compose up'));
});

test('postcheck is read-only and verifies isolation, resources, runtime and secrets', () => {
  assert.doesNotMatch(
    postcheck,
    /docker\s+(rm|rmi|stop|kill|start|restart|volume\s+rm|network\s+rm|image\s+rm|system\s+prune|compose\s+up|compose\s+down)\b/,
  );
  assert.doesNotMatch(postcheck, /\b(SAVE|BGSAVE|BGREWRITEAOF|SET|DEL|DROP|CREATE|INSERT)\b/);
  assert.doesNotMatch(postcheck, /docker\s+exec[^\n]*\b(SAVE|BGSAVE|SET|DEL)\b/);
  for (const token of [
    'host_data_listeners=none',
    'data_network:internal',
    'blocked:',
    'memory_limit',
    'log_max_size_check',
    'redis:maxmemory_policy',
    'noeviction',
    'secret_exposure=none',
    'unauthenticated_ping=denied',
    'invalid_password=denied',
    'postgres:trust_rules',
    'redis:loaded_modules',
    'redis:save_points',
    'data_path:postgres_to_redis=reachable',
    'data_path:redis_to_postgres=reachable',
    'compose_network_set',
    'host_port_bindings=none',
  ]) {
    assert.ok(postcheck.includes(token), `postcheck missing ${token}`);
  }
});

test('synthetic persistence probe checks both engines and cleans only its own markers', () => {
  assert.match(dataScript, /orvynd_phase08_persistence_probe/);
  assert.match(dataScript, /orvynd:phase08:persistence-probe/);
  assert.ok(dataScript.indexOf('synthetic_write()') < dataScript.indexOf('synthetic_verify()'));
  const verifyBody = dataScript.slice(dataScript.indexOf('synthetic_verify()'));
  assert.ok(verifyBody.indexOf('did not survive') < verifyBody.indexOf('DROP TABLE'));
  assert.ok(verifyBody.indexOf('did not survive') < verifyBody.indexOf('DEL orvynd:phase08:persistence-probe'));
});

test('ephemeral integration harness exercises the real images without touching production resources', () => {
  assert.match(integration, /orvynd-data-test/);
  assert.match(integration, /refusing to run alongside existing container/);
  assert.match(integration, /refusing to overlap data subnet/);
  assert.match(integration, /docker\(\['restart'/);
  assert.match(integration, /invalid password/i);
  assert.match(integration, /must not reach/);
  assert.match(integration, /persistedPostgres/);
  assert.match(integration, /persistedRedis/);
  assert.doesNotMatch(integration, /\/etc\/orvynd\/data/);
  assert.doesNotMatch(integration, /ORVYND_PHASE08_OWNER_CONFIRMED/);
  assert.doesNotMatch(integration, /docker\s+(system|volume|image|builder|container)\s+prune/);
});

test('external negative evidence generator covers both public addresses and data ports', () => {
  assert.match(externalScript, /phase08-external-negative\/v1/);
  assert.match(externalScript, /31\.57\.187\.104/);
  assert.match(externalScript, /100\.77\.39\.120/);
  assert.match(externalScript, /5432/);
  assert.match(externalScript, /6379/);
  assert.match(externalScript, /Test-NetConnection/);
  assert.match(externalScript, /tcpTestSucceeded/);
  assert.doesNotMatch(externalScript, /ssh|\/etc\/orvynd\/data|orvynd-data-postgres-1/);
});

test('baseline records no existing data resources or listeners', () => {
  assert.match(baseline, /## baseline-complete/);
  assert.match(baseline, /orvynd-infra-caddy-public-1/);
  assert.match(baseline, /orvynd-infra-caddy-admin-1/);
  assert.match(baseline, /orvynd-infra-private-dns-1/);
  assert.ok(!baseline.includes('orvynd-data-postgres'));
  assert.ok(!baseline.includes('orvynd-data-redis'));
  assert.doesNotMatch(baseline, /:5432\s/);
  assert.doesNotMatch(baseline, /:6379\s/);
});

test('runbook and validator preserve owner gates and production honesty', () => {
  assert.match(runbook, /18\.7-alpine3\.23/);
  assert.match(runbook, /8\.8\.5-alpine3\.23/);
  assert.match(runbook, /192 MB/);
  assert.match(runbook, /256 MB/);
  assert.match(runbook, /1 GB/);
  assert.match(runbook, /172\.24\.0\.0\/24/);
  assert.match(runbook, /Faz 24/);
  assert.match(runbook, /synthetic-write/);
  assert.match(runbook, /controlled reboot|kontrollü reboot/i);
  assert.match(runbook, /prune/);
  assert.match(runbook, /PENDING_OWNER_GATES|owner kapıları|Owner kapıları/);
  assert.match(validator, /ValidateSet\('Prepare', 'Executed'\)/);
  assert.match(validator, /ProductionAcceptance/);
  assert.match(validator, /HighConfidenceSecretPatterns/);
});

test('phase 08 artifacts contain no high-confidence secret', () => {
  const patterns = [
    /-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/,
    /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
    /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
    /\bAKIA[0-9A-Z]{16}\b/,
    /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  ];
  for (const [label, text] of [
    ['compose', JSON.stringify(compose)],
    ['redis', redis],
    ['data script', dataScript],
    ['postcheck', postcheck],
    ['provision', provision],
    ['integration', integration],
    ['external script', externalScript],
    ['runbook', runbook],
    ['baseline', baseline],
    ['validator', validator],
  ]) {
    for (const pattern of patterns) {
      assert.doesNotMatch(text, pattern, `${label} contains a high-confidence secret`);
    }
  }
});
