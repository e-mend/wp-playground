import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { WPClient } from './client/wp.client';
import { WhatsAppSendExceptionFilter } from './common/whatsapp-send-exception.filter';
import { Logger } from '@nestjs/common';
import './String';
import { existsSync, mkdirSync } from 'fs';
import { join } from 'path';

async function bootstrap() {
  // Create downloads folder if it doesn't exist
  const downloadsDir = join(process.cwd(), 'downloads');
  if (!existsSync(downloadsDir)) {
    mkdirSync(downloadsDir, { recursive: true });
    Logger.log(`Created downloads directory: ${downloadsDir}`);
  }

  const app = await NestFactory.create(AppModule);

  // Report expected WhatsApp send refusals (anti-ban throttle, 463 time-lock)
  // as 4xx instead of 500.
  app.useGlobalFilters(new WhatsAppSendExceptionFilter());

  // Initialize WhatsApp Client (use the DI-managed instance so it is shared
  // with controllers/providers that inject WPClient).
  const wpClient = app.get(WPClient);
  await wpClient.initialize();

  // Graceful shutdown handlers
  process.on('SIGINT', async () => {
    Logger.log('Received SIGINT, shutting down gracefully...');
    await wpClient.destroy();
    await app.close();
    process.exit(0);
  });

  process.on('SIGTERM', async () => {
    Logger.log('Received SIGTERM, shutting down gracefully...');
    await wpClient.destroy();
    await app.close();
    process.exit(0);
  });

  process.on('uncaughtException', async (error) => {
    Logger.error('Uncaught Exception:', error);
    await wpClient.destroy();
    await app.close();
    process.exit(1);
  });

  process.on('unhandledRejection', async (reason, promise) => {
    Logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
    await wpClient.destroy();
    await app.close();
    process.exit(1);
  });

  await app.listen(process.env.PORT ?? 3000);
  Logger.log(`Application is running on: ${await app.getUrl()}`);
}
bootstrap().catch((error) => {
  console.error('Application failed to start:', error);
  process.exit(1);
});
