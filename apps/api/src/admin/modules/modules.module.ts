import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { ModulesController } from './modules.controller.js';
import { ModulesService } from './modules.service.js';

@Module({
  imports: [AuthModule, RbacModule],
  controllers: [ModulesController],
  providers: [ModulesService],
})
export class ModulesModule {}
