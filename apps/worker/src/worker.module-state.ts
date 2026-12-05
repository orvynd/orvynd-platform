import {
  createModuleRegistry,
  isModuleState,
  isSchedulableModuleState,
  listModuleAvailability,
  moduleCatalog,
  moduleMutationLockId,
  type JobGateMode,
  type ModuleDefinition,
} from '@orvynd/core';
import type { modules } from '@orvynd/database';
import { sql } from 'drizzle-orm';

import type { WorkerExecutor, WorkerJobRow } from './worker.types.js';

export interface ModuleGateResult {
  readonly proceed: boolean;
  readonly reason: 'available' | 'module-unavailable' | 'module-revision-conflict' | 'module-missing';
  readonly availability?: string;
}

function definitionsFor(rows: readonly (typeof modules.$inferSelect)[]): ModuleDefinition[] {
  const rowById = new Map(rows.map((row) => [row.id, row]));
  return moduleCatalog.map((entry) => {
    const row = rowById.get(entry.id);
    if (!row || !isModuleState(row.state)) {
      return { id: entry.id, state: 'disabled', dependencies: entry.dependencies ?? [] };
    }
    if (row.state === 'scheduled') {
      if (
        !row.scheduleAt ||
        !row.scheduleState ||
        !isSchedulableModuleState(row.scheduleState) ||
        (row.scheduleBefore !== null && !isSchedulableModuleState(row.scheduleBefore))
      ) {
        return { id: entry.id, state: 'disabled', dependencies: entry.dependencies ?? [] };
      }
      return {
        id: entry.id,
        state: 'scheduled',
        dependencies: entry.dependencies ?? [],
        schedule: {
          at: row.scheduleAt.toISOString(),
          state: row.scheduleState,
          ...(row.scheduleBefore ? { before: row.scheduleBefore } : {}),
        },
      };
    }
    return { id: entry.id, state: row.state, dependencies: entry.dependencies ?? [] };
  });
}

/**
 * Runs inside the job's final transaction. The shared module mutation lock is
 * the serialization point: a disable/maintenance update cannot commit between
 * this check and the job's terminal state transition.
 */
export async function enforceModuleGate(
  executor: WorkerExecutor,
  job: WorkerJobRow,
  gate: JobGateMode,
  now: Date,
): Promise<ModuleGateResult> {
  if (gate === 'none') return { proceed: true, reason: 'available' };
  if (!job.module_id || job.module_revision === null) {
    return { proceed: gate === 'observe', reason: 'module-missing' };
  }
  await executor.execute(sql`select pg_advisory_xact_lock(${moduleMutationLockId})`);
  const rows = await executor.execute(sql`
    SELECT
      id,
      state,
      dependencies,
      schedule_at AS "scheduleAt",
      schedule_state AS "scheduleState",
      schedule_before AS "scheduleBefore",
      revision,
      updated_by AS "updatedBy",
      updated_at AS "updatedAt"
    FROM modules
  `);
  const moduleRows = (rows as unknown as { rows?: (typeof modules.$inferSelect)[] }).rows ?? [];
  const target = moduleRows.find((row) => row.id === job.module_id);
  if (!target) return { proceed: gate === 'observe', reason: 'module-missing' };
  if (target.revision !== job.module_revision) {
    return { proceed: gate === 'observe', reason: 'module-revision-conflict' };
  }
  const availability = listModuleAvailability(createModuleRegistry(definitionsFor(moduleRows)), now).find(
    (entry) => entry.id === job.module_id,
  );
  if (!availability?.available) {
    return {
      proceed: gate === 'observe',
      reason: 'module-unavailable',
      availability: availability?.reason ?? 'unknown-module',
    };
  }
  return { proceed: true, reason: 'available', availability: availability.state };
}

export function moduleGateForJobType(type: string): JobGateMode {
  if (type === 'module.cache.invalidate') return 'none';
  if (type === 'system.retention.purge') return 'none';
  return 'required';
}
