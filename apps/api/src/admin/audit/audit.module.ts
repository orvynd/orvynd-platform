import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { AuditController } from './audit.controller.js';
import { AuditQueryService } from './audit-query.service.js';

@Module({
  imports: [AuthModule, RbacModule],
  controllers: [AuditController],
  providers: [AuditQueryService],
})
export class AuditModule {}
