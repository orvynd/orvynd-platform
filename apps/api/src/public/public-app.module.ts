import { Module } from '@nestjs/common';

import { PublicHealthController } from './health.controller.js';
import { PublicModulesModule } from './modules/modules.module.js';

@Module({
  imports: [PublicModulesModule],
  controllers: [PublicHealthController],
  providers: [],
})
export class PublicAppModule {}
