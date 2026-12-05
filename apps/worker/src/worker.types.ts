import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Redis } from 'ioredis';

export type WorkerDatabase = NodePgDatabase<Record<string, never>>;
export type WorkerTransaction = Parameters<Parameters<WorkerDatabase['transaction']>[0]>[0];
export type WorkerExecutor = Pick<WorkerDatabase, 'execute'>;

export interface WorkerJobRow {
  readonly id: string;
  readonly type: string;
  readonly idempotency_key: string;
  readonly payload_hash: string;
  readonly payload: Record<string, unknown>;
  readonly state: string;
  readonly attempt_count: number;
  readonly max_attempts: number;
  readonly next_attempt_at: Date;
  readonly revision: number;
  readonly lease_owner: string | null;
  readonly lease_expires_at: Date | null;
  readonly fencing_token: number;
  readonly module_id: string | null;
  readonly module_revision: number | null;
  readonly replay_of_job_id: string | null;
  readonly created_at: Date;
  readonly updated_at: Date;
  readonly started_at: Date | null;
  readonly finished_at: Date | null;
}

export interface WorkerContext {
  readonly db: WorkerDatabase;
  readonly cache: Redis;
  readonly workerId: string;
  readonly now?: () => Date;
  readonly random?: () => number;
  readonly log?: (event: string, detail?: Record<string, string | number | boolean | null>) => void;
}

export function rowsOf<T>(result: unknown): T[] {
  const rows = (result as { rows?: unknown }).rows;
  return Array.isArray(rows) ? (rows as T[]) : [];
}

export function nowOf(context: Pick<WorkerContext, 'now'>): Date {
  return context.now?.() ?? new Date();
}

export function logSafe(
  context: Pick<WorkerContext, 'log'>,
  event: string,
  detail: Record<string, string | number | boolean | null> = {},
): void {
  context.log?.(event, detail);
}
