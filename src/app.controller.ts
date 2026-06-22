import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
} from '@nestjs/common';
import { AppService } from './app.service';
import { WPClient } from './client/wp.client';
import type { AntiBanStats, WarmUpStatus } from 'baileys-antiban';
import { EmailService } from './email/email.service';
import type {
  EmailDeliveryResult,
  EmailPayload,
  SmtpVerifyResult,
  TwoFactorEmailPayload,
} from './email/email.types';

interface WhatsappPayload {
  to: string;
  message: string;
}

@Controller()
export class AppController {
  private readonly logger = new Logger(AppController.name);

  constructor(
    private readonly appService: AppService,
    private readonly wpClient: WPClient,
    private readonly emailService: EmailService,
  ) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Post('whatsapp')
  @HttpCode(HttpStatus.ACCEPTED)
  async sendWhatsapp(@Body() payload: WhatsappPayload): Promise<void> {
    const to = payload.to.includes('@')
      ? payload.to
      : `${payload.to}@s.whatsapp.net`;

    this.logger.log(`Dispatching WhatsApp message to ${to}`);
    await this.wpClient.sendTextMessage({ to, message: payload.message });
  }

  @Get('whatsapp/warmup')
  @HttpCode(HttpStatus.OK)
  getWhatsappWarmup(): WarmUpStatus {
    return this.wpClient.getWarmupStatus();
  }

  @Get('whatsapp/antiban')
  @HttpCode(HttpStatus.OK)
  getWhatsappAntiBan(): AntiBanStats {
    return this.wpClient.getAntiBanStats();
  }

  @Get('whatsapp/session')
  @HttpCode(HttpStatus.OK)
  getWhatsappSession(): Promise<{
    sessionId: string;
    exists: boolean;
    keyCount: number;
    connected: boolean;
  }> {
    return this.wpClient.getSessionInfo();
  }

  @Delete('whatsapp/session')
  @HttpCode(HttpStatus.OK)
  async clearWhatsappSession(): Promise<{
    cleared: boolean;
    sessionId: string;
  }> {
    this.logger.warn('Clearing WhatsApp session (DB + local) and re-initializing');
    await this.wpClient.clearSession();
    return { cleared: true, sessionId: this.wpClient.getSessionId() };
  }

  @Post('email')
  @HttpCode(HttpStatus.ACCEPTED)
  async sendEmail(
    @Body() payload: EmailPayload,
  ): Promise<EmailDeliveryResult> {
    if (!payload?.to || !payload.subject || !payload.message) {
      throw new BadRequestException(
        '`to`, `subject` and `message` are required',
      );
    }

    this.logger.log(
      `Dispatching email to ${payload.to} (subject="${payload.subject}")`,
    );
    return this.emailService.sendEmail(payload);
  }

  @Get('email/test')
  @HttpCode(HttpStatus.OK)
  async verifyEmail(): Promise<SmtpVerifyResult> {
    this.logger.log('Verifying SMTP connection');
    return this.emailService.verifyConnection();
  }

  @Post('email/test')
  @HttpCode(HttpStatus.ACCEPTED)
  async sendTestEmail(
    @Body() payload: Partial<EmailPayload>,
  ): Promise<EmailDeliveryResult> {
    if (!payload?.to) {
      throw new BadRequestException('`to` is required');
    }

    const subject = payload.subject ?? 'wp-playground SMTP test';
    const message =
      payload.message ??
      'This is a test email sent from wp-playground over SMTP.';

    this.logger.log(`Dispatching test email to ${payload.to}`);
    return this.emailService.sendEmail({ to: payload.to, subject, message });
  }

  @Post('email/two-factor')
  @HttpCode(HttpStatus.ACCEPTED)
  async sendTwoFactorCode(
    @Body() payload: TwoFactorEmailPayload,
  ): Promise<EmailDeliveryResult> {
    if (!payload?.to || !payload.code) {
      throw new BadRequestException('`to` and `code` are required');
    }

    this.logger.log(`Dispatching two-factor code to ${payload.to}`);
    return this.emailService.sendTwoFactorCode(payload);
  }
}
