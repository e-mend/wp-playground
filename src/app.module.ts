import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { WPModule } from './client/wp.module';
import { McpModule } from './mcp/mcp.module';
import { EmailModule } from './email/email.module';
import { ScheduleModule } from '@nestjs/schedule';
import { TestModeController } from './test-mode/test-mode.controller';
import { TestModeService } from './test-mode/test-mode.service';
import { GeminiModule } from './gemini/gemini.module';
import { SecureTransportModule } from './secure-transport/secure-transport.module';
import { SecureTransportController } from './secure-transport/secure-transport.controller';
import { WarmupController } from './warmup/warmup.controller';
import { WarmupService } from './warmup/warmup.service';
import { TrustedPhonesStore } from './warmup/trusted-phones.store';

@Module({
  imports: [
    WPModule,
    McpModule,
    EmailModule,
    ScheduleModule.forRoot(),
    GeminiModule,
    SecureTransportModule,
  ],
  controllers: [
    AppController,
    TestModeController,
    SecureTransportController,
    WarmupController,
  ],
  exports: [WPModule],
  providers: [AppService, TestModeService, WarmupService, TrustedPhonesStore],
})
export class AppModule {}
