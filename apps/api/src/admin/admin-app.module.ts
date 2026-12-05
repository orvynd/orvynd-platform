import { Module } from '@nestjs/common';

import { AdminHealthController } from './health.controller.js';
import { AuthModule } from './auth/auth.module.js';

@Module({
  imports: [AuthModule],
  controllers: [AdminHealthController],
  providers: [],
})
export class AdminAppModule {}
