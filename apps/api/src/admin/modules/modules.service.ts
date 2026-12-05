import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  createModuleRegistry,
  getModuleCatalogEntry,
  isManageableModule,
  isModuleState,
  isSchedulableModuleState,
  isValidModuleId,
  listModuleAvailability,
  moduleCatalog,
  moduleMutationLockId,
  type ModuleCatalogEntry,
  type ModuleDefinition,
  type ModuleState,
  type SchedulableModuleState,
} from '@orvynd/core';
import { enqueueJob, moduleInvalidationIdempotencyKey, modules, type AuditExecutor } from '@orvynd/database';
import { eq, sql } from 'drizzle-orm';

import { publicModuleStateCacheKey } from '../../runtime/module-state.js';
import { AdminAuditService } from '../audit/audit.service.js';
import { ADMIN_DATABASE, ADMIN_REDIS, type AdminDatabase, type AdminRedisService } from '../auth/auth.data.js';
import type { RequestContext } from '../auth/auth.service.js';

type ModuleRow = typeof modules.$inferSelect;

export interface ModuleView {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly manageable: boolean;
  readonly dependencies: readonly string[];
  readonly configuredState: ModuleState | null;
  readonly state: string;
  readonly available: boolean;
  readonly reason: string | null;
  readonly blockedBy: readonly string[];
  readonly schedule: {
    readonly at: string;
    readonly state: SchedulableModuleState;
    readonly before: SchedulableModuleState | null;
  } | null;
  readonly revision: number;
  readonly updatedAt: string;
  readonly updatedBy: string | null;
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

function definitionFor(entry: ModuleCatalogEntry, row: ModuleRow | undefined): ModuleDefinition {
  const dependencies = [...(entry.dependencies ?? [])];
  if (!row || !isModuleState(row.state)) return { id: entry.id, state: 'disabled', dependencies };
  if (row.state === 'scheduled') {
    if (
      !row.scheduleAt ||
      !row.scheduleState ||
      !isSchedulableModuleState(row.scheduleState) ||
      (row.scheduleBefore !== null && !isSchedulableModuleState(row.scheduleBefore))
    ) {
      return { id: entry.id, state: 'disabled', dependencies };
    }
    return {
      id: entry.id,
      state: 'scheduled',
      dependencies,
      schedule: {
        at: row.scheduleAt.toISOString(),
        state: row.scheduleState,
        ...(row.scheduleBefore ? { before: row.scheduleBefore } : {}),
      },
    };
  }
  return { id: entry.id, state: row.state, dependencies };
}

function viewFor(
  entry: ModuleCatalogEntry,
  row: ModuleRow | undefined,
  availability: ReturnType<typeof listModuleAvailability>[number] | undefined,
): ModuleView {
  const scheduled =
    row?.state === 'scheduled' && row.scheduleAt && row.scheduleState && isSchedulableModuleState(row.scheduleState)
      ? {
          at: row.scheduleAt.toISOString(),
          state: row.scheduleState,
          before:
            row.scheduleBefore !== null && isSchedulableModuleState(row.scheduleBefore) ? row.scheduleBefore : null,
        }
      : null;
  return {
    id: entry.id,
    label: entry.label,
    description: entry.description,
    manageable: entry.manageable,
    dependencies: [...(entry.dependencies ?? [])],
    configuredState: availability?.configuredState ?? null,
    state: availability?.state ?? 'disabled',
    available: availability?.available ?? false,
    reason: availability?.reason ?? null,
    blockedBy: availability?.blockedBy ?? [],
    schedule: scheduled,
    revision: row?.revision ?? 0,
    updatedAt: row?.updatedAt.toISOString() ?? new Date(0).toISOString(),
    updatedBy: row?.updatedBy ?? null,
  };
}

@Injectable()
export class ModulesService {
  constructor(
    @Inject(ADMIN_DATABASE) private readonly db: AdminDatabase,
    @Inject(ADMIN_REDIS) private readonly redis: AdminRedisService,
    private readonly audit: AdminAuditService,
  ) {}

  private async rows(): Promise<ModuleRow[]> {
    return this.db.select().from(modules);
  }

  private views(rows: readonly ModuleRow[], now: Date): ModuleView[] {
    const rowById = new Map(rows.map((row) => [row.id, row]));
    const registry = createModuleRegistry(moduleCatalog.map((entry) => definitionFor(entry, rowById.get(entry.id))));
    const availability = new Map(listModuleAvailability(registry, now).map((entry) => [entry.id, entry]));
    return moduleCatalog.map((entry) => viewFor(entry, rowById.get(entry.id), availability.get(entry.id)));
  }

  async list(): Promise<{ modules: ModuleView[]; serverTime: string }> {
    const now = new Date();
    return { modules: this.views(await this.rows(), now), serverTime: now.toISOString() };
  }

  async get(moduleId: string): Promise<ModuleView> {
    if (!isValidModuleId(moduleId) || !getModuleCatalogEntry(moduleId)) notFound();
    const result = this.views(await this.rows(), new Date()).find((entry) => entry.id === moduleId);
    if (!result) notFound();
    return result;
  }

  private parseUpdate(
    moduleId: string,
    body: Record<string, unknown>,
  ): {
    state: ModuleState;
    scheduleAt: string | null;
    scheduleState: SchedulableModuleState | null;
    scheduleBefore: SchedulableModuleState | null;
    expectedRevision: number;
  } {
    if (!body || typeof body !== 'object' || Array.isArray(body)) invalid();
    const allowed = new Set(['state', 'scheduleAt', 'scheduleState', 'scheduleBefore', 'expectedRevision']);
    for (const key of Object.keys(body)) {
      if (!allowed.has(key)) invalid();
    }
    if (!isManageableModule(moduleId)) invalid('module-not-manageable');

    const state = body.state;
    if (typeof state !== 'string' || !isModuleState(state)) invalid();
    const expectedRevision = body.expectedRevision;
    if (
      typeof expectedRevision !== 'number' ||
      !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 0 ||
      expectedRevision > 2_147_483_646
    ) {
      invalid();
    }

    if (state !== 'scheduled') {
      if (body.scheduleAt !== undefined && body.scheduleAt !== null) invalid();
      if (body.scheduleState !== undefined && body.scheduleState !== null) invalid();
      if (body.scheduleBefore !== undefined && body.scheduleBefore !== null) invalid();
      return { state, scheduleAt: null, scheduleState: null, scheduleBefore: null, expectedRevision };
    }

    const scheduleAt = body.scheduleAt;
    const scheduleState = body.scheduleState;
    const scheduleBefore = body.scheduleBefore;
    if (typeof scheduleAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(scheduleAt)) invalid();
    if (typeof scheduleState !== 'string' || !isSchedulableModuleState(scheduleState)) invalid();
    let normalizedBefore: SchedulableModuleState | null = null;
    if (scheduleBefore !== undefined && scheduleBefore !== null) {
      if (typeof scheduleBefore !== 'string' || !isSchedulableModuleState(scheduleBefore)) invalid();
      normalizedBefore = scheduleBefore;
    }
    const parsedAt = new Date(scheduleAt);
    if (!Number.isFinite(parsedAt.getTime())) invalid();
    return {
      state,
      scheduleAt: parsedAt.toISOString(),
      scheduleState,
      scheduleBefore: normalizedBefore,
      expectedRevision,
    };
  }

  async update(
    moduleId: string,
    body: Record<string, unknown>,
    actorId: string,
    context: RequestContext,
  ): Promise<{ module: ModuleView; cacheInvalidated: boolean }> {
    if (!isValidModuleId(moduleId) || !getModuleCatalogEntry(moduleId)) notFound();
    const input = this.parseUpdate(moduleId, body);

    await this.db.transaction(async (transaction) => {
      await transaction.execute(sql`select pg_advisory_xact_lock(${moduleMutationLockId})`);
      const rows = await transaction.select().from(modules).for('update');
      const row = rows.find((candidate) => candidate.id === moduleId);
      if (!row) notFound();
      if (row.revision !== input.expectedRevision) conflict('revision-conflict');

      const nextRevision = row.revision + 1;
      const rowById = new Map(rows.map((candidate) => [candidate.id, candidate]));
      rowById.set(moduleId, {
        ...row,
        state: input.state,
        scheduleAt: input.scheduleAt ? new Date(input.scheduleAt) : null,
        scheduleState: input.scheduleState,
        scheduleBefore: input.scheduleBefore,
        revision: nextRevision,
        updatedBy: actorId,
        updatedAt: new Date(),
      });
      try {
        createModuleRegistry(moduleCatalog.map((entry) => definitionFor(entry, rowById.get(entry.id))));
      } catch {
        invalid('invalid-module-configuration');
      }

      const updatedAt = new Date();
      await transaction
        .update(modules)
        .set({
          state: input.state,
          scheduleAt: input.scheduleAt ? new Date(input.scheduleAt) : null,
          scheduleState: input.scheduleState,
          scheduleBefore: input.scheduleBefore,
          revision: nextRevision,
          updatedBy: actorId,
          updatedAt,
        })
        .where(eq(modules.id, moduleId));
      const invalidation = await enqueueJob(transaction as unknown as AuditExecutor, {
        type: 'module.cache.invalidate',
        idempotencyKey: moduleInvalidationIdempotencyKey(moduleId, nextRevision),
        payload: { moduleId, revision: nextRevision },
        moduleId,
        moduleRevision: nextRevision,
      });
      await this.audit.recordInTransaction(
        transaction as unknown as AuditExecutor,
        'admin.modules.updated',
        'success',
        context,
        {
          actorType: 'admin_user',
          actorId,
          targetType: 'module',
          targetId: moduleId,
          metadata: {
            previousState: row.state,
            nextState: input.state,
            previousRevision: row.revision,
            nextRevision,
            scheduleAt: input.scheduleAt,
            scheduleState: input.scheduleState,
            scheduleBefore: input.scheduleBefore,
            invalidationJobId: invalidation.id,
          },
        },
      );
    });

    let cacheInvalidated = false;
    try {
      await this.redis.delete(publicModuleStateCacheKey);
      cacheInvalidated = true;
    } catch {
      // PostgreSQL is authoritative. The public read model uses a short,
      // schedule-bounded cache and retries invalidation on the next mutation.
    }
    return { module: await this.get(moduleId), cacheInvalidated };
  }
}
