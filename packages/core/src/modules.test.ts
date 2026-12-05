import { describe, expect, it } from 'vitest';

import {
  buildModuleCacheKey,
  createModuleRegistry,
  isModuleAvailable,
  isSchedulableModuleState,
  isValidModuleId,
  listModuleAvailability,
  moduleCachePrefix,
  moduleStates,
  resolveModuleAvailability,
  resolveModuleState,
  schedulableModuleStates,
  type ModuleDefinition,
} from './modules.js';

const now = '2026-12-05T12:00:00.000Z';
const atNow = Date.parse(now);

function registry(...definitions: readonly ModuleDefinition[]) {
  return createModuleRegistry(definitions);
}

describe('module registry and state resolution', () => {
  it('declares the four module states and three schedulable states', () => {
    expect(moduleStates).toEqual(['enabled', 'disabled', 'maintenance', 'scheduled']);
    expect(schedulableModuleStates).toEqual(['enabled', 'disabled', 'maintenance']);
    expect(isSchedulableModuleState('enabled')).toBe(true);
    expect(isSchedulableModuleState('scheduled')).toBe(false);
    expect(isValidModuleId('search')).toBe(true);
    expect(isValidModuleId('Search')).toBe(false);
    expect(isValidModuleId('__proto__')).toBe(false);
  });

  it('returns manually configured states unchanged', () => {
    expect(resolveModuleState({ id: 'search', state: 'enabled' }, now)).toBe('enabled');
    expect(resolveModuleState({ id: 'search', state: 'disabled' }, now)).toBe('disabled');
    expect(resolveModuleState({ id: 'search', state: 'maintenance' }, now)).toBe('maintenance');
  });

  it('fails closed before a scheduled enable and applies the target at the inclusive instant', () => {
    const definition: ModuleDefinition = {
      id: 'scheduled-launch',
      state: 'scheduled',
      schedule: { at: '2026-12-05T13:00:00.000Z', state: 'enabled' },
    };
    expect(resolveModuleState(definition, '2026-12-05T12:59:59.999Z')).toBe('disabled');
    expect(resolveModuleState(definition, '2026-12-05T13:00:00.000Z')).toBe('enabled');
    expect(resolveModuleState(definition, atNow)).toBe('disabled');
  });

  it('supports a scheduled disable and an explicit pre-schedule state', () => {
    const definition: ModuleDefinition = {
      id: 'legacy-search',
      state: 'scheduled',
      schedule: { at: '2026-12-05T11:00:00.000Z', state: 'disabled', before: 'enabled' },
    };
    expect(resolveModuleState(definition, '2026-12-05T10:59:59.999Z')).toBe('enabled');
    expect(resolveModuleState(definition, '2026-12-05T11:00:00.000Z')).toBe('disabled');
  });

  it('fails closed for invalid clocks or invalid scheduled declarations', () => {
    const definition: ModuleDefinition = {
      id: 'broken-schedule',
      state: 'scheduled',
      schedule: { at: 'not-a-date', state: 'enabled' },
    };
    expect(resolveModuleState(definition, now)).toBe('disabled');
    expect(resolveModuleState({ id: 'broken', state: 'scheduled' }, now)).toBe('disabled');
    expect(resolveModuleState({ ...definition, schedule: { at: now, state: 'enabled' } }, Number.NaN)).toBe('disabled');
  });

  it('rejects duplicate, unknown, self, cyclic and malformed declarations', () => {
    expect(() => registry({ id: 'alpha', state: 'enabled' }, { id: 'alpha', state: 'disabled' })).toThrow(
      /Duplicate module id/,
    );
    expect(() => registry({ id: 'Alpha', state: 'enabled' })).toThrow(/Invalid module id/);
    expect(() => registry({ id: 'alpha', state: 'enabled', dependencies: ['alpha'] })).toThrow(
      /cannot depend on itself/,
    );
    expect(() => registry({ id: 'alpha', state: 'enabled', dependencies: ['missing'] })).toThrow(
      /unknown module missing/,
    );
    expect(() =>
      registry(
        { id: 'alpha', state: 'enabled', dependencies: ['beta'] },
        { id: 'beta', state: 'enabled', dependencies: ['gamma'] },
        { id: 'gamma', state: 'enabled', dependencies: ['alpha'] },
      ),
    ).toThrow(/dependency cycle/);
    expect(() => registry({ id: 'alpha', state: 'enabled', dependencies: ['beta', 'beta'] })).toThrow(
      /Duplicate dependency/,
    );
  });

  it('requires schedules only on scheduled modules and validates their instants/states', () => {
    expect(() => registry({ id: 'alpha', state: 'scheduled' })).toThrow(/valid ISO instant/);
    expect(() => registry({ id: 'alpha', state: 'enabled', schedule: { at: now, state: 'enabled' } })).toThrow(
      /only declare a schedule/,
    );
    expect(() =>
      registry({ id: 'alpha', state: 'scheduled', schedule: { at: '2026-13-40', state: 'enabled' } }),
    ).toThrow(/valid ISO instant/);
    expect(() =>
      registry({
        id: 'alpha',
        state: 'scheduled',
        schedule: { at: '2026-02-30T12:00:00.000Z', state: 'enabled' },
      }),
    ).toThrow(/valid ISO instant/);
    expect(() =>
      registry({
        id: 'alpha',
        state: 'scheduled',
        schedule: { at: now, state: 'scheduled' as 'enabled' },
      }),
    ).toThrow(/invalid target state/);
  });
});

describe('module dependency availability', () => {
  const moduleRegistry = registry(
    { id: 'core', state: 'enabled' },
    { id: 'catalog', state: 'enabled', dependencies: ['core'] },
    { id: 'docs', state: 'maintenance', dependencies: ['core'] },
    { id: 'search', state: 'disabled', dependencies: ['core'] },
    {
      id: 'status-page',
      state: 'scheduled',
      schedule: { at: '2026-12-05T11:00:00.000Z', state: 'enabled' },
    },
    {
      id: 'future-launch',
      state: 'scheduled',
      dependencies: ['core'],
      schedule: { at: '2026-12-05T13:00:00.000Z', state: 'enabled' },
    },
    {
      id: 'dependent-launch',
      state: 'scheduled',
      dependencies: ['search'],
      schedule: { at: '2026-12-05T11:00:00.000Z', state: 'enabled' },
    },
    { id: 'catalog-consumer', state: 'enabled', dependencies: ['catalog'] },
  );

  it('makes only enabled modules with enabled dependencies available', () => {
    expect(isModuleAvailable(moduleRegistry, 'core', now)).toBe(true);
    expect(isModuleAvailable(moduleRegistry, 'catalog', now)).toBe(true);
    expect(isModuleAvailable(moduleRegistry, 'catalog-consumer', now)).toBe(true);
    expect(isModuleAvailable(moduleRegistry, 'status-page', now)).toBe(true);
    expect(isModuleAvailable(moduleRegistry, 'missing', now)).toBe(false);
  });

  it('reports disabled, maintenance and pre-schedule states fail closed', () => {
    expect(resolveModuleAvailability(moduleRegistry, 'search', now)).toMatchObject({
      configuredState: 'disabled',
      state: 'disabled',
      available: false,
      reason: 'disabled',
    });
    expect(resolveModuleAvailability(moduleRegistry, 'docs', now)).toMatchObject({
      state: 'maintenance',
      available: false,
      reason: 'maintenance',
    });
    expect(resolveModuleAvailability(moduleRegistry, 'future-launch', now)).toMatchObject({
      configuredState: 'scheduled',
      state: 'disabled',
      available: false,
      reason: 'disabled',
    });
  });

  it('blocks dependents of unavailable modules with direct blockedBy evidence', () => {
    const result = resolveModuleAvailability(moduleRegistry, 'dependent-launch', now);
    expect(result).toMatchObject({
      state: 'enabled',
      available: false,
      reason: 'dependency-unavailable',
      blockedBy: ['search'],
    });
  });

  it('lists availability in deterministic module-id order', () => {
    const availability = listModuleAvailability(moduleRegistry, now);
    expect(availability.map((entry) => entry.id)).toEqual([...availability.map((entry) => entry.id)].sort());
    expect(availability.find((entry) => entry.id === 'core')).toMatchObject({
      available: true,
      blockedBy: [],
    });
  });
});

describe('module cache keys', () => {
  it('contains locale, module, resource and typed revision in a stable namespace', () => {
    expect(buildModuleCacheKey({ moduleId: 'catalog', locale: 'en', revision: 7 })).toBe(
      'orvynd:module:catalog:en:root:n7',
    );
    expect(buildModuleCacheKey({ moduleId: 'catalog', locale: 'tr', revision: 7, resource: 'project-card' })).toBe(
      'orvynd:module:catalog:tr:project-card:n7',
    );
    expect(buildModuleCacheKey({ moduleId: 'catalog', locale: 'en', revision: 'rev-7' })).toBe(
      'orvynd:module:catalog:en:root:srev-7',
    );
    expect(moduleCachePrefix('catalog')).toBe('orvynd:module:catalog:');
  });

  it('changes when locale, module, resource or revision changes', () => {
    const base = buildModuleCacheKey({ moduleId: 'catalog', locale: 'en', revision: 1 });
    expect(buildModuleCacheKey({ moduleId: 'catalog', locale: 'tr', revision: 1 })).not.toBe(base);
    expect(buildModuleCacheKey({ moduleId: 'docs', locale: 'en', revision: 1 })).not.toBe(base);
    expect(buildModuleCacheKey({ moduleId: 'catalog', locale: 'en', revision: 1, resource: 'list' })).not.toBe(base);
    expect(buildModuleCacheKey({ moduleId: 'catalog', locale: 'en', revision: 2 })).not.toBe(base);
    expect(buildModuleCacheKey({ moduleId: 'catalog', locale: 'en', revision: '1' })).not.toBe(base);
  });

  it('rejects unsafe key material instead of normalizing collisions', () => {
    for (const moduleId of ['', 'Catalog', 'catalog:admin', '__proto__', '../catalog']) {
      expect(() => buildModuleCacheKey({ moduleId, locale: 'en', revision: 1 })).toThrow();
    }
    for (const locale of ['', 'EN', 'en_US', 'en:admin', '../en']) {
      expect(() => buildModuleCacheKey({ moduleId: 'catalog', locale, revision: 1 })).toThrow();
    }
    for (const revision of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => buildModuleCacheKey({ moduleId: 'catalog', locale: 'en', revision })).toThrow();
    }
    expect(() =>
      buildModuleCacheKey({ moduleId: 'catalog', locale: 'en', revision: 1, resource: '../admin' }),
    ).toThrow();
  });
});
