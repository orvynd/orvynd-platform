import { Module } from '@nestjs/common';

import { AdminAuditService } from '../audit/audit.service.js';
import { AccessControlService } from '../rbac/access-control.service.js';
import { AuthController } from './auth.controller.js';
import { adminDataProviders, ADMIN_AUTH_CONFIG, ADMIN_DATABASE, ADMIN_REDIS, AdminRedisService } from './auth.data.js';
import { AdminActiveGuard, AdminAuthGuard, AdminCsrfGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';

@Module({
  controllers: [AuthController],
  providers: [
    ...adminDataProviders,
    AuthService,
    AdminAuditService,
    AccessControlService,
    AdminAuthGuard,
    AdminActiveGuard,
    AdminCsrfGuard,
  ],
  exports: [
    AuthService,
    AdminAuditService,
    AccessControlService,
    AdminAuthGuard,
    AdminActiveGuard,
    AdminCsrfGuard,
    ADMIN_AUTH_CONFIG,
    ADMIN_DATABASE,
    ADMIN_REDIS,
    AdminRedisService,
  ],
})
export class AuthModule {}
