import { Inject, Injectable } from '@nestjs/common';
import { auditLogs } from '@orvynd/database';

import { ADMIN_DATABASE, type AdminDatabase } from '../auth/auth.data.js';
import type { RequestContext } from '../auth/auth.service.js';

export type AuditOutcome = 'success' | 'failure' | 'denied';

type AuditPrimitive = string | number | boolean | null;
export type AuditMetadata = Record<string, AuditPrimitive | readonly AuditPrimitive[]>;

const sensitiveKey = /(password|secret|token|cookie|authorization|private[_-]?key|seed|recovery[_-]?code|credential)/i;
const secretValue = /^(?:-----BEGIN|Bearer\s+|ey[A-Za-z0-9_-]{10,}\.)/i;
const maxStringLength = 512;

function sanitizeValue(value: unknown, depth: number): AuditPrimitive | readonly AuditPrimitive[] | undefined {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    if (secretValue.test(value)) return '[REDACTED]';
    return value.length > maxStringLength ? `${value.slice(0, maxStringLength)}…` : value;
  }
  if (Array.isArray(value) && depth < 3) {
    return value
      .slice(0, 50)
      .map((entry) => sanitizeValue(entry, depth + 1))
      .filter((entry): entry is AuditPrimitive => entry !== undefined && !Array.isArray(entry));
  }
  return undefined;
}

/** Allowlist-shaped, bounded metadata; sensitive keys and bearer-like values never reach the DB. */
export function sanitizeAuditMetadata(input: Record<string, unknown> | undefined): AuditMetadata {
  if (!input) return {};
  const output: Record<string, AuditPrimitive | readonly AuditPrimitive[]> = {};
  for (const [key, value] of Object.entries(input).slice(0, 40)) {
    if (!/^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/.test(key) || sensitiveKey.test(key)) continue;
    const sanitized = sanitizeValue(value, 0);
    if (sanitized !== undefined) output[key] = sanitized;
  }
  return output;
}

@Injectable()
export class AdminAuditService {
  constructor(@Inject(ADMIN_DATABASE) private readonly db: AdminDatabase) {}

  async record(
    action: string,
    outcome: AuditOutcome,
    context: RequestContext,
    detail: {
      actorType?: string;
      actorId?: string | null;
      targetType?: string | null;
      targetId?: string | null;
      metadata?: Record<string, unknown>;
    } = {},
  ): Promise<void> {
    if (!/^[a-z][a-z0-9_.-]{2,127}$/.test(action)) throw new TypeError('Invalid audit action');
    await this.db.insert(auditLogs).values({
      actorType: detail.actorType ?? 'system',
      actorId: detail.actorId ?? null,
      action,
      outcome,
      targetType: detail.targetType ?? null,
      targetId: detail.targetId ?? null,
      correlationId: context.correlationId,
      metadata: sanitizeAuditMetadata(detail.metadata),
    });
  }
}
