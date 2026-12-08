import { Controller, Get } from '@nestjs/common';

import { Public } from './rbac';

@Public()
@Controller('health')
export class HealthController {
  @Get()
  health() {
    return {
      application: 'GHOST KD',
      status: 'ok',
      service: 'backend',
      version: '1.0.0'
    };
  }
}
