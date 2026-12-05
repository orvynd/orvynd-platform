import { Inject, Injectable } from '@nestjs/common';
import {
  createModuleRegistry,
  getModuleCatalogEntry,
  isModuleState,
  isSchedulableModuleState,
  listModuleAvailability,
  moduleCatalog,
  type ModuleDefinition,
} from '@orvynd/core';
import { modules } from '@orvynd/database';

import { publicModuleStateCacheKey, type PublicModuleStatePayload } from '../../runtime/module-state.js';
import { PUBLIC_DATABASE, PUBLIC_REDIS, type PublicDatabase, type PublicRedisService } from './public-data.js';

function fallbackPayload(): PublicModuleStatePayload {
  return {
    revision: 0,
    modules: moduleCatalog.map((entry) => ({
      id: entry.id,
      configuredState: 'disabled',
      state: 'disabled',
      available: false,
      reason: 'disabled',
      blockedBy: [],
      revision: 0,
    })),
  };
}

function parseCached(value: string | null): PublicModuleStatePayload | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<PublicModuleStatePayload>;
    if (!Number.isSafeInteger(parsed.revision) || !Array.isArray(parsed.modules)) return null;
    const moduleIds = new Set<string>();
    for (const entry of parsed.modules) {
      if (
        typeof entry?.id !== 'string' ||
        !getModuleCatalogEntry(entry.id) ||
        moduleIds.has(entry.id) ||
        !isModuleState(entry.configuredState) ||
        !isSchedulableModuleState(entry.state) ||
        typeof entry.available !== 'boolean' ||
        !(
          entry.reason === null ||
          entry.reason === 'disabled' ||
          entry.reason === 'maintenance' ||
          entry.reason === 'unknown-module' ||
          entry.reason === 'dependency-unavailable' ||
          entry.reason === 'dependency-cycle'
        ) ||
        !Array.isArray(entry.blockedBy) ||
        entry.blockedBy.length > moduleCatalog.length ||
        !entry.blockedBy.every((dependency: unknown) => typeof dependency === 'string') ||
        !Number.isSafeInteger(entry.revision) ||
        entry.revision < 0 ||
        (entry.available && entry.reason !== null) ||
        (!entry.available && entry.reason === null)
      ) {
        return null;
      }
      moduleIds.add(entry.id);
    }
    if (moduleIds.size !== moduleCatalog.length) return null;
    return parsed as PublicModuleStatePayload;
  } catch {
    return null;
  }
}

@Injectable()
export class ModuleStateService {
  constructor(
    @Inject(PUBLIC_DATABASE) private readonly db: PublicDatabase,
    @Inject(PUBLIC_REDIS) private readonly redis: PublicRedisService,
  ) {}

  private async loadFromDatabase(now: Date): Promise<{ payload: PublicModuleStatePayload; ttlMilliseconds: number }> {
    const rows = await this.db
      .select({
        id: modules.id,
        state: modules.state,
        scheduleAt: modules.scheduleAt,
        scheduleState: modules.scheduleState,
        scheduleBefore: modules.scheduleBefore,
        revision: modules.revision,
      })
      .from(modules);
    const rowById = new Map(rows.map((row) => [row.id, row]));
    let nearestSchedule = Number.POSITIVE_INFINITY;

    const definitions: ModuleDefinition[] = moduleCatalog.map((entry) => {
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
        const boundary = row.scheduleAt.getTime();
        if (boundary > now.getTime()) nearestSchedule = Math.min(nearestSchedule, boundary);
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

    const registry = createModuleRegistry(definitions);
    const availability = listModuleAvailability(registry, now);
    const revisionById = new Map(rows.map((row) => [row.id, row.revision]));
    const payload: PublicModuleStatePayload = {
      revision: rows.reduce((maximum, row) => Math.max(maximum, row.revision), 0),
      modules: availability.map((entry) => ({
        id: entry.id,
        configuredState: entry.configuredState ?? 'disabled',
        state: entry.state,
        available: entry.available,
        reason: entry.reason ?? null,
        blockedBy: entry.blockedBy,
        revision: revisionById.get(entry.id) ?? 0,
      })),
    };
    const scheduleTtl = Number.isFinite(nearestSchedule) ? Math.max(1, nearestSchedule - now.getTime()) : 30_000;
    return { payload, ttlMilliseconds: Math.min(30_000, scheduleTtl) };
  }

  async read(): Promise<PublicModuleStatePayload> {
    try {
      const cached = parseCached(await this.redis.get(publicModuleStateCacheKey));
      if (cached) return cached;
    } catch {
      // A cache outage must not weaken module authorization or availability.
    }

    const { payload, ttlMilliseconds } = await this.loadFromDatabase(new Date()).catch(() => ({
      payload: fallbackPayload(),
      ttlMilliseconds: 0,
    }));
    if (ttlMilliseconds > 0) {
      try {
        await this.redis.set(publicModuleStateCacheKey, JSON.stringify(payload), ttlMilliseconds);
      } catch {
        // PostgreSQL remains authoritative; the next request retries the cache.
      }
    }
    return payload;
  }
}
