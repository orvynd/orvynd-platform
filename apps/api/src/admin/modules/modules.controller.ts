import { Body, Controller, Get, Param, Put, Req } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { requestContext, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { AdminPermissionGuards, AdminPermissionMutationGuards } from '../rbac/permission.guard.js';
import { ModulesService } from './modules.service.js';

function correlationId(value: string | undefined): string {
  return value && /^[A-Za-z0-9._:-]{8,128}$/.test(value) ? value : randomUUID();
}

@Controller('admin/modules')
export class ModulesController {
  constructor(private readonly modules: ModulesService) {}

  @Get()
  @AdminPermissionGuards('admin:modules:read')
  async list() {
    return this.modules.list();
  }

  @Get(':id')
  @AdminPermissionGuards('admin:modules:read')
  async get(@Param('id') moduleId: string) {
    return { module: await this.modules.get(moduleId) };
  }

  @Put(':id')
  @AdminPermissionMutationGuards('admin:modules:manage')
  async update(
    @Param('id') moduleId: string,
    @Body() body: Record<string, unknown>,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.modules.update(
      moduleId,
      body,
      request.admin!.userId,
      requestContext(request, correlationId(request.headers['x-correlation-id'])),
    );
  }
}
