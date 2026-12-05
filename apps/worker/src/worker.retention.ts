import { randomUUID } from 'node:crypto';

import { retentionPolicy } from '@orvynd/core';
import { appendAuditLog, enqueueJob, type AuditExecutor } from '@orvynd/database';
import { sql } from 'drizzle-orm';

import { rowsOf, type WorkerExecutor } from './worker.types.js';

export interface RetentionCounts {
  readonly deadLetters: number;
  readonly attempts: number;
  readonly outbox: number;
  readonly jobs: number;
  readonly workerLeases: number;
}

export interface RetentionResult {
  readonly counts: RetentionCounts;
  readonly continuationJobId: string | null;
}

async function deleteCount(executor: WorkerExecutor, statement: ReturnType<typeof sql>): Promise<number> {
  return rowsOf<{ id: string }>(await executor.execute(statement)).length;
}

/**
 * One bounded retention batch. Every statement is allowlisted to Faz 21-owned
 * tables. Active/leased/retry jobs and audit_logs are never candidates.
 */
export async function runRetentionBatch(
  executor: WorkerExecutor,
  currentJobId: string,
  now = new Date(),
): Promise<RetentionResult> {
  const batch = retentionPolicy.batchSize;
  const jobCutoff = new Date(now.getTime() - retentionPolicy.jobRunDays * 86_400_000);
  const deadLetterCutoff = new Date(now.getTime() - retentionPolicy.deadLetterDays * 86_400_000);

  const deadLetters = await deleteCount(
    executor,
    sql`
      DELETE FROM job_dead_letters
      WHERE id IN (
        SELECT id FROM job_dead_letters
        WHERE dead_lettered_at < ${deadLetterCutoff}
        ORDER BY dead_lettered_at, id
        LIMIT ${batch}
      )
      RETURNING id
    `,
  );
  const attempts = await deleteCount(
    executor,
    sql`
      DELETE FROM job_attempts
      WHERE id IN (
        SELECT attempt.id
        FROM job_attempts attempt
        INNER JOIN jobs job ON job.id = attempt.job_id
        WHERE attempt.finished_at IS NOT NULL
          AND attempt.finished_at < ${jobCutoff}
          AND job.state IN ('succeeded', 'dead_lettered', 'skipped')
          AND NOT EXISTS (SELECT 1 FROM job_dead_letters dead WHERE dead.job_id = job.id)
        ORDER BY attempt.finished_at, attempt.id
        LIMIT ${batch}
      )
      RETURNING id
    `,
  );
  const outbox = await deleteCount(
    executor,
    sql`
      DELETE FROM job_outbox
      WHERE id IN (
        SELECT id FROM job_outbox
        WHERE state IN ('published', 'cancelled')
          AND coalesce(published_at, updated_at) < ${jobCutoff}
        ORDER BY coalesce(published_at, updated_at), id
        LIMIT ${batch}
      )
      RETURNING id
    `,
  );
  const jobs = await deleteCount(
    executor,
    sql`
      DELETE FROM jobs
      WHERE id IN (
        SELECT job.id
        FROM jobs job
        WHERE job.state IN ('succeeded', 'dead_lettered', 'skipped')
          AND job.finished_at IS NOT NULL
          AND job.finished_at < ${jobCutoff}
          AND NOT EXISTS (SELECT 1 FROM job_dead_letters dead WHERE dead.job_id = job.id)
        ORDER BY job.finished_at, job.id
        LIMIT ${batch}
      )
      RETURNING id
    `,
  );
  const workerLeases = await deleteCount(
    executor,
    sql`
      DELETE FROM worker_leases
      WHERE name IN (
        SELECT name FROM worker_leases
        WHERE expires_at < ${jobCutoff}
        ORDER BY expires_at, name
        LIMIT ${batch}
      )
      RETURNING name AS id
    `,
  );
  const counts: RetentionCounts = { deadLetters, attempts, outbox, jobs, workerLeases };
  const continuationNeeded =
    deadLetters === batch || attempts === batch || outbox === batch || jobs === batch || workerLeases === batch;

  let continuationJobId: string | null = null;
  if (continuationNeeded) {
    const continuation = await enqueueJob(executor as AuditExecutor, {
      type: 'system.retention.purge',
      idempotencyKey: `job.retention:${currentJobId}:${randomUUID()}`,
      payload: { continuationOf: currentJobId },
    });
    continuationJobId = continuation.id;
  }

  await appendAuditLog(executor as AuditExecutor, {
    action: 'job.retention_completed',
    outcome: 'success',
    actorType: 'system',
    targetType: 'job',
    targetId: currentJobId,
    metadata: {
      jobRunDays: retentionPolicy.jobRunDays,
      deadLetterDays: retentionPolicy.deadLetterDays,
      deadLetters,
      attempts,
      outbox,
      jobs,
      workerLeases,
      continuationJobId,
    },
  });
  return { counts, continuationJobId };
}
