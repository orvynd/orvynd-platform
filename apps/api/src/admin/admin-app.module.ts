import { Module } from '@nestjs/common';

import { AdminHealthController } from './health.controller.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { JobsModule } from './jobs/jobs.module.js';
import { ModulesModule } from './modules/modules.module.js';
import { RbacModule } from './rbac/rbac.module.js';

@Module({
  imports: [AuthModule, RbacModule, AuditModule, ModulesModule, JobsModule],
  controllers: [AdminHealthController],
  providers: [],
})
export class AdminAppModule {}
