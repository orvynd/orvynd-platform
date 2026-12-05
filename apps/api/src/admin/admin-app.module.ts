import { Module } from '@nestjs/common';

import { AdminHealthController } from './health.controller.js';
import { AuthModule } from './auth/auth.module.js';
import { RbacModule } from './rbac/rbac.module.js';

@Module({
  imports: [AuthModule, RbacModule],
  controllers: [AdminHealthController],
  providers: [],
})
export class AdminAppModule {}
