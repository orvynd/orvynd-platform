import { randomUUID } from 'node:crypto';

import {
  isAuditAction,
  isAuditOutcome,
  normalizeAuditCorrelationId,
  sanitizeAuditMetadata,
  type AuditMetadata,
} from '@orvynd/core';
import { sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

export type AuditExecutor = Pick<NodePgDatabase<Record<string, never>>, 'execute'>;

export interface AppendAuditEvent {
  readonly action: string;
  readonly outcome: string;
  readonly actorType?: string;
  readonly actorId?: string | null;
  readonly targetType?: string | null;
  readonly targetId?: string | null;
  readonly correlationId?: string | null;
  readonly metadata?: Record<string, unknown>;
}

function literal(value: string | null): SQL {
  return value === null ? sql`NULL` : sql`${value}`;
}

/**
 * The single audit writer. It deliberately has no id/occurred_at inputs: those
 * columns are migration-owned and runtime roles have no privilege to forge
 * them. The INSERT column list is explicit because Drizzle's table insert
 * would otherwise include DEFAULT for every generated column. The caller may
 * pass a transaction so the audit and business mutation share one atomic
 * commit.
 */
export async function appendAuditLog(executor: AuditExecutor, event: AppendAuditEvent): Promise<void> {
  if (!isAuditAction(event.action)) throw new TypeError('Invalid or unreviewed audit action');
  if (!isAuditOutcome(event.outcome)) throw new TypeError('Invalid audit outcome');
  const metadata: AuditMetadata = sanitizeAuditMetadata(event.metadata);
  const actorType = event.actorType ?? 'system';
  const actorId = event.actorId ?? null;
  const targetType = event.targetType ?? null;
  const targetId = event.targetId ?? null;
  const correlationId = normalizeAuditCorrelationId(event.correlationId, randomUUID());
  await executor.execute(sql`
    INSERT INTO audit_logs (
      actor_type,
      actor_id,
      action,
      target_type,
      target_id,
      outcome,
      correlation_id,
      metadata
    ) VALUES (
      ${actorType},
      ${literal(actorId)},
      ${event.action},
      ${literal(targetType)},
      ${literal(targetId)},
      ${event.outcome},
      ${correlationId},
      ${JSON.stringify(metadata)}::jsonb
    )
  `);
}
