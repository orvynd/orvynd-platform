import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { AdminObjectPermissionGuard, AdminPermissionGuard } from './permission.guard.js';
import { RbacController } from './rbac.controller.js';

@Module({
  imports: [AuthModule],
  controllers: [RbacController],
  providers: [AdminPermissionGuard, AdminObjectPermissionGuard],
  exports: [AdminPermissionGuard, AdminObjectPermissionGuard],
})
export class RbacModule {}
