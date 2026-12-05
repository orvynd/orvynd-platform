import { Module } from '@nestjs/common';

import { ModuleStateController } from './module-state.controller.js';
import { ModuleStateService } from './module-state.service.js';
import { publicDataProviders } from './public-data.js';

@Module({
  controllers: [ModuleStateController],
  providers: [ModuleStateService, ...publicDataProviders],
})
export class PublicModulesModule {}
