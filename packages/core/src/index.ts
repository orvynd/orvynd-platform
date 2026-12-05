export const ORVYND_PLATFORM = 'orvynd-platform' as const;

export const runtimeBoundaries = ['public', 'admin', 'worker'] as const;

export type RuntimeBoundary = (typeof runtimeBoundaries)[number];

export function isRuntimeBoundary(value: string): value is RuntimeBoundary {
  return runtimeBoundaries.some((boundary) => boundary === value);
}

export {
  CANONICAL_CLIENT_IP_HEADER,
  parseCanonicalClientIp,
  resolveCanonicalClientIp,
  type HeaderLookup,
} from './client-ip.js';

export {
  resolveRobotsPolicy,
  seoSurfaces,
  toNextRobots,
  toXRobotsTag,
  type ResolveRobotsPolicyInput,
  type RobotsPolicy,
  type SeoSurface,
} from './seo.js';

export {
  buildModuleCacheKey,
  createModuleRegistry,
  getModuleCatalogEntry,
  isManageableModule,
  isModuleAvailable,
  isSchedulableModuleState,
  isModuleState,
  isValidModuleId,
  listModuleAvailability,
  moduleCachePrefix,
  moduleCatalog,
  moduleMutationLockId,
  moduleStates,
  resolveModuleAvailability,
  resolveModuleState,
  schedulableModuleStates,
  type ModuleAvailability,
  type ModuleCacheKeyInput,
  type ModuleCatalogEntry,
  type ModuleDefinition,
  type ModuleInstant,
  type ModuleRegistry,
  type ModuleSchedule,
  type ModuleState,
  type ModuleUnavailableReason,
  type SchedulableModuleState,
} from './modules.js';

export {
  canonicalizeJobPayload,
  bullmqJobId,
  getJobDefinition,
  isJobErrorCode,
  isJobIdempotencyKey,
  isJobState,
  isJobType,
  jobBackoffDelayMs,
  jobCatalog,
  jobDispatchDedupeKey,
  jobGateModes,
  jobReplayIdempotencyKey,
  jobStates,
  jobTypes,
  moduleInvalidationIdempotencyKey,
  moduleScheduleActivationIdempotencyKey,
  outboxBackoffDelayMs,
  parseJobQueueEnvelope,
  retentionPolicy,
  retentionTables,
  validateJobPayload,
  type JobGateMode,
  type JobQueueEnvelope,
  type JobState,
  type JobType,
  type JobTypeDefinition,
} from './jobs.js';

export {
  getRoleDefinition,
  isLaunchRole,
  isPermission,
  isRoleId,
  launchRoleIds,
  normalizeRoleIds,
  optionalRoleIds,
  permissions,
  permissionsForRoles,
  roleDefinitions,
  roleHasPermission,
  roleIds,
  rolesHavePermission,
  scopeAllows,
  type AccessResource,
  type AccessScope,
  type LaunchRoleId,
  type OptionalRoleId,
  type Permission,
  type RoleDefinition,
  type RoleId,
} from './access.js';

export {
  auditActions,
  auditOutcomes,
  isAuditAction,
  isAuditCorrelationId,
  isAuditOutcome,
  maxAuditMetadataBytes,
  normalizeAuditCorrelationId,
  sanitizeAuditMetadata,
  type AuditAction,
  type AuditMetadata,
  type AuditOutcome,
  type AuditPrimitive,
} from './audit.js';
