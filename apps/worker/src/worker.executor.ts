import {
  getJobDefinition,
  isJobErrorCode,
  isJobType,
  jobBackoffDelayMs,
  jobDispatchDedupeKey,
  validateJobPayload,
  type JobGateMode,
} from '@orvynd/core';
import { appendAuditLog, jobPayloadHash, type AuditExecutor } from '@orvynd/database';
import { sql } from 'drizzle-orm';

import { enforceModuleGate, moduleGateForJobType } from './worker.module-state.js';
import { runRetentionBatch } from './worker.retention.js';
import {
  logSafe,
  nowOf,
  rowsOf,
  type WorkerContext,
  type WorkerExecutor,
  type WorkerJobRow,
  type WorkerTransaction,
} from './worker.types.js';

export const jobLeaseMilliseconds = 30_000;
export const moduleStateCacheKey = 'orvynd:public:modules:state:v1';

export interface JobLease {
  readonly job: WorkerJobRow;
  readonly attempt: number;
  readonly fencingToken: number;
  readonly startedAt: Date;
}

export type LeaseResult =
  | { readonly status: 'leased'; readonly lease: JobLease }
  | { readonly status: 'terminal' | 'stale' | 'not-due' | 'busy' | 'dead-lettered' | 'invalid' };

export class JobExecutionError extends Error {
  override readonly name = 'JobExecutionError';

  constructor(
    readonly code: string,
    readonly retryable: boolean,
  ) {
    super(code);
  }
}

function asDate(value: unknown): Date {
  return value instanceof Date ? value : new Date(String(value));
}

function normalizeJob(row: Record<string, unknown>): WorkerJobRow {
  return {
    id: String(row.id),
    type: String(row.type),
    idempotency_key: String(row.idempotency_key),
    payload_hash: String(row.payload_hash),
    payload: row.payload as Record<string, unknown>,
    state: String(row.state),
    attempt_count: Number(row.attempt_count),
    max_attempts: Number(row.max_attempts),
    next_attempt_at: asDate(row.next_attempt_at),
    revision: Number(row.revision),
    lease_owner: row.lease_owner === null ? null : String(row.lease_owner),
    lease_expires_at: row.lease_expires_at === null ? null : asDate(row.lease_expires_at),
    fencing_token: Number(row.fencing_token),
    module_id: row.module_id === null ? null : String(row.module_id),
    module_revision: row.module_revision === null ? null : Number(row.module_revision),
    replay_of_job_id: row.replay_of_job_id === null ? null : String(row.replay_of_job_id),
    created_at: asDate(row.created_at),
    updated_at: asDate(row.updated_at),
    started_at: row.started_at === null ? null : asDate(row.started_at),
    finished_at: row.finished_at === null ? null : asDate(row.finished_at),
  };
}

async function lockJob(executor: WorkerExecutor, jobId: string): Promise<WorkerJobRow | null> {
  const row = rowsOf<Record<string, unknown>>(
    await executor.execute(sql`select * from jobs where id = ${jobId} for update`),
  )[0];
  return row ? normalizeJob(row) : null;
}

function leaseMatches(job: WorkerJobRow, lease: JobLease): boolean {
  return (
    job.state === 'leased' &&
    job.revision === lease.job.revision &&
    job.lease_owner === lease.job.lease_owner &&
    job.fencing_token === lease.fencingToken
  );
}

function safeErrorCode(error: unknown): string {
  if (error instanceof JobExecutionError && isJobErrorCode(error.code)) return error.code;
  return 'job.handler_failed';
}

function retryable(error: unknown): boolean {
  return !(error instanceof JobExecutionError) || error.retryable;
}

async function appendDeadLetter(
  tx: WorkerTransaction,
  job: WorkerJobRow,
  reason: 'attempts_exhausted' | 'non_retryable' | 'invalid_payload' | 'unsupported_type' | 'lease_expired',
  errorCode: string,
  now: Date,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO job_dead_letters (job_id, reason, error_code, dead_lettered_at)
    VALUES (${job.id}, ${reason}, ${errorCode}, ${now})
    ON CONFLICT (job_id) DO NOTHING
  `);
  await appendAuditLog(tx as unknown as AuditExecutor, {
    action: 'job.dead_lettered',
    outcome: 'failure',
    actorType: 'system',
    targetType: 'job',
    targetId: job.id,
    metadata: {
      jobType: job.type,
      reason,
      errorCode,
      attempt: job.attempt_count,
    },
  });
}

async function deadLetterExpiredLease(tx: WorkerTransaction, job: WorkerJobRow, now: Date): Promise<LeaseResult> {
  const nextRevision = job.revision + 1;
  await tx.execute(sql`
    UPDATE job_attempts
    SET outcome = 'lease_expired', finished_at = ${now}, duration_ms = 0
    WHERE job_id = ${job.id} AND outcome = 'running'
  `);
  await tx.execute(sql`
    UPDATE jobs
    SET state = 'dead_lettered',
        revision = ${nextRevision},
        lease_owner = NULL,
        lease_expires_at = NULL,
        last_error_code = 'job.lease_expired',
        finished_at = ${now},
        updated_at = ${now}
    WHERE id = ${job.id}
  `);
  await appendDeadLetter(tx, { ...job, revision: nextRevision }, 'lease_expired', 'job.lease_expired', now);
  return { status: 'dead-lettered' };
}

/**
 * Acquire one database-authoritative execution lease. The fencing token
 * increments on every takeover, so a stale worker cannot finalize the job.
 */
export async function acquireJobLease(
  context: WorkerContext,
  jobId: string,
  expectedRevision: number,
): Promise<LeaseResult> {
  const now = nowOf(context);
  return context.db.transaction(async (tx) => {
    const job = await lockJob(tx, jobId);
    if (!job) return { status: 'invalid' };
    if (['succeeded', 'dead_lettered', 'skipped'].includes(job.state)) return { status: 'terminal' };
    if (job.revision !== expectedRevision) return { status: 'stale' };
    if (job.state === 'leased') {
      if (!job.lease_expires_at || job.lease_expires_at.getTime() > now.getTime()) return { status: 'busy' };
      if (job.attempt_count >= job.max_attempts) return deadLetterExpiredLease(tx, job, now);
    } else {
      if (job.state !== 'pending' && job.state !== 'retry_wait') return { status: 'stale' };
      if (job.next_attempt_at.getTime() > now.getTime()) return { status: 'not-due' };
    }

    const fencingToken = job.fencing_token + 1;
    const attempt = job.attempt_count + 1;
    if (attempt > job.max_attempts) return deadLetterExpiredLease(tx, job, now);
    const leaseExpiresAt = new Date(now.getTime() + jobLeaseMilliseconds);
    await tx.execute(sql`
      UPDATE job_attempts
      SET outcome = 'lease_expired',
          finished_at = ${now},
          duration_ms = GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (${now} - started_at)) * 1000))::int
      WHERE job_id = ${job.id} AND outcome = 'running'
    `);
    await tx.execute(sql`
      UPDATE jobs
      SET state = 'leased',
          attempt_count = ${attempt},
          lease_owner = ${context.workerId},
          lease_expires_at = ${leaseExpiresAt},
          fencing_token = ${fencingToken},
          started_at = coalesce(started_at, ${now}),
          updated_at = ${now}
      WHERE id = ${job.id}
    `);
    await tx.execute(sql`
      INSERT INTO job_attempts (job_id, attempt, worker_id, fencing_token, outcome, started_at)
      VALUES (${job.id}, ${attempt}, ${context.workerId}, ${fencingToken}, 'running', ${now})
    `);
    logSafe(context, 'job.leased', { jobId: job.id, attempt, fencingToken, type: job.type });
    return {
      status: 'leased',
      lease: {
        job: {
          ...job,
          state: 'leased',
          attempt_count: attempt,
          lease_owner: context.workerId,
          lease_expires_at: leaseExpiresAt,
          fencing_token: fencingToken,
        },
        attempt,
        fencingToken,
        startedAt: now,
      },
    };
  });
}

interface HandlerResult {
  readonly result: Record<string, unknown>;
  readonly audit?: {
    readonly action: string;
    readonly targetType: string;
    readonly targetId: string;
    readonly metadata: Record<string, unknown>;
  };
}

async function runHandler(
  context: WorkerContext,
  tx: WorkerTransaction,
  job: WorkerJobRow,
  now: Date,
): Promise<HandlerResult> {
  if (job.type === 'system.retention.purge') {
    const retention = await runRetentionBatch(tx, job.id, now);
    return {
      result: {
        counts: { ...retention.counts },
        continuationJobId: retention.continuationJobId,
      },
    };
  }
  if (job.type === 'module.cache.invalidate') {
    if (job.module_id === null || job.module_revision === null) {
      throw new JobExecutionError('job.invalid_payload', false);
    }
    if (job.payload.moduleId !== job.module_id || job.payload.revision !== job.module_revision) {
      throw new JobExecutionError('job.invalid_payload', false);
    }
    await context.cache.del(moduleStateCacheKey);
    return { result: { moduleId: job.module_id, revision: job.module_revision, cacheInvalidated: true } };
  }
  throw new JobExecutionError('job.unsupported_type', false);
}

async function finishSkipped(
  tx: WorkerTransaction,
  job: WorkerJobRow,
  lease: JobLease,
  reason: string,
  now: Date,
): Promise<void> {
  await tx.execute(sql`
    UPDATE jobs
    SET state = 'skipped',
        result = ${JSON.stringify({ reason })}::jsonb,
        last_error_code = ${reason},
        lease_owner = NULL,
        lease_expires_at = NULL,
        finished_at = ${now},
        updated_at = ${now}
    WHERE id = ${job.id}
  `);
  await tx.execute(sql`
    UPDATE job_attempts
    SET outcome = 'skipped',
        error_code = ${reason},
        finished_at = ${now},
        duration_ms = ${Math.max(0, now.getTime() - lease.startedAt.getTime())}
    WHERE job_id = ${job.id} AND attempt = ${lease.attempt} AND fencing_token = ${lease.fencingToken}
  `);
}

/** Execute after a successful lease acquisition. */
export async function executeLeasedJob(context: WorkerContext, lease: JobLease): Promise<string> {
  const now = nowOf(context);
  try {
    const definition = getJobDefinition(lease.job.type);
    if (!isJobType(lease.job.type) || !definition) {
      return await failLeasedJob(context, lease, new JobExecutionError('job.unsupported_type', false));
    }
    let payloadValid = true;
    try {
      validateJobPayload(lease.job.type, lease.job.payload);
      if (lease.job.payload_hash !== jobPayloadHash(lease.job.payload)) payloadValid = false;
    } catch {
      payloadValid = false;
    }
    if (!payloadValid) {
      return await failLeasedJob(context, lease, new JobExecutionError('job.invalid_payload', false));
    }

    return await context.db.transaction(async (tx) => {
      const current = await lockJob(tx, lease.job.id);
      if (!current || !leaseMatches(current, lease)) return 'lease-lost';
      const gateMode: JobGateMode = definition.gate ?? moduleGateForJobType(lease.job.type);
      const gate = await enforceModuleGate(tx, current, gateMode, now);
      if (!gate.proceed) {
        await finishSkipped(tx, current, lease, gate.reason, now);
        logSafe(context, 'job.skipped', { jobId: current.id, reason: gate.reason });
        return 'skipped';
      }
      const handled = await runHandler(context, tx, current, now);
      const result = gate.reason === 'available' ? handled.result : { ...handled.result, gate: gate.reason };
      await tx.execute(sql`
        UPDATE jobs
        SET state = 'succeeded',
            result = ${JSON.stringify(result)}::jsonb,
            last_error_code = NULL,
            lease_owner = NULL,
            lease_expires_at = NULL,
            finished_at = ${now},
            updated_at = ${now}
        WHERE id = ${current.id}
      `);
      await tx.execute(sql`
        UPDATE job_attempts
        SET outcome = 'succeeded',
            finished_at = ${now},
            duration_ms = ${Math.max(0, now.getTime() - lease.startedAt.getTime())}
        WHERE job_id = ${current.id} AND attempt = ${lease.attempt} AND fencing_token = ${lease.fencingToken}
      `);
      if (handled.audit) {
        await appendAuditLog(tx as unknown as AuditExecutor, {
          action: handled.audit.action,
          outcome: 'success',
          actorType: 'system',
          targetType: handled.audit.targetType,
          targetId: handled.audit.targetId,
          metadata: handled.audit.metadata,
        });
      }
      logSafe(context, 'job.succeeded', { jobId: current.id, type: current.type });
      return 'succeeded';
    });
  } catch (error) {
    return failLeasedJob(context, lease, error);
  }
}

/** Retry/dead-letter transition; guarded by lease owner, revision and fencing. */
export async function failLeasedJob(context: WorkerContext, lease: JobLease, error: unknown): Promise<string> {
  const now = nowOf(context);
  const errorCode = safeErrorCode(error);
  const retry = retryable(error);
  return context.db.transaction(async (tx) => {
    const current = await lockJob(tx, lease.job.id);
    if (!current || !leaseMatches(current, lease)) return 'lease-lost';
    const attemptsExhausted = current.attempt_count >= current.max_attempts;
    const shouldRetry = retry && !attemptsExhausted;
    const nextRevision = current.revision + 1;
    const outcome = shouldRetry ? 'retry_scheduled' : 'dead_lettered';
    await tx.execute(sql`
      UPDATE job_attempts
      SET outcome = ${outcome},
          error_code = ${errorCode},
          finished_at = ${now},
          duration_ms = ${Math.max(0, now.getTime() - lease.startedAt.getTime())}
      WHERE job_id = ${current.id} AND attempt = ${lease.attempt} AND fencing_token = ${lease.fencingToken}
    `);
    if (shouldRetry) {
      const delay = jobBackoffDelayMs(current.attempt_count, context.random?.() ?? Math.random());
      const availableAt = new Date(now.getTime() + delay);
      await tx.execute(sql`
        UPDATE jobs
        SET state = 'retry_wait',
            revision = ${nextRevision},
            next_attempt_at = ${availableAt},
            last_error_code = ${errorCode},
            lease_owner = NULL,
            lease_expires_at = NULL,
            updated_at = ${now}
        WHERE id = ${current.id}
      `);
      await tx.execute(sql`
        INSERT INTO job_outbox (job_id, job_revision, dedupe_key, payload, available_at)
        VALUES (
          ${current.id},
          ${nextRevision},
          ${jobDispatchDedupeKey(current.id, nextRevision)},
          ${JSON.stringify({ v: 1, jobId: current.id, jobRevision: nextRevision })}::jsonb,
          ${availableAt}
        )
      `);
      logSafe(context, 'job.retry_scheduled', {
        jobId: current.id,
        attempt: current.attempt_count,
        nextRevision,
      });
      return 'retry-scheduled';
    }

    const reason = !retry
      ? errorCode === 'job.invalid_payload'
        ? 'invalid_payload'
        : errorCode === 'job.unsupported_type'
          ? 'unsupported_type'
          : 'non_retryable'
      : 'attempts_exhausted';
    await tx.execute(sql`
      UPDATE jobs
      SET state = 'dead_lettered',
          revision = ${nextRevision},
          last_error_code = ${errorCode},
          lease_owner = NULL,
          lease_expires_at = NULL,
          finished_at = ${now},
          updated_at = ${now}
      WHERE id = ${current.id}
    `);
    await appendDeadLetter(tx, { ...current, revision: nextRevision }, reason, errorCode, now);
    logSafe(context, 'job.dead_lettered', { jobId: current.id, reason, errorCode });
    return 'dead-lettered';
  });
}
