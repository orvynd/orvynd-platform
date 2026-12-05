import { isManageableModule } from './modules.js';

export const jobTypes = ['system.retention.purge', 'module.cache.invalidate'] as const;
export type JobType = (typeof jobTypes)[number];

export const jobStates = ['pending', 'leased', 'retry_wait', 'succeeded', 'dead_lettered', 'skipped'] as const;
export type JobState = (typeof jobStates)[number];

export const jobGateModes = ['none', 'observe', 'required'] as const;
export type JobGateMode = (typeof jobGateModes)[number];

export interface JobTypeDefinition {
  readonly type: JobType;
  readonly maxAttempts: number;
  readonly gate: JobGateMode;
  readonly description: string;
}

/**
 * Production job types are code-reviewed. There is deliberately no generic
 * enqueue surface and no runtime-defined handler registration.
 */
export const jobCatalog: readonly JobTypeDefinition[] = [
  {
    type: 'system.retention.purge',
    maxAttempts: 5,
    gate: 'none',
    description: 'Bounded retention of terminal job-control records; never audit logs.',
  },
  {
    type: 'module.cache.invalidate',
    maxAttempts: 8,
    gate: 'none',
    description: 'Durable public module-cache invalidation; runs even while a module is unavailable.',
  },
];

const jobTypeSet = new Set<string>(jobTypes);
const jobDefinitionByType = new Map(jobCatalog.map((definition) => [definition.type, definition]));
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const idempotencyKeyPattern = /^[A-Za-z0-9._:-]{8,200}$/;
const errorCodePattern = /^[a-z][a-z0-9_.-]{1,63}$/;

export interface JobQueueEnvelope {
  readonly v: 1;
  readonly jobId: string;
  readonly jobRevision: number;
}

export function isJobType(value: unknown): value is JobType {
  return typeof value === 'string' && jobTypeSet.has(value);
}

export function getJobDefinition(value: unknown): JobTypeDefinition | null {
  return typeof value === 'string' ? (jobDefinitionByType.get(value as JobType) ?? null) : null;
}

export function isJobState(value: unknown): value is JobState {
  return typeof value === 'string' && (jobStates as readonly string[]).includes(value);
}

export function isJobIdempotencyKey(value: unknown): value is string {
  return typeof value === 'string' && idempotencyKeyPattern.test(value);
}

export function isJobErrorCode(value: unknown): value is string {
  return typeof value === 'string' && errorCodePattern.test(value);
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function canonicalValue(value: unknown, depth: number): unknown {
  if (depth > 8) throw new TypeError('Job payload nesting is too deep');
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Job payload number must be finite');
    return value;
  }
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    if (value.length > 100) throw new TypeError('Job payload array is too large');
    return value.map((entry) => canonicalValue(entry, depth + 1));
  }
  if (plainObject(value)) {
    const output: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      if (key.length === 0 || key.length > 64) throw new TypeError('Invalid job payload key');
      output[key] = canonicalValue(value[key], depth + 1);
    }
    return output;
  }
  throw new TypeError('Job payload must be JSON-compatible');
}

/** Stable JSON used for idempotency hashing; object key order cannot fork a job. */
export function canonicalizeJobPayload(payload: unknown): string {
  if (!plainObject(payload)) throw new TypeError('Job payload must be an object');
  const canonical = canonicalValue(payload, 0);
  const encoded = JSON.stringify(canonical);
  if (new TextEncoder().encode(encoded).byteLength > 32_768) {
    throw new RangeError('Job payload exceeds 32 KiB');
  }
  return encoded;
}

export function validateJobPayload(type: JobType, payload: unknown): Record<string, unknown> {
  const canonical = canonicalizeJobPayload(payload);
  const parsed = JSON.parse(canonical) as Record<string, unknown>;
  const keys = Object.keys(parsed);
  if (type === 'system.retention.purge') {
    if (keys.some((key) => key !== 'continuationOf')) throw new TypeError('Invalid retention payload');
    if (
      parsed.continuationOf !== undefined &&
      (typeof parsed.continuationOf !== 'string' || !uuidPattern.test(parsed.continuationOf))
    ) {
      throw new TypeError('Invalid retention continuation');
    }
    return parsed;
  }
  if (type === 'module.cache.invalidate') {
    if (keys.some((key) => key !== 'moduleId' && key !== 'revision')) {
      throw new TypeError('Invalid module cache payload');
    }
    if (typeof parsed.moduleId !== 'string' || !isManageableModule(parsed.moduleId)) {
      throw new TypeError('Invalid module cache target');
    }
    if (
      typeof parsed.revision !== 'number' ||
      !Number.isSafeInteger(parsed.revision) ||
      parsed.revision < 0 ||
      parsed.revision > 2_147_483_647
    ) {
      throw new TypeError('Invalid module revision');
    }
    return parsed;
  }
  throw new TypeError('Unsupported job type');
}

export function parseJobQueueEnvelope(value: unknown): JobQueueEnvelope | null {
  if (!plainObject(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== 3 || !keys.includes('v') || !keys.includes('jobId') || !keys.includes('jobRevision')) {
    return null;
  }
  if (value.v !== 1 || typeof value.jobId !== 'string' || !uuidPattern.test(value.jobId)) return null;
  if (
    typeof value.jobRevision !== 'number' ||
    !Number.isSafeInteger(value.jobRevision) ||
    value.jobRevision < 0 ||
    value.jobRevision > 2_147_483_647
  ) {
    return null;
  }
  return { v: 1, jobId: value.jobId, jobRevision: value.jobRevision };
}

/** Bounded exponential backoff with equal jitter; attempts are one-based. */
export function jobBackoffDelayMs(attempt: number, random: number = Math.random()): number {
  if (!Number.isSafeInteger(attempt) || attempt < 1 || attempt > 20) {
    throw new RangeError('Job attempt must be between 1 and 20');
  }
  if (!Number.isFinite(random) || random < 0 || random >= 1) {
    throw new RangeError('Random source must be in [0, 1)');
  }
  const cap = Math.min(900_000, 5_000 * 2 ** Math.min(attempt - 1, 18));
  return Math.floor(cap / 2 + random * (cap / 2));
}

export function outboxBackoffDelayMs(attempt: number, random: number = Math.random()): number {
  if (!Number.isSafeInteger(attempt) || attempt < 1) {
    throw new RangeError('Outbox attempt must be a positive safe integer');
  }
  if (!Number.isFinite(random) || random < 0 || random >= 1) {
    throw new RangeError('Random source must be in [0, 1)');
  }
  const cap = Math.min(60_000, 1_000 * 2 ** Math.min(attempt - 1, 16));
  return Math.floor(cap / 2 + random * (cap / 2));
}

export function jobDispatchDedupeKey(jobId: string, revision: number): string {
  if (!uuidPattern.test(jobId) || !Number.isSafeInteger(revision) || revision < 0) {
    throw new TypeError('Invalid dispatch identity');
  }
  return `job.dispatch:${jobId}:${revision}`;
}

/** BullMQ custom IDs may not contain ':'; the DB dedupe key remains separate. */
export function bullmqJobId(jobId: string, revision: number): string {
  if (!uuidPattern.test(jobId) || !Number.isSafeInteger(revision) || revision < 0 || revision > 2_147_483_647) {
    throw new TypeError('Invalid dispatch identity');
  }
  return `orvynd-job-${jobId}-r${revision}`;
}

export function jobReplayIdempotencyKey(deadLetterId: string): string {
  if (!uuidPattern.test(deadLetterId)) throw new TypeError('Invalid dead-letter identity');
  return `job.replay:${deadLetterId}`;
}

export function moduleInvalidationIdempotencyKey(moduleId: string, revision: number): string {
  if (!isManageableModule(moduleId) || !Number.isSafeInteger(revision) || revision < 0) {
    throw new TypeError('Invalid module invalidation identity');
  }
  return `module.cache.invalidate:${moduleId}:${revision}`;
}

export function moduleScheduleActivationIdempotencyKey(moduleId: string, revision: number, scheduleAt: string): string {
  if (!isManageableModule(moduleId) || !Number.isSafeInteger(revision) || revision < 0) {
    throw new TypeError('Invalid module schedule identity');
  }
  const instant = new Date(scheduleAt);
  if (!Number.isFinite(instant.getTime()) || instant.toISOString() !== scheduleAt) {
    throw new TypeError('Invalid module schedule instant');
  }
  return `module.schedule.activate:${moduleId}:${revision}:${instant.getTime()}`;
}

export const retentionPolicy = {
  jobRunDays: 30,
  deadLetterDays: 90,
  batchSize: 500,
} as const;

/** Retention is allowlist-only and explicitly excludes audit_logs. */
export const retentionTables = ['job_outbox', 'job_attempts', 'jobs', 'job_dead_letters', 'worker_leases'] as const;
