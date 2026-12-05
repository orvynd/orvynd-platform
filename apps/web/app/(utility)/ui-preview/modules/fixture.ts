import type { ModuleDefinition } from '@orvynd/core';

export const moduleFixtureNow = '2026-12-05T12:00:00.000Z';

/**
 * Test-only module declarations. These are deliberately not production module
 * consumers; they exercise state, dependency and cache-key behavior.
 */
export const moduleFixtureDefinitions: readonly ModuleDefinition[] = [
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
  {
    id: 'legacy-search',
    state: 'scheduled',
    schedule: { at: '2026-12-05T11:00:00.000Z', state: 'disabled', before: 'enabled' },
  },
];
