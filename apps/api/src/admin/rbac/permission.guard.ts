import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  SetMetadata,
  UseGuards,
  applyDecorators,
} from '@nestjs/common';
import type { Permission } from '@orvynd/core';
import { randomUUID } from 'node:crypto';

import { AccessControlService } from './access-control.service.js';
import {
  AdminActiveGuard,
  AdminAuthGuard,
  AdminCsrfGuard,
  requestContext,
  type AuthenticatedRequest,
} from '../auth/auth.guard.js';

export const PERMISSION_METADATA = 'orvynd:required-permissions';
export const RequirePermissions = (...required: readonly Permission[]) => SetMetadata(PERMISSION_METADATA, required);

export function correlationId(value: string | undefined): string {
  return value && /^[A-Za-z0-9._:-]{8,128}$/.test(value) ? value : randomUUID();
}

export const OBJECT_PERMISSION_METADATA = 'orvynd:object-permission';

interface ObjectPermissionRequirement {
  readonly permission: Permission;
  readonly resourceType: string;
  readonly idParam: string;
}

export const RequireObjectPermission = (permission: Permission, resourceType: string, idParam = 'id') =>
  SetMetadata(OBJECT_PERMISSION_METADATA, { permission, resourceType, idParam });

@Injectable()
export class AdminObjectPermissionGuard implements CanActivate {
  constructor(@Inject(AccessControlService) private readonly access: AccessControlService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requirement = Reflect.getMetadata(OBJECT_PERMISSION_METADATA, context.getHandler()) as
      ObjectPermissionRequirement | undefined;
    if (!requirement) return true;
    const request = context.switchToHttp().getRequest<
      AuthenticatedRequest & {
        params?: Record<string, string>;
        headers: AuthenticatedRequest['headers'] & { 'x-correlation-id'?: string };
      }
    >();
    if (!request.admin || request.admin.state !== 'active') {
      throw new HttpException({ error: 'mfa-required' }, HttpStatus.FORBIDDEN);
    }
    const resourceId = request.params?.[requirement.idParam];
    const contextInfo = requestContext(request, correlationId(request.headers['x-correlation-id']));
    if (!resourceId || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(resourceId)) {
      throw new HttpException({ error: 'not-found' }, HttpStatus.NOT_FOUND);
    }
    const allowed = await this.access.hasObjectPermission(request.admin.userId, requirement.permission, {
      type: requirement.resourceType,
      id: resourceId,
    });
    if (allowed) return true;
    await this.access.denyObject(request.admin.userId, requirement.resourceType, resourceId, contextInfo);
    throw new HttpException({ error: 'not-found' }, HttpStatus.NOT_FOUND);
  }
}

@Injectable()
export class AdminPermissionGuard implements CanActivate {
  constructor(@Inject(AccessControlService) private readonly access: AccessControlService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = Reflect.getMetadata(PERMISSION_METADATA, context.getHandler()) as
      readonly Permission[] | undefined;
    if (!required || required.length === 0) return true;
    const request = context.switchToHttp().getRequest<
      AuthenticatedRequest & {
        url?: string;
        headers: AuthenticatedRequest['headers'] & { 'x-correlation-id'?: string };
      }
    >();
    if (!request.admin || request.admin.state !== 'active') {
      throw new HttpException({ error: 'mfa-required' }, HttpStatus.FORBIDDEN);
    }
    for (const permission of required) {
      if (await this.access.hasPermission(request.admin.userId, permission)) return true;
    }
    await this.access.denied(
      request.admin.userId,
      required[0]!,
      `${request.method ?? 'GET'} ${(request.url ?? '').split('?')[0]}`,
      requestContext(request, correlationId(request.headers['x-correlation-id'])),
    );
    throw new HttpException({ error: 'permission-denied' }, HttpStatus.FORBIDDEN);
  }
}

/** Read routes still require an active, server-authorized session; GET never bypasses authorization. */
export const AdminPermissionGuards = (...required: readonly Permission[]) =>
  applyDecorators(UseGuards(AdminAuthGuard, AdminActiveGuard, AdminPermissionGuard), RequirePermissions(...required));

/** Object-level reads enforce global or exact resource scope after the global guard denies no-one. */
export const AdminObjectPermissionGuards = (permission: Permission, resourceType: string, idParam = 'id') =>
  applyDecorators(
    UseGuards(AdminAuthGuard, AdminActiveGuard, AdminObjectPermissionGuard),
    RequireObjectPermission(permission, resourceType, idParam),
  );
export const AdminPermissionMutationGuards = (...required: readonly Permission[]) =>
  applyDecorators(
    UseGuards(AdminAuthGuard, AdminActiveGuard, AdminCsrfGuard, AdminPermissionGuard),
    RequirePermissions(...required),
  );
