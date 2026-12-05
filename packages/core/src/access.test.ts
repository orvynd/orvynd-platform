import { describe, expect, it } from 'vitest';

import {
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
  scopeAllows,
} from './access.js';

describe('RBAC role and permission catalog', () => {
  it('contains only the five launch roles and optional infrastructure roles', () => {
    expect(launchRoleIds).toEqual(['owner', 'admin', 'editor', 'release_manager', 'viewer']);
    expect(optionalRoleIds).toEqual(['moderator', 'support']);
    expect(roleDefinitions.filter((role) => !role.optional)).toHaveLength(5);
    expect(roleDefinitions.filter((role) => role.optional)).toHaveLength(2);
    expect(isLaunchRole('owner')).toBe(true);
    expect(isLaunchRole('moderator')).toBe(false);
    expect(isRoleId('support')).toBe(true);
  });

  it('keeps role changes, security settings, audit retention and restore owner-only', () => {
    for (const permission of [
      'admin:users:manage',
      'admin:roles:manage',
      'admin:security:manage',
      'audit:retention:manage',
      'backup:restore',
    ] as const) {
      expect(roleHasPermission('owner', permission)).toBe(true);
      for (const role of ['admin', 'editor', 'release_manager', 'viewer'] as const) {
        expect(roleHasPermission(role, permission)).toBe(false);
      }
    }
  });

  it('gives each launch role a least-privilege matrix', () => {
    expect(roleHasPermission('editor', 'content:write')).toBe(true);
    expect(roleHasPermission('editor', 'content:publish')).toBe(false);
    expect(roleHasPermission('release_manager', 'release:publish')).toBe(true);
    expect(roleHasPermission('release_manager', 'release:yank')).toBe(true);
    expect(roleHasPermission('release_manager', 'content:write')).toBe(false);
    expect(roleHasPermission('viewer', 'content:read')).toBe(true);
    expect(roleHasPermission('viewer', 'content:write')).toBe(false);
    expect(permissionsForRoles(['editor', 'viewer'])).not.toContain('release:publish');
    expect(isPermission('admin:roles:manage')).toBe(true);
    expect(isPermission('admin:unknown')).toBe(false);
  });

  it('does not activate optional roles or accept invalid role sets', () => {
    expect(() => normalizeRoleIds(['moderator'])).toThrow(/Optional roles/);
    expect(() => normalizeRoleIds([])).toThrow(/Invalid role/);
    expect(() => normalizeRoleIds(['owner', 'unknown'])).toThrow(/Invalid role/);
    expect(normalizeRoleIds(['viewer', 'viewer', 'editor'])).toEqual(['viewer', 'editor']);
    expect(getRoleDefinition('release_manager').label).toBe('Release Manager');
    expect(permissions).toContain('admin:roles:manage');
  });
});

describe('object-level access scopes', () => {
  const resource = { type: 'project', id: 'project-1', ownerUserId: 'user-1' };

  it('allows global grants without treating them as a UI-only concern', () => {
    expect(scopeAllows({ type: 'global' }, resource, 'user-2')).toBe(true);
    expect(scopeAllows({ type: 'global', id: 'project-1' }, resource, 'user-2')).toBe(false);
    expect(scopeAllows({ type: 'global' }, resource, '')).toBe(false);
  });

  it('denies horizontal access to another object and allows an exact scope', () => {
    expect(scopeAllows({ type: 'project', id: 'project-1' }, resource, 'user-2')).toBe(true);
    expect(scopeAllows({ type: 'project', id: 'project-2' }, resource, 'user-2')).toBe(false);
    expect(scopeAllows({ type: 'release', id: 'project-1' }, resource, 'user-2')).toBe(false);
  });

  it('supports ownership only when the resource owner is supplied by the server', () => {
    expect(scopeAllows({ type: 'owned' }, resource, 'user-1')).toBe(true);
    expect(scopeAllows({ type: 'owned' }, resource, 'user-2')).toBe(false);
    expect(scopeAllows({ type: 'owned' }, { type: 'project', id: 'project-1' }, 'user-1')).toBe(false);
    expect(scopeAllows({ type: 'owned' }, undefined, 'user-1')).toBe(false);
  });

  it('fails closed for malformed resource and scope material', () => {
    expect(scopeAllows({ type: 'project', id: '../../etc' }, resource, 'user-1')).toBe(false);
    expect(scopeAllows({ type: 'bad type', id: 'x' }, resource, 'user-1')).toBe(false);
    expect(scopeAllows({ type: 'project', id: 'x' }, { type: 'project', id: '' }, 'user-1')).toBe(false);
  });
});
