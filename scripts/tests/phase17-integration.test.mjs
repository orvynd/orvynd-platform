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
  const windowsShim = process.platform === 'win32' && command.endsWith('.cmd');
  const result = spawnSync(
    windowsShim ? (process.env.ComSpec ?? 'cmd.exe') : command,
    windowsShim ? ['/d', '/s', '/c', command, ...args] : args,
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

async function nextTotpCode(secret) {
  const counter = Math.floor(Date.now() / 30_000) + 1;
  const waitMs = counter * 30_000 - Date.now() + 1_200;
  if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
  return { code: totp(secret, counter), counter };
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
const requireDocker = process.env.CI === 'true' || process.env.ORVYND_REQUIRE_PHASE17_DOCKER === '1';
if (!dockerAvailable && requireDocker) {
  process.stderr.write('Docker daemon is required for the Phase 17 integration test\n');
  process.exitCode = 1;
}
const skip =
  !dockerAvailable && !requireDocker
    ? 'Docker daemon unavailable; run with ORVYND_REQUIRE_PHASE17_DOCKER=1 to require it'
    : false;

test(
  'private admin Passkey/TOTP/recovery/session flows hold on ephemeral PostgreSQL and Redis',
  { skip, timeout: 1_200_000 },
  async (t) => {
    const suffix = `${process.pid}-${randomBytes(4).toString('hex')}`;
    const postgres = `orvynd-phase17-postgres-${suffix}`;
    const redis = `orvynd-phase17-redis-${suffix}`;
    const temp = mkdtempSync(path.join(tmpdir(), 'orvynd-phase17-it-'));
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
    report(`phase17: ephemeral PostgreSQL=127.0.0.1:${postgresPort} Redis=127.0.0.1:${redisPort}`);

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

    const userRows = await db.query('SELECT id, username, status FROM admin_users');
    assert.deepEqual(userRows.rows, [{ id: userRows.rows[0].id, username: 'owner', status: 'active' }]);
    const userId = userRows.rows[0].id;
    const factor = await db.query(
      `SELECT state, secret_ciphertext, secret_iv, secret_tag, last_used_counter
         FROM admin_totp_factors WHERE user_id = $1`,
      [userId],
    );
    assert.equal(factor.rows.length, 1);
    assert.equal(factor.rows[0].state, 'active');
    assert.ok(!JSON.stringify(factor.rows[0]).includes(manualKey), 'plaintext TOTP seed must not be stored');
    const recoveryRows = await db.query('SELECT code_hash, used_at FROM admin_recovery_codes WHERE user_id = $1', [
      userId,
    ]);
    assert.equal(recoveryRows.rows.length, 10);
    for (const recovery of recoveryCodes) {
      assert.ok(
        recoveryRows.rows.every((row) => row.code_hash !== recovery),
        'plaintext recovery code must not be stored',
      );
    }
    const sessionRows = await db.query('SELECT token_hash, state FROM admin_sessions WHERE user_id = $1', [userId]);
    assert.equal(sessionRows.rows.length, 1);
    assert.equal(sessionRows.rows[0].state, 'active');
    assert.notEqual(sessionRows.rows[0].token_hash, sessionCookie.value);
    const credentialRows = await db.query(
      'SELECT credential_id, public_key, counter FROM admin_webauthn_credentials WHERE user_id = $1',
      [userId],
    );
    assert.equal(credentialRows.rows.length, 1);
    assert.ok(credentialRows.rows[0].public_key.length > 32);

    await page.goto('/security');
    try {
      await page.getByRole('heading', { name: 'Session and passkey security' }).waitFor();
    } catch (error) {
      report(`security browser diagnostics:\n${browserDiagnostics.join('\n')}`);
      report(`security api logs:\n${apiLogs.join('')}`);
      report(`security page body:\n${await page.locator('body').innerText()}`);
      throw error;
    }
    assert.equal(await page.locator('.orvynd-admin-card').count(), 1);
    await cdp.send('WebAuthn.setAutomaticPresenceSimulation', {
      authenticatorId: authenticator.authenticatorId,
      enabled: false,
    });
    const secondAuthenticator = await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: { ...virtualAuthenticatorOptions, transport: 'usb' },
    });
    assert.ok(secondAuthenticator.authenticatorId);
    await page.getByRole('button', { name: 'Add a passkey' }).click();
    try {
      // eslint-disable-next-line no-undef
      await page.waitForFunction(() => document.querySelectorAll('.orvynd-admin-card').length === 2, null, {
        timeout: 45_000,
      });
    } catch (error) {
      report(`passkey browser diagnostics:\n${browserDiagnostics.join('\n')}`);
      report(`passkey api logs:\n${apiLogs.join('')}`);
      report(`passkey page body:\n${await page.locator('body').innerText()}`);
      throw error;
    }
    assert.equal(
      Number(
        (await db.query('SELECT count(*)::int AS count FROM admin_webauthn_credentials WHERE user_id = $1', [userId]))
          .rows[0].count,
      ),
      2,
    );
    report('session: active cookie, CSRF, additional passkey and encrypted factor storage verified');

    const csrf = await browserApi(page, '/auth/session/csrf', { method: 'POST', body: {} });
    assert.equal(csrf.status, 200);
    assert.equal(typeof csrf.body.csrfToken, 'string');
    const noCsrf = await browserApi(page, '/auth/passkeys/options', { method: 'POST', body: {} });
    assert.equal(noCsrf.status, 403);
    assert.equal(noCsrf.body.error, 'invalid-csrf-token');
    const withCsrf = await browserApi(page, '/auth/passkeys/options', {
      method: 'POST',
      body: {},
      csrfToken: csrf.body.csrfToken,
    });
    assert.equal(withCsrf.status, 200);
    assert.equal(typeof withCsrf.body.options.challenge, 'string');
    const safeSessions = await browserApi(page, '/auth/sessions');
    assert.equal(safeSessions.status, 200);
    assert.equal(safeSessions.body.sessions.length, 1);

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Session and passkey security' }).waitFor();
    const logoutCsrf = await browserApi(page, '/auth/session/csrf', { method: 'POST', body: {} });
    assert.equal(logoutCsrf.status, 200);
    assert.equal(
      (await browserApi(page, '/auth/logout', { method: 'POST', body: {} })).status,
      403,
      'logout is a CSRF-protected mutation',
    );
    assert.equal((await browserApi(page, '/auth/session')).status, 200);
    assert.equal(
      (
        await browserApi(page, '/auth/logout', {
          method: 'POST',
          body: {},
          csrfToken: logoutCsrf.body.csrfToken,
        })
      ).status,
      200,
    );
    assert.equal((await browserApi(page, '/auth/session')).status, 401);

    await page.goto('/login');
    await page.getByLabel('Username').fill(username);
    await page.getByRole('button', { name: 'Continue with passkey' }).click();
    await page.getByText('Second factor').waitFor();
    const pendingCookie = (await context.cookies()).find((cookie) => cookie.name === 'orvynd_admin_session');
    assert.ok(pendingCookie);
    assert.notEqual(pendingCookie.value, sessionCookie.value);
    const pendingSession = await browserApi(page, '/auth/session');
    assert.equal(pendingSession.status, 200);
    assert.equal(pendingSession.body.state, 'pending_mfa');
    const pendingDenied = await browserApi(page, '/auth/sessions');
    assert.equal(pendingDenied.status, 403);
    assert.equal(pendingDenied.body.error, 'mfa-required');

    await page.getByLabel('One-time recovery code').check();
    await page.getByRole('textbox', { name: 'Recovery code', exact: true }).fill(recoveryCodes[0]);
    await page.getByRole('button', { name: 'Complete sign in' }).click();
    await page.waitForURL((url) => url.pathname === '/');
    const activeCookie = (await context.cookies()).find((cookie) => cookie.name === 'orvynd_admin_session');
    assert.ok(activeCookie);
    assert.notEqual(activeCookie.value, pendingCookie.value, 'MFA must rotate the session token');

    await context.clearCookies({ name: 'orvynd_admin_session' });
    await context.addCookies([pendingCookie]);
    assert.equal((await browserApi(page, '/auth/session')).status, 401, 'rotated pending token must not remain usable');
    await context.clearCookies({ name: 'orvynd_admin_session' });
    await context.addCookies([activeCookie]);

    await page.goto('/security');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL((url) => url.pathname === '/login');
    await page.getByLabel('Username').fill(username);
    await page.getByRole('button', { name: 'Continue with passkey' }).click();
    await page.getByText('Second factor').waitFor();
    await page.getByLabel('One-time recovery code').check();
    await page.getByRole('textbox', { name: 'Recovery code', exact: true }).fill(recoveryCodes[0]);
    await page.getByRole('button', { name: 'Complete sign in' }).click();
    await page.getByText('The credentials could not be verified.').waitFor();
    assert.equal(
      Number(
        (
          await db.query(
            'SELECT count(*)::int AS count FROM admin_recovery_codes WHERE user_id = $1 AND used_at IS NOT NULL',
            [userId],
          )
        ).rows[0].count,
      ),
      1,
      'recovery code must be single-use',
    );
    report('login: pending-MFA isolation, session rotation and recovery replay rejection verified');

    const nextCode = await nextTotpCode(manualKey);
    await page.getByRole('button', { name: 'Use a different account' }).click();
    await page.getByLabel('Username').fill(username);
    await page.getByRole('button', { name: 'Continue with passkey' }).click();
    await page.getByText('Second factor').waitFor();
    await page.getByRole('radio', { name: 'Authenticator code', exact: true }).check();
    await page.getByRole('textbox', { name: 'Authenticator code', exact: true }).fill(nextCode.code);
    await page.getByRole('button', { name: 'Complete sign in' }).click();
    await page.waitForURL((url) => url.pathname === '/');
    assert.equal(
      Number(
        (
          await db.query('SELECT last_used_counter::int AS counter FROM admin_totp_factors WHERE user_id = $1', [
            userId,
          ])
        ).rows[0].counter,
      ),
      nextCode.counter,
    );

    await page.goto('/security');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL((url) => url.pathname === '/login');
    await page.getByLabel('Username').fill(username);
    await page.getByRole('button', { name: 'Continue with passkey' }).click();
    await page.getByText('Second factor').waitFor();
    await page.getByRole('radio', { name: 'Authenticator code', exact: true }).check();
    await page.getByRole('textbox', { name: 'Authenticator code', exact: true }).fill(nextCode.code);
    await page.getByRole('button', { name: 'Complete sign in' }).click();
    await page.getByText('The credentials could not be verified.').waitFor();

    const lockStatuses = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const result = await browserApi(page, '/auth/mfa/totp', {
        method: 'POST',
        body: { code: '000000' },
      });
      lockStatuses.push(result.status);
    }
    assert.equal(lockStatuses[4], 401, `fifth failure records the lock: ${lockStatuses.join(',')}`);
    assert.equal(lockStatuses[5], 423, `locked account must be rejected: ${lockStatuses.join(',')}`);
    const locked = await db.query('SELECT failed_login_count, locked_until FROM admin_users WHERE id = $1', [userId]);
    assert.ok(locked.rows[0].failed_login_count >= 5);
    assert.ok(locked.rows[0].locked_until instanceof Date);
    const lockAudit = await db.query(
      "SELECT count(*)::int AS count FROM audit_logs WHERE action = 'admin.auth.account_locked' AND actor_id = $1",
      [userId],
    );
    assert.ok(lockAudit.rows[0].count >= 1);
    report('MFA: TOTP success/replay and brute-force lockout verified');

    await db.query(
      "UPDATE admin_sessions SET idle_expires_at = now() - interval '1 minute' WHERE state = 'pending_mfa'",
    );
    assert.equal((await browserApi(page, '/auth/session')).status, 401);
    const expired = await db.query(
      "SELECT state, revoke_reason FROM admin_sessions WHERE user_id = $1 AND revoke_reason = 'expired'",
      [userId],
    );
    assert.ok(expired.rows.length >= 1);

    const audit = await db.query(
      `SELECT action, outcome, correlation_id
         FROM audit_logs
        WHERE actor_id = $1
        ORDER BY occurred_at`,
      [userId],
    );
    assert.ok(audit.rows.some((row) => row.action === 'admin.auth.setup_completed'));
    assert.ok(audit.rows.some((row) => row.action === 'admin.auth.passkey_verified'));
    assert.ok(audit.rows.some((row) => row.action === 'admin.auth.login_succeeded'));
    assert.ok(audit.rows.some((row) => row.action === 'admin.auth.recovery_used'));
    assert.ok(audit.rows.every((row) => typeof row.correlation_id === 'string'));
    assert.ok(audit.rows.every((row) => !JSON.stringify(row).includes(manualKey)));
    report('PASS: phase 17 real Passkey/TOTP/recovery/session/CSRF/lockout/audit integration');
  },
);
