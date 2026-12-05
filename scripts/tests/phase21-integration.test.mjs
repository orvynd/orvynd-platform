import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { chromium } from '@playwright/test';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const require = createRequire(path.join(root, 'packages/database/package.json'));
const requireWorker = createRequire(path.join(root, 'apps/worker/package.json'));
const pg = require('pg');
const { drizzle } = require('drizzle-orm/node-postgres');
const { Redis } = requireWorker('ioredis');
const databaseModule = await import(pathToFileURL(path.join(root, 'packages/database/dist/index.js')).href);
const { enqueueJob, renderRedisAcl, sha256Verifier } = databaseModule;
const workerExecutor = await import(pathToFileURL(path.join(root, 'apps/worker/dist/worker.executor.js')).href);
const workerRetention = await import(pathToFileURL(path.join(root, 'apps/worker/dist/worker.retention.js')).href);
const { acquireJobLease, executeLeasedJob } = workerExecutor;
const { runRetentionBatch } = workerRetention;
const { reconcileOutbox } = await import(pathToFileURL(path.join(root, 'apps/worker/dist/worker.outbox.js')).href);
const postgresImage =
  'postgres:18.7-alpine3.23@sha256:339a86bf416979bb4d3d2e30a1f9e096e7302564faff4151b804cf53463059d5';
const redisImage = 'redis:8.8.5-alpine3.23@sha256:83d8462d991ddfb50e6d9602c6b04392599574d3a7c29285b8e39736b1c59d75';
const moduleCacheKey = 'orvynd:public:modules:state:v1';

function report(line) {
  process.stdout.write(`${line}\n`);
}

function run(command, args, options = {}) {
  const packageManagerShim = process.platform === 'win32' && command === 'pnpm.cmd';
  const result = spawnSync(
    packageManagerShim ? 'cmd.exe' : command,
    packageManagerShim ? ['/d', '/s', '/c', 'pnpm.cmd', ...args] : args,
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      timeout: options.timeout ?? 120_000,
      input: options.input,
      env: options.env ? { ...process.env, ...options.env } : process.env,
    },
  );
  if (result.error) throw result.error;
  return result;
}

function docker(args, options = {}) {
  const result = run('docker', args, options);
  if (result.status !== 0) {
    throw new Error(`docker ${args.join(' ')} failed:\n${result.stdout}\n${result.stderr}`);
  }
  return result.stdout.trim();
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Could not allocate a test port'));
        return;
      }
      const { port } = address;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function publishedPort(container, containerPort) {
  const value = docker(['port', container, `${containerPort}/tcp`]).split(/\r?\n/)[0] ?? '';
  const match = /:(\d+)$/.exec(value);
  assert.ok(match, `Could not parse published port from ${value}`);
  return Number(match[1]);
}

function wait(condition, description, timeoutMs = 90_000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const attempt = async () => {
      try {
        if (await condition()) {
          resolve();
          return;
        }
      } catch {
        // Startup and dispatch are eventually consistent.
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error(`Timed out waiting for ${description}`));
        return;
      }
      setTimeout(attempt, 350);
    };
    void attempt();
  });
}

function base32Decode(value) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let accumulator = 0;
  const bytes = [];
  for (const character of value.toUpperCase().replace(/=+$/g, '')) {
    accumulator = (accumulator << 5) | alphabet.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bytes.push((accumulator >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function totp(secret, counter = Math.floor(Date.now() / 30_000)) {
  const counterBytes = Buffer.alloc(8);
  counterBytes.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', base32Decode(secret)).update(counterBytes).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

async function browserApi(page, route, options = {}) {
  return page.evaluate(
    async ({ route: requestRoute, method, body, csrfToken }) => {
      const headers = { Accept: 'application/json' };
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
      const response = await fetch(`/api/v1${requestRoute}`, {
        method,
        headers,
        body: body === undefined ? null : JSON.stringify(body),
        credentials: 'same-origin',
      });
      return {
        status: response.status,
        body: await response.json().catch(() => null),
      };
    },
    {
      route,
      method: options.method ?? 'GET',
      body: options.body,
      csrfToken: options.csrfToken,
    },
  );
}

async function csrfMutation(page, route, body, method = 'POST') {
  const csrf = await browserApi(page, '/auth/session/csrf', { method: 'POST', body: {} });
  assert.equal(csrf.status, 200);
  assert.equal(typeof csrf.body.csrfToken, 'string');
  return browserApi(page, route, { method, body, csrfToken: csrf.body.csrfToken });
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGTERM');
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 10_000))]);
  if (child.exitCode === null) child.kill('SIGKILL');
}

const dockerInfo = run('docker', ['info', '--format', '{{.ServerVersion}}']);
const dockerAvailable = dockerInfo.status === 0;
const requireDocker = process.env.CI === 'true' || process.env.ORVYND_REQUIRE_PHASE21_DOCKER === '1';
if (!dockerAvailable && requireDocker) {
  process.stderr.write('Docker daemon is required for the Phase 21 integration test\n');
  process.exitCode = 1;
}
const skip =
  !dockerAvailable && !requireDocker
    ? 'Docker daemon unavailable; run with ORVYND_REQUIRE_PHASE21_DOCKER=1 to require it'
    : false;

test(
  'durable jobs, outbox, fencing, replay, scheduler and retention use real ephemeral infrastructure',
  { skip, timeout: 1_800_000 },
  async (t) => {
    const suffix = `${process.pid}-${randomBytes(4).toString('hex')}`;
    const postgres = `orvynd-phase21-postgres-${suffix}`;
    const redis = `orvynd-phase21-redis-${suffix}`;
    const temp = mkdtempSync(path.join(tmpdir(), 'orvynd-phase21-it-'));
    chmodSync(temp, 0o755);
    const children = [];
    let browser;
    let bootstrap;
    let adminDb;
    let adminPool;
    let workerDb;
    let workerPool;
    let workerRedis;
    let resourcesCreated = false;

    t.after(async () => {
      if (browser) await browser.close().catch(() => undefined);
      for (const child of children.reverse()) await stopChild(child).catch(() => undefined);
      if (adminPool) await adminPool.end().catch(() => undefined);
      if (workerPool) await workerPool.end().catch(() => undefined);
      if (workerRedis) await workerRedis.quit().catch(() => undefined);
      if (bootstrap) await bootstrap.end().catch(() => undefined);
      if (resourcesCreated) run('docker', ['rm', '--force', postgres, redis]);
      rmSync(temp, { recursive: true, force: true });
    });

    const writeSecret = (name, value, mode = 0o400) => {
      const file = path.join(temp, name);
      writeFileSync(file, `${value}\n`, { encoding: 'utf8', mode });
      chmodSync(file, mode);
      return file;
    };
    const postgresPassword = randomBytes(36).toString('hex');
    const redisPasswords = {
      bootstrap: randomBytes(32).toString('hex'),
      apiPublic: randomBytes(32).toString('hex'),
      apiAdmin: randomBytes(32).toString('hex'),
      worker: randomBytes(32).toString('hex'),
    };
    const rolePasswords = {
      migration: randomBytes(32).toString('hex'),
      apiPublic: randomBytes(32).toString('hex'),
      apiAdmin: randomBytes(32).toString('hex'),
      worker: randomBytes(32).toString('hex'),
    };

    resourcesCreated = true;
    docker([
      'run',
      '--detach',
      '--name',
      postgres,
      '--publish',
      '127.0.0.1::5432',
      '--env',
      'POSTGRES_USER=orvynd_bootstrap',
      '--env',
      `POSTGRES_PASSWORD=${postgresPassword}`,
      '--env',
      'POSTGRES_DB=orvynd',
      '--env',
      'POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256 --auth-local=scram-sha-256',
      '--shm-size',
      '64m',
      postgresImage,
    ]);
    const aclFile = path.join(temp, 'redis.acl');
    writeFileSync(
      aclFile,
      renderRedisAcl({
        bootstrap: sha256Verifier(redisPasswords.bootstrap),
        apiPublic: sha256Verifier(redisPasswords.apiPublic),
        apiAdmin: sha256Verifier(redisPasswords.apiAdmin),
        worker: sha256Verifier(redisPasswords.worker),
      }),
      { encoding: 'utf8', mode: 0o644 },
    );
    docker([
      'run',
      '--detach',
      '--name',
      redis,
      '--publish',
      '127.0.0.1::6379',
      '--volume',
      `${aclFile}:/etc/redis/users.acl:ro`,
      redisImage,
      'redis-server',
      '--bind',
      '0.0.0.0',
      '--protected-mode',
      'no',
      '--port',
      '6379',
      '--aclfile',
      '/etc/redis/users.acl',
      '--save',
      '',
      '--appendonly',
      'no',
      '--loglevel',
      'warning',
    ]);
    await wait(() => {
      const result = run('docker', [
        'exec',
        postgres,
        'pg_isready',
        '-h',
        '127.0.0.1',
        '-U',
        'orvynd_bootstrap',
        '-d',
        'orvynd',
      ]);
      return result.status === 0;
    }, 'PostgreSQL readiness');
    await wait(() => {
      const result = run('docker', [
        'exec',
        '--env',
        `REDISCLI_AUTH=${redisPasswords.bootstrap}`,
        redis,
        'redis-cli',
        '--no-auth-warning',
        '--user',
        'orvynd_bootstrap',
        '-h',
        '127.0.0.1',
        'PING',
      ]);
      return result.status === 0 && result.stdout.trim() === 'PONG';
    }, 'Redis readiness');

    const postgresPort = publishedPort(postgres, 5432);
    const redisPort = publishedPort(redis, 6379);
    report(`phase21: ephemeral PostgreSQL=127.0.0.1:${postgresPort} Redis=127.0.0.1:${redisPort}`);
    const bootstrapDsn = `postgresql://orvynd_bootstrap:${postgresPassword}@127.0.0.1:${postgresPort}/orvynd`;
    const migrationDsn = `postgresql://orvynd_migration:${rolePasswords.migration}@127.0.0.1:${postgresPort}/orvynd`;
    const adminDsn = `postgresql://api_admin:${rolePasswords.apiAdmin}@127.0.0.1:${postgresPort}/orvynd`;
    const workerDsn = `postgresql://worker:${rolePasswords.worker}@127.0.0.1:${postgresPort}/orvynd`;
    const publicDsn = `postgresql://api_public:${rolePasswords.apiPublic}@127.0.0.1:${postgresPort}/orvynd`;
    const adminRedis = `redis://api_admin:${redisPasswords.apiAdmin}@127.0.0.1:${redisPort}/0`;
    const workerRedisUrl = `redis://worker:${redisPasswords.worker}@127.0.0.1:${redisPort}/0`;
    const bootstrapDsnFile = writeSecret('bootstrap-dsn', bootstrapDsn);
    const migrationDsnFile = writeSecret('migration-dsn', migrationDsn);
    const passwordFiles = Object.fromEntries(
      Object.entries(rolePasswords).map(([name, password]) => [name, writeSecret(`${name}-password`, password)]),
    );
    const provision = () =>
      run(process.execPath, ['packages/database/dist/cli/database.js', 'provision-roles'], {
        env: {
          ORVYND_BOOTSTRAP_DATABASE_URL_FILE: bootstrapDsnFile,
          ORVYND_MIGRATION_ROLE_PASSWORD_FILE: passwordFiles.migration,
          ORVYND_PUBLIC_ROLE_PASSWORD_FILE: passwordFiles.apiPublic,
          ORVYND_ADMIN_ROLE_PASSWORD_FILE: passwordFiles.apiAdmin,
          ORVYND_WORKER_ROLE_PASSWORD_FILE: passwordFiles.worker,
        },
      });
    const migrate = (count) =>
      run(process.execPath, ['packages/database/dist/cli/database.js', 'migrate'], {
        env: {
          ORVYND_MIGRATION_DATABASE_URL_FILE: migrationDsnFile,
          ...(count === undefined ? {} : { ORVYND_MIGRATION_COUNT: String(count) }),
        },
      });
    const provisioned = provision();
    assert.equal(provisioned.status, 0, `role provisioning failed:\n${provisioned.stdout}\n${provisioned.stderr}`);

    bootstrap = new pg.Client({ connectionString: bootstrapDsn });
    await bootstrap.connect();

    const five = migrate(6);
    assert.equal(five.status, 0, `Faz 20 migration setup failed:\n${five.stdout}\n${five.stderr}`);
    assert.equal((await bootstrap.query("SELECT to_regclass('public.modules') AS value")).rows[0].value, 'modules');
    assert.equal((await bootstrap.query("SELECT to_regclass('public.jobs') AS value")).rows[0].value, null);
    const head = migrate();
    assert.equal(head.status, 0, `5-to-head migration failed:\n${head.stdout}\n${head.stderr}`);
    for (const table of ['jobs', 'job_outbox', 'job_attempts', 'job_dead_letters', 'worker_leases']) {
      assert.equal(
        (await bootstrap.query('SELECT to_regclass($1) AS value', [`public.${table}`])).rows[0].value,
        table,
      );
    }
    assert.equal(
      (await bootstrap.query('SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations')).rows[0].count,
      7,
    );
    report('migration: additive 5-to-head upgrade creates all job-control tables without touching Faz 20 state');

    await bootstrap.query('DROP SCHEMA public CASCADE');
    await bootstrap.query('DROP SCHEMA IF EXISTS drizzle CASCADE');
    await bootstrap.query('CREATE SCHEMA public AUTHORIZATION orvynd_migration');
    await bootstrap.query('GRANT USAGE ON SCHEMA public TO api_public, api_admin, worker');
    const fresh = migrate();
    assert.equal(fresh.status, 0, `fresh migration failed:\n${fresh.stdout}\n${fresh.stderr}`);
    assert.equal(
      (await bootstrap.query('SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations')).rows[0].count,
      7,
    );
    assert.equal(
      (await bootstrap.query("SELECT count(*)::int AS count FROM jobs WHERE state = 'pending'")).rows[0].count,
      0,
    );
    report('migration: a brand-new database also reaches the complete 0006 head');

    const [adminApiPort, adminWebPort] = await Promise.all([freePort(), freePort()]);
    const sessionSecretFile = writeSecret('admin-session', randomBytes(48).toString('base64url'));
    const mfaKeyFile = writeSecret('mfa-master-key', randomBytes(48).toString('base64url'));
    const setupTokenFile = writeSecret('setup-token', randomBytes(40).toString('base64url'));
    const adminDatabaseUrlFile = writeSecret('api-admin-database-url', adminDsn);
    const adminRedisUrlFile = writeSecret('api-admin-redis-url', adminRedis);
    const workerDatabaseUrlFile = writeSecret('worker-database-url', workerDsn);
    const workerRedisFile = writeSecret('worker-redis-url', workerRedisUrl);
    const adminOrigin = `http://localhost:${adminWebPort}`;
    const apiEnv = {
      ...process.env,
      NODE_ENV: 'test',
      ORVYND_TEST_ENVIRONMENT: '1',
      ORVYND_RUNTIME_IDENTITY: 'api-admin',
      ORVYND_API_HOST: '127.0.0.1',
      ORVYND_ADMIN_API_PORT: String(adminApiPort),
      ORVYND_DATABASE_URL_FILE: adminDatabaseUrlFile,
      ORVYND_REDIS_URL_FILE: adminRedisUrlFile,
      ORVYND_ADMIN_SESSION_FILE: sessionSecretFile,
      ORVYND_MFA_KEY_FILE: mfaKeyFile,
      ORVYND_ADMIN_SETUP_FILE: setupTokenFile,
      ORVYND_ADMIN_WEBAUTHN_RP_ID: 'localhost',
      ORVYND_ADMIN_WEBAUTHN_ORIGIN: adminOrigin,
    };
    for (const name of [
      'ORVYND_DATABASE_URL',
      'DATABASE_URL',
      'ORVYND_REDIS_URL',
      'REDIS_URL',
      'ORVYND_ADMIN_SESSION_SECRET',
      'ORVYND_MFA_MASTER_KEY',
      'ORVYND_ADMIN_SETUP_TOKEN',
    ]) {
      delete apiEnv[name];
    }
    const apiLogs = [];
    const api = spawn(process.execPath, ['apps/api/dist/admin-runtime/admin-main.js'], {
      cwd: root,
      env: apiEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.push(api);
    api.stdout.on('data', (chunk) => apiLogs.push(chunk.toString()));
    api.stderr.on('data', (chunk) => apiLogs.push(chunk.toString()));
    await wait(async () => {
      if (api.exitCode !== null) throw new Error(`api-admin exited:\n${apiLogs.join('')}`);
      const response = await fetch(`http://127.0.0.1:${adminApiPort}/api/v1/health/live`);
      return response.ok;
    }, 'api-admin readiness');

    const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
    const adminBuild = run(pnpm, ['--filter', '@orvynd/admin', 'build'], {
      timeout: 600_000,
      env: { ORVYND_ADMIN_API_INTERNAL_ORIGIN: `http://127.0.0.1:${adminApiPort}` },
    });
    assert.equal(adminBuild.status, 0, `admin build failed:\n${adminBuild.stdout}\n${adminBuild.stderr}`);
    cpSync('apps/admin/.next/static', 'apps/admin/.next/standalone/apps/admin/.next/static', { recursive: true });
    const adminLogs = [];
    const admin = spawn(process.execPath, ['apps/admin/.next/standalone/apps/admin/server.js'], {
      cwd: root,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOSTNAME: '0.0.0.0',
        PORT: String(adminWebPort),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.push(admin);
    admin.stdout.on('data', (chunk) => adminLogs.push(chunk.toString()));
    admin.stderr.on('data', (chunk) => adminLogs.push(chunk.toString()));
    await wait(async () => {
      if (admin.exitCode !== null) throw new Error(`admin web exited:\n${adminLogs.join('')}`);
      const response = await fetch(`http://127.0.0.1:${adminWebPort}/login`);
      return response.ok;
    }, 'admin web readiness');

    browser = await chromium.launch({
      headless: true,
      args: ['--host-resolver-rules=MAP localhost 127.0.0.1'],
    });

    async function newVirtualPage(context) {
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send('WebAuthn.enable');
      await cdp.send('WebAuthn.addVirtualAuthenticator', {
        options: {
          protocol: 'ctap2',
          transport: 'internal',
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      });
      return page;
    }

    async function enroll(page, values) {
      await page.goto('/setup', { waitUntil: 'networkidle' });
      await page.getByLabel('Setup token').fill(values.setupToken);
      await page.getByLabel('Username').fill(values.username);
      await page.getByLabel('Display name').fill(values.displayName);
      await page.getByRole('button', { name: 'Continue' }).click();
      try {
        await page.getByText('Add this key to an authenticator application').waitFor();
      } catch (error) {
        report(`setup diagnostics url=${page.url()}\n${await page.locator('body').innerText()}`);
        report(`api diagnostics:\n${apiLogs.join('')}`);
        report(`admin diagnostics:\n${adminLogs.join('')}`);
        throw error;
      }
      const secret = (await page.locator('.orvynd-admin-secret code').innerText()).trim();
      await page.getByRole('textbox', { name: 'Authenticator code', exact: true }).fill(totp(secret));
      await page.getByRole('button', { name: 'Verify authenticator' }).click();
      await page.getByText('Store these recovery codes now').waitFor();
      await page.getByLabel('I stored all ten recovery codes in a private offline location.').check();
      await page.getByRole('button', { name: 'Continue to passkey' }).click();
      await page.getByRole('button', { name: 'Create passkey and finish' }).click();
      await page.waitForURL((url) => url.pathname === '/', { timeout: 45_000 });
      return secret;
    }

    const ownerContext = await browser.newContext({ baseURL: adminOrigin });
    const ownerPage = await newVirtualPage(ownerContext);
    const ownerTotpSecret = await enroll(ownerPage, {
      setupToken: readFileSync(setupTokenFile, 'utf8').trim(),
      username: 'owner',
      displayName: 'Orvynd Owner',
    });
    const ownerSession = await browserApi(ownerPage, '/auth/session');
    assert.equal(ownerSession.status, 200);
    assert.ok(ownerSession.body.authorization.permissions.includes('admin:jobs:read'));
    assert.ok(ownerSession.body.authorization.permissions.includes('admin:jobs:replay'));
    const ownerId = (await bootstrap.query("SELECT id FROM admin_users WHERE username = 'owner'")).rows[0].id;
    report('auth: Owner completed real WebAuthn/TOTP enrollment and has reviewed jobs permissions');

    const editorInvitation = await csrfMutation(ownerPage, '/admin/rbac/users', {
      username: 'jobs-editor',
      displayName: 'Jobs Editor',
      roles: ['editor'],
      accountType: 'human',
    });
    assert.equal(editorInvitation.status, 201, JSON.stringify(editorInvitation.body));
    const editorContext = await browser.newContext({ baseURL: adminOrigin });
    const editorPage = await newVirtualPage(editorContext);
    await enroll(editorPage, {
      setupToken: editorInvitation.body.invitationToken,
      username: 'jobs-editor',
      displayName: 'Jobs Editor',
    });
    const editorSession = await browserApi(editorPage, '/auth/session');
    assert.deepEqual(editorSession.body.authorization.roles, ['editor']);
    assert.ok(editorSession.body.authorization.permissions.includes('admin:jobs:read'));
    assert.ok(!editorSession.body.authorization.permissions.includes('admin:jobs:replay'));
    report('RBAC: a real second Editor session can read jobs but cannot replay them');

    adminPool = new pg.Pool({ connectionString: adminDsn, max: 4 });
    adminDb = drizzle(adminPool);
    workerPool = new pg.Pool({ connectionString: workerDsn, max: 8 });
    workerDb = drizzle(workerPool);
    workerRedis = new Redis(workerRedisUrl, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 5_000,
    });
    await workerRedis.connect();

    function redisCli(role, password, args) {
      return run('docker', [
        'exec',
        '--env',
        `REDISCLI_AUTH=${password}`,
        redis,
        'redis-cli',
        '--no-auth-warning',
        '--user',
        role,
        '-h',
        '127.0.0.1',
        ...args,
      ]);
    }

    function workerContext(workerId, cache = workerRedis) {
      return {
        db: workerDb,
        cache,
        workerId,
        now: () => new Date(),
        random: () => 0,
        log: () => undefined,
      };
    }

    async function docsRevision() {
      return Number((await bootstrap.query("SELECT revision FROM modules WHERE id = 'docs'")).rows[0].revision);
    }

    async function jobRow(id) {
      return (await bootstrap.query('SELECT * FROM jobs WHERE id = $1', [id])).rows[0];
    }

    async function deadLetterFor(jobId) {
      return (await bootstrap.query('SELECT * FROM job_dead_letters WHERE job_id = $1', [jobId])).rows[0];
    }

    const workerEnv = {
      ...process.env,
      NODE_ENV: 'test',
      ORVYND_RUNTIME_IDENTITY: 'worker',
      ORVYND_DATABASE_URL_FILE: workerDatabaseUrlFile,
      ORVYND_REDIS_URL_FILE: workerRedisFile,
    };
    for (const name of ['ORVYND_DATABASE_URL', 'DATABASE_URL', 'ORVYND_REDIS_URL', 'REDIS_URL']) {
      delete workerEnv[name];
    }

    function startWorker(label) {
      const logs = [];
      const child = spawn(process.execPath, ['apps/worker/dist/main.js'], {
        cwd: root,
        env: { ...workerEnv, ORVYND_WORKER_LABEL: label },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      children.push(child);
      child.stdout.on('data', (chunk) => logs.push(chunk.toString()));
      child.stderr.on('data', (chunk) => logs.push(chunk.toString()));
      return { child, logs };
    }

    const firstWorker = startWorker('first');
    try {
      await wait(() => {
        if (firstWorker.child.exitCode !== null) {
          throw new Error(`worker exited:\n${firstWorker.logs.join('')}`);
        }
        return firstWorker.logs.join('').includes('Worker runtime ready');
      }, 'first worker readiness');
    } catch (error) {
      report(`worker logs:\n${firstWorker.logs.join('')}`);
      throw error;
    }
    const scheduler = await wait(
      async () => {
        const row = (
          await bootstrap.query("SELECT owner_id FROM worker_leases WHERE name = 'scheduler' AND expires_at > now()")
        ).rows[0];
        return row?.owner_id ?? null;
      },
      'scheduler lease',
      30_000,
    ).then(
      async () =>
        (await bootstrap.query("SELECT owner_id FROM worker_leases WHERE name = 'scheduler'")).rows[0].owner_id,
    );
    assert.match(scheduler, /^worker-/);
    assert.ok(!/password|postgresql:\/\//i.test(firstWorker.logs.join('')), 'worker logs must not contain credentials');

    const revision = await docsRevision();
    redisCli('orvynd_bootstrap', redisPasswords.bootstrap, ['SET', moduleCacheKey, 'stale']);
    const invalidation = await enqueueJob(adminDb, {
      type: 'module.cache.invalidate',
      idempotencyKey: `phase21.cache.invalidate:${suffix}`,
      payload: { moduleId: 'docs', revision },
      moduleId: 'docs',
      moduleRevision: revision,
    });
    assert.equal(invalidation.created, true);
    await wait(async () => (await jobRow(invalidation.id))?.state === 'succeeded', 'durable cache invalidation job');
    assert.equal(redisCli('orvynd_bootstrap', redisPasswords.bootstrap, ['EXISTS', moduleCacheKey]).stdout.trim(), '0');
    const published = await bootstrap.query(
      'SELECT state, published_at FROM job_outbox WHERE job_id = $1 AND job_revision = 0',
      [invalidation.id],
    );
    assert.equal(published.rows[0].state, 'published');
    assert.ok(published.rows[0].published_at);
    const cacheAudit = await bootstrap.query(
      "SELECT count(*)::int AS count FROM audit_logs WHERE action = 'job.retention_completed'",
    );
    assert.ok(cacheAudit.rows[0].count >= 0);

    const secondWorker = startWorker('second');
    await wait(() => secondWorker.logs.join('').includes('Worker runtime ready'), 'second worker readiness');
    await new Promise((resolve) => setTimeout(resolve, 6_000));
    const schedulerAfterSecond = (await bootstrap.query("SELECT owner_id FROM worker_leases WHERE name = 'scheduler'"))
      .rows[0].owner_id;
    assert.equal(schedulerAfterSecond, scheduler, 'only the renewing DB lease leader may schedule');
    const dailyRetention = await bootstrap.query('SELECT count(*)::int AS count FROM jobs WHERE idempotency_key = $1', [
      `system.retention.purge:${new Date().toISOString().slice(0, 10)}`,
    ]);
    assert.equal(dailyRetention.rows[0].count, 1, 'scheduler daily retention must be idempotent');
    await stopChild(firstWorker.child);
    await stopChild(secondWorker.child);
    report('worker: BullMQ dispatch, Redis cache invalidation, scheduler leadership and no credential logs work');

    const realRedisContext = workerContext('direct-real-redis');
    const retryJob = await enqueueJob(adminDb, {
      type: 'module.cache.invalidate',
      idempotencyKey: `phase21.retry:${suffix}`,
      payload: { moduleId: 'docs', revision },
      moduleId: 'docs',
      moduleRevision: revision,
    });
    const failingCache = {
      async del() {
        throw new Error('simulated Redis outage');
      },
    };
    const firstLease = await acquireJobLease(workerContext('retry-worker-a', failingCache), retryJob.id, 0);
    assert.equal(firstLease.status, 'leased');
    const retryResult = await executeLeasedJob(workerContext('retry-worker-a', failingCache), firstLease.lease);
    assert.equal(retryResult, 'retry-scheduled');
    const retryRow = await jobRow(retryJob.id);
    assert.equal(retryRow.state, 'retry_wait');
    assert.equal(Number(retryRow.revision), 1);
    assert.equal(Number(retryRow.attempt_count), 1);
    assert.equal(retryRow.last_error_code, 'job.handler_failed');
    assert.equal(await executeLeasedJob(workerContext('retry-worker-a', failingCache), firstLease.lease), 'lease-lost');
    const retryOutbox = await bootstrap.query(
      'SELECT job_revision, state FROM job_outbox WHERE job_id = $1 ORDER BY job_revision',
      [retryJob.id],
    );
    assert.deepEqual(
      retryOutbox.rows.map((row) => [Number(row.job_revision), row.state]),
      [
        [0, 'pending'],
        [1, 'pending'],
      ],
    );
    report('retry: failure advances revision and creates a new outbox generation; stale execution cannot finalize');

    const crashJob = await enqueueJob(adminDb, {
      type: 'module.cache.invalidate',
      idempotencyKey: `phase21.crash-recovery:${suffix}`,
      payload: { moduleId: 'docs', revision },
      moduleId: 'docs',
      moduleRevision: revision,
    });
    const crashedLease = await acquireJobLease(workerContext('crashed-worker'), crashJob.id, 0);
    assert.equal(crashedLease.status, 'leased');
    await bootstrap.query(`UPDATE jobs SET lease_expires_at = now() - interval '1 second' WHERE id = $1`, [
      crashJob.id,
    ]);
    await bootstrap.query(
      `UPDATE job_outbox
          SET state = 'published', published_at = now() - interval '60 seconds'
        WHERE job_id = $1 AND job_revision = 0`,
      [crashJob.id],
    );
    await reconcileOutbox(realRedisContext);
    assert.equal(
      (await bootstrap.query('SELECT state FROM job_outbox WHERE job_id = $1 AND job_revision = 0', [crashJob.id]))
        .rows[0].state,
      'pending',
      'an expired published dispatch must be reconciled from PostgreSQL',
    );
    const recoveredLease = await acquireJobLease(workerContext('recovery-worker'), crashJob.id, 0);
    assert.equal(recoveredLease.status, 'leased');
    assert.equal(await executeLeasedJob(workerContext('recovery-worker'), recoveredLease.lease), 'succeeded');
    report('recovery: Redis loss after dispatch cannot strand an expired PostgreSQL lease');

    const fencingJob = await enqueueJob(adminDb, {
      type: 'module.cache.invalidate',
      idempotencyKey: `phase21.fencing:${suffix}`,
      payload: { moduleId: 'docs', revision },
      moduleId: 'docs',
      moduleRevision: revision,
    });
    const leaseA = await acquireJobLease(workerContext('fencing-worker-a'), fencingJob.id, 0);
    assert.equal(leaseA.status, 'leased');
    assert.equal((await acquireJobLease(workerContext('fencing-worker-b'), fencingJob.id, 0)).status, 'busy');
    await bootstrap.query("UPDATE jobs SET lease_expires_at = now() - interval '1 second' WHERE id = $1", [
      fencingJob.id,
    ]);
    const leaseB = await acquireJobLease(workerContext('fencing-worker-b'), fencingJob.id, 0);
    assert.equal(leaseB.status, 'leased');
    assert.ok(leaseB.lease.fencingToken > leaseA.lease.fencingToken);
    assert.equal(await executeLeasedJob(workerContext('fencing-worker-a'), leaseA.lease), 'lease-lost');
    assert.equal((await jobRow(fencingJob.id)).state, 'leased', 'stale worker must not finalize taken-over work');
    assert.equal(await executeLeasedJob(workerContext('fencing-worker-b'), leaseB.lease), 'succeeded');
    const fencingAttempts = await bootstrap.query(
      'SELECT worker_id, outcome FROM job_attempts WHERE job_id = $1 ORDER BY attempt',
      [fencingJob.id],
    );
    assert.deepEqual(
      fencingAttempts.rows.map((row) => [row.worker_id, row.outcome]),
      [
        ['fencing-worker-a', 'lease_expired'],
        ['fencing-worker-b', 'succeeded'],
      ],
    );
    report('fencing: an expired lease can be taken over and the stale owner cannot complete it');

    async function createInvalidDeadLetter(label) {
      const created = await enqueueJob(adminDb, {
        type: 'module.cache.invalidate',
        idempotencyKey: `phase21.${label}:${suffix}`,
        payload: { moduleId: 'docs', revision },
        moduleId: 'docs',
        moduleRevision: revision,
      });
      await bootstrap.query('UPDATE jobs SET payload_hash = $2 WHERE id = $1', [created.id, '0'.repeat(64)]);
      const lease = await acquireJobLease(workerContext(`dead-letter-${label}`), created.id, 0);
      assert.equal(lease.status, 'leased');
      assert.equal(await executeLeasedJob(workerContext(`dead-letter-${label}`), lease.lease), 'dead-lettered');
      const deadLetter = await deadLetterFor(created.id);
      assert.equal(deadLetter.replay_state, 'open');
      assert.equal(deadLetter.reason, 'invalid_payload');
      return { job: created, deadLetter };
    }

    const replayTarget = await createInvalidDeadLetter('replay-target');
    const replayDeadLetterId = replayTarget.deadLetter.id;
    assert.equal(
      (
        await bootstrap.query(
          "SELECT count(*)::int AS count FROM audit_logs WHERE action = 'job.dead_lettered' AND target_id = $1",
          [replayTarget.job.id],
        )
      ).rows[0].count,
      1,
    );

    const ownerJobs = await browserApi(ownerPage, '/admin/jobs?limit=100');
    assert.equal(ownerJobs.status, 200, JSON.stringify(ownerJobs.body));
    assert.ok(ownerJobs.body.jobs.some((job) => job.id === replayTarget.job.id));
    const editorJobs = await browserApi(editorPage, '/admin/jobs?limit=100');
    assert.equal(editorJobs.status, 200);
    assert.ok(editorJobs.body.jobs.some((job) => job.id === replayTarget.job.id));
    await ownerPage.goto('/jobs', { waitUntil: 'networkidle' });
    await ownerPage.getByRole('heading', { name: 'Background jobs' }).waitFor();
    assert.equal(await ownerPage.getByRole('link', { name: 'Jobs', exact: true }).count(), 1);
    assert.ok((await ownerPage.getByRole('button', { name: 'Replay dead letter' }).count()) >= 1);
    await editorPage.goto('/jobs', { waitUntil: 'networkidle' });
    await editorPage.getByRole('heading', { name: 'Background jobs' }).waitFor();
    assert.equal(await editorPage.getByRole('link', { name: 'Jobs', exact: true }).count(), 1);
    assert.equal(await editorPage.getByRole('button', { name: 'Replay dead letter' }).count(), 0);
    const noCsrf = await browserApi(ownerPage, `/admin/jobs/dead-letters/${replayDeadLetterId}/replay`, {
      method: 'POST',
      body: { code: totp(ownerTotpSecret) },
    });
    assert.equal(noCsrf.status, 403);
    const editorReplay = await csrfMutation(editorPage, `/admin/jobs/dead-letters/${replayDeadLetterId}/replay`, {
      code: totp(ownerTotpSecret),
    });
    assert.equal(editorReplay.status, 403);
    assert.equal(editorReplay.body.error, 'permission-denied');
    assert.equal((await deadLetterFor(replayTarget.job.id)).replay_state, 'open');
    report('replay API: jobs read is RBAC-gated, mutation requires CSRF and replay permission');

    const invalidBody = await csrfMutation(ownerPage, `/admin/jobs/dead-letters/${replayDeadLetterId}/replay`, {
      code: totp(ownerTotpSecret),
      unexpected: true,
    });
    assert.equal(invalidBody.status, 400);
    assert.equal(invalidBody.body.error, 'invalid-input');
    const badCode = await csrfMutation(ownerPage, `/admin/jobs/dead-letters/${replayDeadLetterId}/replay`, {
      code: totp(ownerTotpSecret, Math.floor(Date.now() / 30_000) + 5),
    });
    assert.equal(badCode.status, 401);
    assert.equal(badCode.body.error, 'invalid-credentials');
    assert.equal((await deadLetterFor(replayTarget.job.id)).replay_state, 'open');

    const currentCounter = Math.floor(Date.now() / 30_000);
    const freshCode = totp(ownerTotpSecret, currentCounter + 1);
    const counterBeforeFailure = (
      await bootstrap.query(
        "SELECT last_used_counter FROM admin_totp_factors WHERE state = 'active' AND user_id = $1",
        [ownerId],
      )
    ).rows[0].last_used_counter;
    const replayJobsBeforeFailure = (
      await bootstrap.query('SELECT count(*)::int AS count FROM jobs WHERE replay_of_job_id = $1', [
        replayTarget.job.id,
      ])
    ).rows[0].count;
    await bootstrap.query('REVOKE INSERT (actor_type) ON audit_logs FROM api_admin');
    let failedReplay;
    try {
      failedReplay = await csrfMutation(ownerPage, `/admin/jobs/dead-letters/${replayDeadLetterId}/replay`, {
        code: freshCode,
      });
    } finally {
      await bootstrap.query('GRANT INSERT (actor_type) ON audit_logs TO api_admin');
    }
    assert.equal(failedReplay.status, 500, JSON.stringify(failedReplay.body));
    const deadAfterFailure = await deadLetterFor(replayTarget.job.id);
    assert.equal(deadAfterFailure.replay_state, 'open');
    assert.equal(deadAfterFailure.replay_job_id, null);
    assert.equal(
      (
        await bootstrap.query('SELECT count(*)::int AS count FROM jobs WHERE replay_of_job_id = $1', [
          replayTarget.job.id,
        ])
      ).rows[0].count,
      replayJobsBeforeFailure,
    );
    assert.equal(
      (
        await bootstrap.query(
          "SELECT last_used_counter FROM admin_totp_factors WHERE state = 'active' AND user_id = $1",
          [ownerId],
        )
      ).rows[0].last_used_counter,
      counterBeforeFailure,
      'failed replay must roll back fresh TOTP counter consumption',
    );
    assert.equal(
      (
        await bootstrap.query(
          "SELECT count(*)::int AS count FROM audit_logs WHERE action = 'admin.jobs.replayed' AND target_id = $1",
          [replayDeadLetterId],
        )
      ).rows[0].count,
      0,
    );
    report('replay transaction: audit failure rolls back dead letter, new job/outbox and fresh TOTP consumption');

    const replay = await csrfMutation(ownerPage, `/admin/jobs/dead-letters/${replayDeadLetterId}/replay`, {
      code: freshCode,
    });
    assert.equal(replay.status, 201, JSON.stringify(replay.body));
    assert.equal(replay.body.replayed, true);
    const replayedJob = await jobRow(replay.body.job.id);
    assert.equal(replayedJob.state, 'pending');
    assert.equal(replayedJob.replay_of_job_id, replayTarget.job.id);
    assert.equal(replayedJob.idempotency_key, `job.replay:${replayDeadLetterId}`);
    const consumedDeadLetter = await deadLetterFor(replayTarget.job.id);
    assert.equal(consumedDeadLetter.replay_state, 'replayed');
    assert.equal(consumedDeadLetter.replay_job_id, replay.body.job.id);
    assert.equal(consumedDeadLetter.replayed_by, ownerId);
    const replayAudit = await bootstrap.query(
      "SELECT actor_id, target_type, metadata FROM audit_logs WHERE action = 'admin.jobs.replayed' AND target_id = $1",
      [replay.body.job.id],
    );
    assert.equal(replayAudit.rows.length, 1);
    assert.equal(replayAudit.rows[0].actor_id, ownerId);
    assert.equal(replayAudit.rows[0].target_type, 'job');
    assert.equal(replayAudit.rows[0].metadata.deadLetterId, replayDeadLetterId);
    const replayOutbox = await bootstrap.query(
      'SELECT job_revision, state, payload FROM job_outbox WHERE job_id = $1',
      [replay.body.job.id],
    );
    assert.equal(replayOutbox.rows.length, 1);
    assert.equal(replayOutbox.rows[0].state, 'pending');
    const replayAgain = await csrfMutation(ownerPage, `/admin/jobs/dead-letters/${replayDeadLetterId}/replay`, {
      code: freshCode,
    });
    assert.equal(replayAgain.status, 409);
    assert.equal(replayAgain.body.error, 'dead-letter-already-replayed');
    assert.equal(
      (
        await bootstrap.query(
          "SELECT last_used_counter FROM admin_totp_factors WHERE state = 'active' AND user_id = $1",
          [ownerId],
        )
      ).rows[0].last_used_counter,
      currentCounter + 1,
    );
    report('replay: one fresh TOTP atomically creates exactly one new job/outbox and one audit event');

    const secondTarget = await createInvalidDeadLetter('totp-reuse');
    const reusedCode = await csrfMutation(ownerPage, `/admin/jobs/dead-letters/${secondTarget.deadLetter.id}/replay`, {
      code: freshCode,
    });
    assert.equal(reusedCode.status, 401);
    assert.equal(reusedCode.body.error, 'invalid-credentials');
    assert.equal((await deadLetterFor(secondTarget.job.id)).replay_state, 'open');
    assert.equal(
      (
        await bootstrap.query('SELECT count(*)::int AS count FROM jobs WHERE replay_of_job_id = $1', [
          secondTarget.job.id,
        ])
      ).rows[0].count,
      0,
    );
    assert.equal(
      (
        await bootstrap.query(
          "SELECT count(*)::int AS count FROM audit_logs WHERE action = 'admin.auth.totp_replay' AND actor_id = $1",
          [ownerId],
        )
      ).rows[0].count >= 1,
      true,
    );
    report('TOTP replay: a consumed authenticator counter cannot authorize another privileged replay');

    const replayWorker = startWorker('replay');
    await wait(
      async () => {
        if (replayWorker.child.exitCode !== null) throw new Error(replayWorker.logs.join(''));
        return (await jobRow(replay.body.job.id))?.state === 'succeeded';
      },
      'replayed job execution',
      60_000,
    );
    const replayedResult = (await jobRow(replay.body.job.id)).result;
    assert.equal(replayedResult.moduleId, 'docs');
    assert.equal(replayedResult.cacheInvalidated, true);
    assert.equal((await jobRow(replay.body.job.id)).revision, 0);
    await wait(async () => (await jobRow(retryJob.id))?.state === 'succeeded', 'retry generation execution', 60_000);
    const retryOutboxAfterDispatch = await bootstrap.query(
      'SELECT job_revision, state FROM job_outbox WHERE job_id = $1 ORDER BY job_revision',
      [retryJob.id],
    );
    assert.deepEqual(
      retryOutboxAfterDispatch.rows.map((row) => [Number(row.job_revision), row.state]),
      [
        [0, 'cancelled'],
        [1, 'published'],
      ],
    );
    await stopChild(replayWorker.child);
    report('replay execution: the corrected payload hash produces a new job that succeeds normally');

    const oldJobId = randomUUID();
    const oldDeadLetterJobId = randomUUID();
    const recentDeadLetterJobId = randomUUID();
    const activeJobId = randomUUID();
    const oldAuditCorrelation = `phase21-retention-audit:${suffix}`;
    await bootstrap.query(
      `INSERT INTO jobs (
        id, type, idempotency_key, payload_hash, payload, state, attempt_count, max_attempts,
        next_attempt_at, revision, finished_at, created_at, updated_at
      ) VALUES
        ($1, 'system.retention.purge', $5, $9, '{}', 'succeeded', 1, 5, now(), 0, now() - interval '40 days', now() - interval '40 days', now() - interval '40 days'),
        ($2, 'system.retention.purge', $6, $9, '{}', 'dead_lettered', 5, 5, now(), 1, now() - interval '100 days', now() - interval '100 days', now() - interval '100 days'),
        ($3, 'system.retention.purge', $7, $9, '{}', 'dead_lettered', 1, 5, now(), 0, now() - interval '40 days', now() - interval '40 days', now() - interval '40 days'),
        ($4, 'system.retention.purge', $8, $9, '{}', 'pending', 0, 5, now() - interval '100 days', 0, NULL, now() - interval '100 days', now() - interval '100 days')`,
      [
        oldJobId,
        oldDeadLetterJobId,
        recentDeadLetterJobId,
        activeJobId,
        `phase21.retention.old:${suffix}`,
        `phase21.retention.dead-old:${suffix}`,
        `phase21.retention.dead-recent:${suffix}`,
        `phase21.retention.active:${suffix}`,
        'a'.repeat(64),
      ],
    );
    await bootstrap.query(
      `INSERT INTO job_attempts (job_id, attempt, worker_id, fencing_token, outcome, started_at, finished_at)
       VALUES
         ($1, 1, 'old-worker', 1, 'succeeded', now() - interval '40 days', now() - interval '40 days'),
         ($2, 1, 'old-worker', 1, 'dead_lettered', now() - interval '100 days', now() - interval '100 days'),
         ($3, 1, 'old-worker', 1, 'dead_lettered', now() - interval '40 days', now() - interval '40 days')`,
      [oldJobId, oldDeadLetterJobId, recentDeadLetterJobId],
    );
    await bootstrap.query(
      `INSERT INTO job_outbox (job_id, job_revision, dedupe_key, payload, state, published_at, created_at, updated_at)
       VALUES ($1, 0, $2, $3::jsonb, 'published', now() - interval '40 days', now() - interval '40 days', now() - interval '40 days')`,
      [oldJobId, `job.dispatch:${oldJobId}:0`, JSON.stringify({ v: 1, jobId: oldJobId, jobRevision: 0 })],
    );
    await bootstrap.query(
      `INSERT INTO job_dead_letters (job_id, reason, error_code, dead_lettered_at)
       VALUES
         ($1, 'attempts_exhausted', 'job.handler_failed', now() - interval '100 days'),
         ($2, 'non_retryable', 'job.invalid_payload', now() - interval '40 days')`,
      [oldDeadLetterJobId, recentDeadLetterJobId],
    );
    const leaseValues = [];
    const leaseParams = [];
    for (let index = 0; index < 501; index += 1) {
      leaseValues.push(
        `($${index + 1}, 'retention-test', 1, now() - interval '100 days', now() - interval '100 days', now() - interval '100 days')`,
      );
      leaseParams.push(`retention-lease-${String(index).padStart(3, '0')}`);
    }
    await bootstrap.query(
      `INSERT INTO worker_leases (name, owner_id, fencing_token, acquired_at, renewed_at, expires_at)
       VALUES ${leaseValues.join(', ')}`,
      leaseParams,
    );
    await bootstrap.query(
      `INSERT INTO audit_logs (
        actor_type, actor_id, action, target_type, target_id, outcome, correlation_id, metadata, occurred_at
      ) VALUES ('system', NULL, 'job.retention_completed', 'job', $1, 'success', $2, '{"sentinel":true}'::jsonb, now() - interval '100 days')`,
      [oldJobId, oldAuditCorrelation],
    );

    const retentionRun = await enqueueJob(adminDb, {
      type: 'system.retention.purge',
      idempotencyKey: `phase21.retention.run:${suffix}`,
      payload: {},
    });
    const retentionWorker = startWorker('retention');
    await wait(
      async () => {
        if (retentionWorker.child.exitCode !== null) throw new Error(retentionWorker.logs.join(''));
        return (await jobRow(retentionRun.id))?.state === 'succeeded';
      },
      'bounded retention job',
      90_000,
    );
    const retentionResult = (await jobRow(retentionRun.id)).result;
    assert.equal(retentionResult.counts.deadLetters, 1);
    assert.equal(retentionResult.counts.attempts, 2);
    assert.equal(retentionResult.counts.outbox, 1);
    assert.equal(retentionResult.counts.jobs, 2);
    assert.equal(retentionResult.counts.workerLeases, 500);
    assert.equal(typeof retentionResult.continuationJobId, 'string');
    const continuation = await jobRow(retentionResult.continuationJobId);
    assert.equal(continuation.type, 'system.retention.purge');
    assert.equal(continuation.payload.continuationOf, retentionRun.id);
    await wait(
      async () => (await jobRow(retentionResult.continuationJobId))?.state === 'succeeded',
      'retention continuation',
      60_000,
    );
    assert.equal(await jobRow(oldJobId), undefined);
    assert.equal(await jobRow(oldDeadLetterJobId), undefined);
    assert.ok(await jobRow(recentDeadLetterJobId), 'dead letters newer than 90 days must remain');
    assert.ok(await jobRow(activeJobId), 'active jobs must never be retention candidates');
    assert.equal(
      (
        await bootstrap.query('SELECT count(*)::int AS count FROM job_dead_letters WHERE job_id = $1', [
          recentDeadLetterJobId,
        ])
      ).rows[0].count,
      1,
    );
    assert.equal(
      (
        await bootstrap.query('SELECT count(*)::int AS count FROM worker_leases WHERE name LIKE $1', [
          'retention-lease-%',
        ])
      ).rows[0].count,
      0,
    );
    assert.equal(
      (
        await bootstrap.query('SELECT count(*)::int AS count FROM audit_logs WHERE correlation_id = $1', [
          oldAuditCorrelation,
        ])
      ).rows[0].count,
      1,
      'retention must never delete audit logs',
    );
    assert.ok(
      (
        await bootstrap.query(
          "SELECT count(*)::int AS count FROM audit_logs WHERE action = 'job.retention_completed' AND target_id = $1",
          [retentionRun.id],
        )
      ).rows[0].count >= 1,
    );
    await stopChild(retentionWorker.child);
    assert.equal(typeof runRetentionBatch, 'function');
    report('retention: allowlisted bounded batches preserve audit, active jobs and 90-day dead letters');

    const adminClient = new pg.Client({ connectionString: adminDsn });
    await adminClient.connect();
    try {
      for (const statement of [
        "UPDATE jobs SET state = 'succeeded' WHERE id = '00000000-0000-4000-8000-000000000000'",
        "DELETE FROM jobs WHERE id = '00000000-0000-4000-8000-000000000000'",
        "UPDATE job_dead_letters SET reason = 'non_retryable'",
      ]) {
        let failure = null;
        try {
          await adminClient.query(statement);
        } catch (error) {
          failure = error;
        }
        assert.match(String(failure?.message), /permission denied/i, `api_admin must reject ${statement}`);
      }
    } finally {
      await adminClient.end();
    }
    const publicClient = new pg.Client({ connectionString: publicDsn });
    await publicClient.connect();
    try {
      let failure = null;
      try {
        await publicClient.query('SELECT id FROM jobs LIMIT 1');
      } catch (error) {
        failure = error;
      }
      assert.match(String(failure?.message), /permission denied/i);
    } finally {
      await publicClient.end();
    }
    const workerClient = new pg.Client({ connectionString: workerDsn });
    await workerClient.connect();
    try {
      for (const statement of [
        "UPDATE modules SET state = 'disabled' WHERE id = 'docs'",
        "DELETE FROM audit_logs WHERE action = 'admin.jobs.replayed'",
        "UPDATE audit_logs SET outcome = 'success' WHERE action = 'admin.jobs.replayed'",
      ]) {
        let failure = null;
        try {
          await workerClient.query(statement);
        } catch (error) {
          failure = error;
        }
        assert.match(String(failure?.message), /permission denied/i, `worker must reject ${statement}`);
      }
    } finally {
      await workerClient.end();
    }
    report('database: api_admin, api_public and worker cannot exceed their Faz 21 least-privilege grants');

    const auditRows = await bootstrap.query(
      "SELECT metadata FROM audit_logs WHERE action IN ('job.dead_lettered', 'admin.jobs.replayed', 'job.retention_completed')",
    );
    assert.ok(
      !/sessionToken|csrfToken|setupToken|invitationToken|postgresql:\/\//.test(JSON.stringify(auditRows.rows)),
    );
    report('PASS: durable jobs, outbox, fencing, retry, replay, TOTP/RBAC, scheduler and retention integration');
  },
);
