import { Inject, Injectable } from '@nestjs/common';
import { appendAuditLog, type AuditExecutor } from '@orvynd/database';

import { ADMIN_DATABASE, type AdminDatabase } from '../auth/auth.data.js';
import type { RequestContext } from '../auth/auth.service.js';

export type { AuditMetadata, AuditOutcome } from '@orvynd/core';
export { sanitizeAuditMetadata } from '@orvynd/core';

export interface AuditEventDetail {
  actorType?: string;
  actorId?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
}

@Injectable()
export class AdminAuditService {
  constructor(@Inject(ADMIN_DATABASE) private readonly db: AdminDatabase) {}

  async record(
    action: string,
    outcome: 'success' | 'failure' | 'denied',
    context: RequestContext,
    detail: AuditEventDetail = {},
  ): Promise<void> {
    await appendAuditLog(this.db as unknown as AuditExecutor, {
      ...detail,
      action,
      outcome,
      correlationId: context.correlationId,
    });
  }

  async recordInTransaction(
    transaction: AuditExecutor,
    action: string,
    outcome: 'success' | 'failure' | 'denied',
    context: RequestContext,
    detail: AuditEventDetail = {},
  ): Promise<void> {
    await appendAuditLog(transaction, {
      ...detail,
      action,
      outcome,
      correlationId: context.correlationId,
    });
  }
}
