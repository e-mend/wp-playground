import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { WPClient } from './client/wp.client';
import { EmailModule } from './email/email.module';
import { ScheduleModule } from '@nestjs/schedule';
import { TestModeController } from './test-mode/test-mode.controller';
import { TestModeService } from './test-mode/test-mode.service';
import { GeminiModule } from './gemini/gemini.module';
import { SecureTransportModule } from './secure-transport/secure-transport.module';
import { SecureTransportController } from './secure-transport/secure-transport.controller';

@Module({
  imports: [
    EmailModule,
    ScheduleModule.forRoot(),
    GeminiModule,
    SecureTransportModule,
  ],
  controllers: [AppController, TestModeController, SecureTransportController],
  exports: [WPClient],
  providers: [AppService, WPClient, TestModeService],
})
export class AppModule {}
