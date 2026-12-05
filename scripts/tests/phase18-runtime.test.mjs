import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (relative) => readFile(path.join(root, relative), 'utf8');

const { permissions, roleDefinitions } = await import(
  pathToFileURL(path.join(root, 'packages/core/dist/index.js')).href
);

function insertedTuples(sql, table) {
  const match = new RegExp(`INSERT INTO ${table} \\([^)]*\\) VALUES\\n([\\s\\S]*?);`).exec(sql);
  assert.ok(match, `missing ${table} seed`);
  return [...match[1].matchAll(/\('([^']+)', '([^']+)'\)/g)].map((entry) => [entry[1], entry[2]]);
}

test('RBAC catalog has five active launch roles and optional inactive infrastructure roles', () => {
  assert.deepEqual(
    roleDefinitions.filter((role) => !role.optional).map((role) => role.id),
    ['owner', 'admin', 'editor', 'release_manager', 'viewer'],
  );
  assert.deepEqual(
    roleDefinitions.filter((role) => role.optional).map((role) => role.id),
    ['moderator', 'support'],
  );
  const owner = roleDefinitions.find((role) => role.id === 'owner');
  const admin = roleDefinitions.find((role) => role.id === 'admin');
  assert.ok(owner && admin);
  for (const permission of [
    'admin:users:manage',
    'admin:roles:manage',
    'admin:security:manage',
    'audit:retention:manage',
    'backup:restore',
  ]) {
    assert.ok(owner.permissions.includes(permission));
    assert.ok(!admin.permissions.includes(permission));
  }
  assert.ok(admin.permissions.includes('content:permanent_delete'));
  assert.ok(
    !roleDefinitions.find((role) => role.id === 'release_manager').permissions.includes('content:permanent_delete'),
  );
});

test('RBAC migration seeds code-reviewed catalog and preserves runtime DB boundaries', async () => {
  const schema = await read('packages/database/src/schema.ts');
  const migration = await read('packages/database/drizzle/0003_unusual_catseye.sql');
  for (const table of ['roles', 'permissions', 'role_permissions', 'admin_role_assignments', 'admin_invitations']) {
    assert.match(schema, new RegExp(`'${table}'`));
    assert.match(migration, new RegExp(`CREATE TABLE "${table}"`));
  }
  assert.match(migration, /admin_users_account_type_valid/);
  assert.match(migration, /account_type.*human.*service/);
  assert.match(migration, /admin_role_assignments_scope_shape/);
  assert.match(
    migration,
    /REVOKE ALL ON TABLE "roles", "permissions", "role_permissions", "admin_role_assignments", "admin_invitations" FROM "api_public", "api_admin", "worker"/,
  );
  assert.match(migration, /GRANT SELECT ON TABLE "roles", "permissions", "role_permissions" TO "api_admin"/);
  assert.match(
    migration,
    /GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "admin_role_assignments", "admin_invitations" TO "api_admin"/,
  );
  assert.doesNotMatch(migration, /GRANT .* TO "api_public"/);
  assert.doesNotMatch(migration, /GRANT .* TO "worker"/);
  assert.match(migration, /\('moderator', 'Moderator', true, false\)/);
  assert.match(migration, /\('support', 'Support', true, false\)/);
  assert.match(migration, /WHERE "account_type" = 'human'/);

  assert.deepEqual(
    insertedTuples(migration, 'permissions').map(([id]) => id),
    [...permissions],
  );
  assert.deepEqual(
    insertedTuples(migration, 'role_permissions'),
    roleDefinitions.flatMap((role) => role.permissions.map((permission) => [role.id, permission])),
  );
});

test('RBAC APIs enforce active MFA, CSRF, global permission and object scope server-side', async () => {
  const controller = await read('apps/api/src/admin/rbac/rbac.controller.ts');
  const guard = await read('apps/api/src/admin/rbac/permission.guard.ts');
  const service = await read('apps/api/src/admin/rbac/access-control.service.ts');
  assert.match(controller, /@AdminPermissionMutationGuards\('admin:users:manage'\)/);
  assert.match(controller, /@AdminPermissionMutationGuards\('admin:roles:manage'\)/);
  assert.match(controller, /@AdminObjectPermissionGuards\('admin:users:read', 'admin_user'\)/);
  assert.match(guard, /AdminAuthGuard, AdminActiveGuard, AdminCsrfGuard, AdminPermissionGuard/);
  assert.match(guard, /permission-denied/);
  assert.match(service, /hasObjectPermission/);
  assert.match(service, /scopeAllows/);
  assert.match(service, /admin\.authz\.object_denied/);
  assert.match(service, /admin\.authz\.denied/);
  assert.match(service, /last-owner-required/);
  assert.match(service, /count\(DISTINCT/);
  assert.match(service, /pg_advisory_xact_lock/);
  assert.match(service, /user_disabled/);
  assert.doesNotMatch(controller, /test-only|bypass|mock|fake/i);
  assert.doesNotMatch(guard, /headers\[['"]x-user|query\[['"]role|body\[['"]role/i);
});

test('invitation enrollment is hashed, single-use and cannot activate a service account', async () => {
  const service = await read('apps/api/src/admin/auth/auth.service.ts');
  const access = await read('apps/api/src/admin/rbac/access-control.service.ts');
  assert.match(access, /keyedHash\(this\.config\.sessionSecret, 'admin-invitation', invitation\)/);
  assert.doesNotMatch(access, /tokenHash:\s*invitation/);
  assert.match(access, /accountType === 'human' \? 'pending' : 'active'/);
  assert.match(service, /accountType !== 'human'/);
  assert.match(service, /gt\(adminInvitations\.expiresAt/);
  assert.match(service, /isNull\(adminInvitations\.usedAt\)/);
  assert.match(service, /set\(\{ usedAt: new Date\(\) \}\)/);
  assert.match(service, /roleId: 'owner'/);
  assert.match(service, /assignments\.length === 0/);
  assert.match(access, /invitationToken: invitation/);
});

test('admin access UI is permission-aware, same-origin and keeps secrets out of browser storage', async () => {
  const accessPage = await read('apps/admin/app/(shell)/access/access-client.tsx');
  const navigation = await read('apps/admin/app/authenticated-security-link.tsx');
  const setup = await read('apps/admin/app/setup/setup-client.tsx');
  const api = await read('apps/admin/app/api-client.ts');
  assert.match(accessPage, /admin:users:read/);
  assert.match(accessPage, /csrfToken/);
  assert.match(accessPage, /invitationToken/);
  assert.match(navigation, /permissions\.includes\('admin:users:read'\)/);
  assert.match(navigation, /href="\/access"/);
  assert.match(setup, /one-time invitation/);
  assert.match(api, /credentials: 'same-origin'/);
  assert.match(api, /X-CSRF-Token/);
  for (const source of [accessPage, navigation, setup, api]) {
    assert.doesNotMatch(source, /localStorage|sessionStorage|Authorization|Bearer/);
  }
});

test('phase 18 has independent runtime and integration quality gates', async () => {
  const packageJson = JSON.parse(await read('package.json'));
  const ci = await read('.github/workflows/ci.yml');
  const verifier = await read('scripts/verify-ci-config.mjs');
  const integration = await read('scripts/tests/phase18-integration.test.mjs');
  const dockerfile = await read('apps/api/Dockerfile');
  const runtimePackage = JSON.parse(await read('apps/api/runtime-package.admin.json'));
  assert.match(
    packageJson.scripts['test:phase18'],
    /@orvynd\/core build && node --test scripts\/tests\/phase18-runtime\.test\.mjs/,
  );
  assert.match(packageJson.scripts['test:phase18:integration'], /phase18-integration\.test\.mjs/);
  assert.match(ci, /pnpm test:phase18/);
  assert.match(ci, /pnpm test:phase18:integration/);
  assert.match(verifier, /'pnpm test:phase18'/);
  assert.match(verifier, /'pnpm test:phase18:integration'/);
  assert.match(integration, /horizontal IDOR denial/);
  assert.match(integration, /vertical escalation denial/);
  assert.match(integration, /last-owner-required/);
  assert.match(integration, /admin_invitations/);
  assert.match(integration, /exact invited identity/);
  assert.match(integration, /expired invitations/);
  assert.match(integration, /cannot be replayed/);
  assert.match(dockerfile, /@orvynd\/core build[\s\S]*@orvynd\/api build:admin/);
  assert.equal(runtimePackage.dependencies['@orvynd/core'], '0.0.0');
});
