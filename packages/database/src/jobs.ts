import { createHash } from 'node:crypto';

import {
  canonicalizeJobPayload,
  getJobDefinition,
  isJobIdempotencyKey,
  isJobType,
  jobDispatchDedupeKey,
  moduleInvalidationIdempotencyKey,
  validateJobPayload,
  type JobType,
} from '@orvynd/core';
import { sql } from 'drizzle-orm';

import type { AuditExecutor } from './audit.js';

export interface EnqueueJobInput {
  readonly type: JobType;
  readonly idempotencyKey: string;
  readonly payload: unknown;
  readonly moduleId?: string | null;
  readonly moduleRevision?: number | null;
  readonly replayOfJobId?: string | null;
}

export interface EnqueuedJob {
  readonly id: string;
  readonly revision: number;
  readonly created: boolean;
}

export class JobEnqueueError extends Error {
  override readonly name = 'JobEnqueueError';

  constructor(readonly code: 'invalid-input' | 'unsupported-type' | 'idempotency_conflict') {
    super(code);
  }
}

export function jobPayloadHash(payload: unknown): string {
  return createHash('sha256').update(canonicalizeJobPayload(payload), 'utf8').digest('hex');
}

function rowsOf<T>(result: unknown): T[] {
  const rows = (result as { rows?: unknown }).rows;
  return Array.isArray(rows) ? (rows as T[]) : [];
}

function uuid(value: unknown): string | null {
  return typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value) ? value : null;
}

/**
 * Transactional producer. The business row, job and outbox row must be written
 * by the caller in the same transaction; a queue/Redis outage cannot lose the
 * durable intent.
 */
export async function enqueueJob(executor: AuditExecutor, input: EnqueueJobInput): Promise<EnqueuedJob> {
  if (!isJobType(input.type)) throw new JobEnqueueError('unsupported-type');
  const definition = getJobDefinition(input.type);
  if (!definition) throw new JobEnqueueError('unsupported-type');
  if (!isJobIdempotencyKey(input.idempotencyKey)) throw new JobEnqueueError('invalid-input');

  let payload: Record<string, unknown>;
  try {
    payload = validateJobPayload(input.type, input.payload);
  } catch {
    throw new JobEnqueueError('invalid-input');
  }
  const payloadHash = jobPayloadHash(payload);
  const moduleId = input.moduleId ?? null;
  const moduleRevision = input.moduleRevision ?? null;
  if ((moduleId === null) !== (moduleRevision === null)) throw new JobEnqueueError('invalid-input');
  if (input.type === 'module.cache.invalidate') {
    if (payload.moduleId !== moduleId || payload.revision !== moduleRevision) {
      throw new JobEnqueueError('invalid-input');
    }
  }
  if (input.type === 'system.retention.purge' && moduleId !== null) {
    throw new JobEnqueueError('invalid-input');
  }
  const replayOfJobId = input.replayOfJobId ?? null;

  // The unique (type, idempotency_key) index is the serialization point. Do
  // not lock rows here: api_admin intentionally has INSERT/SELECT but no UPDATE
  // privilege on worker-owned job state.
  const inserted = rowsOf<{ id: string; revision: number }>(
    await executor.execute(sql`
      INSERT INTO jobs (
        type,
        idempotency_key,
        payload_hash,
        payload,
        max_attempts,
        module_id,
        module_revision,
        replay_of_job_id
      ) VALUES (
        ${input.type},
        ${input.idempotencyKey},
        ${payloadHash},
        ${JSON.stringify(payload)}::jsonb,
        ${definition.maxAttempts},
        ${moduleId},
        ${moduleRevision},
        ${replayOfJobId}
      )
      ON CONFLICT (type, idempotency_key) DO NOTHING
      RETURNING id, revision
    `),
  )[0];
  if (!inserted) {
    const existing = rowsOf<{ id: string; revision: number; payload_hash: string }>(
      await executor.execute(sql`
        SELECT id, revision, payload_hash
        FROM jobs
        WHERE type = ${input.type} AND idempotency_key = ${input.idempotencyKey}
      `),
    )[0];
    if (!existing) throw new Error('Idempotent job insert could not be resolved');
    if (existing.payload_hash !== payloadHash) throw new JobEnqueueError('idempotency_conflict');
    return { id: existing.id, revision: Number(existing.revision), created: false };
  }
  if (!inserted) throw new Error('Job insert returned no row');
  const jobId = uuid(inserted.id);
  if (!jobId) throw new Error('Job insert returned invalid identity');
  const revision = Number(inserted.revision);
  await executor.execute(sql`
    INSERT INTO job_outbox (job_id, job_revision, dedupe_key, payload)
    VALUES (
      ${jobId},
      ${revision},
      ${jobDispatchDedupeKey(jobId, revision)},
      ${JSON.stringify({ v: 1, jobId, jobRevision: revision })}::jsonb
    )
  `);
  return { id: jobId, revision, created: true };
}

export { moduleInvalidationIdempotencyKey };
