import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (relative) => readFile(path.join(root, relative), 'utf8');

test('module catalog and RBAC expose only reviewed launch-manageable surfaces', async () => {
  const modules = await read('packages/core/src/modules.ts');
  const access = await read('packages/core/src/access.ts');
  const audit = await read('packages/core/src/audit.ts');
  for (const token of [
    "id: 'core'",
    "id: 'projects'",
    "id: 'docs'",
    "id: 'changelog'",
    "dependencies: ['core']",
    'manageable: false',
    'manageable: true',
  ]) {
    assert.ok(modules.includes(token), `catalog missing ${token}`);
  }
  assert.match(modules, /Code-reviewed launch catalog/);
  assert.match(access, /'admin:modules:read'/);
  assert.match(access, /'admin:modules:manage'/);
  assert.match(audit, /'admin\.modules\.updated'/);
  assert.doesNotMatch(modules, /from\s+['"](?:next|react)|process\.env|Date\.now|new Date\(/i);
});

test('migration 0005 seeds reviewed modules and keeps runtime grants least-privilege', async () => {
  const migration = await read('packages/database/drizzle/0005_module_management.sql');
  const schema = await read('packages/database/src/schema.ts');
  for (const token of [
    'CREATE TABLE "modules"',
    "('core', 'enabled', ARRAY[]::text[])",
    "('projects', 'enabled', ARRAY['core']::text[])",
    "('docs', 'enabled', ARRAY['core']::text[])",
    "('changelog', 'enabled', ARRAY['core']::text[])",
    'modules_schedule_shape',
    'modules_revision_bounded',
    'REVOKE ALL ON TABLE "modules" FROM PUBLIC',
    'GRANT SELECT ("id", "state", "dependencies", "schedule_at", "schedule_state", "schedule_before", "revision") ON TABLE "modules" TO "api_public"',
    'GRANT SELECT ON TABLE "modules" TO "api_admin", "worker"',
    'GRANT UPDATE ("state", "schedule_at", "schedule_state", "schedule_before", "revision", "updated_by", "updated_at") ON TABLE "modules" TO "api_admin"',
  ]) {
    assert.ok(migration.includes(token), `migration missing ${token}`);
  }
  assert.doesNotMatch(migration, /GRANT[^"]*ON TABLE "modules" TO "api_public"[^"]*updated_by/i);
  assert.doesNotMatch(migration, /GRANT (?:INSERT|DELETE|TRUNCATE) ON TABLE "modules"/);
  assert.doesNotMatch(migration, /GRANT UPDATE \([^)]*"(?:id|dependencies)"[^)]*\)/);
  assert.match(schema, /export const modules = pgTable\(/);
  assert.match(schema, /index\('modules_schedule_idx'\)/);
});

test('admin module mutation requires permission, CSRF, expected revision, transaction and audit', async () => {
  const controller = await read('apps/api/src/admin/modules/modules.controller.ts');
  const service = await read('apps/api/src/admin/modules/modules.service.ts');
  const module = await read('apps/api/src/admin/modules/modules.module.ts');
  const auth = await read('apps/api/src/admin/auth/auth.module.ts');
  const app = await read('apps/api/src/admin/admin-app.module.ts');
  assert.match(controller, /@AdminPermissionGuards\('admin:modules:read'\)/);
  assert.match(controller, /@AdminPermissionMutationGuards\('admin:modules:manage'\)/);
  assert.match(service, /pg_advisory_xact_lock\(\$\{moduleMutationLockId\}\)/);
  assert.match(service, /expectedRevision/);
  assert.match(service, /revision-conflict/);
  assert.match(service, /recordInTransaction\(/);
  assert.match(service, /'admin\.modules\.updated'/);
  assert.match(service, /createModuleRegistry\(/);
  assert.match(service, /isManageableModule\(/);
  assert.match(service, /this\.redis\.delete\(publicModuleStateCacheKey\)/);
  assert.match(service, /PostgreSQL is authoritative/);
  assert.match(module, /imports: \[AuthModule, RbacModule\]/);
  assert.match(auth, /exports: \[[\s\S]*ADMIN_REDIS[\s\S]*AdminRedisService/);
  assert.match(app, /ModulesModule/);
});

test('public module state is server-resolved, fail-closed and cache-bounded', async () => {
  const service = await read('apps/api/src/public/modules/module-state.service.ts');
  const controller = await read('apps/api/src/public/modules/module-state.controller.ts');
  const runtime = await read('apps/api/src/runtime/module-state.ts');
  const app = await read('apps/api/src/public/public-app.module.ts');
  const publicMain = await read('apps/api/src/public-main.ts');
  for (const token of [
    'publicModuleStateCacheKey',
    'createModuleRegistry',
    'listModuleAvailability',
    'fallbackPayload',
    'Math.min(30_000, scheduleTtl)',
    'loadFromDatabase',
    'PostgreSQL remains authoritative',
  ]) {
    assert.ok(service.includes(token), `public state missing ${token}`);
  }
  assert.match(controller, /@Controller\('modules'\)/);
  assert.match(controller, /@Get\('state'\)/);
  assert.match(runtime, /orvynd:public:modules:state:v1/);
  assert.match(app, /PublicModulesModule/);
  assert.doesNotMatch(publicMain, /admin/i);
  assert.doesNotMatch(service, /admin-|ADMIN_|secret|token/i);
});

test('public web consumes only the safe API projection and hides unavailable surfaces', async () => {
  const state = await read('apps/web/app/module-state.ts');
  const shell = await read('apps/web/app/site-shell.tsx');
  const page = await read('apps/web/app/[locale]/(site)/page.tsx');
  const layout = await read('apps/web/app/[locale]/(site)/layout.tsx');
  const env = await read('infra/runtime/env/web.env');
  assert.match(state, /ORVYND_PUBLIC_API_INTERNAL_ORIGIN/);
  assert.match(state, /\/api\/v1\/modules\/state/);
  assert.match(state, /cache: 'no-store'/);
  assert.match(state, /projects: false, docs: false, changelog: false/);
  assert.doesNotMatch(state, /@orvynd\/database|ioredis|pg|api-admin|admin_modules/i);
  assert.match(shell, /availability\[item\.surface\]/);
  assert.match(page, /availability\.projects/);
  assert.match(page, /availability\.docs/);
  assert.match(page, /availability\.changelog/);
  assert.match(layout, /dynamic = 'force-dynamic'/);
  assert.match(env, /ORVYND_PUBLIC_API_INTERNAL_ORIGIN=http:\/\/api-public:3020/);
});

test('public API runtime packages database dependencies without admin code or secrets', async () => {
  const dockerfile = await read('apps/api/Dockerfile');
  const runtimePackage = JSON.parse(await read('apps/api/runtime-package.public.json'));
  const tsconfig = JSON.parse(await read('apps/api/tsconfig.public.build.json'));
  for (const dependency of ['@orvynd/config', '@orvynd/core', '@orvynd/database', 'drizzle-orm', 'ioredis', 'pg']) {
    assert.equal(runtimePackage.dependencies[dependency] !== undefined, true, `missing ${dependency}`);
  }
  assert.equal(runtimePackage.dependencies['@simplewebauthn/server'], undefined);
  assert.match(dockerfile, /@orvynd\/core build/);
  assert.match(dockerfile, /@orvynd\/database build/);
  assert.deepEqual(tsconfig.include, ['src/public-main.ts', 'src/public/**/*.ts', 'src/runtime/**/*.ts']);
  assert.doesNotMatch(tsconfig.include.join('\n'), /src\/admin/);
});

test('admin modules UI is permission aware and keeps credentials out of browser storage', async () => {
  const client = await read('apps/admin/app/(shell)/modules/modules-client.tsx');
  const link = await read('apps/admin/app/authenticated-security-link.tsx');
  const apiClient = await read('apps/admin/app/api-client.ts');
  assert.match(client, /admin:modules:read/);
  assert.match(client, /admin:modules:manage/);
  assert.match(client, /expectedRevision: module\.revision/);
  assert.match(client, /\/auth\/session\/csrf/);
  assert.match(client, /method: 'PUT'/);
  assert.match(link, /admin:modules:read/);
  assert.match(link, /href="\/modules"/);
  assert.match(apiClient, /revision-conflict/);
  assert.doesNotMatch(client, /localStorage|sessionStorage|Authorization|Bearer/);
});

test('phase 20 commands and CI gates are registered in order', async () => {
  const packageJson = JSON.parse(await read('package.json'));
  const ci = await read('.github/workflows/ci.yml');
  const verifier = await read('scripts/verify-ci-config.mjs');
  assert.match(packageJson.scripts['test:phase20'], /phase20-runtime\.test\.mjs/);
  assert.match(packageJson.scripts['test:phase20:integration'], /phase20-integration\.test\.mjs/);
  assert.match(packageJson.scripts['test:security'], /pnpm test:phase20/);
  for (const token of ['pnpm test:phase20', 'pnpm test:phase20:integration']) {
    assert.ok(ci.includes(token), `CI missing ${token}`);
    assert.ok(verifier.includes(`'${token}'`), `CI verifier missing ${token}`);
  }
});
