import { describe, expect, it } from 'vitest';

import {
  bullmqJobId,
  canonicalizeJobPayload,
  getJobDefinition,
  isJobErrorCode,
  isJobIdempotencyKey,
  jobBackoffDelayMs,
  jobCatalog,
  jobDispatchDedupeKey,
  jobReplayIdempotencyKey,
  moduleInvalidationIdempotencyKey,
  moduleScheduleActivationIdempotencyKey,
  outboxBackoffDelayMs,
  parseJobQueueEnvelope,
  retentionPolicy,
  retentionTables,
  validateJobPayload,
} from './jobs.js';

describe('reviewed job catalog', () => {
  it('exposes only code-reviewed job types and module-safe gates', () => {
    expect(jobCatalog.map((entry) => entry.type).sort()).toEqual(['module.cache.invalidate', 'system.retention.purge']);
    expect(getJobDefinition('module.cache.invalidate')).toMatchObject({ maxAttempts: 8, gate: 'none' });
    expect(getJobDefinition('system.retention.purge')).toMatchObject({ maxAttempts: 5, gate: 'none' });
    expect(getJobDefinition('future.arbitrary')).toBeNull();
  });

  it('validates strict payloads and stable idempotency identities', () => {
    expect(validateJobPayload('module.cache.invalidate', { moduleId: 'docs', revision: 3 })).toEqual({
      moduleId: 'docs',
      revision: 3,
    });
    expect(() => validateJobPayload('module.cache.invalidate', { moduleId: 'core', revision: 1 })).toThrow();
    expect(() =>
      validateJobPayload('module.cache.invalidate', { moduleId: 'docs', revision: 1, extra: true }),
    ).toThrow();
    expect(() => validateJobPayload('system.retention.purge', { unexpected: true })).toThrow();
    expect(isJobIdempotencyKey('module.cache.invalidate:docs:3')).toBe(true);
    expect(isJobIdempotencyKey('short')).toBe(false);
    expect(isJobErrorCode('redis.unavailable')).toBe(true);
    expect(isJobErrorCode('Contains Spaces')).toBe(false);
    expect(moduleInvalidationIdempotencyKey('docs', 3)).toBe('module.cache.invalidate:docs:3');
    expect(moduleScheduleActivationIdempotencyKey('docs', 3, '2026-12-06T10:00:00.000Z')).toContain(
      'module.schedule.activate:docs:3:',
    );
  });
});

describe('canonical payload and dispatch identities', () => {
  it('canonicalizes object key order without allowing unsafe values', () => {
    expect(canonicalizeJobPayload({ b: 2, a: { d: 4, c: 3 } })).toBe(
      canonicalizeJobPayload({ a: { c: 3, d: 4 }, b: 2 }),
    );
    expect(() => canonicalizeJobPayload({ value: Number.NaN })).toThrow();
    expect(() => canonicalizeJobPayload({ value: undefined })).toThrow();
    expect(() => canonicalizeJobPayload([])).toThrow();
  });

  it('uses a stable BullMQ ID that is distinct from the database dedupe key', () => {
    const id = '123e4567-e89b-42d3-a456-426614174000';
    expect(bullmqJobId(id, 4)).toBe(`orvynd-job-${id}-r4`);
    expect(bullmqJobId(id, 4)).not.toContain(':');
    expect(jobDispatchDedupeKey(id, 4)).toBe(`job.dispatch:${id}:4`);
    expect(jobReplayIdempotencyKey(id)).toBe(`job.replay:${id}`);
  });

  it('accepts only the exact versioned queue envelope', () => {
    const envelope = { v: 1, jobId: '123e4567-e89b-42d3-a456-426614174000', jobRevision: 0 };
    expect(parseJobQueueEnvelope(envelope)).toEqual(envelope);
    expect(parseJobQueueEnvelope({ ...envelope, extra: true })).toBeNull();
    expect(parseJobQueueEnvelope({ ...envelope, v: 2 })).toBeNull();
    expect(parseJobQueueEnvelope({ ...envelope, jobRevision: -1 })).toBeNull();
  });
});

describe('bounded backoff and retention policy', () => {
  it('uses bounded equal-jitter backoff', () => {
    expect(jobBackoffDelayMs(1, 0)).toBe(2_500);
    expect(jobBackoffDelayMs(1, 0.999)).toBeLessThanOrEqual(5_000);
    expect(jobBackoffDelayMs(20, 0)).toBeLessThanOrEqual(450_000);
    expect(outboxBackoffDelayMs(1, 0)).toBe(500);
    expect(outboxBackoffDelayMs(30, 0)).toBeLessThanOrEqual(30_000);
    expect(outboxBackoffDelayMs(31, 0)).toBeLessThanOrEqual(30_000);
    expect(outboxBackoffDelayMs(10_000, 0)).toBeLessThanOrEqual(30_000);
    expect(() => jobBackoffDelayMs(0)).toThrow();
    expect(() => outboxBackoffDelayMs(0)).toThrow();
  });

  it('keeps job-run details at 30 days, dead letters longer, and audit logs excluded', () => {
    expect(retentionPolicy).toEqual({ jobRunDays: 30, deadLetterDays: 90, batchSize: 500 });
    expect(retentionPolicy.deadLetterDays).toBeGreaterThan(retentionPolicy.jobRunDays);
    expect(retentionTables).toEqual(['job_outbox', 'job_attempts', 'jobs', 'job_dead_letters', 'worker_leases']);
    expect(retentionTables).not.toContain('audit_logs');
  });
});
