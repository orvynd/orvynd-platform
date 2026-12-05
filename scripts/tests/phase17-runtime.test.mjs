import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (relative) => readFile(path.join(root, relative), 'utf8');

test('admin identity schema uses encrypted MFA, hashed recovery, opaque sessions and least privilege', async () => {
  const schema = await read('packages/database/src/schema.ts');
  const migration = await read('packages/database/drizzle/0002_demonic_the_renegades.sql');
  for (const table of [
    'admin_users',
    'admin_webauthn_credentials',
    'admin_totp_factors',
    'admin_recovery_codes',
    'admin_sessions',
  ]) {
    assert.match(schema, new RegExp(`'${table}'`));
    assert.match(migration, new RegExp(`CREATE TABLE "${table}"`));
  }
  assert.match(schema, /secretCiphertext/);
  assert.match(schema, /codeHash/);
  assert.match(schema, /tokenHash/);
  assert.match(schema, /bigint\('counter', \{ mode: 'number' \}\)/);
  assert.match(migration, /REVOKE ALL ON TABLE .* FROM "api_public", "api_admin", "worker"/);
  assert.match(migration, /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE .* TO "api_admin"/);
  assert.doesNotMatch(migration, /GRANT .* TO "api_public"/);
  assert.doesNotMatch(migration, /GRANT .* TO "worker"/);
});

test('admin auth uses real WebAuthn, TOTP, recovery and rotating opaque sessions without bypass', async () => {
  const service = await read('apps/api/src/admin/auth/auth.service.ts');
  const crypto = await read('apps/api/src/admin/auth/auth.crypto.ts');
  const config = await read('apps/api/src/admin/auth/auth.config.ts');
  const controller = await read('apps/api/src/admin/auth/auth.controller.ts');
  assert.match(service, /verifyAuthenticationResponse/);
  assert.match(service, /verifyRegistrationResponse/);
  assert.match(service, /requireUserVerification: true/);
  assert.match(service, /rateLimit\('setup-start'/);
  assert.match(service, /randomToken\(\)/);
  assert.match(service, /state: 'pending_mfa'/);
  assert.match(service, /state: 'active'/);
  assert.match(crypto, /aes-256-gcm/);
  assert.match(crypto, /timingSafeEqual/);
  assert.match(crypto, /verifyTotpCode/);
  assert.match(config, /ORVYND_ADMIN_SESSION_FILE/);
  assert.match(config, /ORVYND_MFA_KEY_FILE/);
  assert.match(config, /ORVYND_ADMIN_SETUP_FILE/);
  assert.ok(config.includes("'admin.orvynd.com'"));
  assert.match(controller, /Set-Cookie/);
  assert.match(controller, /@AdminMutationGuards\(\)/);
  assert.doesNotMatch(service, /bypass|test-only|mock|fake/i);
  assert.doesNotMatch(controller, /localStorage|query\.token|sessionToken.*body/i);
});

test('public and admin runtime dependency and secret boundaries remain separated', async () => {
  const publicPackage = JSON.parse(await read('apps/api/runtime-package.public.json'));
  const adminPackage = JSON.parse(await read('apps/api/runtime-package.admin.json'));
  const publicTsconfig = await read('apps/api/tsconfig.public.build.json');
  const adminTsconfig = await read('apps/api/tsconfig.admin.build.json');
  const publicMain = await read('apps/api/src/public-main.ts');
  assert.equal(publicPackage.dependencies['@orvynd/config'], '0.0.0');
  assert.equal(publicPackage.dependencies['@orvynd/core'], '0.0.0');
  assert.equal(publicPackage.dependencies['@orvynd/database'], '0.0.0');
  assert.equal(publicPackage.dependencies['@simplewebauthn/server'], undefined);
  assert.equal(publicPackage.dependencies['@orvynd/api-admin-runtime'], undefined);
  assert.ok(adminPackage.dependencies['@simplewebauthn/server']);
  assert.ok(adminPackage.dependencies['@orvynd/database']);
  assert.ok(!publicTsconfig.includes('src/admin'));
  assert.ok(adminTsconfig.includes('src/admin/**/*.ts'));
  assert.ok(!publicMain.includes('admin'));
});

test('phase 10 migration gate derives head and checks privileged table boundaries', async () => {
  const integration = await read('scripts/tests/phase10-integration.test.mjs');
  assert.match(integration, /migrationHead/);
  assert.match(integration, /String\(migrationHead\)/);
  assert.match(integration, /admin_users/);
  assert.match(integration, /admin_webauthn_credentials/);
});

test('admin UI keeps credentials out of browser storage and uses same-origin APIs', async () => {
  const api = await read('apps/admin/app/api-client.ts');
  const setup = await read('apps/admin/app/setup/setup-client.tsx');
  const login = await read('apps/admin/app/login/login-client.tsx');
  const security = await read('apps/admin/app/(shell)/security/security-client.tsx');
  assert.match(api, /credentials: 'same-origin'/);
  assert.match(api, /X-CSRF-Token/);
  assert.match(setup, /startRegistration/);
  assert.match(login, /startAuthentication/);
  assert.match(security, /startRegistration/);
  for (const source of [api, setup, login, security]) {
    assert.doesNotMatch(source, /localStorage|sessionStorage|Authorization|Bearer/);
  }
  assert.match(setup, /method="post"/);
  assert.match(login, /method="post"/);
});

test('admin container builds the database dependency and CI enforces both Phase 17 gates', async () => {
  const dockerfile = await read('apps/api/Dockerfile');
  const controller = await read('apps/api/src/admin/auth/auth.controller.ts');
  const ci = await read('.github/workflows/ci.yml');
  const verifier = await read('scripts/verify-ci-config.mjs');
  assert.match(dockerfile, /pnpm --filter @orvynd\/database build/);
  assert.match(controller, /@Post\('logout'\)\s+@HttpCode\(200\)\s+@AdminMutationGuards\(\)/);
  assert.doesNotMatch(controller, /@Post\('logout'\)\s+@HttpCode\(200\)\s+@AdminSessionGuards\(\)/);
  assert.match(ci, /pnpm test:phase17/);
  assert.match(ci, /pnpm test:phase17:integration/);
  assert.match(verifier, /'pnpm test:phase17'/);
  assert.match(verifier, /'pnpm test:phase17:integration'/);
});
