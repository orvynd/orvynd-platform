import { Module } from '@nestjs/common';

import { AdminHealthController } from './health.controller.js';

@Module({
  imports: [],
  controllers: [AdminHealthController],
  providers: [],
})
export class AdminAppModule {}
