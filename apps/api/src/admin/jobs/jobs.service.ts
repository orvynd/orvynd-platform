import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  getJobDefinition,
  isJobState,
  isJobType,
  jobReplayIdempotencyKey,
  type JobState,
  type JobType,
} from '@orvynd/core';
import { enqueueJob, jobAttempts, jobDeadLetters, jobOutbox, jobs, type AuditExecutor } from '@orvynd/database';
import { and, desc, eq, lt, or, sql, type SQL } from 'drizzle-orm';

import { AdminAuditService } from '../audit/audit.service.js';
import { ADMIN_DATABASE, type AdminDatabase } from '../auth/auth.data.js';
import { AuthService, type RequestContext } from '../auth/auth.service.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const maxCursorLength = 512;

interface JobCursor {
  readonly createdAt: string;
  readonly id: string;
}

function invalid(code = 'invalid-input'): never {
  throw new HttpException({ error: code }, HttpStatus.BAD_REQUEST);
}

function notFound(): never {
  throw new HttpException({ error: 'not-found' }, HttpStatus.NOT_FOUND);
}

function conflict(code: string): never {
  throw new HttpException({ error: code }, HttpStatus.CONFLICT);
}

function encodeCursor(cursor: JobCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function decodeCursor(value: string | undefined): JobCursor | null {
  if (value === undefined) return null;
  if (value.length < 1 || value.length > maxCursorLength || !/^[A-Za-z0-9_-]+$/.test(value)) invalid();
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Partial<JobCursor>;
    if (
      typeof parsed.createdAt !== 'string' ||
      Number.isNaN(new Date(parsed.createdAt).getTime()) ||
      typeof parsed.id !== 'string' ||
      !uuidPattern.test(parsed.id)
    ) {
      invalid();
    }
    return { createdAt: parsed.createdAt, id: parsed.id };
  } catch {
    return invalid();
  }
}

function parseLimit(value: string | undefined): number {
  if (value === undefined) return 50;
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) invalid();
  return limit;
}

function parseState(value: string | undefined): JobState | null {
  if (value === undefined) return null;
  if (!isJobState(value)) invalid();
  return value;
}

function parseType(value: string | undefined): JobType | null {
  if (value === undefined) return null;
  if (!isJobType(value)) invalid();
  return value;
}

function parseUuid(value: string): string {
  if (!uuidPattern.test(value)) notFound();
  return value;
}

@Injectable()
export class JobsService {
  constructor(
    @Inject(ADMIN_DATABASE) private readonly db: AdminDatabase,
    private readonly audit: AdminAuditService,
    private readonly auth: AuthService,
  ) {}

  async list(query: Record<string, string | undefined>) {
    const limit = parseLimit(query.limit);
    const state = parseState(query.state);
    const type = parseType(query.type);
    const cursor = decodeCursor(query.cursor);
    const conditions: SQL[] = [];
    if (state) conditions.push(eq(jobs.state, state));
    if (type) conditions.push(eq(jobs.type, type));
    if (cursor) {
      const cursorDate = new Date(cursor.createdAt);
      conditions.push(or(lt(jobs.createdAt, cursorDate), and(eq(jobs.createdAt, cursorDate), lt(jobs.id, cursor.id)))!);
    }
    const rows = await this.db
      .select({
        id: jobs.id,
        type: jobs.type,
        state: jobs.state,
        attemptCount: jobs.attemptCount,
        maxAttempts: jobs.maxAttempts,
        revision: jobs.revision,
        moduleId: jobs.moduleId,
        moduleRevision: jobs.moduleRevision,
        nextAttemptAt: jobs.nextAttemptAt,
        lastErrorCode: jobs.lastErrorCode,
        createdAt: jobs.createdAt,
        updatedAt: jobs.updatedAt,
        finishedAt: jobs.finishedAt,
        deadLetterId: jobDeadLetters.id,
        replayState: jobDeadLetters.replayState,
      })
      .from(jobs)
      .leftJoin(jobDeadLetters, eq(jobDeadLetters.jobId, jobs.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(jobs.createdAt), desc(jobs.id))
      .limit(limit);
    const last = rows.at(-1);
    return {
      jobs: rows,
      nextCursor:
        rows.length === limit && last ? encodeCursor({ createdAt: last.createdAt.toISOString(), id: last.id }) : null,
    };
  }

  async get(jobId: string) {
    const id = parseUuid(jobId);
    const [job] = await this.db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
    if (!job) notFound();
    const [attempts, outbox, deadLetters] = await Promise.all([
      this.db.select().from(jobAttempts).where(eq(jobAttempts.jobId, id)).orderBy(desc(jobAttempts.attempt)),
      this.db.select().from(jobOutbox).where(eq(jobOutbox.jobId, id)).orderBy(desc(jobOutbox.createdAt)),
      this.db.select().from(jobDeadLetters).where(eq(jobDeadLetters.jobId, id)).limit(1),
    ]);
    return { job, attempts, outbox, deadLetter: deadLetters[0] ?? null };
  }

  async deadLetter(deadLetterId: string) {
    const id = parseUuid(deadLetterId);
    const [row] = await this.db
      .select({ deadLetter: jobDeadLetters, job: jobs })
      .from(jobDeadLetters)
      .innerJoin(jobs, eq(jobs.id, jobDeadLetters.jobId))
      .where(eq(jobDeadLetters.id, id))
      .limit(1);
    if (!row) notFound();
    return row;
  }

  async replay(
    deadLetterId: string,
    body: Record<string, unknown>,
    actorId: string,
    context: RequestContext,
  ): Promise<{ replayed: true; job: { id: string; revision: number; type: string } }> {
    const id = parseUuid(deadLetterId);
    if (!body || typeof body !== 'object' || Array.isArray(body)) invalid();
    if (Object.keys(body).some((key) => key !== 'code')) invalid();
    const code = typeof body.code === 'string' ? body.code.replace(/\s+/g, '') : '';
    if (!/^\d{6}$/.test(code)) invalid('invalid-totp');

    const [record] = await this.db
      .select({ deadLetter: jobDeadLetters, job: jobs })
      .from(jobDeadLetters)
      .innerJoin(jobs, eq(jobs.id, jobDeadLetters.jobId))
      .where(eq(jobDeadLetters.id, id))
      .limit(1);
    if (!record) notFound();
    if (record.deadLetter.replayState !== 'open') conflict('dead-letter-already-replayed');
    if (!isJobType(record.job.type) || !getJobDefinition(record.job.type)) conflict('job-not-replayable');

    const now = new Date();
    const replay = await this.db.transaction(async (tx) => {
      // Consume the dead letter before credential work. replay_job_id is
      // replaced with the new job before commit; the checked shape only
      // requires a non-null value while the state is replayed.
      const consumed = await tx.execute(sql`
        UPDATE job_dead_letters
        SET replay_state = 'replayed',
            replay_count = 1,
            replayed_at = ${now},
            replayed_by = ${actorId},
            replay_job_id = job_id
        WHERE id = ${id} AND replay_state = 'open'
        RETURNING job_id
      `);
      if (((consumed as { rows?: unknown[] }).rows?.length ?? 0) === 0) {
        conflict('dead-letter-already-replayed');
      }
      await this.auth.consumeFreshTotp(tx as unknown as AuditExecutor, actorId, code, context);
      const created = await enqueueJob(tx as unknown as AuditExecutor, {
        type: record.job.type as JobType,
        idempotencyKey: jobReplayIdempotencyKey(id),
        payload: record.job.payload,
        moduleId: record.job.moduleId,
        moduleRevision: record.job.moduleRevision,
        replayOfJobId: record.job.id,
      });
      if (!created.created) conflict('replay-already-exists');
      await tx.execute(sql`
        UPDATE job_dead_letters
        SET replay_job_id = ${created.id}
        WHERE id = ${id}
      `);
      await this.audit.recordInTransaction(tx, 'admin.jobs.replayed', 'success', context, {
        actorType: 'admin_user',
        actorId,
        targetType: 'job',
        targetId: created.id,
        metadata: {
          deadLetterId: id,
          originalJobId: record.job.id,
          jobType: record.job.type,
        },
      });
      return { id: created.id, revision: created.revision, type: record.job.type };
    });
    return { replayed: true, job: replay };
  }
}
