import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import type {
  EmailDeliveryResult,
  EmailPayload,
  SmtpVerifyResult,
  TwoFactorEmailPayload,
} from './email.types';

interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  fromName: string;
  fromAddress: string;
}

/**
 * EmailService delivers outbound messages through an SMTP server using
 * `nodemailer`. This service only sends mail — it does not read or receive
 * any messages.
 */
@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  private readonly config: SmtpConfig = {
    host: process.env.SMTP_HOST ?? 'localhost',
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: (process.env.SMTP_SECURE ?? 'false').toLowerCase() === 'true',
    user: process.env.SMTP_USER ?? '',
    pass: process.env.SMTP_PASS ?? '',
    fromName: process.env.EMAIL_FROM_NAME ?? 'wp-playground',
    fromAddress:
      process.env.EMAIL_FROM_ADDRESS ??
      process.env.SMTP_USER ??
      'no-reply@localhost',
  };

  private transporter: Transporter | null = null;

  async sendEmail(payload: EmailPayload): Promise<EmailDeliveryResult> {
    this.assertConfigured();

    const transporter = this.getTransporter();

    try {
      const info = await transporter.sendMail({
        from: `${this.config.fromName} <${this.config.fromAddress}>`,
        to: payload.to,
        subject: payload.subject,
        text: payload.message,
      });

      this.logger.log(
        `Email sent (to=${payload.to}, subject="${payload.subject}", messageId=${info.messageId})`,
      );

      return {
        messageId: info.messageId,
        accepted: (info.accepted ?? []).map(String),
        rejected: (info.rejected ?? []).map(String),
        response: info.response,
      };
    } catch (error) {
      this.logger.error(
        `Failed to deliver email to ${payload.to}: ${(error as Error).message}`,
      );
      throw new InternalServerErrorException(
        `Failed to deliver email via SMTP: ${(error as Error).message}`,
      );
    }
  }

  async sendTwoFactorCode(
    payload: TwoFactorEmailPayload,
  ): Promise<EmailDeliveryResult> {
    const expiresInMinutes = payload.expiresInMinutes ?? 10;

    const subject = `Your verification code: ${payload.code}`;
    const message = [
      `Your verification code is: ${payload.code}`,
      '',
      `This code expires in ${expiresInMinutes} minute${expiresInMinutes === 1 ? '' : 's'}.`,
      '',
      'If you did not request this code, you can safely ignore this email.',
    ].join('\n');

    return this.sendEmail({ to: payload.to, subject, message });
  }

  /**
   * Verifies that the SMTP connection and credentials are valid without
   * sending a message. Useful for health checks and configuration testing.
   */
  async verifyConnection(): Promise<SmtpVerifyResult> {
    this.assertConfigured();

    try {
      await this.getTransporter().verify();
      this.logger.log(
        `SMTP connection verified (host=${this.config.host}:${this.config.port})`,
      );
      return {
        ok: true,
        host: this.config.host,
        port: this.config.port,
        secure: this.config.secure,
      };
    } catch (error) {
      this.logger.error(
        `SMTP connection verification failed: ${(error as Error).message}`,
      );
      throw new InternalServerErrorException(
        `SMTP connection verification failed: ${(error as Error).message}`,
      );
    }
  }

  private assertConfigured(): void {
    if (!this.config.user || !this.config.pass) {
      throw new InternalServerErrorException(
        'SMTP credentials are not configured (set SMTP_USER and SMTP_PASS)',
      );
    }
  }

  private getTransporter(): Transporter {
    if (!this.transporter) {
      this.transporter = nodemailer.createTransport({
        host: this.config.host,
        port: this.config.port,
        secure: this.config.secure,
        auth: { user: this.config.user, pass: this.config.pass },
      });
    }
    return this.transporter;
  }
}
