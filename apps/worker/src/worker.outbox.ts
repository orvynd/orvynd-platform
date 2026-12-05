import { bullmqJobId, outboxBackoffDelayMs, parseJobQueueEnvelope, type JobQueueEnvelope } from '@orvynd/core';
import { sql } from 'drizzle-orm';

import { logSafe, nowOf, rowsOf, type WorkerContext, type WorkerExecutor } from './worker.types.js';

export const outboxLeaseMilliseconds = 30_000;

interface OutboxRow {
  readonly id: string;
  readonly job_id: string;
  readonly job_revision: number;
  readonly payload: Record<string, unknown>;
  readonly state: string;
  readonly publish_attempts: number;
  readonly lease_owner: string;
  readonly fencing_token: number;
}

export interface DispatchQueue {
  add(
    name: string,
    data: JobQueueEnvelope,
    options: {
      readonly jobId: string;
      readonly attempts: number;
      readonly removeOnComplete: boolean;
      readonly removeOnFail: boolean;
    },
  ): Promise<unknown>;
}

async function claimOutbox(context: WorkerContext, limit: number): Promise<OutboxRow[]> {
  const now = nowOf(context);
  const expiresAt = new Date(now.getTime() + outboxLeaseMilliseconds);
  const result = await context.db.execute(sql`
    WITH candidates AS (
      SELECT id
      FROM job_outbox
      WHERE (state = 'pending' AND available_at <= ${now})
         OR (state = 'publishing' AND lease_expires_at <= ${now})
      ORDER BY available_at, id
      FOR UPDATE SKIP LOCKED
      LIMIT ${limit}
    )
    UPDATE job_outbox outbox
    SET state = 'publishing',
        lease_owner = ${context.workerId},
        lease_expires_at = ${expiresAt},
        fencing_token = outbox.fencing_token + 1,
        publish_attempts = outbox.publish_attempts + 1,
        updated_at = ${now}
    FROM candidates
    WHERE outbox.id = candidates.id
    RETURNING
      outbox.id,
      outbox.job_id,
      outbox.job_revision,
      outbox.payload,
      outbox.state,
      outbox.publish_attempts,
      outbox.lease_owner,
      outbox.fencing_token
  `);
  return rowsOf<Record<string, unknown>>(result).map((row) => ({
    id: String(row.id),
    job_id: String(row.job_id),
    job_revision: Number(row.job_revision),
    payload: row.payload as Record<string, unknown>,
    state: String(row.state),
    publish_attempts: Number(row.publish_attempts),
    lease_owner: String(row.lease_owner),
    fencing_token: Number(row.fencing_token),
  }));
}

async function markPublished(context: WorkerContext, row: OutboxRow): Promise<void> {
  const now = nowOf(context);
  await context.db.execute(sql`
    UPDATE job_outbox
    SET state = 'published',
        published_at = ${now},
        lease_owner = NULL,
        lease_expires_at = NULL,
        last_error_code = NULL,
        updated_at = ${now}
    WHERE id = ${row.id}
      AND state = 'publishing'
      AND lease_owner = ${row.lease_owner}
      AND fencing_token = ${row.fencing_token}
  `);
}

async function releaseOutbox(context: WorkerContext, row: OutboxRow, errorCode: string): Promise<void> {
  const now = nowOf(context);
  const availableAt = new Date(now.getTime() + outboxBackoffDelayMs(row.publish_attempts, context.random?.()));
  await context.db.execute(sql`
    UPDATE job_outbox
    SET state = 'pending',
        available_at = ${availableAt},
        lease_owner = NULL,
        lease_expires_at = NULL,
        last_error_code = ${errorCode},
        updated_at = ${now}
    WHERE id = ${row.id}
      AND state = 'publishing'
      AND lease_owner = ${row.lease_owner}
      AND fencing_token = ${row.fencing_token}
  `);
}

async function cancelOutbox(context: WorkerContext, row: OutboxRow, errorCode: string): Promise<void> {
  const now = nowOf(context);
  await context.db.execute(sql`
    UPDATE job_outbox
    SET state = 'cancelled',
        lease_owner = NULL,
        lease_expires_at = NULL,
        last_error_code = ${errorCode},
        updated_at = ${now}
    WHERE id = ${row.id}
      AND state = 'publishing'
      AND lease_owner = ${row.lease_owner}
      AND fencing_token = ${row.fencing_token}
  `);
}

async function dispatchOne(context: WorkerContext, queue: DispatchQueue, row: OutboxRow): Promise<void> {
  const envelope = parseJobQueueEnvelope(row.payload);
  if (!envelope || envelope.jobId !== row.job_id || envelope.jobRevision !== row.job_revision) {
    await cancelOutbox(context, row, 'job.invalid_outbox');
    return;
  }
  const job = rowsOf<{ state: string; revision: number; next_attempt_at: Date }>(
    await context.db.execute(sql`
      SELECT state, revision, next_attempt_at
      FROM jobs
      WHERE id = ${row.job_id}
    `),
  )[0];
  if (!job || job.revision !== row.job_revision || ['succeeded', 'dead_lettered', 'skipped'].includes(job.state)) {
    await cancelOutbox(context, row, 'job.stale_outbox');
    return;
  }
  if (new Date(job.next_attempt_at).getTime() > nowOf(context).getTime()) {
    const now = nowOf(context);
    await context.db.execute(sql`
      UPDATE job_outbox
      SET state = 'pending',
          available_at = ${new Date(job.next_attempt_at)},
          lease_owner = NULL,
          lease_expires_at = NULL,
          updated_at = ${now}
      WHERE id = ${row.id}
        AND state = 'publishing'
        AND lease_owner = ${row.lease_owner}
        AND fencing_token = ${row.fencing_token}
    `);
    return;
  }

  await queue.add('execute', envelope, {
    jobId: bullmqJobId(envelope.jobId, envelope.jobRevision),
    attempts: 1,
    removeOnComplete: true,
    removeOnFail: true,
  });
  await markPublished(context, row);
  logSafe(context, 'outbox.published', {
    jobId: row.job_id,
    revision: row.job_revision,
    publishAttempts: row.publish_attempts,
  });
}

export async function dispatchOutboxBatch(context: WorkerContext, queue: DispatchQueue, limit = 25): Promise<number> {
  const rows = await claimOutbox(context, limit);
  for (const row of rows) {
    try {
      await dispatchOne(context, queue, row);
    } catch (error) {
      await releaseOutbox(context, row, 'redis.unavailable');
      logSafe(context, 'outbox.retry_scheduled', {
        jobId: row.job_id,
        revision: row.job_revision,
        publishAttempts: row.publish_attempts,
        error: error instanceof Error ? error.name : 'unknown',
      });
    }
  }
  return rows.length;
}

/**
 * Redis is not authoritative. If its queue data disappeared after an outbox
 * row was marked published, a due job is made dispatchable again with the same
 * stable BullMQ ID; old-generation rows are cancelled.
 */
export async function reconcileOutbox(context: WorkerContext, now = nowOf(context)): Promise<void> {
  await context.db.execute(sql`
    UPDATE job_outbox outbox
    SET state = 'cancelled',
        lease_owner = NULL,
        lease_expires_at = NULL,
        last_error_code = 'job.stale_outbox',
        updated_at = ${now}
    FROM jobs job
    WHERE outbox.job_id = job.id
      AND outbox.state IN ('pending', 'publishing')
      AND (outbox.job_revision <> job.revision OR job.state IN ('succeeded', 'dead_lettered', 'skipped'))
  `);
  await context.db.execute(sql`
    UPDATE job_outbox outbox
    SET state = 'pending',
        available_at = ${now},
        lease_owner = NULL,
        lease_expires_at = NULL,
        updated_at = ${now}
    FROM jobs job
    WHERE outbox.job_id = job.id
      AND outbox.state = 'published'
      AND outbox.job_revision = job.revision
      AND (
        (job.state IN ('pending', 'retry_wait') AND job.next_attempt_at <= ${now})
        OR (job.state = 'leased' AND job.lease_expires_at <= ${now})
      )
      AND outbox.published_at <= ${new Date(now.getTime() - outboxLeaseMilliseconds)}
  `);
}

export async function outboxCounts(executor: WorkerExecutor): Promise<Record<string, number>> {
  const rows = rowsOf<{ state: string; count: number }>(
    await executor.execute(sql`
      SELECT state, count(*)::int AS count
      FROM job_outbox
      GROUP BY state
    `),
  );
  return Object.fromEntries(rows.map((row) => [row.state, Number(row.count)]));
}

export function outboxLeaseOwner(workerId: string): string {
  return workerId.slice(0, 128);
}
