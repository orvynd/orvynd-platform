export const moduleStates = ['enabled', 'disabled', 'maintenance', 'scheduled'] as const;
export type ModuleState = (typeof moduleStates)[number];

export const schedulableModuleStates = ['enabled', 'disabled', 'maintenance'] as const;

export type SchedulableModuleState = (typeof schedulableModuleStates)[number];

export interface ModuleSchedule {
  /** Inclusive ISO-8601 instant at which `state` becomes effective. */
  readonly at: string;
  readonly state: SchedulableModuleState;
  /** Effective state before `at`. Defaults to fail-closed `disabled`. */
  readonly before?: SchedulableModuleState;
}

export interface ModuleDefinition {
  readonly id: string;
  readonly state: ModuleState;
  readonly dependencies?: readonly string[];
  readonly schedule?: ModuleSchedule;
}

export interface ModuleRegistry {
  readonly modules: ReadonlyMap<string, ModuleDefinition>;
}

export interface ModuleCatalogEntry extends ModuleDefinition {
  readonly label: string;
  readonly description: string;
  /** Core remains enabled; only existing public surfaces are operator-managed. */
  readonly manageable: boolean;
}

/**
 * Code-reviewed launch catalog. Database rows may change state and schedule,
 * but cannot introduce a module, dependency or consumer that is not reviewed
 * in this file. Faz 20 intentionally manages only surfaces that exist now.
 */
export const moduleCatalog: readonly ModuleCatalogEntry[] = [
  {
    id: 'core',
    label: 'Core platform',
    description: 'Required runtime foundation. This module cannot be disabled.',
    state: 'enabled',
    manageable: false,
  },
  {
    id: 'projects',
    label: 'Projects',
    description: 'Project discovery surface on the public home page.',
    state: 'enabled',
    dependencies: ['core'],
    manageable: true,
  },
  {
    id: 'docs',
    label: 'Documentation',
    description: 'Documentation surface on the public home page.',
    state: 'enabled',
    dependencies: ['core'],
    manageable: true,
  },
  {
    id: 'changelog',
    label: 'Changelog',
    description: 'Release changelog surface on the public home page.',
    state: 'enabled',
    dependencies: ['core'],
    manageable: true,
  },
];

/**
 * Shared by admin module mutations and worker final commits so a disable or
 * maintenance transition cannot race an in-flight module-gated job.
 */
export const moduleMutationLockId = 7272902005;

const moduleCatalogById = new Map(moduleCatalog.map((entry) => [entry.id, entry]));

export function getModuleCatalogEntry(moduleId: string): ModuleCatalogEntry | null {
  return moduleCatalogById.get(moduleId) ?? null;
}

export function isManageableModule(moduleId: string): boolean {
  return moduleCatalogById.get(moduleId)?.manageable === true;
}

export type ModuleUnavailableReason =
  'unknown-module' | 'disabled' | 'maintenance' | 'dependency-unavailable' | 'dependency-cycle';

export interface ModuleAvailability {
  readonly id: string;
  readonly configuredState: ModuleState | null;
  readonly state: SchedulableModuleState;
  readonly available: boolean;
  readonly reason?: ModuleUnavailableReason;
  readonly blockedBy: readonly string[];
}

export interface ModuleCacheKeyInput {
  readonly moduleId: string;
  readonly locale: string;
  readonly revision: number | string;
  readonly resource?: string;
}

export type ModuleInstant = Date | number | string;

const moduleIdPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const localePattern = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/;
const resourcePattern = /^[a-z0-9][a-z0-9._-]{0,127}$/i;
const revisionPattern = /^[a-z0-9][a-z0-9._-]{0,127}$/i;
const isoInstantPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

export function isModuleState(value: string): value is ModuleState {
  return moduleStates.some((state) => state === value);
}

export function isSchedulableModuleState(value: string): value is SchedulableModuleState {
  return schedulableModuleStates.some((state) => state === value);
}

export function isValidModuleId(value: string): boolean {
  return typeof value === 'string' && value.length <= 64 && moduleIdPattern.test(value);
}

function isCalendarDay(value: string): boolean {
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (month < 1 || month > 12 || day < 1) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= (daysInMonth[month - 1] ?? 0);
}

function isIsoInstant(value: string): boolean {
  return isoInstantPattern.test(value) && isCalendarDay(value) && Number.isFinite(Date.parse(value));
}

function validateDefinition(definition: ModuleDefinition): void {
  if (!isValidModuleId(definition.id)) {
    throw new TypeError(`Invalid module id: ${String(definition.id)}`);
  }
  if (!isModuleState(definition.state)) {
    throw new TypeError(`Invalid state for module ${definition.id}: ${String(definition.state)}`);
  }
  const dependencies = definition.dependencies ?? [];
  if (new Set(dependencies).size !== dependencies.length) {
    throw new TypeError(`Duplicate dependency declared by module ${definition.id}`);
  }
  for (const dependency of dependencies) {
    if (!isValidModuleId(dependency)) {
      throw new TypeError(`Invalid dependency id on module ${definition.id}: ${dependency}`);
    }
    if (dependency === definition.id) {
      throw new TypeError(`Module ${definition.id} cannot depend on itself`);
    }
  }
  if (definition.state === 'scheduled') {
    const schedule = definition.schedule;
    if (!schedule || !isIsoInstant(schedule.at)) {
      throw new TypeError(`Scheduled module ${definition.id} requires a valid ISO instant`);
    }
    if (!isSchedulableModuleState(schedule.state)) {
      throw new TypeError(`Scheduled module ${definition.id} has an invalid target state`);
    }
    if (schedule.before !== undefined && !isSchedulableModuleState(schedule.before)) {
      throw new TypeError(`Scheduled module ${definition.id} has an invalid pre-schedule state`);
    }
  } else if (definition.schedule) {
    throw new TypeError(`Module ${definition.id} can only declare a schedule in the scheduled state`);
  }
}

function assertAcyclic(modules: ReadonlyMap<string, ModuleDefinition>): void {
  const visited = new Set<string>();
  const visit = (id: string, trail: readonly string[]): void => {
    if (trail.includes(id)) {
      throw new TypeError(`Module dependency cycle: ${[...trail, id].join(' -> ')}`);
    }
    if (visited.has(id)) return;
    const definition = modules.get(id);
    if (!definition) return;
    for (const dependency of definition.dependencies ?? []) {
      visit(dependency, [...trail, id]);
    }
    visited.add(id);
  };
  for (const id of modules.keys()) {
    visit(id, []);
  }
}

export function createModuleRegistry(definitions: readonly ModuleDefinition[]): ModuleRegistry {
  const modules = new Map<string, ModuleDefinition>();
  for (const definition of definitions) {
    validateDefinition(definition);
    if (modules.has(definition.id)) {
      throw new TypeError(`Duplicate module id: ${definition.id}`);
    }
    modules.set(definition.id, {
      ...definition,
      dependencies: [...(definition.dependencies ?? [])],
      ...(definition.schedule ? { schedule: { ...definition.schedule } } : {}),
    });
  }
  for (const definition of modules.values()) {
    for (const dependency of definition.dependencies ?? []) {
      if (!modules.has(dependency)) {
        throw new TypeError(`Module ${definition.id} depends on unknown module ${dependency}`);
      }
    }
  }
  assertAcyclic(modules);
  return { modules };
}

function epochMillis(now: ModuleInstant): number {
  if (now instanceof Date) {
    const value = now.getTime();
    return Number.isFinite(value) ? value : Number.NaN;
  }
  if (typeof now === 'string') {
    return isIsoInstant(now) ? Date.parse(now) : Number.NaN;
  }
  return Number.isFinite(now) ? now : Number.NaN;
}

/**
 * Resolves the effective state at a caller-provided instant. Scheduled modules
 * fail closed to `before` (disabled by default) until their inclusive `at`.
 */
export function resolveModuleState(definition: ModuleDefinition, now: ModuleInstant): SchedulableModuleState {
  if (definition.state !== 'scheduled') {
    return definition.state;
  }
  const schedule = definition.schedule;
  if (!schedule || !isIsoInstant(schedule.at)) {
    return 'disabled';
  }
  const current = epochMillis(now);
  if (!Number.isFinite(current)) {
    return 'disabled';
  }
  return current >= Date.parse(schedule.at) ? schedule.state : (schedule.before ?? 'disabled');
}

export function resolveModuleAvailability(
  registry: ModuleRegistry,
  moduleId: string,
  now: ModuleInstant,
): ModuleAvailability {
  return resolveAvailability(registry, moduleId, now, []);
}

function resolveAvailability(
  registry: ModuleRegistry,
  moduleId: string,
  now: ModuleInstant,
  trail: readonly string[],
): ModuleAvailability {
  const definition = registry.modules.get(moduleId);
  if (!definition) {
    return {
      id: moduleId,
      configuredState: null,
      state: 'disabled',
      available: false,
      reason: 'unknown-module',
      blockedBy: [],
    };
  }
  const state = resolveModuleState(definition, now);
  const base = { id: moduleId, configuredState: definition.state, state } as const;
  if (state === 'maintenance') {
    return { ...base, available: false, reason: 'maintenance', blockedBy: [] };
  }
  if (state !== 'enabled') {
    return { ...base, available: false, reason: 'disabled', blockedBy: [] };
  }
  if (trail.includes(moduleId)) {
    return { ...base, available: false, reason: 'dependency-cycle', blockedBy: [moduleId] };
  }
  const blockedBy = (definition.dependencies ?? [])
    .filter((dependency) => !resolveAvailability(registry, dependency, now, [...trail, moduleId]).available)
    .slice()
    .sort();
  if (blockedBy.length > 0) {
    return { ...base, available: false, reason: 'dependency-unavailable', blockedBy };
  }
  return { ...base, available: true, blockedBy: [] };
}

export function listModuleAvailability(registry: ModuleRegistry, now: ModuleInstant): readonly ModuleAvailability[] {
  return [...registry.modules.keys()].sort().map((moduleId) => resolveModuleAvailability(registry, moduleId, now));
}

export function isModuleAvailable(registry: ModuleRegistry, moduleId: string, now: ModuleInstant): boolean {
  return resolveModuleAvailability(registry, moduleId, now).available;
}

export function moduleCachePrefix(moduleId: string): string {
  if (!isValidModuleId(moduleId)) {
    throw new TypeError(`Invalid module id: ${moduleId}`);
  }
  return `orvynd:module:${moduleId}:`;
}

function cacheRevision(revision: number | string): string {
  if (typeof revision === 'number') {
    if (!Number.isSafeInteger(revision) || revision < 0) {
      throw new RangeError('Cache revision must be a non-negative safe integer');
    }
    return `n${revision}`;
  }
  if (!revisionPattern.test(revision)) {
    throw new TypeError(`Invalid cache revision: ${revision}`);
  }
  return `s${revision}`;
}

/**
 * Builds a collision-safe, locale-aware key. The module namespace is stable so
 * module-wide invalidation remains possible via `moduleCachePrefix`.
 */
export function buildModuleCacheKey(input: ModuleCacheKeyInput): string {
  if (!isValidModuleId(input.moduleId)) {
    throw new TypeError(`Invalid module id: ${input.moduleId}`);
  }
  if (!localePattern.test(input.locale)) {
    throw new TypeError(`Invalid cache locale: ${input.locale}`);
  }
  const resource = input.resource ?? 'root';
  if (!resourcePattern.test(resource)) {
    throw new TypeError(`Invalid cache resource: ${resource}`);
  }
  return `${moduleCachePrefix(input.moduleId)}${input.locale}:${resource}:${cacheRevision(input.revision)}`;
}
