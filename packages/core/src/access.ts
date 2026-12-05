export const launchRoleIds = ['owner', 'admin', 'editor', 'release_manager', 'viewer'] as const;
export const optionalRoleIds = ['moderator', 'support'] as const;
export const roleIds = [...launchRoleIds, ...optionalRoleIds] as const;

export type LaunchRoleId = (typeof launchRoleIds)[number];
export type OptionalRoleId = (typeof optionalRoleIds)[number];
export type RoleId = (typeof roleIds)[number];

export const permissions = [
  'content:read',
  'content:write',
  'content:publish',
  'content:moderate',
  'content:permanent_delete',
  'release:publish',
  'release:yank',
  'release:permanent_delete',
  'support:read',
  'support:respond',
  'admin:users:read',
  'admin:users:manage',
  'admin:roles:read',
  'admin:roles:manage',
  'admin:security:manage',
  'admin:modules:read',
  'admin:modules:manage',
  'admin:jobs:read',
  'admin:jobs:replay',
  'audit:read',
  'audit:retention:manage',
  'backup:restore',
] as const;

export type Permission = (typeof permissions)[number];

export interface RoleDefinition {
  readonly id: RoleId;
  readonly label: string;
  readonly optional: boolean;
  readonly permissions: readonly Permission[];
}

const ownerPermissions = [...permissions];
const adminPermissions = permissions.filter(
  (permission) =>
    ![
      'admin:users:manage',
      'admin:roles:manage',
      'admin:security:manage',
      'audit:retention:manage',
      'backup:restore',
    ].includes(permission),
);
const editorPermissions: readonly Permission[] = [
  'content:read',
  'content:write',
  'admin:modules:read',
  'admin:jobs:read',
];
const releaseManagerPermissions: readonly Permission[] = [
  'content:read',
  'release:publish',
  'release:yank',
  'admin:modules:read',
  'admin:jobs:read',
];
const viewerPermissions: readonly Permission[] = [
  'content:read',
  'admin:modules:read',
  'admin:jobs:read',
  'audit:read',
];

export const roleDefinitions: readonly RoleDefinition[] = [
  { id: 'owner', label: 'Owner', optional: false, permissions: ownerPermissions },
  { id: 'admin', label: 'Admin', optional: false, permissions: adminPermissions },
  { id: 'editor', label: 'Editor', optional: false, permissions: editorPermissions },
  {
    id: 'release_manager',
    label: 'Release Manager',
    optional: false,
    permissions: releaseManagerPermissions,
  },
  { id: 'viewer', label: 'Viewer', optional: false, permissions: viewerPermissions },
  {
    id: 'moderator',
    label: 'Moderator',
    optional: true,
    permissions: ['content:read', 'content:moderate'],
  },
  {
    id: 'support',
    label: 'Support',
    optional: true,
    permissions: ['support:read', 'support:respond'],
  },
];

const roleById = new Map(roleDefinitions.map((role) => [role.id, role]));

export function isRoleId(value: string): value is RoleId {
  return roleById.has(value as RoleId);
}

export function isLaunchRole(value: string): value is LaunchRoleId {
  return (launchRoleIds as readonly string[]).includes(value);
}

export function isPermission(value: string): value is Permission {
  return (permissions as readonly string[]).includes(value);
}

export function getRoleDefinition(role: RoleId): RoleDefinition {
  const definition = roleById.get(role);
  if (!definition) throw new TypeError(`Unknown role: ${role}`);
  return definition;
}

export function roleHasPermission(role: RoleId, permission: Permission): boolean {
  return getRoleDefinition(role).permissions.includes(permission);
}

export function rolesHavePermission(roles: readonly RoleId[], permission: Permission): boolean {
  return roles.some((role) => roleHasPermission(role, permission));
}

export function permissionsForRoles(roles: readonly RoleId[]): readonly Permission[] {
  return [...new Set(roles.flatMap((role) => getRoleDefinition(role).permissions))].sort();
}

export interface AccessScope {
  /** `global`, `owned`, or an object namespace such as `project`, `release`, `docs`. */
  readonly type: string;
  readonly id?: string;
}

export interface AccessResource {
  readonly type: string;
  readonly id: string;
  readonly ownerUserId?: string;
}

const scopeTypePattern = /^[a-z][a-z0-9_-]{0,31}$/;
const resourceIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** Object-level authorization is deny-by-default and never treats UI state as a grant. */
export function scopeAllows(scope: AccessScope, resource: AccessResource | undefined, userId: string): boolean {
  if (!userId || !scopeTypePattern.test(scope.type)) return false;
  if (scope.type === 'global') return scope.id === undefined;
  if (!resource || !resourceIdPattern.test(resource.id) || !scopeTypePattern.test(resource.type)) return false;
  if (scope.type === 'owned') {
    return scope.id === undefined && resource.ownerUserId === userId;
  }
  return scope.type === resource.type && scope.id === resource.id;
}

export function normalizeRoleIds(values: readonly string[]): readonly RoleId[] {
  const unique = [...new Set(values)];
  if (unique.length === 0 || unique.some((role) => !isRoleId(role))) {
    throw new TypeError('Invalid role set');
  }
  if (unique.some((role) => getRoleDefinition(role as RoleId).optional)) {
    throw new TypeError('Optional roles are not active in this release');
  }
  return unique as RoleId[];
}
