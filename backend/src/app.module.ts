import { AuthController } from './auth.controller';
import { UsersController } from './users.controller';
import { CertificateController } from './certificate.controller';
import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { SecurityController } from './security.controller';

@Module({
  controllers: [HealthController, SecurityController, AuthController, UsersController, CertificateController],
})
export class AppModule {}
