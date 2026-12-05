import { Controller, Get, Header } from '@nestjs/common';

import { ModuleStateService } from './module-state.service.js';

@Controller('modules')
export class ModuleStateController {
  constructor(private readonly moduleState: ModuleStateService) {}

  @Get('state')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async read() {
    return this.moduleState.read();
  }
}
