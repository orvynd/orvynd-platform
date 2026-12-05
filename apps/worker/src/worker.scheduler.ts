import { moduleScheduleActivationIdempotencyKey } from '@orvynd/core';
import { enqueueJob, type AuditExecutor } from '@orvynd/database';
import { sql } from 'drizzle-orm';

import { logSafe, nowOf, rowsOf, type WorkerContext } from './worker.types.js';

export const schedulerLeaseMilliseconds = 30_000;
export const schedulerIntervalMilliseconds = 5_000;

async function acquireSchedulerLease(context: WorkerContext): Promise<boolean> {
  const now = nowOf(context);
  const expiresAt = new Date(now.getTime() + schedulerLeaseMilliseconds);
  const rows = rowsOf<{ fencing_token: number }>(
    await context.db.execute(sql`
      INSERT INTO worker_leases (name, owner_id, fencing_token, acquired_at, renewed_at, expires_at)
      VALUES ('scheduler', ${context.workerId}, 1, ${now}, ${now}, ${expiresAt})
      ON CONFLICT (name) DO UPDATE
      SET owner_id = excluded.owner_id,
          fencing_token = worker_leases.fencing_token + 1,
          acquired_at = CASE
            WHEN worker_leases.owner_id = excluded.owner_id THEN worker_leases.acquired_at
            ELSE ${now}
          END,
          renewed_at = ${now},
          expires_at = ${expiresAt}
      WHERE worker_leases.expires_at <= ${now} OR worker_leases.owner_id = ${context.workerId}
      RETURNING fencing_token
    `),
  );
  return rows.length > 0;
}

export function dailyRetentionKey(now: Date): string {
  return `system.retention.purge:${now.toISOString().slice(0, 10)}`;
}

async function enqueueRetention(context: WorkerContext, now: Date): Promise<void> {
  await enqueueJob(context.db as unknown as AuditExecutor, {
    type: 'system.retention.purge',
    idempotencyKey: dailyRetentionKey(now),
    payload: {},
  });
}

async function enqueueDueModuleSchedules(context: WorkerContext, now: Date): Promise<void> {
  const due = rowsOf<{ id: string; revision: number; schedule_at: Date }>(
    await context.db.execute(sql`
      SELECT id, revision, schedule_at
      FROM modules
      WHERE state = 'scheduled' AND schedule_at <= ${now}
      ORDER BY schedule_at, id
      LIMIT 100
    `),
  );
  for (const row of due) {
    const revision = Number(row.revision);
    const scheduleAt = new Date(row.schedule_at).toISOString();
    await enqueueJob(context.db as unknown as AuditExecutor, {
      type: 'module.cache.invalidate',
      idempotencyKey: moduleScheduleActivationIdempotencyKey(row.id, revision, scheduleAt),
      payload: { moduleId: row.id, revision },
      moduleId: row.id,
      moduleRevision: revision,
    });
  }
}

/** One scheduler tick. Only the database lease leader enqueues schedules. */
export async function runSchedulerTick(context: WorkerContext): Promise<boolean> {
  if (!(await acquireSchedulerLease(context))) return false;
  const now = nowOf(context);
  await enqueueRetention(context, now);
  await enqueueDueModuleSchedules(context, now);
  logSafe(context, 'scheduler.tick', { at: now.toISOString() });
  return true;
}

export async function schedulerLeader(executor: WorkerContext['db']): Promise<string | null> {
  const rows = rowsOf<{ owner_id: string }>(
    await executor.execute(sql`
      SELECT owner_id FROM worker_leases WHERE name = 'scheduler' AND expires_at > now()
    `),
  );
  return rows[0]?.owner_id ?? null;
}

export function safeWorkerId(prefix = 'worker'): string {
  return `${prefix}-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;
}
