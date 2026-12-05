import { Module } from '@nestjs/common';

import { AuthController } from './auth.controller.js';
import { adminDataProviders } from './auth.data.js';
import { AdminActiveGuard, AdminAuthGuard, AdminCsrfGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';

@Module({
  controllers: [AuthController],
  providers: [...adminDataProviders, AuthService, AdminAuthGuard, AdminActiveGuard, AdminCsrfGuard],
  exports: [AuthService, AdminAuthGuard, AdminActiveGuard, AdminCsrfGuard],
})
export class AuthModule {}
