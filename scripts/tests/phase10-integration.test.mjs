import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const databaseModule = await import(pathToFileURL(path.join(root, 'packages/database/dist/index.js')).href);
const { renderRedisAcl, sha256Verifier } = databaseModule;

const baseCompose = path.join(root, 'infra/data/compose.yaml');
const testCompose = path.join(root, 'infra/data/compose.phase10-test.yaml');
const project = 'orvynd-phase10-data';
const network = 'orvynd-phase10-data-data';
const postgres = 'orvynd-phase10-data-postgres-1';
const redis = 'orvynd-phase10-data-redis-1';
const volumes = ['orvynd-phase10-data-postgres', 'orvynd-phase10-data-redis'];
const containers = [postgres, redis];
const migrationImage = 'orvynd-phase10-migration:test';
const migrationDsnName = 'migration_database_url';
const migrationHead = JSON.parse(readFileSync(path.join(root, 'packages/database/drizzle/meta/_journal.json'), 'utf8'))
  .entries.length;

function report(line) {
  process.stdout.write(`${line}\n`);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: options.timeout ?? 30_000,
    input: options.input,
    env: options.env ? { ...process.env, ...options.env } : process.env,
  });
  if (result.error) throw result.error;
  return result;
}

function docker(args, options = {}) {
  const result = run('docker', args, options);
  if (result.status !== 0) {
    throw new Error(`docker ${args[0]} failed:\n${result.stdout}\n${result.stderr}`);
  }
  return result.stdout.trim();
}

function dockerOk(args) {
  return run('docker', args).status === 0;
}

function compose(secretDir, args, options = {}) {
  return docker(['compose', '--project-name', project, '--file', baseCompose, '--file', testCompose, ...args], {
    ...options,
    env: { ...options.env, ORVYND_PHASE10_SECRET_DIR: secretDir },
  });
}

function psql(role, password, sql, database = 'orvynd') {
  return run('docker', [
    'exec',
    '-e',
    `PGPASSWORD=${password}`,
    postgres,
    'psql',
    '-X',
    '-A',
    '-t',
    '-F',
    '|',
    '-v',
    'ON_ERROR_STOP=1',
    '-h',
    '172.24.0.10',
    '-U',
    role,
    '-d',
    database,
    '-c',
    sql,
  ]);
}

function psqlOk(role, password, sql, label, database = 'orvynd') {
  const result = psql(role, password, sql, database);
  assert.equal(result.status, 0, `${label}: ${result.stderr}\n${result.stdout}`);
  return result.stdout.trim();
}

function psqlDenied(role, password, sql, label, expected = /permission denied|append-only/i) {
  const result = psql(role, password, sql);
  assert.notEqual(result.status, 0, `${label} unexpectedly succeeded`);
  assert.match(`${result.stderr}\n${result.stdout}`, expected, `${label} failed for an unexpected reason`);
}

function redisCli(role, password, args) {
  return run('docker', [
    'exec',
    '-e',
    `REDISCLI_AUTH=${password}`,
    redis,
    'redis-cli',
    '--no-auth-warning',
    '--user',
    role,
    '-h',
    '172.24.0.20',
    ...args,
  ]);
}

function waitForHealth() {
  for (let attempt = 0; attempt < 90; attempt += 1) {
    const ready = containers.every((container) => {
      const result = run('docker', [
        'inspect',
        '--format',
        '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}',
        container,
      ]);
      return result.status === 0 && result.stdout.trim() === 'running|healthy';
    });
    if (ready) return;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
  }
  throw new Error('phase 10 data services did not become healthy within 180 seconds');
}

const dockerInfo = run('docker', ['info', '--format', '{{.ServerVersion}}']);
const dockerAvailable = dockerInfo.status === 0;
const requireDocker = process.env.CI === 'true' || process.env.ORVYND_REQUIRE_PHASE10_DOCKER === '1';
if (!dockerAvailable && requireDocker) {
  process.stderr.write('Docker daemon is required for the Phase 10 integration test\n');
  process.exitCode = 1;
}
const skip =
  !dockerAvailable && !requireDocker
    ? 'Docker daemon unavailable; run with ORVYND_REQUIRE_PHASE10_DOCKER=1 to require it'
    : false;

test('fresh/upgrade migrations, least-privilege roles and runtime Redis ACLs hold', { skip, timeout: 900_000 }, (t) => {
  for (const container of containers) {
    if (dockerOk(['container', 'inspect', container])) {
      throw new Error(`refusing to run alongside existing container ${container}`);
    }
  }
  for (const volume of volumes) {
    if (dockerOk(['volume', 'inspect', volume])) {
      throw new Error(`refusing to run alongside existing volume ${volume}`);
    }
  }
  if (dockerOk(['network', 'inspect', network])) {
    throw new Error(`refusing to run alongside existing network ${network}`);
  }
  const networkNames = docker(['network', 'ls', '--format', '{{.Name}}']).split(/\r?\n/).filter(Boolean);
  for (const name of networkNames) {
    const ipam = docker(['network', 'inspect', '--format', '{{json .IPAM.Config}}', name]);
    if (ipam.includes('"Subnet":"172.24.0.0/24"')) {
      throw new Error(`refusing to overlap data subnet already used by ${name}`);
    }
  }

  const secretDir = mkdtempSync(path.join(tmpdir(), 'orvynd-phase10-it-'));
  chmodSync(secretDir, 0o755);
  const bootstrapPostgresPassword = randomBytes(48).toString('hex');
  const bootstrapRedisPassword = randomBytes(48).toString('hex');
  const rolePasswords = {
    migration: randomBytes(32).toString('hex'),
    apiPublic: randomBytes(32).toString('hex'),
    apiAdmin: randomBytes(32).toString('hex'),
    worker: randomBytes(32).toString('hex'),
  };
  const redisPasswords = {
    bootstrap: bootstrapRedisPassword,
    apiPublic: randomBytes(32).toString('hex'),
    apiAdmin: randomBytes(32).toString('hex'),
    worker: randomBytes(32).toString('hex'),
  };
  const verifiers = {
    bootstrap: sha256Verifier(redisPasswords.bootstrap),
    apiPublic: sha256Verifier(redisPasswords.apiPublic),
    apiAdmin: sha256Verifier(redisPasswords.apiAdmin),
    worker: sha256Verifier(redisPasswords.worker),
  };
  const allPasswords = [bootstrapPostgresPassword, ...Object.values(rolePasswords), ...Object.values(redisPasswords)];

  function writeSecret(name, value, mode = 0o444) {
    const file = path.join(secretDir, name);
    writeFileSync(file, value, { encoding: 'utf8', mode });
    chmodSync(file, mode);
    return file;
  }

  writeSecret('postgres_password', `${bootstrapPostgresPassword}\n`);
  writeSecret('redis_password', `${bootstrapRedisPassword}\n`);
  const acl = renderRedisAcl(verifiers);
  const aclFile = writeSecret('redis.acl', acl);
  for (const password of allPasswords) {
    assert.ok(!acl.includes(password), 'Redis ACL must contain verifiers, not passwords');
  }
  const bootstrapDsn = writeSecret(
    'bootstrap-database-url',
    `postgresql://orvynd_bootstrap:${bootstrapPostgresPassword}@172.24.0.10:5432/orvynd\n`,
  );
  const migrationDsn = writeSecret(
    migrationDsnName,
    `postgresql://orvynd_migration:${rolePasswords.migration}@172.24.0.10:5432/orvynd\n`,
  );
  const roleSecretFiles = {
    migration_password: writeSecret('migration-password', `${rolePasswords.migration}\n`),
    api_public_password: writeSecret('api-public-password', `${rolePasswords.apiPublic}\n`),
    api_admin_password: writeSecret('api-admin-password', `${rolePasswords.apiAdmin}\n`),
    worker_password: writeSecret('worker-password', `${rolePasswords.worker}\n`),
  };

  let resourcesCreated = false;
  t.after(() => {
    if (resourcesCreated) {
      run('docker', ['rm', '--force', ...containers]);
      for (const volume of volumes) {
        run('docker', ['volume', 'rm', volume]);
      }
      run('docker', ['network', 'rm', network]);
    }
    rmSync(secretDir, { recursive: true, force: true });
  });

  let jobSequence = 0;
  function runDatabaseJob(command, secretFiles, extraEnv = {}) {
    const name = `orvynd-phase10-job-${process.pid}-${jobSequence}`;
    jobSequence += 1;
    const args = [
      'run',
      '--rm',
      '--name',
      name,
      '--network',
      network,
      '--user',
      '1000:1000',
      '--read-only',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges:true',
      '--init',
      '--tmpfs',
      '/tmp:rw,noexec,nosuid,size=16m',
    ];
    for (const [target, source] of Object.entries(secretFiles)) {
      args.push('--mount', `type=bind,source=${source},target=/run/secrets/${target},readonly`);
    }
    for (const [name, value] of Object.entries(extraEnv)) {
      args.push('--env', `${name}=${value}`);
    }
    args.push(migrationImage, command);
    const result = run('docker', args, { timeout: 240_000 });
    if (result.status !== 0) {
      throw new Error(`database ${command} job failed:\n${result.stdout}\n${result.stderr}`);
    }
    return result.stdout.trim();
  }

  function provisionRoles() {
    const secretFiles = {
      bootstrap_database_url: bootstrapDsn,
      ...roleSecretFiles,
    };
    const env = {
      ORVYND_BOOTSTRAP_DATABASE_URL_FILE: '/run/secrets/bootstrap_database_url',
      ORVYND_MIGRATION_ROLE_PASSWORD_FILE: '/run/secrets/migration_password',
      ORVYND_PUBLIC_ROLE_PASSWORD_FILE: '/run/secrets/api_public_password',
      ORVYND_ADMIN_ROLE_PASSWORD_FILE: '/run/secrets/api_admin_password',
      ORVYND_WORKER_ROLE_PASSWORD_FILE: '/run/secrets/worker_password',
    };
    runDatabaseJob('provision-roles', secretFiles, env);
  }

  function migrate(extraEnv = {}) {
    runDatabaseJob(
      'migrate',
      { [migrationDsnName]: migrationDsn },
      { ORVYND_MIGRATION_DATABASE_URL_FILE: `/run/secrets/${migrationDsnName}`, ...extraEnv },
    );
  }

  resourcesCreated = true;
  compose(secretDir, ['config', '--quiet'], { timeout: 60_000 });
  report(`phase10-integration: docker=${dockerInfo.stdout.trim()} skip=no`);
  compose(secretDir, ['up', '--detach', '--pull', 'always'], { timeout: 240_000 });
  waitForHealth();
  docker(['build', '--pull', '--file', path.join(root, 'infra/database/Dockerfile'), '--tag', migrationImage, root], {
    timeout: 900_000,
  });

  // provisionRuntimeRoles is exercised through the production database CLI.
  provisionRoles();
  provisionRoles();
  const roleRows = psqlOk(
    'orvynd_bootstrap',
    bootstrapPostgresPassword,
    `SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole,
              rolreplication, rolbypassrls, rolconnlimit
       FROM pg_roles
       WHERE rolname IN ('orvynd_migration', 'api_public', 'api_admin', 'worker', 'orvynd_backup')
       ORDER BY rolname`,
    'role attributes',
  );
  assert.deepEqual(roleRows.split('\n'), [
    'api_admin|t|f|f|f|f|f|10',
    'api_public|t|f|f|f|f|f|10',
    'orvynd_backup|f|f|f|f|f|f|-1',
    'orvynd_migration|t|f|f|f|f|f|10',
    'worker|t|f|f|f|f|f|10',
  ]);
  for (const [role, password, statementTimeout, lockTimeout] of [
    ['orvynd_migration', rolePasswords.migration, '15min', '10s'],
    ['api_public', rolePasswords.apiPublic, '20s', '5s'],
    ['api_admin', rolePasswords.apiAdmin, '20s', '5s'],
    ['worker', rolePasswords.worker, '20s', '5s'],
  ]) {
    assert.equal(psqlOk(role, password, 'SHOW statement_timeout', `${role} statement timeout`), statementTimeout);
    assert.equal(psqlOk(role, password, 'SHOW lock_timeout', `${role} lock timeout`), lockTimeout);
    assert.equal(psqlOk(role, password, 'SHOW idle_in_transaction_session_timeout', `${role} idle timeout`), '30s');
  }
  report('roles: migration, three runtime and NOLOGIN backup roles provisioned idempotently');

  // runMigrations is exercised through its production CLI. First create the
  // baseline, then upgrade it to head without losing the migration journal.
  migrate({ ORVYND_MIGRATION_COUNT: '1' });
  assert.equal(
    psqlOk(
      'orvynd_bootstrap',
      bootstrapPostgresPassword,
      "SELECT to_regclass('public.schema_metadata') IS NOT NULL, to_regclass('public.audit_logs') IS NULL",
      'baseline migration',
    ),
    't|t',
  );
  migrate();
  assert.equal(
    psqlOk(
      'orvynd_migration',
      rolePasswords.migration,
      'SELECT count(*) FROM drizzle.__drizzle_migrations',
      'upgrade migration journal',
    ),
    String(migrationHead),
  );
  assert.equal(
    psqlOk(
      'orvynd_bootstrap',
      bootstrapPostgresPassword,
      "SELECT to_regclass('public.schema_metadata') IS NOT NULL, to_regclass('public.audit_logs') IS NOT NULL, to_regclass('public.admin_users') IS NOT NULL, to_regclass('public.admin_sessions') IS NOT NULL",
      'upgraded schema',
    ),
    't|t|t|t',
  );
  migrate();
  assert.equal(
    psqlOk(
      'orvynd_migration',
      rolePasswords.migration,
      'SELECT count(*) FROM drizzle.__drizzle_migrations',
      'idempotent migration journal',
    ),
    String(migrationHead),
  );
  report('upgrade: baseline -> head applied once and rerunnable without duplicate journal rows');

  // Recreate only the disposable database to prove a fresh install reaches
  // the same head without relying on the upgrade path.
  psqlOk(
    'orvynd_bootstrap',
    bootstrapPostgresPassword,
    'DROP DATABASE orvynd WITH (FORCE)',
    'fresh database reset',
    'postgres',
  );
  psqlOk(
    'orvynd_bootstrap',
    bootstrapPostgresPassword,
    'CREATE DATABASE orvynd OWNER orvynd_bootstrap',
    'fresh database create',
    'postgres',
  );
  provisionRoles();
  migrate();
  assert.equal(
    psqlOk(
      'orvynd_migration',
      rolePasswords.migration,
      'SELECT count(*) FROM drizzle.__drizzle_migrations',
      'fresh migration journal',
    ),
    String(migrationHead),
  );
  report('fresh: empty database reached head with the same migration set');

  psqlOk(
    'orvynd_migration',
    rolePasswords.migration,
    "INSERT INTO schema_metadata (key, value) VALUES ('phase10', 'fresh') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    'schema metadata seed',
  );
  for (const [role, password] of [
    ['api_public', rolePasswords.apiPublic],
    ['api_admin', rolePasswords.apiAdmin],
    ['worker', rolePasswords.worker],
  ]) {
    assert.equal(
      psqlOk(role, password, "SELECT value FROM schema_metadata WHERE key = 'phase10'", `${role} read`),
      'fresh',
    );
    psqlDenied(
      role,
      password,
      "INSERT INTO schema_metadata (key, value) VALUES ('forbidden', 'x')",
      `${role} must not write schema metadata`,
    );
  }
  report('database: runtime roles have read-only schema metadata and no DDL path');

  for (const [role, password] of [
    ['api_admin', rolePasswords.apiAdmin],
    ['worker', rolePasswords.worker],
  ]) {
    psqlOk(
      role,
      password,
      `INSERT INTO audit_logs (actor_type, action, outcome, correlation_id)
         VALUES ('system', 'phase10.audit_probe', 'success', 'phase10-${role}')`,
      `${role} audit insert`,
    );
    assert.equal(
      psqlOk(
        role,
        password,
        `SELECT count(*) FROM audit_logs WHERE correlation_id = 'phase10-${role}'`,
        `${role} audit read`,
      ),
      '1',
    );
    psqlDenied(role, password, "UPDATE audit_logs SET outcome = 'tampered'", `${role} audit update`);
    psqlDenied(role, password, 'DELETE FROM audit_logs', `${role} audit delete`);
    psqlDenied(role, password, 'TRUNCATE audit_logs', `${role} audit truncate`);
  }
  psqlDenied('api_public', rolePasswords.apiPublic, 'SELECT count(*) FROM audit_logs', 'api_public audit read');
  psqlDenied(
    'api_public',
    rolePasswords.apiPublic,
    "INSERT INTO audit_logs (actor_type, action, outcome) VALUES ('system', 'forbidden', 'failure')",
    'api_public audit insert',
  );
  psqlDenied(
    'api_public',
    rolePasswords.apiPublic,
    'CREATE TABLE public.forbidden_runtime_table (id integer)',
    'api_public DDL',
  );

  // Prove the trigger is a second line of defense even if a future grant is
  // accidentally added, then restore the intended runtime privilege state.
  psqlOk(
    'orvynd_bootstrap',
    bootstrapPostgresPassword,
    'GRANT UPDATE, DELETE, TRUNCATE ON audit_logs TO api_admin',
    'temporary audit mutation grant',
  );
  try {
    for (const [sql, label] of [
      ["UPDATE audit_logs SET outcome = 'tampered'", 'trigger update'],
      ['DELETE FROM audit_logs', 'trigger delete'],
      ['TRUNCATE audit_logs', 'trigger truncate'],
    ]) {
      psqlDenied('api_admin', rolePasswords.apiAdmin, sql, label, /audit_logs is append-only/);
    }
  } finally {
    psqlOk(
      'orvynd_bootstrap',
      bootstrapPostgresPassword,
      'REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM api_admin',
      'temporary audit mutation revoke',
    );
  }
  report('audit: admin/worker append-read only; UPDATE/DELETE/TRUNCATE denied by grants and triggers');

  for (const [role, password, table] of [
    ['api_public', rolePasswords.apiPublic, 'admin_users'],
    ['api_public', rolePasswords.apiPublic, 'admin_webauthn_credentials'],
    ['worker', rolePasswords.worker, 'admin_users'],
    ['worker', rolePasswords.worker, 'admin_sessions'],
  ]) {
    psqlDenied(role, password, `SELECT count(*) FROM ${table}`, `${role} ${table} read`);
  }
  assert.equal(
    psqlOk('api_admin', rolePasswords.apiAdmin, 'SELECT count(*) FROM admin_users', 'admin identity read'),
    '0',
  );
  psqlDenied(
    'api_admin',
    rolePasswords.apiAdmin,
    'CREATE TABLE public.forbidden_admin_ddl (id integer)',
    'api_admin DDL',
  );
  report('identity: only api_admin can read admin identity tables; public/worker denied');

  for (const [role, password] of [
    ['api_public', redisPasswords.apiPublic],
    ['api_admin', redisPasswords.apiAdmin],
    ['worker', redisPasswords.worker],
  ]) {
    const ping = redisCli(role, password, ['PING']);
    assert.equal(ping.status, 0, `${role} Redis authentication failed`);
    assert.equal(ping.stdout.trim(), 'PONG');
    const forbidden = redisCli(role, password, ['CONFIG', 'GET', 'maxmemory']);
    assert.match(
      `${forbidden.stderr}\n${forbidden.stdout}`,
      /NOPERM/i,
      `${role} must not run dangerous Redis commands`,
    );
  }

  const redisAllowed = {
    api_public: [
      'orvynd:public:phase10',
      'orvynd:download:phase10',
      'orvynd:public:modules:state:v1',
      'orvynd:public:modules:state:v2',
    ],
    api_admin: [
      'orvynd:queue:phase10',
      'orvynd:jobs:phase10',
      'orvynd:cache:phase10',
      'orvynd:public:modules:state:v1',
      'orvynd:public:modules:state:v2',
    ],
    worker: [
      'orvynd:queue:phase10',
      'orvynd:jobs:phase10',
      'orvynd:cache:phase10',
      'orvynd:download:phase10',
      'orvynd:public:modules:state:v1',
    ],
  };
  const redisRoles = {
    api_public: redisPasswords.apiPublic,
    api_admin: redisPasswords.apiAdmin,
    worker: redisPasswords.worker,
  };
  const allProbeKeys = [
    'orvynd:public:phase10',
    'orvynd:download:phase10',
    'orvynd:queue:phase10',
    'orvynd:jobs:phase10',
    'orvynd:cache:phase10',
    'orvynd:public:modules:state:v1',
    'orvynd:public:modules:state:v2',
  ];
  for (const [role, password] of Object.entries(redisRoles)) {
    for (const key of allProbeKeys) {
      const result = redisCli(role, password, ['SET', key, role]);
      if (redisAllowed[role].includes(key)) {
        assert.equal(result.status, 0, `${role} must write ${key}: ${result.stderr}`);
        assert.equal(redisCli(role, password, ['GET', key]).stdout.trim(), role);
      } else {
        assert.match(`${result.stderr}\n${result.stdout}`, /NOPERM/i, `${role} must not write ${key}`);
      }
    }
  }
  const publicProbe = redisCli('api_public', redisPasswords.apiPublic, [
    'SET',
    'orvynd:public:phase10',
    'public-value',
  ]);
  assert.equal(publicProbe.status, 0);
  const adminCrossRead = redisCli('api_admin', redisPasswords.apiAdmin, ['GET', 'orvynd:public:phase10']);
  assert.match(`${adminCrossRead.stderr}\n${adminCrossRead.stdout}`, /NOPERM/i, 'api_admin must not read a public key');

  const wrongRedis = run('docker', [
    'exec',
    '-e',
    'REDISCLI_AUTH=phase10-invalid',
    redis,
    'redis-cli',
    '--no-auth-warning',
    '--user',
    'api_public',
    '-h',
    '172.24.0.20',
    'PING',
  ]);
  assert.ok(!(wrongRedis.stdout + wrongRedis.stderr).includes('PONG'));
  const anonymousRedis = run('docker', ['exec', redis, 'redis-cli', '--no-auth-warning', '-h', '172.24.0.20', 'PING']);
  assert.ok(!(anonymousRedis.stdout + anonymousRedis.stderr).includes('PONG'));
  redisCli('orvynd_bootstrap', bootstrapRedisPassword, ['DEL', ...allProbeKeys]);
  report('redis: per-runtime key/command ACLs enforced; cross-runtime and anonymous access denied');

  for (const container of containers) {
    const inspectText = docker(['inspect', container]);
    const logs = run('docker', ['logs', '--tail', '300', container]);
    const logText = logs.stdout + logs.stderr;
    for (const secret of allPasswords) {
      assert.ok(!inspectText.includes(secret), `${container} inspect exposes a test secret`);
      assert.ok(!logText.includes(secret), `${container} logs expose a test secret`);
    }
  }
  assert.ok(readFileSync(aclFile, 'utf8').includes('user default off'));
  report('secrets: no DSN, role password or Redis password in inspect output or logs');
  report('phase10-integration: PASS');
});

for (const file of [baseCompose, testCompose]) {
  assert.ok(readFileSync(file, 'utf8').length > 0);
}

report(
  `phase10-integration: docker=${dockerAvailable ? dockerInfo.stdout.trim() : 'unavailable'} skip=${skip ? 'yes' : 'no'}`,
);
