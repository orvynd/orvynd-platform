import { Body, Controller, Get, HttpException, HttpStatus, Param, Patch, Post, Put, Req } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { AccessControlService } from './access-control.service.js';
import {
  AdminObjectPermissionGuards,
  AdminPermissionGuards,
  AdminPermissionMutationGuards,
} from './permission.guard.js';
import { requestContext, type AuthenticatedRequest } from '../auth/auth.guard.js';

function correlationId(value: string | undefined): string {
  return value && /^[A-Za-z0-9._:-]{8,128}$/.test(value) ? value : randomUUID();
}

@Controller('admin/rbac')
export class RbacController {
  constructor(private readonly access: AccessControlService) {}

  @Get('me')
  @AdminPermissionGuards()
  async me(@Req() request: AuthenticatedRequest) {
    const authorization = await this.access.authorizationFor(request.admin!.userId);
    return {
      user: {
        id: request.admin!.userId,
        username: request.admin!.username,
        displayName: request.admin!.displayName,
      },
      ...authorization,
    };
  }

  @Get('catalog')
  @AdminPermissionGuards('admin:roles:read')
  async catalog() {
    return { roles: await this.access.listCatalog() };
  }

  @Get('users')
  @AdminPermissionGuards('admin:users:read')
  async users() {
    return { users: await this.access.listUsers() };
  }

  @Get('users/:id')
  @AdminObjectPermissionGuards('admin:users:read', 'admin_user')
  async user(@Param('id') userId: string) {
    const user = await this.access.getUser(userId);
    if (!user) throw new HttpException({ error: 'not-found' }, HttpStatus.NOT_FOUND);
    return { user };
  }

  @Post('users')
  @AdminPermissionMutationGuards('admin:users:manage')
  async createUser(@Body() body: Record<string, unknown>, @Req() request: AuthenticatedRequest) {
    return this.access.createUser(
      { username: body?.username, displayName: body?.displayName, roles: body?.roles, accountType: body?.accountType },
      request.admin!.userId,
      requestContext(request, correlationId(request.headers['x-correlation-id'])),
    );
  }

  @Post('users/:id/invitation')
  @AdminPermissionMutationGuards('admin:users:manage')
  async reissueInvitation(@Param('id') userId: string, @Req() request: AuthenticatedRequest) {
    return this.access.reissueInvitation(
      userId,
      request.admin!.userId,
      requestContext(request, correlationId(request.headers['x-correlation-id'])),
    );
  }

  @Put('users/:id/roles')
  @AdminPermissionMutationGuards('admin:roles:manage')
  async assignRoles(
    @Param('id') userId: string,
    @Body() body: Record<string, unknown>,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.access.assignRoles(
      userId,
      body?.roles,
      request.admin!.userId,
      requestContext(request, correlationId(request.headers['x-correlation-id'])),
      body?.scope,
    );
  }

  @Patch('users/:id/status')
  @AdminPermissionMutationGuards('admin:users:manage')
  async setStatus(
    @Param('id') userId: string,
    @Body() body: Record<string, unknown>,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.access.setStatus(
      userId,
      body?.status,
      request.admin!.userId,
      requestContext(request, correlationId(request.headers['x-correlation-id'])),
    );
  }
}
