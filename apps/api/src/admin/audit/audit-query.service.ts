import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { isAuditAction, isAuditCorrelationId, isAuditOutcome } from '@orvynd/core';
import { auditLogs } from '@orvynd/database';
import { and, desc, eq, gt, lt, lte, or, type SQL } from 'drizzle-orm';

import { ADMIN_DATABASE, type AdminDatabase } from '../auth/auth.data.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const identifierPattern = /^[A-Za-z0-9._:-]{1,128}$/;
const maxCursorLength = 512;

interface AuditCursor {
  readonly occurredAt: string;
  readonly id: string;
}

function badRequest(): never {
  throw new HttpException({ error: 'invalid-query' }, HttpStatus.BAD_REQUEST);
}

function optionalFilter(value: string | undefined): string | null {
  if (value === undefined) return null;
  if (!identifierPattern.test(value)) badRequest();
  return value;
}

function optionalDate(value: string | undefined): Date | null {
  if (value === undefined) return null;
  if (typeof value !== 'string' || value.length > 64) badRequest();
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) badRequest();
  return parsed;
}

function encodeCursor(cursor: AuditCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function decodeCursor(value: string | undefined): AuditCursor | null {
  if (value === undefined) return null;
  if (value.length < 1 || value.length > maxCursorLength || !/^[A-Za-z0-9_-]+$/.test(value)) badRequest();
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Partial<AuditCursor>;
    const id = parsed.id;
    if (
      typeof parsed.occurredAt !== 'string' ||
      typeof id !== 'string' ||
      !uuidPattern.test(id) ||
      Number.isNaN(new Date(parsed.occurredAt).getTime())
    ) {
      badRequest();
    }
    return { occurredAt: parsed.occurredAt, id };
  } catch {
    return badRequest();
  }
}

@Injectable()
export class AuditQueryService {
  constructor(@Inject(ADMIN_DATABASE) private readonly db: AdminDatabase) {}

  async list(query: Record<string, string | undefined>) {
    const limitValue = query.limit;
    const limit = limitValue === undefined ? 50 : Number(limitValue);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) badRequest();
    const cursor = decodeCursor(query.cursor);
    const conditions: SQL[] = [];
    const actorId = optionalFilter(query.actorId);
    const targetType = optionalFilter(query.targetType);
    const targetId = optionalFilter(query.targetId);
    const correlationId = query.correlationId;
    const action = query.action;
    const outcome = query.outcome;
    const from = optionalDate(query.from);
    const to = optionalDate(query.to);
    if (actorId) conditions.push(eq(auditLogs.actorId, actorId));
    if (targetType) conditions.push(eq(auditLogs.targetType, targetType));
    if (targetId) conditions.push(eq(auditLogs.targetId, targetId));
    if (correlationId !== undefined) {
      if (!isAuditCorrelationId(correlationId)) badRequest();
      conditions.push(eq(auditLogs.correlationId, correlationId));
    }
    if (action !== undefined) {
      if (!isAuditAction(action)) badRequest();
      conditions.push(eq(auditLogs.action, action));
    }
    if (outcome !== undefined) {
      if (!isAuditOutcome(outcome)) badRequest();
      conditions.push(eq(auditLogs.outcome, outcome));
    }
    if (from) conditions.push(gt(auditLogs.occurredAt, from));
    if (to) conditions.push(lte(auditLogs.occurredAt, to));
    if (cursor) {
      const cursorDate = new Date(cursor.occurredAt);
      conditions.push(
        or(
          lt(auditLogs.occurredAt, cursorDate),
          and(eq(auditLogs.occurredAt, cursorDate), lt(auditLogs.id, cursor.id)),
        )!,
      );
    }
    const rows = await this.db
      .select({
        id: auditLogs.id,
        occurredAt: auditLogs.occurredAt,
        actorType: auditLogs.actorType,
        actorId: auditLogs.actorId,
        action: auditLogs.action,
        targetType: auditLogs.targetType,
        targetId: auditLogs.targetId,
        outcome: auditLogs.outcome,
        correlationId: auditLogs.correlationId,
        metadata: auditLogs.metadata,
      })
      .from(auditLogs)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(auditLogs.occurredAt), desc(auditLogs.id))
      .limit(limit);
    const last = rows.at(-1);
    return {
      events: rows,
      nextCursor:
        rows.length === limit && last ? encodeCursor({ occurredAt: last.occurredAt.toISOString(), id: last.id }) : null,
    };
  }
}
