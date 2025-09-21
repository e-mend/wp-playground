import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { WPClient } from './client/wp.client';

@Module({
  imports: [],
  controllers: [AppController],
  exports: [WPClient],
  providers: [AppService, WPClient],
})
export class AppModule {}
