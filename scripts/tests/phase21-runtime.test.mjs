import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (relative) => readFile(path.join(root, relative), 'utf8');

test('job catalog is code-reviewed, idempotent and module-safe', async () => {
  const jobs = await read('packages/core/src/jobs.ts');
  const index = await read('packages/core/src/index.ts');
  const audit = await read('packages/core/src/audit.ts');
  for (const token of [
    "'system.retention.purge'",
    "'module.cache.invalidate'",
    'canonicalizeJobPayload',
    'parseJobQueueEnvelope',
    'bullmqJobId',
    'jobReplayIdempotencyKey',
    'retentionPolicy',
    'retentionTables',
    'jobRunDays: 30',
    'deadLetterDays: 90',
  ]) {
    assert.ok(jobs.includes(token), `jobs contract missing ${token}`);
  }
  assert.match(jobs, /Retention is allowlist-only and explicitly excludes audit_logs/);
  assert.doesNotMatch(jobs, /retentionTables\s*=\s*\[[^\]]*audit_logs/s);
  assert.match(index, /retentionPolicy/);
  assert.match(index, /moduleScheduleActivationIdempotencyKey/);
  for (const action of ["'admin.jobs.replayed'", "'job.dead_lettered'", "'job.retention_completed'"]) {
    assert.ok(audit.includes(action), `audit action ${action} is not reviewed`);
  }
});

test('migration 0006 adds authoritative job control with additive least-privilege grants', async () => {
  const migration = await read('packages/database/drizzle/0006_jobs_scheduler_retention.sql');
  const schema = await read('packages/database/src/schema.ts');
  const journal = JSON.parse(await read('packages/database/drizzle/meta/_journal.json'));
  for (const table of ['jobs', 'job_outbox', 'job_attempts', 'job_dead_letters', 'worker_leases']) {
    assert.ok(migration.includes(`CREATE TABLE "${table}"`), `missing ${table}`);
    assert.ok(schema.includes(`'${table}'`), `schema missing ${table}`);
  }
  assert.equal(journal.entries.at(-1).tag, '0006_jobs_scheduler_retention');
  assert.ok(
    migration.includes('GRANT SELECT ON TABLE "jobs", "job_outbox", "job_attempts", "job_dead_letters" TO "api_admin"'),
  );
  assert.ok(
    migration.includes(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "jobs", "job_outbox", "job_attempts", "job_dead_letters", "worker_leases" TO "worker"',
    ),
  );
  assert.ok(
    migration.includes(
      'GRANT UPDATE ("replay_state", "replay_count", "replayed_at", "replayed_by", "replay_job_id") ON TABLE "job_dead_letters" TO "api_admin"',
    ),
  );
  assert.doesNotMatch(migration, /GRANT[^\n]+ON TABLE "modules" TO "worker"/i);
  assert.doesNotMatch(migration, /GRANT[^\n]*audit_logs[^\n]*TO[^\n]*(?:DELETE|UPDATE)/i);
});

test('enqueue helper writes job and outbox atomically without worker row privileges', async () => {
  const database = await read('packages/database/src/jobs.ts');
  const modules = await read('apps/api/src/admin/modules/modules.service.ts');
  assert.match(database, /ON CONFLICT \(type, idempotency_key\) DO NOTHING/);
  assert.match(database, /INSERT INTO job_outbox/);
  assert.match(database, /payload_hash/);
  assert.doesNotMatch(database, /FOR UPDATE/);
  assert.match(modules, /enqueueJob\(transaction/);
  assert.match(modules, /moduleInvalidationIdempotencyKey/);
  assert.match(modules, /invalidationJobId: invalidation\.id/);
  assert.match(modules, /this\.redis\.delete\(publicModuleStateCacheKey\)/);
});

test('worker uses BullMQ only for dispatch and PostgreSQL for leases, retries and dead letters', async () => {
  const runtime = await read('apps/worker/src/worker.runtime.ts');
  const outbox = await read('apps/worker/src/worker.outbox.ts');
  const executor = await read('apps/worker/src/worker.executor.ts');
  const scheduler = await read('apps/worker/src/worker.scheduler.ts');
  const moduleState = await read('apps/worker/src/worker.module-state.ts');
  const main = await read('apps/worker/src/main.ts');
  for (const token of ['prefix: queuePrefix', "'orvynd:queue'", 'new Worker(', 'new Queue(']) {
    assert.ok(runtime.includes(token), `worker runtime missing ${token}`);
  }
  assert.match(runtime, /http: false/);
  assert.doesNotMatch(runtime, /listen\(/);
  assert.match(main, /createApplicationContext/);
  assert.doesNotMatch(main, /create\([^)]*\).*listen|app\.listen/);
  for (const token of ['FOR UPDATE SKIP LOCKED', 'bullmqJobId', 'job_outbox', 'published_at', 'reconcileOutbox']) {
    assert.ok(outbox.includes(token), `outbox missing ${token}`);
  }
  assert.match(outbox, /job\.state = 'leased' AND job\.lease_expires_at <=/);
  assert.match(outbox, /job\.state IN \('pending', 'retry_wait'\)/);
  assert.match(outbox, /job_revision <> job\.revision/);
  assert.match(outbox, /\['succeeded', 'dead_lettered', 'skipped'\]/);
  for (const token of [
    'fencing_token',
    'jobBackoffDelayMs',
    'job_dead_letters',
    'lease_owner',
    'retry_wait',
    'appendAuditLog',
  ]) {
    assert.ok(executor.includes(token), `executor missing ${token}`);
  }
  assert.match(scheduler, /worker_leases/);
  assert.match(scheduler, /dailyRetentionKey/);
  assert.match(moduleState, /moduleMutationLockId/);
  assert.match(moduleState, /listModuleAvailability/);
  assert.match(moduleState, /createModuleRegistry/);
});

test('retention is bounded, allowlisted, excludes audit logs and retains dead letters longer', async () => {
  const retention = await read('apps/worker/src/worker.retention.ts');
  for (const token of [
    'retentionPolicy.jobRunDays',
    'retentionPolicy.deadLetterDays',
    'retentionPolicy.batchSize',
    'DELETE FROM job_dead_letters',
    'DELETE FROM job_attempts',
    'DELETE FROM job_outbox',
    'DELETE FROM jobs',
    'DELETE FROM worker_leases',
    'continuationJobId',
    "action: 'job.retention_completed'",
  ]) {
    assert.ok(retention.includes(token), `retention missing ${token}`);
  }
  assert.doesNotMatch(retention, /DELETE FROM audit_logs|TRUNCATE|DROP TABLE/i);
  assert.match(retention, /state IN \('succeeded', 'dead_lettered', 'skipped'\)/);
  assert.match(retention, /NOT EXISTS \(SELECT 1 FROM job_dead_letters/);
});

test('admin replay requires RBAC, CSRF and fresh single-use TOTP in the replay transaction', async () => {
  const controller = await read('apps/api/src/admin/jobs/jobs.controller.ts');
  const service = await read('apps/api/src/admin/jobs/jobs.service.ts');
  const auth = await read('apps/api/src/admin/auth/auth.service.ts');
  const app = await read('apps/api/src/admin/admin-app.module.ts');
  assert.match(controller, /@AdminPermissionGuards\('admin:jobs:read'\)/);
  assert.match(controller, /@AdminPermissionMutationGuards\('admin:jobs:replay'\)/);
  assert.match(controller, /dead-letters\/:id\/replay/);
  assert.match(service, /jobReplayIdempotencyKey/);
  assert.match(service, /consumeFreshTotp\(tx/);
  assert.match(service, /enqueueJob\(tx/);
  assert.match(service, /recordInTransaction\(tx, 'admin\.jobs\.replayed'/);
  assert.match(service, /replay_state = 'replayed'/);
  assert.match(auth, /consumeFreshTotp\(/);
  assert.match(auth, /last_used_counter < \$\{counter\}/);
  assert.match(auth, /job-replay-totp/);
  assert.match(app, /JobsModule/);
  assert.doesNotMatch(service, /mfaVerifiedAt|rotateSession|lastLoginAt|clearFailures/);
});

test('admin jobs UI is permission-aware, uses fresh CSRF and stores no credentials', async () => {
  const client = await read('apps/admin/app/(shell)/jobs/jobs-client.tsx');
  const link = await read('apps/admin/app/authenticated-security-link.tsx');
  const apiClient = await read('apps/admin/app/api-client.ts');
  assert.match(client, /admin:jobs:read/);
  assert.match(client, /admin:jobs:replay/);
  assert.match(client, /\/auth\/session\/csrf/);
  assert.match(client, /\/admin\/jobs\/dead-letters\/\$\{deadLetterId\}\/replay/);
  assert.match(client, /autoComplete="one-time-code"/);
  assert.match(link, /admin:jobs:read/);
  assert.match(link, /href="\/jobs"/);
  assert.match(apiClient, /dead-letter-already-replayed/);
  assert.doesNotMatch(client, /localStorage|sessionStorage|Authorization|Bearer/);
});

test('worker runtime packaging and Redis ACL include durable job dependencies only', async () => {
  const runtimePackage = JSON.parse(await read('apps/worker/runtime-package.json'));
  const dockerfile = await read('apps/worker/Dockerfile');
  const smoke = await read('scripts/smoke-foundation.ps1');
  const roles = await read('packages/database/src/roles.ts');
  const acl = await read('packages/database/src/redis-acl.ts');
  for (const dependency of [
    '@nestjs/common',
    '@nestjs/core',
    '@orvynd/config',
    '@orvynd/core',
    '@orvynd/database',
    'bullmq',
    'drizzle-orm',
    'ioredis',
    'pg',
    'reflect-metadata',
    'rxjs',
  ]) {
    assert.ok(runtimePackage.dependencies[dependency], `worker runtime missing ${dependency}`);
  }
  for (const build of [
    '@orvynd/config build',
    '@orvynd/core build',
    '@orvynd/database build',
    '@orvynd/worker build',
  ]) {
    assert.ok(dockerfile.includes(build), `worker Docker build missing ${build}`);
  }
  assert.match(roles, /orvynd:public:modules:\*/);
  assert.match(roles, /orvynd:public:modules:state:v1/);
  assert.match(acl, /REDIS_RUNTIME_KEY_PATTERNS\.worker/);
  assert.doesNotMatch(acl, /~orvynd:public:modules:\*/);
  assert.match(acl, /BullMQ performs a one-time server capability check with INFO/);
  assert.match(acl, /\['\+info'\]/);
  assert.doesNotMatch(roles, /worker:[^\n]*orvynd:admin:/);
  assert.match(smoke, /data-services-unavailable/);
  assert.match(smoke, /synthetic-database-password\|synthetic-redis-password/);
});

test('phase 21 commands and CI gates are registered in order', async () => {
  const packageJson = JSON.parse(await read('package.json'));
  const ci = await read('.github/workflows/ci.yml');
  const verifier = await read('scripts/verify-ci-config.mjs');
  assert.match(packageJson.scripts['test:phase21'], /phase21-runtime\.test\.mjs/);
  assert.match(packageJson.scripts['test:phase21:integration'], /phase21-integration\.test\.mjs/);
  assert.match(packageJson.scripts['test:phase21:integration'], /@orvynd\/worker build/);
  assert.match(packageJson.scripts['test:security'], /pnpm test:phase21/);
  for (const token of ['pnpm test:phase21', 'pnpm test:phase21:integration']) {
    assert.ok(ci.includes(token), `CI missing ${token}`);
    assert.ok(verifier.includes(`'${token}'`), `CI verifier missing ${token}`);
  }
});
