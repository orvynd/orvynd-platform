import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (relative) => readFile(path.join(root, relative), 'utf8');

test('audit kernel uses a reviewed action catalog, correlation validation and redacted bounded metadata', async () => {
  const core = await read('packages/core/src/audit.ts');
  const database = await read('packages/database/src/audit.ts');
  assert.match(core, /export const auditActions = \[/);
  assert.match(core, /sensitiveKey/);
  assert.match(core, /maxAuditMetadataBytes/);
  assert.match(core, /isAuditAction/);
  assert.match(core, /isAuditCorrelationId/);
  assert.doesNotMatch(core, /Buffer\./);
  assert.match(database, /appendAuditLog/);
  assert.match(database, /sanitizeAuditMetadata/);
  assert.match(database, /normalizeAuditCorrelationId\(event\.correlationId, randomUUID\(\)\)/);
  assert.doesNotMatch(database, /id:\s*event|occurredAt:\s*event/);
});

test('migration narrows runtime inserts to columns and adds checks/indexes without weakening triggers', async () => {
  const migration = await read('packages/database/drizzle/0004_audit_append_only.sql');
  const foundation = await read('packages/database/drizzle/0001_audit_foundation.sql');
  const schema = await read('packages/database/src/schema.ts');
  for (const token of [
    'audit_logs_occurred_id_idx',
    'audit_logs_correlation_idx',
    'audit_logs_actor_type_valid',
    'audit_logs_action_valid',
    'audit_logs_outcome_valid',
    'audit_logs_correlation_id_valid',
    'audit_logs_metadata_object_bounded',
    'GRANT SELECT ON TABLE "audit_logs" TO "api_admin", "worker"',
    'GRANT INSERT ("actor_type", "actor_id", "action", "target_type", "target_id", "outcome", "correlation_id", "metadata") ON TABLE "audit_logs" TO "api_admin", "worker"',
  ]) {
    assert.ok(migration.includes(token), `migration missing ${token}`);
  }
  assert.match(migration, /REVOKE ALL ON TABLE "audit_logs" FROM "api_public", "api_admin", "worker"/);
  assert.doesNotMatch(migration, /GRANT INSERT ON TABLE "audit_logs"/);
  assert.doesNotMatch(migration, /TO "api_public"/);
  assert.match(foundation, /BEFORE UPDATE OR DELETE ON "audit_logs"/);
  assert.match(foundation, /BEFORE TRUNCATE ON "audit_logs"/);
  assert.match(schema, /audit_logs_correlation_id_valid/);
  assert.match(schema, /audit_logs_metadata_object_bounded/);
});

test('all privileged mutation and auth audit writers use the shared append path', async () => {
  const auth = await read('apps/api/src/admin/auth/auth.service.ts');
  const audit = await read('apps/api/src/admin/audit/audit.service.ts');
  const access = await read('apps/api/src/admin/rbac/access-control.service.ts');
  assert.match(auth, /appendAuditLog\(/);
  assert.doesNotMatch(auth, /db\.insert\(auditLogs\)/);
  assert.match(audit, /recordInTransaction\(/);
  assert.match(audit, /appendAuditLog\(transaction/);
  for (const action of [
    'admin.rbac.user_created',
    'admin.rbac.invitation_reissued',
    'admin.rbac.roles_changed',
    'admin.rbac.user_status_changed',
  ]) {
    assert.match(access, new RegExp(`recordInTransaction\\(tx, '${action.replaceAll('.', '\\.')}'`));
  }
});

test('audit read endpoint is permission guarded and keyset bounded', async () => {
  const controller = await read('apps/api/src/admin/audit/audit.controller.ts');
  const query = await read('apps/api/src/admin/audit/audit-query.service.ts');
  assert.match(controller, /@AdminPermissionGuards\('audit:read'\)/);
  assert.match(query, /limit < 1 \|\| limit > 100/);
  assert.match(query, /orderBy\(desc\(auditLogs\.occurredAt\), desc\(auditLogs\.id\)\)/);
  assert.match(query, /encodeCursor/);
  assert.match(query, /decodeCursor/);
  assert.doesNotMatch(controller, /Post\(|Put\(|Patch\(|Delete\(/);
});

test('database runtime image builds the new core dependency', async () => {
  const dockerfile = await read('infra/database/Dockerfile');
  const runtimePackage = JSON.parse(await read('packages/database/runtime-package.json'));
  assert.match(dockerfile, /@orvynd\/core build[\s\S]*@orvynd\/database build/);
  assert.equal(runtimePackage.dependencies['@orvynd/core'], '0.0.0');
});

test('phase 19 commands and CI gates are registered', async () => {
  const packageJson = JSON.parse(await read('package.json'));
  const ci = await read('.github/workflows/ci.yml');
  const verifier = await read('scripts/verify-ci-config.mjs');
  assert.match(packageJson.scripts['test:phase19'], /@orvynd\/core build && node --test/);
  assert.match(packageJson.scripts['test:phase19:integration'], /phase19-integration\.test\.mjs/);
  assert.match(ci, /pnpm test:phase19/);
  assert.match(ci, /pnpm test:phase19:integration/);
  assert.match(verifier, /'pnpm test:phase19'/);
  assert.match(verifier, /'pnpm test:phase19:integration'/);
});
