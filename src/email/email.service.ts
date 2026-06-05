import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { ImapFlow } from 'imapflow';
import { randomBytes } from 'crypto';
import type {
  EmailDeliveryResult,
  EmailPayload,
  TwoFactorEmailPayload,
} from './email.types';

interface ImapConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  fromName: string;
  fromAddress: string;
  mailbox: string;
}

/**
 * EmailService delivers messages through an IMAP server using `imapflow`'s
 * `append()` command. This is not SMTP transmission — the raw RFC 822
 * message is uploaded directly into the configured mailbox (typically the
 * `Sent` folder). Useful for setups where an outbound pipeline picks up
 * messages from a folder, or for keeping a record of system-generated
 * messages alongside the user's other mail.
 */
@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  private readonly config: ImapConfig = {
    host: process.env.IMAP_HOST ?? 'localhost',
    port: Number(process.env.IMAP_PORT ?? 993),
    secure: (process.env.IMAP_SECURE ?? 'true').toLowerCase() !== 'false',
    user: process.env.IMAP_USER ?? '',
    pass: process.env.IMAP_PASS ?? '',
    fromName: process.env.EMAIL_FROM_NAME ?? 'wp-playground',
    fromAddress:
      process.env.EMAIL_FROM_ADDRESS ?? process.env.IMAP_USER ?? 'no-reply@localhost',
    mailbox: process.env.IMAP_SENT_MAILBOX ?? 'INBOX',
  };

  async sendEmail(payload: EmailPayload): Promise<EmailDeliveryResult> {
    this.assertConfigured();

    const raw = this.buildRawMessage(payload);
    const client = this.createClient();

    try {
      await client.connect();
      const lock = await client.getMailboxLock(this.config.mailbox);
      try {
        const result = await client.append(
          this.config.mailbox,
          raw,
          ['\\Seen'],
          new Date(),
        );

        if (result === false) {
          throw new InternalServerErrorException(
            `IMAP server refused APPEND to mailbox "${this.config.mailbox}"`,
          );
        }

        this.logger.log(
          `Email appended to ${this.config.mailbox} (to=${payload.to}, subject="${payload.subject}", uid=${result.uid})`,
        );

        return {
          mailbox: this.config.mailbox,
          uid: result.uid,
          uidValidity: result.uidValidity
            ? Number(result.uidValidity)
            : undefined,
          seq: result.seq,
        };
      } finally {
        lock.release();
      }
    } catch (error) {
      this.logger.error(
        `Failed to deliver email to ${payload.to}: ${(error as Error).message}`,
      );
      if (error instanceof InternalServerErrorException) {
        throw error;
      }
      throw new InternalServerErrorException(
        `Failed to deliver email via IMAP: ${(error as Error).message}`,
      );
    } finally {
      try {
        await client.logout();
      } catch {
        // Swallow logout errors — the message has already been processed.
      }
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

  private assertConfigured(): void {
    if (!this.config.user || !this.config.pass) {
      throw new InternalServerErrorException(
        'IMAP credentials are not configured (set IMAP_USER and IMAP_PASS)',
      );
    }
  }

  private createClient(): ImapFlow {
    return new ImapFlow({
      host: this.config.host,
      port: this.config.port,
      secure: this.config.secure,
      auth: { user: this.config.user, pass: this.config.pass },
      logger: false,
    });
  }

  private buildRawMessage({ to, subject, message }: EmailPayload): Buffer {
    const messageId = `<${randomBytes(12).toString('hex')}@${this.hostnameFromAddress(this.config.fromAddress)}>`;
    const from = `${this.encodeHeader(this.config.fromName)} <${this.config.fromAddress}>`;

    const headers: Record<string, string> = {
      From: from,
      To: to,
      Subject: this.encodeHeader(subject),
      Date: new Date().toUTCString(),
      'Message-ID': messageId,
      'MIME-Version': '1.0',
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Transfer-Encoding': '8bit',
    };

    const headerLines = Object.entries(headers)
      .map(([key, value]) => `${key}: ${value}`)
      .join('\r\n');

    const body = message.replace(/\r?\n/g, '\r\n');

    return Buffer.from(`${headerLines}\r\n\r\n${body}`, 'utf-8');
  }

  /**
   * Encode a header value using RFC 2047 if it contains non-ASCII chars.
   */
  private encodeHeader(value: string): string {
    if (/^[\x20-\x7E]*$/.test(value)) {
      return value;
    }
    const encoded = Buffer.from(value, 'utf-8').toString('base64');
    return `=?UTF-8?B?${encoded}?=`;
  }

  private hostnameFromAddress(address: string): string {
    const at = address.lastIndexOf('@');
    return at >= 0 ? address.slice(at + 1) : 'localhost';
  }
}
