import { Controller, Get, Query } from '@nestjs/common';

import { AdminPermissionGuards } from '../rbac/permission.guard.js';
import { AuditQueryService } from './audit-query.service.js';

@Controller('admin/audit')
export class AuditController {
  constructor(private readonly audit: AuditQueryService) {}

  @Get()
  @AdminPermissionGuards('audit:read')
  async list(@Query() query: Record<string, string | undefined>) {
    return this.audit.list(query);
  }
}
