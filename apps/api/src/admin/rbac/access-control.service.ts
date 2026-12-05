import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  isRoleId,
  normalizeRoleIds,
  permissionsForRoles,
  roleDefinitions,
  roleHasPermission,
  scopeAllows,
  type AccessResource,
  type Permission,
  type RoleId,
} from '@orvynd/core';
import {
  adminInvitations,
  adminRoleAssignments,
  adminSessions,
  adminUsers,
  rolePermissions,
  roles,
} from '@orvynd/database';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import { AdminAuditService } from '../audit/audit.service.js';
import { ADMIN_AUTH_CONFIG, ADMIN_DATABASE, type AdminDatabase } from '../auth/auth.data.js';
import type { AdminAuthConfig } from '../auth/auth.config.js';
import { keyedHash, randomToken } from '../auth/auth.crypto.js';
import type { RequestContext } from '../auth/auth.service.js';

const usernamePattern = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const scopeTypePattern = /^[a-z][a-z0-9_-]{0,31}$/;
const scopeIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const invitationTtlMilliseconds = 24 * 60 * 60 * 1000;
const ownerContinuityLockId = 7272901800;

function invalid(code = 'invalid-input'): never {
  throw new HttpException({ error: code }, HttpStatus.BAD_REQUEST);
}

function conflict(code: string): never {
  throw new HttpException({ error: code }, HttpStatus.CONFLICT);
}

function notFound(): never {
  throw new HttpException({ error: 'not-found' }, HttpStatus.NOT_FOUND);
}

function normalizeUsername(value: unknown): string {
  if (typeof value !== 'string') return '';
  const username = value.trim().toLowerCase();
  return usernamePattern.test(username) ? username : '';
}

function normalizeDisplayName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const displayName = value.trim().replace(/\s+/g, ' ');
  return displayName.length >= 1 && displayName.length <= 80 ? displayName : '';
}

function normalizeRoleInput(value: unknown): readonly RoleId[] {
  if (!Array.isArray(value)) invalid();
  try {
    return normalizeRoleIds(value.map((role) => (typeof role === 'string' ? role : '')));
  } catch {
    invalid();
  }
}

function normalizeScope(value: unknown): { type: string; id: string } {
  if (value === undefined || value === null) return { type: 'global', id: '' };
  if (typeof value !== 'object' || Array.isArray(value)) invalid();
  const record = value as Record<string, unknown>;
  const type = typeof record.type === 'string' ? record.type : '';
  if (!scopeTypePattern.test(type)) invalid();
  if (type === 'global') {
    if (record.id !== undefined && record.id !== '') invalid();
    return { type, id: '' };
  }
  const id = typeof record.id === 'string' ? record.id : '';
  if (!scopeIdPattern.test(id)) invalid();
  return { type, id };
}

type AdminTransaction = Parameters<Parameters<AdminDatabase['transaction']>[0]>[0];

@Injectable()
export class AccessControlService {
  constructor(
    @Inject(ADMIN_AUTH_CONFIG) private readonly config: AdminAuthConfig,
    @Inject(ADMIN_DATABASE) private readonly db: AdminDatabase,
    private readonly audit: AdminAuditService,
  ) {}

  async globalRoleIds(userId: string): Promise<readonly RoleId[]> {
    const rows = await this.db
      .select({ roleId: adminRoleAssignments.roleId })
      .from(adminRoleAssignments)
      .innerJoin(roles, eq(roles.id, adminRoleAssignments.roleId))
      .where(
        and(
          eq(adminRoleAssignments.userId, userId),
          eq(adminRoleAssignments.scopeType, 'global'),
          eq(roles.launchEnabled, true),
        ),
      );
    return [...new Set(rows.map((row) => row.roleId).filter(isRoleId))].sort();
  }

  async authorizationFor(userId: string): Promise<{ roles: readonly RoleId[]; permissions: readonly Permission[] }> {
    const roleIds = await this.globalRoleIds(userId);
    if (roleIds.length === 0) return { roles: [], permissions: [] };
    const rows = await this.db
      .select({ permissionId: rolePermissions.permissionId })
      .from(rolePermissions)
      .where(inArray(rolePermissions.roleId, [...roleIds]));
    const catalogPermissions = permissionsForRoles(roleIds);
    const granted = rows
      .map((row) => row.permissionId)
      .filter((permission): permission is Permission => (catalogPermissions as readonly string[]).includes(permission));
    return { roles: roleIds, permissions: [...new Set(granted)].sort() };
  }

  async hasPermission(userId: string, permission: Permission): Promise<boolean> {
    const rows = await this.db
      .select({ roleId: adminRoleAssignments.roleId, permissionId: rolePermissions.permissionId })
      .from(adminRoleAssignments)
      .innerJoin(roles, eq(roles.id, adminRoleAssignments.roleId))
      .innerJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
      .where(
        and(
          eq(adminRoleAssignments.userId, userId),
          eq(adminRoleAssignments.scopeType, 'global'),
          eq(roles.launchEnabled, true),
          eq(rolePermissions.permissionId, permission),
        ),
      );
    return rows.some((row) => isRoleId(row.roleId) && roleHasPermission(row.roleId, permission));
  }

  async hasObjectPermission(userId: string, permission: Permission, resource: AccessResource): Promise<boolean> {
    if (await this.hasPermission(userId, permission)) return true;
    const rows = await this.db
      .select({
        roleId: adminRoleAssignments.roleId,
        permissionId: rolePermissions.permissionId,
        scopeType: adminRoleAssignments.scopeType,
        scopeId: adminRoleAssignments.scopeId,
      })
      .from(adminRoleAssignments)
      .innerJoin(roles, eq(roles.id, adminRoleAssignments.roleId))
      .innerJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
      .where(
        and(
          eq(adminRoleAssignments.userId, userId),
          eq(roles.launchEnabled, true),
          eq(rolePermissions.permissionId, permission),
        ),
      );
    return rows.some(
      (row) =>
        isRoleId(row.roleId) &&
        roleHasPermission(row.roleId, permission) &&
        scopeAllows({ type: row.scopeType, ...(row.scopeId ? { id: row.scopeId } : {}) }, resource, userId),
    );
  }

  async listCatalog() {
    return roleDefinitions.map((role) => ({
      id: role.id,
      label: role.label,
      optional: role.optional,
      active: !role.optional,
      permissions: role.permissions,
    }));
  }

  async listUsers() {
    const userRows = await this.db
      .select({
        id: adminUsers.id,
        username: adminUsers.username,
        displayName: adminUsers.displayName,
        status: adminUsers.status,
        accountType: adminUsers.accountType,
        createdAt: adminUsers.createdAt,
      })
      .from(adminUsers)
      .orderBy(adminUsers.createdAt);
    const assignments = await this.db
      .select({
        userId: adminRoleAssignments.userId,
        roleId: adminRoleAssignments.roleId,
        scopeType: adminRoleAssignments.scopeType,
        scopeId: adminRoleAssignments.scopeId,
      })
      .from(adminRoleAssignments);
    return userRows.map((user) => ({
      ...user,
      roles: assignments.filter((assignment) => assignment.userId === user.id),
    }));
  }

  async getUser(userId: string) {
    const [user] = await this.db
      .select({
        id: adminUsers.id,
        username: adminUsers.username,
        displayName: adminUsers.displayName,
        status: adminUsers.status,
        accountType: adminUsers.accountType,
        createdAt: adminUsers.createdAt,
      })
      .from(adminUsers)
      .where(eq(adminUsers.id, userId))
      .limit(1);
    if (!user) return null;
    const assignments = await this.db
      .select({
        roleId: adminRoleAssignments.roleId,
        scopeType: adminRoleAssignments.scopeType,
        scopeId: adminRoleAssignments.scopeId,
      })
      .from(adminRoleAssignments)
      .where(eq(adminRoleAssignments.userId, userId));
    return { ...user, roles: assignments };
  }

  private async assertNotLastOwner(tx: AdminTransaction, userId: string): Promise<void> {
    const [targetOwner] = await tx
      .select({ id: adminRoleAssignments.id })
      .from(adminRoleAssignments)
      .innerJoin(adminUsers, eq(adminUsers.id, adminRoleAssignments.userId))
      .where(
        and(
          eq(adminRoleAssignments.userId, userId),
          eq(adminRoleAssignments.roleId, 'owner'),
          eq(adminRoleAssignments.scopeType, 'global'),
          eq(adminUsers.accountType, 'human'),
          eq(adminUsers.status, 'active'),
        ),
      )
      .limit(1);
    if (!targetOwner) return;
    const [countRow] = await tx
      .select({ count: sql<number>`count(DISTINCT ${adminUsers.id})::int` })
      .from(adminRoleAssignments)
      .innerJoin(adminUsers, eq(adminUsers.id, adminRoleAssignments.userId))
      .where(
        and(
          eq(adminRoleAssignments.roleId, 'owner'),
          eq(adminRoleAssignments.scopeType, 'global'),
          eq(adminUsers.accountType, 'human'),
          eq(adminUsers.status, 'active'),
        ),
      );
    if ((countRow?.count ?? 0) <= 1) conflict('last-owner-required');
  }

  async createUser(
    input: { username?: unknown; displayName?: unknown; roles?: unknown; accountType?: unknown },
    actorId: string,
    context: RequestContext,
  ) {
    const username = normalizeUsername(input.username);
    const displayName = normalizeDisplayName(input.displayName);
    const roleIds = normalizeRoleInput(input.roles);
    const accountType = input.accountType === 'service' ? 'service' : 'human';
    if (!username || !displayName) invalid();

    const [existing] = await this.db
      .select({ id: adminUsers.id })
      .from(adminUsers)
      .where(eq(adminUsers.username, username))
      .limit(1);
    if (existing) conflict('username-unavailable');

    const invitation = accountType === 'human' ? randomToken() : null;
    const user = await this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(adminUsers)
        .values({
          username,
          displayName,
          accountType,
          status: accountType === 'human' ? 'pending' : 'active',
        })
        .returning({ id: adminUsers.id, username: adminUsers.username, displayName: adminUsers.displayName });
      if (!created) throw new Error('Failed to create admin user');
      await tx.insert(adminRoleAssignments).values(
        roleIds.map((roleId) => ({
          userId: created.id,
          roleId,
          scopeType: 'global',
          scopeId: '',
          createdBy: actorId,
        })),
      );
      if (invitation) {
        await tx.insert(adminInvitations).values({
          userId: created.id,
          tokenHash: keyedHash(this.config.sessionSecret, 'admin-invitation', invitation),
          createdBy: actorId,
          expiresAt: new Date(Date.now() + invitationTtlMilliseconds),
        });
      }
      await this.audit.recordInTransaction(tx, 'admin.rbac.user_created', 'success', context, {
        actorType: 'admin',
        actorId,
        targetType: 'admin_user',
        targetId: created.id,
        metadata: { accountType, roles: roleIds.join(',') },
      });
      return created;
    });
    return {
      user: { ...user, accountType, status: accountType === 'human' ? 'pending' : 'active', roles: roleIds },
      invitationToken: invitation,
      invitationExpiresAt: invitation ? new Date(Date.now() + invitationTtlMilliseconds) : null,
    };
  }

  async reissueInvitation(userId: string, actorId: string, context: RequestContext) {
    const [user] = await this.db
      .select({ id: adminUsers.id, accountType: adminUsers.accountType, status: adminUsers.status })
      .from(adminUsers)
      .where(eq(adminUsers.id, userId))
      .limit(1);
    if (!user) notFound();
    if (user.accountType !== 'human' || user.status !== 'pending') conflict('invitation-not-available');
    const invitation = randomToken();
    const expiresAt = new Date(Date.now() + invitationTtlMilliseconds);
    await this.db.transaction(async (tx) => {
      await tx
        .delete(adminInvitations)
        .where(and(eq(adminInvitations.userId, userId), isNull(adminInvitations.usedAt)));
      await tx.insert(adminInvitations).values({
        userId,
        tokenHash: keyedHash(this.config.sessionSecret, 'admin-invitation', invitation),
        createdBy: actorId,
        expiresAt,
      });
      await this.audit.recordInTransaction(tx, 'admin.rbac.invitation_reissued', 'success', context, {
        actorType: 'admin',
        actorId,
        targetType: 'admin_user',
        targetId: userId,
      });
    });
    return { invitationToken: invitation, invitationExpiresAt: expiresAt };
  }

  async assignRoles(
    userId: string,
    roleValues: unknown,
    actorId: string,
    context: RequestContext,
    scopeValue?: unknown,
  ): Promise<{ roles: readonly RoleId[]; scope: { type: string; id: string | null } }> {
    const roleIds = normalizeRoleInput(roleValues);
    const scope = normalizeScope(scopeValue);
    const [target] = await this.db
      .select({ id: adminUsers.id })
      .from(adminUsers)
      .where(eq(adminUsers.id, userId))
      .limit(1);
    if (!target) notFound();
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${ownerContinuityLockId})`);
      if (scope.type === 'global' && !roleIds.includes('owner')) {
        await this.assertNotLastOwner(tx, userId);
      }
      await tx
        .delete(adminRoleAssignments)
        .where(
          and(
            eq(adminRoleAssignments.userId, userId),
            eq(adminRoleAssignments.scopeType, scope.type),
            eq(adminRoleAssignments.scopeId, scope.id),
          ),
        );
      await tx.insert(adminRoleAssignments).values(
        roleIds.map((roleId) => ({
          userId,
          roleId,
          scopeType: scope.type,
          scopeId: scope.id,
          createdBy: actorId,
        })),
      );
      await this.audit.recordInTransaction(tx, 'admin.rbac.roles_changed', 'success', context, {
        actorType: 'admin',
        actorId,
        targetType: 'admin_user',
        targetId: userId,
        metadata: { roles: roleIds.join(','), scopeType: scope.type, scopeId: scope.id || null },
      });
    });
    return { roles: roleIds, scope: { type: scope.type, id: scope.id || null } };
  }

  async setStatus(
    userId: string,
    statusValue: unknown,
    actorId: string,
    context: RequestContext,
  ): Promise<{ status: 'active' | 'disabled' }> {
    if (statusValue !== 'active' && statusValue !== 'disabled') invalid();
    if (userId === actorId && statusValue === 'disabled') conflict('cannot-disable-self');
    const [target] = await this.db
      .select({
        id: adminUsers.id,
        status: adminUsers.status,
        accountType: adminUsers.accountType,
      })
      .from(adminUsers)
      .where(eq(adminUsers.id, userId))
      .limit(1);
    if (!target) notFound();
    if (target.status === 'pending' && statusValue === 'active') {
      conflict('pending-user-must-enroll');
    }
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${ownerContinuityLockId})`);
      if (statusValue === 'disabled') await this.assertNotLastOwner(tx, userId);
      await tx.update(adminUsers).set({ status: statusValue, updatedAt: new Date() }).where(eq(adminUsers.id, userId));
      if (statusValue === 'disabled') {
        await tx
          .delete(adminInvitations)
          .where(and(eq(adminInvitations.userId, userId), isNull(adminInvitations.usedAt)));
        await tx
          .update(adminSessions)
          .set({ state: 'revoked', revokedAt: new Date(), revokeReason: 'user_disabled', updatedAt: new Date() })
          .where(and(eq(adminSessions.userId, userId), eq(adminSessions.state, 'active')));
      }
      await this.audit.recordInTransaction(tx, 'admin.rbac.user_status_changed', 'success', context, {
        actorType: 'admin',
        actorId,
        targetType: 'admin_user',
        targetId: userId,
        metadata: { status: statusValue },
      });
    });
    return { status: statusValue };
  }

  async denyObject(actorId: string, targetType: string, targetId: string, context: RequestContext): Promise<void> {
    await this.audit.record('admin.authz.object_denied', 'denied', context, {
      actorType: 'admin',
      actorId,
      targetType,
      targetId: targetId.slice(0, 128),
    });
  }

  async denied(actorId: string, permission: Permission, route: string, context: RequestContext): Promise<void> {
    await this.audit.record('admin.authz.denied', 'denied', context, {
      actorType: 'admin',
      actorId,
      targetType: 'route',
      targetId: route.slice(0, 128),
      metadata: { permission },
    });
  }
}
