import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { chmodSync, cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

const dockerInfo = run('docker', ['info', '--format', '{{.ServerVersion}}']);
const dockerAvailable = dockerInfo.status === 0;
const requireDocker = process.env.CI === 'true' || process.env.ORVYND_REQUIRE_PHASE19_DOCKER === '1';
if (!dockerAvailable && requireDocker) {
  process.stderr.write('Docker daemon is required for the Phase 19 integration test\n');
  process.exitCode = 1;
}
const skip =
  !dockerAvailable && !requireDocker
    ? 'Docker daemon unavailable; run with ORVYND_REQUIRE_PHASE19_DOCKER=1 to require it'
    : false;

test(
  'real append-only audit, transactional mutation and multi-user RBAC hold on ephemeral PostgreSQL/Redis',
  { skip, timeout: 1_200_000 },
  async (t) => {
    const suffix = `${process.pid}-${randomBytes(4).toString('hex')}`;
    const postgres = `orvynd-phase19-postgres-${suffix}`;
    const redis = `orvynd-phase19-redis-${suffix}`;
    const temp = mkdtempSync(path.join(tmpdir(), 'orvynd-phase19-it-'));
    chmodSync(temp, 0o755);
    const children = [];
    let browser;
    let resourcesCreated = false;

    t.after(async () => {
      if (browser) await browser.close().catch(() => undefined);
      for (const child of children) {
        if (child.exitCode === null) child.kill('SIGTERM');
      }
      if (resourcesCreated) {
        run('docker', ['rm', '--force', postgres, redis]);
      }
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
    report(`phase19: ephemeral PostgreSQL=127.0.0.1:${postgresPort} Redis=127.0.0.1:${redisPort}`);

    const bootstrapDsn = `postgresql://orvynd_bootstrap:${postgresPassword}@127.0.0.1:${postgresPort}/orvynd`;
    const migrationDsn = `postgresql://orvynd_migration:${rolePasswords.migration}@127.0.0.1:${postgresPort}/orvynd`;
    const adminDsn = `postgresql://api_admin:${rolePasswords.apiAdmin}@127.0.0.1:${postgresPort}/orvynd`;
    const adminRedis = `redis://api_admin:${redisPasswords.apiAdmin}@127.0.0.1:${redisPort}/0`;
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

    const [apiPort, adminPort] = await Promise.all([freePort(), freePort()]);
    const sessionSecretFile = writeSecret('admin-session', randomBytes(48).toString('base64url'));
    const mfaKeyFile = writeSecret('mfa-master-key', randomBytes(48).toString('base64url'));
    const setupTokenFile = writeSecret('setup-token', randomBytes(40).toString('base64url'));
    const databaseUrlFile = writeSecret('api-admin-database-url', adminDsn);
    const redisUrlFile = writeSecret('api-admin-redis-url', adminRedis);

    const apiEnv = {
      ...process.env,
      NODE_ENV: 'test',
      ORVYND_TEST_ENVIRONMENT: '1',
      ORVYND_RUNTIME_IDENTITY: 'api-admin',
      ORVYND_API_HOST: '127.0.0.1',
      ORVYND_ADMIN_API_PORT: String(apiPort),
      ORVYND_DATABASE_URL_FILE: databaseUrlFile,
      ORVYND_REDIS_URL_FILE: redisUrlFile,
      ORVYND_ADMIN_SESSION_FILE: sessionSecretFile,
      ORVYND_MFA_KEY_FILE: mfaKeyFile,
      ORVYND_ADMIN_SETUP_FILE: setupTokenFile,
      ORVYND_ADMIN_WEBAUTHN_RP_ID: 'localhost',
      ORVYND_ADMIN_WEBAUTHN_ORIGIN: `http://localhost:${adminPort}`,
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
      if (api.exitCode !== null) {
        throw new Error(`api-admin exited:\n${apiLogs.join('')}`);
      }
      const response = await fetch(`http://127.0.0.1:${apiPort}/api/v1/health/live`);
      return response.ok;
    }, 'api-admin readiness');
    assert.equal(
      await fetch(`http://127.0.0.1:${apiPort}/api/v1/auth/session`).then((response) => response.status),
      401,
      'unauthenticated session access must fail',
    );
    const badOrigin = await fetch(`http://127.0.0.1:${apiPort}/api/v1/auth/login/options`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://attacker.invalid' },
      body: JSON.stringify({ username: 'owner' }),
    });
    assert.equal(badOrigin.status, 403, 'cross-origin login must fail before a ceremony is created');

    const adminOrigin = `http://localhost:${adminPort}`;
    const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
    const adminBuild = run(pnpm, ['--filter', '@orvynd/admin', 'build'], {
      timeout: 600_000,
      env: { ORVYND_ADMIN_API_INTERNAL_ORIGIN: `http://127.0.0.1:${apiPort}` },
    });
    assert.equal(adminBuild.status, 0, `admin build failed:\n${adminBuild.stdout}\n${adminBuild.stderr}`);
    cpSync('apps/admin/.next/static', 'apps/admin/.next/standalone/apps/admin/.next/static', {
      recursive: true,
    });
    const adminLogs = [];
    const admin = spawn(process.execPath, ['apps/admin/.next/standalone/apps/admin/server.js'], {
      cwd: root,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOSTNAME: '0.0.0.0',
        PORT: String(adminPort),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.push(admin);
    admin.stdout.on('data', (chunk) => adminLogs.push(chunk.toString()));
    admin.stderr.on('data', (chunk) => adminLogs.push(chunk.toString()));
    await wait(async () => {
      if (admin.exitCode !== null) throw new Error(`admin web exited:\n${adminLogs.join('')}`);
      const response = await fetch(`http://127.0.0.1:${adminPort}/login`);
      return response.ok;
    }, 'admin web readiness');

    browser = await chromium.launch({
      headless: true,
      args: ['--host-resolver-rules=MAP localhost 127.0.0.1'],
    });
    const context = await browser.newContext({ baseURL: adminOrigin });
    const page = await context.newPage();
    const browserDiagnostics = [];
    page.on('console', (message) => browserDiagnostics.push(`console:${message.type()}: ${message.text()}`));
    page.on('pageerror', (error) => browserDiagnostics.push(`pageerror: ${error.stack ?? error.message}`));
    page.on('response', (response) => {
      if (response.url().includes('/api/')) {
        browserDiagnostics.push(`response: ${response.status()} ${response.request().method()} ${response.url()}`);
      }
    });
    const cdp = await context.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const virtualAuthenticatorOptions = {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    };
    const authenticator = await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: virtualAuthenticatorOptions,
    });
    assert.ok(authenticator.authenticatorId);

    const username = 'owner';
    const setupToken = await (async () => {
      const { readFileSync } = await import('node:fs');
      return readFileSync(setupTokenFile, 'utf8').trim();
    })();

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
      report(`page body:\n${await page.locator('body').innerText()}`);
      throw error;
    }
    const manualKey = (await page.locator('.orvynd-admin-secret code').innerText()).trim();
    await page.getByRole('textbox', { name: 'Authenticator code', exact: true }).fill(totp(manualKey));
    await page.getByRole('button', { name: 'Verify authenticator' }).click();
    await page.getByText('Store these recovery codes now').waitFor();
    const recoveryCodes = (await page.locator('.orvynd-admin-recovery code').allInnerTexts()).map((code) =>
      code.trim(),
    );
    assert.equal(recoveryCodes.length, 10);
    assert.equal(new Set(recoveryCodes).size, 10);
    await page.getByLabel('I stored all ten recovery codes in a private offline location.').check();
    await page.getByRole('button', { name: 'Continue to passkey' }).click();
    await page.getByRole('button', { name: 'Create passkey and finish' }).click();
    await page.waitForURL((url) => url.pathname === '/', { timeout: 45_000 });
    report('enrollment: setup token, TOTP, recovery codes and virtual passkey completed');

    let cookies = await context.cookies();
    let sessionCookie = cookies.find((cookie) => cookie.name === 'orvynd_admin_session');
    assert.ok(sessionCookie, 'setup must issue an opaque session cookie');
    assert.equal(sessionCookie.httpOnly, true);
    assert.equal(sessionCookie.sameSite, 'Strict');
    assert.equal(sessionCookie.secure, false, 'test-only WebAuthn over localhost must not set Secure');

    const db = new pg.Client({ connectionString: bootstrapDsn });
    await db.connect();
    t.after(async () => {
      await db.end().catch(() => undefined);
    });

    const ownerId = (await db.query("SELECT id FROM admin_users WHERE username = 'owner' LIMIT 1")).rows[0].id;
    const ownerAuthorization = await browserApi(page, '/auth/session');
    assert.equal(ownerAuthorization.status, 200);
    assert.deepEqual(ownerAuthorization.body.authorization.roles, ['owner']);
    assert.ok(ownerAuthorization.body.authorization.permissions.includes('admin:roles:manage'));
    assert.ok(ownerAuthorization.body.authorization.permissions.includes('backup:restore'));
    assert.equal((await browserApi(page, '/admin/rbac/catalog')).status, 200);
    assert.equal((await browserApi(page, '/admin/rbac/users')).status, 200);

    const ownerCsrf = await browserApi(page, '/auth/session/csrf', { method: 'POST', body: {} });
    assert.equal(ownerCsrf.status, 200);
    const ownerCsrfToken = ownerCsrf.body.csrfToken;
    assert.equal(typeof ownerCsrfToken, 'string');

    const editorInput = {
      username: 'editor',
      displayName: 'Editor User',
      roles: ['editor'],
      accountType: 'human',
    };
    assert.equal(
      (await browserApi(page, '/admin/rbac/users', { method: 'POST', body: editorInput })).status,
      403,
      'RBAC mutations require CSRF even for an Owner',
    );
    const optionalRole = await browserApi(page, '/admin/rbac/users', {
      method: 'POST',
      body: { ...editorInput, username: 'moderator', roles: ['moderator'] },
      csrfToken: ownerCsrfToken,
    });
    assert.equal(optionalRole.status, 400);
    assert.equal(optionalRole.body.error, 'invalid-input');

    const createdEditor = await browserApi(page, '/admin/rbac/users', {
      method: 'POST',
      body: editorInput,
      csrfToken: ownerCsrfToken,
    });
    assert.equal(createdEditor.status, 201);
    assert.equal(createdEditor.body.user.status, 'pending');
    assert.deepEqual(createdEditor.body.user.roles, ['editor']);
    assert.equal(typeof createdEditor.body.invitationToken, 'string');
    assert.ok(createdEditor.body.invitationToken.length >= 32);
    const editorId = createdEditor.body.user.id;
    const invitationRows = await db.query('SELECT token_hash, used_at FROM admin_invitations WHERE user_id = $1', [
      editorId,
    ]);
    assert.equal(invitationRows.rows.length, 1);
    assert.notEqual(invitationRows.rows[0].token_hash, createdEditor.body.invitationToken);
    assert.equal(invitationRows.rows[0].used_at, null);

    const serviceInput = {
      username: 'buildbot',
      displayName: 'Build Bot',
      roles: ['viewer'],
      accountType: 'service',
    };
    const createdService = await browserApi(page, '/admin/rbac/users', {
      method: 'POST',
      body: serviceInput,
      csrfToken: ownerCsrfToken,
    });
    assert.equal(createdService.status, 201);
    assert.equal(createdService.body.user.status, 'active');
    assert.equal(createdService.body.invitationToken, null);
    const serviceRows = await db.query(
      `SELECT u.account_type,
              (SELECT count(*)::int FROM admin_invitations i WHERE i.user_id = u.id) AS invitations,
              (SELECT count(*)::int FROM admin_webauthn_credentials c WHERE c.user_id = u.id) AS credentials
         FROM admin_users u WHERE u.id = $1`,
      [createdService.body.user.id],
    );
    assert.deepEqual(serviceRows.rows[0], { account_type: 'service', invitations: 0, credentials: 0 });
    const serviceSetup = await browserApi(page, '/auth/setup/start', {
      method: 'POST',
      body: {
        setupToken: randomBytes(40).toString('base64url'),
        username: serviceInput.username,
        displayName: serviceInput.displayName,
      },
    });
    assert.equal(serviceSetup.status, 401, 'service accounts cannot enroll an interactive credential');

    const identityInvite = await browserApi(page, '/admin/rbac/users', {
      method: 'POST',
      body: { username: 'exactidentity', displayName: 'Exact Identity', roles: ['viewer'] },
      csrfToken: ownerCsrfToken,
    });
    assert.equal(identityInvite.status, 201);
    const wrongIdentity = await browserApi(page, '/auth/setup/start', {
      method: 'POST',
      body: {
        setupToken: identityInvite.body.invitationToken,
        username: 'exactidentity',
        displayName: 'Wrong Identity',
      },
    });
    assert.equal(wrongIdentity.status, 401, 'invitations require the exact invited identity');
    const unusedMismatch = await db.query('SELECT used_at FROM admin_invitations WHERE user_id = $1', [
      identityInvite.body.user.id,
    ]);
    assert.equal(unusedMismatch.rows[0].used_at, null);

    const expiringInvite = await browserApi(page, '/admin/rbac/users', {
      method: 'POST',
      body: { username: 'expiredinvite', displayName: 'Expired Invite', roles: ['viewer'] },
      csrfToken: ownerCsrfToken,
    });
    assert.equal(expiringInvite.status, 201);
    await db.query("UPDATE admin_invitations SET expires_at = now() - interval '1 minute' WHERE user_id = $1", [
      expiringInvite.body.user.id,
    ]);
    const expired = await browserApi(page, '/auth/setup/start', {
      method: 'POST',
      body: {
        setupToken: expiringInvite.body.invitationToken,
        username: 'expiredinvite',
        displayName: 'Expired Invite',
      },
    });
    assert.equal(expired.status, 401, 'expired invitations cannot start enrollment');
    report(
      'RBAC: owner authorization, invitation storage, optional role rejection and service account boundary verified',
    );

    async function enrollInvitedUser(invitation, invitedUsername, invitedDisplayName, label) {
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
      await invitedPage.getByLabel('Username').fill(invitedUsername);
      await invitedPage.getByLabel('Display name').fill(invitedDisplayName);
      await invitedPage.getByRole('button', { name: 'Continue' }).click();
      try {
        await invitedPage.getByText('Add this key to an authenticator application').waitFor();
      } catch (error) {
        report(`${label} setup diagnostics:\n${diagnostics.join('\n')}`);
        report(`${label} setup api logs:\n${apiLogs.join('')}`);
        report(`${label} setup page:\n${await invitedPage.locator('body').innerText()}`);
        throw error;
      }
      const invitedManualKey = (await invitedPage.locator('.orvynd-admin-secret code').innerText()).trim();
      await invitedPage.getByRole('textbox', { name: 'Authenticator code', exact: true }).fill(totp(invitedManualKey));
      await invitedPage.getByRole('button', { name: 'Verify authenticator' }).click();
      await invitedPage.getByText('Store these recovery codes now').waitFor();
      const invitedRecoveryCodes = (await invitedPage.locator('.orvynd-admin-recovery code').allInnerTexts()).map(
        (code) => code.trim(),
      );
      assert.equal(invitedRecoveryCodes.length, 10);
      await invitedPage.getByLabel('I stored all ten recovery codes in a private offline location.').check();
      await invitedPage.getByRole('button', { name: 'Continue to passkey' }).click();
      await invitedPage.getByRole('button', { name: 'Create passkey and finish' }).click();
      await invitedPage.waitForURL((url) => url.pathname === '/', { timeout: 45_000 });
      const invitedCookie = (await invitedContext.cookies()).find((cookie) => cookie.name === 'orvynd_admin_session');
      assert.ok(invitedCookie);
      return { context: invitedContext, page: invitedPage, cookie: invitedCookie, manualKey: invitedManualKey };
    }

    const editorSession = await enrollInvitedUser(
      createdEditor.body.invitationToken,
      editorInput.username,
      editorInput.displayName,
      'editor',
    );
    const editorCookieAfterSetup = editorSession.cookie.value;
    const editorAuthorization = await browserApi(editorSession.page, '/auth/session');
    assert.equal(editorAuthorization.status, 200);
    assert.deepEqual(editorAuthorization.body.authorization.roles, ['editor']);
    assert.ok(editorAuthorization.body.authorization.permissions.includes('content:write'));
    assert.ok(!editorAuthorization.body.authorization.permissions.includes('admin:users:read'));
    assert.equal((await browserApi(editorSession.page, '/admin/rbac/users')).status, 403);
    assert.equal((await browserApi(editorSession.page, '/admin/rbac/catalog')).status, 403);
    assert.equal((await browserApi(editorSession.page, '/admin/audit')).status, 403);
    assert.equal(
      await fetch(`http://127.0.0.1:${apiPort}/api/v1/admin/audit`).then((response) => response.status),
      401,
    );
    const editorCsrf = await browserApi(editorSession.page, '/auth/session/csrf', {
      method: 'POST',
      body: {},
    });
    assert.equal(editorCsrf.status, 200);
    const editorCsrfToken = editorCsrf.body.csrfToken;
    const editorCreateDenied = await browserApi(editorSession.page, '/admin/rbac/users', {
      method: 'POST',
      body: { username: 'escalation', displayName: 'Escalation', roles: ['owner'] },
      csrfToken: editorCsrfToken,
    });
    assert.equal(editorCreateDenied.status, 403);
    assert.equal(editorCreateDenied.body.error, 'permission-denied');
    const invitationUsed = await db.query('SELECT used_at FROM admin_invitations WHERE user_id = $1', [editorId]);
    assert.ok(invitationUsed.rows[0].used_at instanceof Date);
    const replayedInvitation = await browserApi(page, '/auth/setup/start', {
      method: 'POST',
      body: {
        setupToken: createdEditor.body.invitationToken,
        username: editorInput.username,
        displayName: editorInput.displayName,
      },
    });
    assert.equal(replayedInvitation.status, 401, 'a completed invitation cannot be replayed');
    report('RBAC: invited Editor enrollment, active session, forced browsing and vertical escalation denial verified');

    const scoped = await browserApi(page, `/admin/rbac/users/${editorId}/roles`, {
      method: 'PUT',
      body: { roles: ['admin'], scope: { type: 'admin_user', id: editorId } },
      csrfToken: ownerCsrfToken,
    });
    assert.equal(scoped.status, 200);
    assert.deepEqual(scoped.body.scope, { type: 'admin_user', id: editorId });
    const editorSelf = await browserApi(editorSession.page, `/admin/rbac/users/${editorId}`);
    assert.equal(editorSelf.status, 200);
    assert.equal(editorSelf.body.user.id, editorId);
    assert.equal((await browserApi(editorSession.page, '/admin/rbac/users')).status, 403);
    const horizontal = await browserApi(editorSession.page, `/admin/rbac/users/${ownerId}`);
    assert.equal(horizontal.status, 404, 'scoped role must not expose another administrator object');
    const objectDenied = await db.query(
      "SELECT count(*)::int AS count FROM audit_logs WHERE actor_id = $1 AND action = 'admin.authz.object_denied'",
      [editorId],
    );
    assert.ok(objectDenied.rows[0].count >= 1);
    report('RBAC: object-scoped access and horizontal IDOR denial verified');

    const promoted = await browserApi(page, `/admin/rbac/users/${editorId}/roles`, {
      method: 'PUT',
      body: { roles: ['admin'] },
      csrfToken: ownerCsrfToken,
    });
    assert.equal(promoted.status, 200);
    const adminAuthorization = await browserApi(editorSession.page, '/auth/session');
    assert.deepEqual(adminAuthorization.body.authorization.roles, ['admin']);
    assert.ok(adminAuthorization.body.authorization.permissions.includes('admin:users:read'));
    assert.ok(!adminAuthorization.body.authorization.permissions.includes('admin:users:manage'));
    assert.equal((await browserApi(editorSession.page, '/admin/rbac/users')).status, 200);
    assert.equal((await browserApi(editorSession.page, '/admin/rbac/catalog')).status, 200);
    const adminMutationDenied = await browserApi(editorSession.page, '/admin/rbac/users', {
      method: 'POST',
      body: { username: 'admincreate', displayName: 'Admin Create', roles: ['viewer'] },
      csrfToken: editorCsrfToken,
    });
    assert.equal(adminMutationDenied.status, 403);
    const adminRoleDenied = await browserApi(editorSession.page, `/admin/rbac/users/${ownerId}/roles`, {
      method: 'PUT',
      body: { roles: ['viewer'] },
      csrfToken: editorCsrfToken,
    });
    assert.equal(adminRoleDenied.status, 403);
    const adminStatusDenied = await browserApi(editorSession.page, `/admin/rbac/users/${ownerId}/status`, {
      method: 'PATCH',
      body: { status: 'disabled' },
      csrfToken: editorCsrfToken,
    });
    assert.equal(adminStatusDenied.status, 403);
    report('RBAC: Admin read-only user/role surface holds; owner-only mutations denied to Admin');

    await db.query('REVOKE INSERT (actor_type) ON audit_logs FROM api_admin');
    let transactionalUserCreated;
    try {
      transactionalUserCreated = await browserApi(page, '/admin/rbac/users', {
        method: 'POST',
        body: { username: 'auditrollback', displayName: 'Audit Rollback', roles: ['viewer'] },
        csrfToken: ownerCsrfToken,
      });
    } finally {
      await db.query('GRANT INSERT (actor_type) ON audit_logs TO api_admin');
    }
    assert.equal(transactionalUserCreated.status, 500);
    const rolledBackUser = await db.query(
      "SELECT count(*)::int AS count FROM admin_users WHERE username = 'auditrollback'",
    );
    assert.equal(rolledBackUser.rows[0].count, 0, 'audit failure must roll back the privileged user mutation');
    const retriedUser = await browserApi(page, '/admin/rbac/users', {
      method: 'POST',
      body: { username: 'auditrollback', displayName: 'Audit Rollback', roles: ['viewer'] },
      csrfToken: ownerCsrfToken,
    });
    assert.equal(retriedUser.status, 201);
    const transactionalAudit = await db.query(
      "SELECT count(*)::int AS count FROM audit_logs WHERE action = 'admin.rbac.user_created' AND target_id = $1",
      [retriedUser.body.user.id],
    );
    assert.equal(transactionalAudit.rows[0].count, 1);
    report('audit: privileged mutation and audit event commit atomically; audit failure fails closed');

    const ownerDemotion = await browserApi(page, `/admin/rbac/users/${ownerId}/roles`, {
      method: 'PUT',
      body: { roles: ['admin'] },
      csrfToken: ownerCsrfToken,
    });
    assert.equal(ownerDemotion.status, 409);
    assert.equal(ownerDemotion.body.error, 'last-owner-required');
    const ownerDisable = await browserApi(page, `/admin/rbac/users/${ownerId}/status`, {
      method: 'PATCH',
      body: { status: 'disabled' },
      csrfToken: ownerCsrfToken,
    });
    assert.equal(ownerDisable.status, 409);
    assert.equal(ownerDisable.body.error, 'cannot-disable-self');
    assert.equal((await browserApi(page, '/auth/session')).status, 200);
    assert.deepEqual((await browserApi(page, '/auth/session')).body.authorization.roles, ['owner']);

    const assignmentRows = await db.query(
      `SELECT role_id, scope_type, scope_id FROM admin_role_assignments
        WHERE user_id = $1 ORDER BY scope_type, scope_id`,
      [editorId],
    );
    assert.deepEqual(assignmentRows.rows, [
      { role_id: 'admin', scope_type: 'admin_user', scope_id: editorId },
      { role_id: 'admin', scope_type: 'global', scope_id: '' },
    ]);
    const roleAudit = await db.query(
      "SELECT count(*)::int AS count FROM audit_logs WHERE actor_id = $1 AND action = 'admin.rbac.roles_changed'",
      [ownerId],
    );
    assert.ok(roleAudit.rows[0].count >= 2);

    const auditRows = await db.query(
      `SELECT actor_type, actor_id, action, target_type, target_id, outcome, correlation_id, metadata
         FROM audit_logs
        WHERE actor_id IN ($1, $2)
        ORDER BY occurred_at DESC, id DESC`,
      [ownerId, editorId],
    );
    assert.ok(auditRows.rows.length >= 6);
    for (const row of auditRows.rows) {
      assert.match(row.actor_type, /^[a-z][a-z0-9_-]{1,31}$/);
      assert.match(row.correlation_id, /^[A-Za-z0-9._:-]{8,128}$/);
      assert.ok(['success', 'failure', 'denied'].includes(row.outcome));
      assert.equal(typeof row.metadata, 'object');
      assert.ok(!JSON.stringify(row.metadata).match(/invitationToken|setupToken|sessionToken|csrfToken/));
    }
    const firstAuditPage = await browserApi(page, '/admin/audit?limit=2');
    assert.equal(firstAuditPage.status, 200);
    assert.equal(firstAuditPage.body.events.length, 2);
    assert.equal(typeof firstAuditPage.body.nextCursor, 'string');
    const secondAuditPage = await browserApi(
      page,
      `/admin/audit?limit=2&cursor=${encodeURIComponent(firstAuditPage.body.nextCursor)}`,
    );
    assert.equal(secondAuditPage.status, 200);
    assert.equal(secondAuditPage.body.events.length, 2);
    const firstPageIds = new Set(firstAuditPage.body.events.map((event) => event.id));
    assert.ok(secondAuditPage.body.events.every((event) => !firstPageIds.has(event.id)));
    const correlation = auditRows.rows.find((row) => row.action === 'admin.rbac.roles_changed').correlation_id;
    const filteredAudit = await browserApi(
      page,
      `/admin/audit?action=admin.rbac.roles_changed&correlationId=${encodeURIComponent(correlation)}`,
    );
    assert.equal(filteredAudit.status, 200);
    assert.ok(filteredAudit.body.events.length >= 1);
    assert.ok(filteredAudit.body.events.every((event) => event.correlationId === correlation));
    assert.equal((await browserApi(page, '/admin/audit?limit=101')).status, 400);
    assert.equal((await browserApi(page, '/admin/audit?correlationId=bad%20id')).status, 400);
    report('audit: correlated events, redaction, permissioned keyset reads and filters verified');
    const auditSecrets = await db.query(
      `SELECT action, metadata::text AS metadata FROM audit_logs
        WHERE actor_id IN ($1, $2)`,
      [ownerId, editorId],
    );
    const serializedAudit = JSON.stringify(auditSecrets.rows);
    assert.ok(!serializedAudit.includes(createdEditor.body.invitationToken));
    assert.ok(!serializedAudit.includes(setupToken));
    assert.ok(
      auditSecrets.rows.every((row) => !/invitationToken|setupToken|sessionToken|csrfToken/.test(row.metadata)),
    );

    for (const [role, password] of [
      ['api_admin', rolePasswords.apiAdmin],
      ['worker', rolePasswords.worker],
    ]) {
      const client = new pg.Client({
        connectionString: `postgresql://${role}:${password}@127.0.0.1:${postgresPort}/orvynd`,
      });
      await client.connect();
      try {
        const correlation = `phase19-${role}-append`;
        await client.query(
          `INSERT INTO audit_logs (actor_type, action, outcome, correlation_id)
           VALUES ('system', 'admin.auth.logout', 'success', $1)`,
          [correlation],
        );
        assert.equal(
          (await client.query('SELECT count(*)::int AS count FROM audit_logs WHERE correlation_id = $1', [correlation]))
            .rows[0].count,
          1,
        );
        for (const statement of [
          `INSERT INTO audit_logs (id, actor_type, action, outcome) VALUES (gen_random_uuid(), 'system', 'admin.auth.logout', 'success')`,
          `INSERT INTO audit_logs (occurred_at, actor_type, action, outcome) VALUES (now(), 'system', 'admin.auth.logout', 'success')`,
          "UPDATE audit_logs SET outcome = 'failure'",
          'DELETE FROM audit_logs',
          'TRUNCATE audit_logs',
        ]) {
          let failure = null;
          try {
            await client.query(statement);
          } catch (error) {
            failure = error;
          }
          assert.ok(failure, `${role} must reject ${statement}`);
          assert.match(String(failure.message), /permission denied|append-only/i);
        }
        let invalidOutcome = null;
        try {
          await client.query(
            "INSERT INTO audit_logs (actor_type, action, outcome) VALUES ('system', 'admin.auth.logout', 'forged')",
          );
        } catch (error) {
          invalidOutcome = error;
        }
        assert.match(String(invalidOutcome?.message), /audit_logs_outcome_valid/);
      } finally {
        await client.end();
      }
    }
    const publicClient = new pg.Client({
      connectionString: `postgresql://api_public:${rolePasswords.apiPublic}@127.0.0.1:${postgresPort}/orvynd`,
    });
    await publicClient.connect();
    try {
      for (const statement of [
        'SELECT count(*) FROM audit_logs',
        "INSERT INTO audit_logs (actor_type, action, outcome) VALUES ('system', 'admin.auth.logout', 'success')",
      ]) {
        let failure = null;
        try {
          await publicClient.query(statement);
        } catch (error) {
          failure = error;
        }
        assert.ok(failure, `api_public must reject ${statement}`);
        assert.match(String(failure.message), /permission denied/i);
      }
    } finally {
      await publicClient.end();
    }
    report('audit: runtime column privileges and append-only/check constraints hold in PostgreSQL');
    assert.equal(
      (await browserApi(editorSession.page, '/auth/session')).status,
      200,
      'role updates apply to the existing session without forged principals',
    );
    assert.ok(editorCookieAfterSetup.length >= 32, 'enrollment must issue an opaque browser session token');
    report('RBAC: owner continuity, immutable audit evidence and live session authorization verified');
    report('PASS: phase 19 real append-only audit, correlation, transaction and multi-user RBAC integration');
  },
);
