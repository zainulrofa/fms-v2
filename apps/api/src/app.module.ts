import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { AuthModule } from './auth/auth.module.js';
import { HouseholdsModule } from './households/households.module.js';

@Module({
  imports: [PrismaModule, AuthModule, HouseholdsModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
