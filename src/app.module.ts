import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { WPClient } from './client/wp.client';
import { EmailModule } from './email/email.module';
import { ScheduleModule } from '@nestjs/schedule';
import { TestModeController } from './test-mode/test-mode.controller';
import { TestModeService } from './test-mode/test-mode.service';
import { GeminiModule } from './gemini/gemini.module';

@Module({
  imports: [EmailModule, ScheduleModule.forRoot(), GeminiModule],
  controllers: [AppController, TestModeController],
  exports: [WPClient],
  providers: [AppService, WPClient, TestModeService],
})
export class AppModule {}
