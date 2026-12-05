import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class AdminHealthController {
  @Get('live')
  live(): { status: 'ok'; runtime: 'api-admin' } {
    return { status: 'ok', runtime: 'api-admin' };
  }
}
