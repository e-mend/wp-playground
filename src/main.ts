import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { WPClient } from './client/wp.client';
import { Logger } from '@nestjs/common';
import './String';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  await app.listen(process.env.PORT ?? 3000);
  Logger.log(`Application is running on: ${await app.getUrl()}`);

  // Initialize WhatsApp Client
  const wpClient = WPClient.getInstance('default');
  await wpClient.initialize();
}
bootstrap().catch((error) => {
  console.error('Application failed to start:', error);
  process.exit(1);
});
