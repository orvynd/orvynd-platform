import { Module } from '@nestjs/common';

import { PublicHealthController } from './health.controller.js';

@Module({
  imports: [],
  controllers: [PublicHealthController],
  providers: [],
})
export class PublicAppModule {}
