import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class PublicHealthController {
  @Get('live')
  live(): { status: 'ok'; runtime: 'api-public' } {
    return { status: 'ok', runtime: 'api-public' };
  }
}
