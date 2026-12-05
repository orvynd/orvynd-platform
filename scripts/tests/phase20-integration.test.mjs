import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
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
const pg = require('pg');
const databaseModule = await import(pathToFileURL(path.join(root, 'packages/database/dist/index.js')).href);
const { renderRedisAcl, sha256Verifier } = databaseModule;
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

function wait(condition, description, timeoutMs = 60_000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const attempt = async () => {
      try {
        if (await condition()) {
          resolve();
          return;
        }
      } catch {
        // The service may still be starting.
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error(`Timed out waiting for ${description}`));
        return;
      }
      setTimeout(attempt, 300);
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

async function jsonResponse(url, expectedStatus = 200) {
  const response = await fetch(url, { headers: { accept: 'application/json' } });
  const body = await response.json().catch(() => null);
  assert.equal(response.status, expectedStatus, `${url} returned ${response.status}: ${JSON.stringify(body)}`);
  return body;
}

const dockerInfo = run('docker', ['info', '--format', '{{.ServerVersion}}']);
const dockerAvailable = dockerInfo.status === 0;
const requireDocker = process.env.CI === 'true' || process.env.ORVYND_REQUIRE_PHASE20_DOCKER === '1';
if (!dockerAvailable && requireDocker) {
  process.stderr.write('Docker daemon is required for the Phase 20 integration test\n');
  process.exitCode = 1;
}
const skip =
  !dockerAvailable && !requireDocker
    ? 'Docker daemon unavailable; run with ORVYND_REQUIRE_PHASE20_DOCKER=1 to require it'
    : false;

test(
  'real module management drives API, cache and public surfaces with WebAuthn/RBAC',
  { skip, timeout: 1_200_000 },
  async (t) => {
    const suffix = `${process.pid}-${randomBytes(4).toString('hex')}`;
    const postgres = `orvynd-phase20-postgres-${suffix}`;
    const redis = `orvynd-phase20-redis-${suffix}`;
    const temp = mkdtempSync(path.join(tmpdir(), 'orvynd-phase20-it-'));
    chmodSync(temp, 0o755);
    const children = [];
    let browser;
    let db;
    let resourcesCreated = false;

    t.after(async () => {
      if (browser) await browser.close().catch(() => undefined);
      if (db) await db.end().catch(() => undefined);
      for (const child of children) {
        if (child.exitCode === null) child.kill('SIGTERM');
      }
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
    const acl = renderRedisAcl({
      bootstrap: sha256Verifier(redisPasswords.bootstrap),
      apiPublic: sha256Verifier(redisPasswords.apiPublic),
      apiAdmin: sha256Verifier(redisPasswords.apiAdmin),
      worker: sha256Verifier(redisPasswords.worker),
    });
    const aclFile = path.join(temp, 'redis.acl');
    writeFileSync(aclFile, acl, { encoding: 'utf8', mode: 0o644 });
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
    report(`phase20: ephemeral PostgreSQL=127.0.0.1:${postgresPort} Redis=127.0.0.1:${redisPort}`);

    const bootstrapDsn = `postgresql://orvynd_bootstrap:${postgresPassword}@127.0.0.1:${postgresPort}/orvynd`;
    const migrationDsn = `postgresql://orvynd_migration:${rolePasswords.migration}@127.0.0.1:${postgresPort}/orvynd`;
    const adminDsn = `postgresql://api_admin:${rolePasswords.apiAdmin}@127.0.0.1:${postgresPort}/orvynd`;
    const publicDsn = `postgresql://api_public:${rolePasswords.apiPublic}@127.0.0.1:${postgresPort}/orvynd`;
    const adminRedis = `redis://api_admin:${redisPasswords.apiAdmin}@127.0.0.1:${redisPort}/0`;
    const publicRedis = `redis://api_public:${redisPasswords.apiPublic}@127.0.0.1:${redisPort}/0`;
    const bootstrapDsnFile = writeSecret('bootstrap-dsn', bootstrapDsn);
    const migrationDsnFile = writeSecret('migration-dsn', migrationDsn);
    const passwordFiles = Object.fromEntries(
      Object.entries(rolePasswords).map(([name, password]) => [name, writeSecret(`${name}-password`, password)]),
    );
    const provision = run(process.execPath, ['packages/database/dist/cli/database.js', 'provision-roles'], {
      env: {
        ORVYND_BOOTSTRAP_DATABASE_URL_FILE: bootstrapDsnFile,
        ORVYND_MIGRATION_ROLE_PASSWORD_FILE: passwordFiles.migration,
        ORVYND_PUBLIC_ROLE_PASSWORD_FILE: passwordFiles.apiPublic,
        ORVYND_ADMIN_ROLE_PASSWORD_FILE: passwordFiles.apiAdmin,
        ORVYND_WORKER_ROLE_PASSWORD_FILE: passwordFiles.worker,
      },
    });
    assert.equal(provision.status, 0, `role provisioning failed:\n${provision.stdout}\n${provision.stderr}`);
    const migrate = run(process.execPath, ['packages/database/dist/cli/database.js', 'migrate'], {
      env: { ORVYND_MIGRATION_DATABASE_URL_FILE: migrationDsnFile },
    });
    assert.equal(migrate.status, 0, `migration failed:\n${migrate.stdout}\n${migrate.stderr}`);

    const [adminApiPort, adminWebPort, publicApiPort, publicWebPort] = await Promise.all([
      freePort(),
      freePort(),
      freePort(),
      freePort(),
    ]);
    const sessionSecretFile = writeSecret('admin-session', randomBytes(48).toString('base64url'));
    const mfaKeyFile = writeSecret('mfa-master-key', randomBytes(48).toString('base64url'));
    const setupTokenFile = writeSecret('setup-token', randomBytes(40).toString('base64url'));
    const adminDatabaseUrlFile = writeSecret('api-admin-database-url', adminDsn);
    const adminRedisUrlFile = writeSecret('api-admin-redis-url', adminRedis);
    const publicDatabaseUrlFile = writeSecret('api-public-database-url', publicDsn);
    const publicRedisUrlFile = writeSecret('api-public-redis-url', publicRedis);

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
      ORVYND_ADMIN_WEBAUTHN_ORIGIN: `http://localhost:${adminWebPort}`,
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
    assert.equal(
      await fetch(`http://127.0.0.1:${adminApiPort}/api/v1/auth/session`).then((response) => response.status),
      401,
    );

    const publicApiEnv = {
      ...process.env,
      NODE_ENV: 'test',
      ORVYND_TEST_ENVIRONMENT: '1',
      ORVYND_RUNTIME_IDENTITY: 'api-public',
      ORVYND_API_HOST: '127.0.0.1',
      ORVYND_PUBLIC_API_PORT: String(publicApiPort),
      ORVYND_DATABASE_URL_FILE: publicDatabaseUrlFile,
      ORVYND_REDIS_URL_FILE: publicRedisUrlFile,
    };
    for (const name of ['ORVYND_DATABASE_URL', 'DATABASE_URL', 'ORVYND_REDIS_URL', 'REDIS_URL']) {
      delete publicApiEnv[name];
    }
    const publicApiLogs = [];
    const publicApi = spawn(process.execPath, ['apps/api/dist/public-runtime/public-main.js'], {
      cwd: root,
      env: publicApiEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.push(publicApi);
    publicApi.stdout.on('data', (chunk) => publicApiLogs.push(chunk.toString()));
    publicApi.stderr.on('data', (chunk) => publicApiLogs.push(chunk.toString()));
    const publicStateUrl = `http://127.0.0.1:${publicApiPort}/api/v1/modules/state`;
    await wait(async () => {
      if (publicApi.exitCode !== null) throw new Error(`api-public exited:\n${publicApiLogs.join('')}`);
      const response = await fetch(`http://127.0.0.1:${publicApiPort}/api/v1/health/live`);
      return response.ok;
    }, 'api-public readiness');
    assert.equal(
      await fetch(`http://127.0.0.1:${publicApiPort}/api/v1/admin/modules`).then((response) => response.status),
      404,
      'the public runtime must not expose admin modules',
    );

    const adminOrigin = `http://localhost:${adminWebPort}`;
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

    const webBuild = run(pnpm, ['--filter', '@orvynd/web', 'build'], {
      timeout: 600_000,
      env: { ORVYND_PUBLIC_API_INTERNAL_ORIGIN: `http://127.0.0.1:${publicApiPort}` },
    });
    assert.equal(webBuild.status, 0, `web build failed:\n${webBuild.stdout}\n${webBuild.stderr}`);
    cpSync('apps/web/.next/static', 'apps/web/.next/standalone/apps/web/.next/static', { recursive: true });
    const webLogs = [];
    const web = spawn(process.execPath, ['apps/web/.next/standalone/apps/web/server.js'], {
      cwd: root,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOSTNAME: '127.0.0.1',
        PORT: String(publicWebPort),
        ORVYND_PUBLIC_API_INTERNAL_ORIGIN: `http://127.0.0.1:${publicApiPort}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.push(web);
    web.stdout.on('data', (chunk) => webLogs.push(chunk.toString()));
    web.stderr.on('data', (chunk) => webLogs.push(chunk.toString()));
    const webOrigin = `http://127.0.0.1:${publicWebPort}`;
    await wait(async () => {
      if (web.exitCode !== null) throw new Error(`public web exited:\n${webLogs.join('')}`);
      const response = await fetch(`${webOrigin}/en`);
      return response.ok;
    }, 'public web readiness');

    browser = await chromium.launch({
      headless: true,
      args: ['--host-resolver-rules=MAP localhost 127.0.0.1'],
    });
    const context = await browser.newContext({ baseURL: adminOrigin });
    const page = await context.newPage();
    const browserDiagnostics = [];
    page.on('console', (message) => browserDiagnostics.push(`console:${message.type()}: ${message.text()}`));
    page.on('pageerror', (error) => browserDiagnostics.push(`pageerror: ${error.stack ?? error.message}`));
    const cdp = await context.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const authenticator = await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    assert.ok(authenticator.authenticatorId);

    const username = 'owner';
    const setupToken = readFileSync(setupTokenFile, 'utf8').trim();
    await page.goto('/setup', { waitUntil: 'networkidle' });
    await page.getByLabel('Setup token').fill(setupToken);
    await page.getByLabel('Username').fill(username);
    await page.getByLabel('Display name').fill('Orvynd Owner');
    await page.getByRole('button', { name: 'Continue' }).click();
    try {
      await page.getByText('Add this key to an authenticator application').waitFor();
    } catch (error) {
      report(`browser diagnostics:\n${browserDiagnostics.join('\n')}`);
      report(`api logs:\n${apiLogs.join('')}`);
      report(`admin logs:\n${adminLogs.join('')}`);
      throw error;
    }
    const manualKey = (await page.locator('.orvynd-admin-secret code').innerText()).trim();
    await page.getByRole('textbox', { name: 'Authenticator code', exact: true }).fill(totp(manualKey));
    await page.getByRole('button', { name: 'Verify authenticator' }).click();
    await page.getByText('Store these recovery codes now').waitFor();
    await page.getByLabel('I stored all ten recovery codes in a private offline location.').check();
    await page.getByRole('button', { name: 'Continue to passkey' }).click();
    await page.getByRole('button', { name: 'Create passkey and finish' }).click();
    await page.waitForURL((url) => url.pathname === '/', { timeout: 45_000 });
    report('enrollment: real owner WebAuthn/TOTP/session completed without test bypass');

    const ownerAuthorization = await browserApi(page, '/auth/session');
    assert.equal(ownerAuthorization.status, 200);
    assert.ok(ownerAuthorization.body.authorization.permissions.includes('admin:modules:read'));
    assert.ok(ownerAuthorization.body.authorization.permissions.includes('admin:modules:manage'));
    const ownerCsrf = await browserApi(page, '/auth/session/csrf', { method: 'POST', body: {} });
    assert.equal(ownerCsrf.status, 200);
    const ownerCsrfToken = ownerCsrf.body.csrfToken;
    assert.equal(typeof ownerCsrfToken, 'string');
    async function ownerMutation(route, body) {
      const csrf = await browserApi(page, '/auth/session/csrf', { method: 'POST', body: {} });
      assert.equal(csrf.status, 200);
      assert.equal(typeof csrf.body.csrfToken, 'string');
      return browserApi(page, route, { method: 'PUT', body, csrfToken: csrf.body.csrfToken });
    }

    db = new pg.Client({ connectionString: bootstrapDsn });
    await db.connect();
    const ownerId = (await db.query("SELECT id FROM admin_users WHERE username = 'owner' LIMIT 1")).rows[0].id;

    const initialModules = await browserApi(page, '/admin/modules');
    assert.equal(initialModules.status, 200);
    assert.deepEqual(
      initialModules.body.modules.map((module) => module.id),
      ['core', 'projects', 'docs', 'changelog'],
    );
    assert.equal(initialModules.body.modules.find((module) => module.id === 'core').manageable, false);
    for (const module of initialModules.body.modules) {
      assert.equal(module.available, true);
      assert.equal(module.revision, 0);
      assert.deepEqual(module.dependencies, module.id === 'core' ? [] : ['core']);
    }
    const initialPublic = await jsonResponse(publicStateUrl);
    assert.deepEqual(
      initialPublic.modules.map((module) => module.id),
      ['changelog', 'core', 'docs', 'projects'],
    );
    assert.ok(initialPublic.modules.every((module) => module.available));
    assert.ok(initialPublic.modules.every((module) => !('updatedBy' in module)));
    report('modules: code-reviewed catalog and fail-closed public projection load from PostgreSQL');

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
    const ttl = Number(redisCli('orvynd_bootstrap', redisPasswords.bootstrap, ['PTTL', moduleCacheKey]).stdout.trim());
    assert.ok(ttl > 0 && ttl <= 30_000, `public module cache TTL must be bounded, got ${ttl}`);

    const editorInput = {
      username: 'module-editor',
      displayName: 'Module Editor',
      roles: ['editor'],
      accountType: 'human',
    };
    const createdEditor = await browserApi(page, '/admin/rbac/users', {
      method: 'POST',
      body: editorInput,
      csrfToken: ownerCsrfToken,
    });
    assert.equal(createdEditor.status, 201);
    assert.equal(typeof createdEditor.body.invitationToken, 'string');

    async function enrollInvitedUser(invitation) {
      const invitedContext = await browser.newContext({ baseURL: adminOrigin });
      const invitedPage = await invitedContext.newPage();
      const diagnostics = [];
      invitedPage.on('console', (message) => diagnostics.push(`console:${message.type()}: ${message.text()}`));
      invitedPage.on('pageerror', (error) => diagnostics.push(`pageerror: ${error.stack ?? error.message}`));
      const invitedCdp = await invitedContext.newCDPSession(invitedPage);
      await invitedCdp.send('WebAuthn.enable');
      await invitedCdp.send('WebAuthn.addVirtualAuthenticator', {
        options: {
          protocol: 'ctap2',
          transport: 'internal',
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      });
      await invitedPage.goto('/setup', { waitUntil: 'networkidle' });
      await invitedPage.getByLabel('Setup token').fill(invitation);
      await invitedPage.getByLabel('Username').fill(editorInput.username);
      await invitedPage.getByLabel('Display name').fill(editorInput.displayName);
      await invitedPage.getByRole('button', { name: 'Continue' }).click();
      try {
        await invitedPage.getByText('Add this key to an authenticator application').waitFor();
      } catch (error) {
        report(`editor setup diagnostics:\n${diagnostics.join('\n')}`);
        report(`api logs:\n${apiLogs.join('')}`);
        throw error;
      }
      const invitedManualKey = (await invitedPage.locator('.orvynd-admin-secret code').innerText()).trim();
      await invitedPage.getByRole('textbox', { name: 'Authenticator code', exact: true }).fill(totp(invitedManualKey));
      await invitedPage.getByRole('button', { name: 'Verify authenticator' }).click();
      await invitedPage.getByText('Store these recovery codes now').waitFor();
      await invitedPage.getByLabel('I stored all ten recovery codes in a private offline location.').check();
      await invitedPage.getByRole('button', { name: 'Continue to passkey' }).click();
      await invitedPage.getByRole('button', { name: 'Create passkey and finish' }).click();
      await invitedPage.waitForURL((url) => url.pathname === '/', { timeout: 45_000 });
      return { context: invitedContext, page: invitedPage };
    }

    const editorSession = await enrollInvitedUser(createdEditor.body.invitationToken);
    const editorAuthorization = await browserApi(editorSession.page, '/auth/session');
    assert.deepEqual(editorAuthorization.body.authorization.roles, ['editor']);
    assert.ok(editorAuthorization.body.authorization.permissions.includes('admin:modules:read'));
    assert.ok(!editorAuthorization.body.authorization.permissions.includes('admin:modules:manage'));
    assert.equal((await browserApi(editorSession.page, '/admin/modules')).status, 200);
    const editorCsrf = await browserApi(editorSession.page, '/auth/session/csrf', { method: 'POST', body: {} });
    assert.equal(editorCsrf.status, 200);
    const editorMutation = await browserApi(editorSession.page, '/admin/modules/docs', {
      method: 'PUT',
      body: { state: 'disabled', expectedRevision: 0 },
      csrfToken: editorCsrf.body.csrfToken,
    });
    assert.equal(editorMutation.status, 403);
    assert.equal(editorMutation.body.error, 'permission-denied');
    await editorSession.page.goto('/modules', { waitUntil: 'networkidle' });
    await editorSession.page.getByRole('heading', { name: 'Module management' }).waitFor();
    const editorDocsCard = editorSession.page.locator('article').filter({ hasText: 'Documentation' });
    assert.equal(await editorDocsCard.getByRole('button', { name: 'Save module state' }).count(), 0);
    assert.ok((await editorDocsCard.innerText()).includes('Read-only for your role.'));
    report('RBAC: a real second Editor session can read modules but cannot mutate them');

    await page.goto('/modules', { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Module management' }).waitFor();
    const docsCard = page.locator('article').filter({ hasText: 'Documentation' });
    await docsCard.getByLabel('Configured state').selectOption('maintenance');
    await docsCard.getByRole('button', { name: 'Save module state' }).click();
    await page.getByText('Module state saved and cache invalidation requested.').waitFor();
    assert.equal(redisCli('orvynd_bootstrap', redisPasswords.bootstrap, ['EXISTS', moduleCacheKey]).stdout.trim(), '0');
    const docsRow = (await db.query("SELECT state, revision, updated_by FROM modules WHERE id = 'docs'")).rows[0];
    assert.equal(docsRow.state, 'maintenance');
    assert.equal(docsRow.revision, 1);
    assert.equal(docsRow.updated_by, ownerId);
    const moduleAudit = await db.query(
      `SELECT actor_id, target_type, target_id, outcome, metadata
         FROM audit_logs
        WHERE action = 'admin.modules.updated' AND target_id = 'docs'
        ORDER BY occurred_at DESC, id DESC LIMIT 1`,
    );
    assert.equal(moduleAudit.rows[0].actor_id, ownerId);
    assert.equal(moduleAudit.rows[0].target_type, 'module');
    assert.equal(moduleAudit.rows[0].outcome, 'success');
    assert.equal(moduleAudit.rows[0].metadata.previousState, 'enabled');
    assert.equal(moduleAudit.rows[0].metadata.nextState, 'maintenance');
    assert.equal(moduleAudit.rows[0].metadata.previousRevision, 0);
    assert.equal(moduleAudit.rows[0].metadata.nextRevision, 1);
    const publicAfterUi = await jsonResponse(publicStateUrl);
    const publicDocs = publicAfterUi.modules.find((module) => module.id === 'docs');
    assert.equal(publicDocs.available, false);
    assert.equal(publicDocs.state, 'maintenance');
    assert.equal(publicDocs.reason, 'maintenance');
    await wait(async () => {
      const html = await fetch(`${webOrigin}/en`).then((response) => response.text());
      return !html.includes('id="documentation"') && !html.includes('href="/en#documentation"');
    }, 'public web docs surface removal');
    report('UI/API/cache: admin maintenance state is audited, invalidates Redis and hides the public docs surface');

    const docsCurrent = await browserApi(page, '/admin/modules/docs');
    const docsEnabled = await ownerMutation('/admin/modules/docs', {
      state: 'enabled',
      expectedRevision: docsCurrent.body.module.revision,
    });
    assert.equal(docsEnabled.status, 200);
    assert.equal(docsEnabled.body.cacheInvalidated, true);
    assert.equal(docsEnabled.body.module.revision, docsCurrent.body.module.revision + 1);
    assert.equal(redisCli('orvynd_bootstrap', redisPasswords.bootstrap, ['EXISTS', moduleCacheKey]).stdout.trim(), '0');
    const publicAfterEnable = await jsonResponse(publicStateUrl);
    assert.equal(publicAfterEnable.modules.find((module) => module.id === 'docs').available, true);
    await wait(async () => {
      const html = await fetch(`${webOrigin}/en`).then((response) => response.text());
      return html.includes('id="documentation"') && html.includes('href="/en#documentation"');
    }, 'public web docs surface restoration');
    report('cache: API update invalidates the aggregate key and public web reflects restored state');

    const projectsBefore = (await browserApi(page, '/admin/modules/projects')).body.module;
    const projectsUpdate = await ownerMutation('/admin/modules/projects', {
      state: 'maintenance',
      expectedRevision: projectsBefore.revision,
    });
    assert.equal(projectsUpdate.status, 200);
    const stale = await ownerMutation('/admin/modules/projects', {
      state: 'enabled',
      expectedRevision: projectsBefore.revision,
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'revision-conflict');
    const projectsRestored = await ownerMutation('/admin/modules/projects', {
      state: 'enabled',
      expectedRevision: projectsUpdate.body.module.revision,
    });
    assert.equal(projectsRestored.status, 200);
    const invalid = await ownerMutation('/admin/modules/docs', {
      state: 'scheduled',
      scheduleAt: 'not-a-time',
      scheduleState: 'enabled',
      expectedRevision: 2,
    });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.error, 'invalid-input');
    const coreUpdate = await ownerMutation('/admin/modules/core', {
      state: 'disabled',
      expectedRevision: 0,
    });
    assert.equal(coreUpdate.status, 400);
    assert.equal(coreUpdate.body.error, 'module-not-manageable');
    const forged = await ownerMutation('/admin/modules/projects', {
      state: 'enabled',
      expectedRevision: 3,
      revision: 1,
    });
    assert.equal(forged.status, 400);
    assert.equal(forged.body.error, 'invalid-input');
    report('mutations: revision conflicts, invalid schedules, forged fields and core changes are rejected');

    const changelogBefore = (await browserApi(page, '/admin/modules/changelog')).body.module;
    const scheduled = await ownerMutation('/admin/modules/changelog', {
      state: 'scheduled',
      scheduleAt: new Date(Date.now() + 4_000).toISOString(),
      scheduleState: 'enabled',
      scheduleBefore: 'disabled',
      expectedRevision: changelogBefore.revision,
    });
    assert.equal(scheduled.status, 200);
    assert.equal(scheduled.body.module.state, 'disabled');
    assert.equal(scheduled.body.module.available, false);
    const scheduledPublic = await jsonResponse(publicStateUrl);
    const scheduledChangelog = scheduledPublic.modules.find((module) => module.id === 'changelog');
    assert.equal(scheduledChangelog.configuredState, 'scheduled');
    assert.equal(scheduledChangelog.state, 'disabled');
    assert.equal(scheduledChangelog.available, false);
    let resolvedSchedule;
    await wait(
      async () => {
        const body = await jsonResponse(publicStateUrl);
        resolvedSchedule = body.modules.find((module) => module.id === 'changelog');
        return resolvedSchedule.available === true;
      },
      'scheduled module activation',
      15_000,
    );
    assert.equal(resolvedSchedule.configuredState, 'scheduled');
    assert.equal(resolvedSchedule.state, 'enabled');
    const changelogCurrent = (await browserApi(page, '/admin/modules/changelog')).body.module;
    const changelogRestored = await ownerMutation('/admin/modules/changelog', {
      state: 'enabled',
      expectedRevision: changelogCurrent.revision,
    });
    assert.equal(changelogRestored.status, 200);
    assert.equal(changelogRestored.body.module.schedule, null);
    report('schedule: fail-closed pre-state and bounded cache switch at the reviewed activation instant');

    const docsBeforeFailure = (await browserApi(page, '/admin/modules/docs')).body.module;
    const auditCountBefore = (
      await db.query("SELECT count(*)::int AS count FROM audit_logs WHERE action = 'admin.modules.updated'")
    ).rows[0].count;
    await db.query('REVOKE INSERT (actor_type) ON audit_logs FROM api_admin');
    let failedMutation;
    try {
      failedMutation = await ownerMutation('/admin/modules/docs', {
        state: 'disabled',
        expectedRevision: docsBeforeFailure.revision,
      });
    } finally {
      await db.query('GRANT INSERT (actor_type) ON audit_logs TO api_admin');
    }
    assert.equal(failedMutation.status, 500);
    const docsAfterFailure = (await browserApi(page, '/admin/modules/docs')).body.module;
    assert.equal(docsAfterFailure.state, docsBeforeFailure.state);
    assert.equal(docsAfterFailure.revision, docsBeforeFailure.revision);
    const auditCountAfter = (
      await db.query("SELECT count(*)::int AS count FROM audit_logs WHERE action = 'admin.modules.updated'")
    ).rows[0].count;
    assert.equal(auditCountAfter, auditCountBefore);
    report('audit: module mutation and append-only audit commit or roll back atomically');

    const publicClient = new pg.Client({ connectionString: publicDsn });
    await publicClient.connect();
    try {
      const readable = await publicClient.query(
        'SELECT id, state, dependencies, schedule_at, schedule_state, schedule_before, revision FROM modules ORDER BY id',
      );
      assert.equal(readable.rows.length, 4);
      for (const statement of [
        'SELECT updated_by FROM modules',
        'SELECT updated_at FROM modules',
        "INSERT INTO modules (id, state) VALUES ('forged', 'enabled')",
        "UPDATE modules SET state = 'disabled' WHERE id = 'docs'",
        "DELETE FROM modules WHERE id = 'docs'",
      ]) {
        let failure = null;
        try {
          await publicClient.query(statement);
        } catch (error) {
          failure = error;
        }
        assert.match(String(failure?.message), /permission denied/i, `api_public must reject ${statement}`);
      }
    } finally {
      await publicClient.end();
    }
    const adminClient = new pg.Client({ connectionString: adminDsn });
    await adminClient.connect();
    try {
      for (const statement of [
        "UPDATE modules SET id = 'forged' WHERE id = 'docs'",
        "UPDATE modules SET dependencies = ARRAY['docs'] WHERE id = 'projects'",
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
    report('database: runtime roles cannot write dependencies, identity, timestamps or public rows');

    const finalModules = await browserApi(page, '/admin/modules');
    assert.equal(finalModules.status, 200);
    const finalPublic = await jsonResponse(publicStateUrl);
    assert.ok(finalPublic.modules.every((module) => module.available));
    const finalWeb = await fetch(`${webOrigin}/en`).then((response) => response.text());
    for (const section of ['projects', 'documentation', 'changelog']) {
      assert.ok(finalWeb.includes(`id="${section}"`), `public page must restore ${section}`);
    }
    const serializedAudit = JSON.stringify(
      (await db.query("SELECT action, target_id, metadata FROM audit_logs WHERE action = 'admin.modules.updated'"))
        .rows,
    );
    assert.ok(!/sessionToken|csrfToken|setupToken|invitationToken/.test(serializedAudit));
    assert.equal(
      (await browserApi(editorSession.page, '/auth/session')).status,
      200,
      'the real second-user session remains valid after privileged module changes',
    );
    report('PASS: phase 20 module management, cache, schedule, WebAuthn/RBAC and public surface integration');
  },
);
