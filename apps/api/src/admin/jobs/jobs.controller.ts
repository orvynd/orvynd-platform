import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { requestContext, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { AdminPermissionGuards, AdminPermissionMutationGuards } from '../rbac/permission.guard.js';
import { JobsService } from './jobs.service.js';

function correlationId(value: string | undefined): string {
  return value && /^[A-Za-z0-9._:-]{8,128}$/.test(value) ? value : randomUUID();
}

@Controller('admin/jobs')
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Get()
  @AdminPermissionGuards('admin:jobs:read')
  async list(@Query() query: Record<string, string | undefined>) {
    return this.jobs.list(query);
  }

  @Get('dead-letters/:id')
  @AdminPermissionGuards('admin:jobs:read')
  async deadLetter(@Param('id') deadLetterId: string) {
    return this.jobs.deadLetter(deadLetterId);
  }

  @Post('dead-letters/:id/replay')
  @AdminPermissionMutationGuards('admin:jobs:replay')
  async replay(
    @Param('id') deadLetterId: string,
    @Body() body: Record<string, unknown>,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.jobs.replay(
      deadLetterId,
      body,
      request.admin!.userId,
      requestContext(request, correlationId(request.headers['x-correlation-id'])),
    );
  }

  @Get(':id')
  @AdminPermissionGuards('admin:jobs:read')
  async get(@Param('id') jobId: string) {
    return this.jobs.get(jobId);
  }
}
