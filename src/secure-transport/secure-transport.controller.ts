import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
} from '@nestjs/common';
import { WPClient } from '../client/wp.client';
import { EmailService } from '../email/email.service';
import { SecureTransportService } from './secure-transport.service';
import type {
  SecureDispatchAck,
  SecureDispatchData,
  SecureEnvelope,
  TwoFactorDispatchData,
} from './secure-transport.types';

/**
 * Inbound endpoint for sensitive payloads coming from sibling services.
 *
 * The body is *always* an encrypted envelope — the controller never accepts
 * plaintext on the wire. After authenticated decryption, the payload is
 * dispatched on the channel requested by the producer (`whatsapp` or
 * `email`). The plaintext is never logged.
 */
@Controller('secure')
export class SecureTransportController {
  private readonly logger = new Logger(SecureTransportController.name);

  constructor(
    private readonly secureTransport: SecureTransportService,
    private readonly wpClient: WPClient,
    private readonly emailService: EmailService,
  ) {}

  @Post('dispatch')
  @HttpCode(HttpStatus.ACCEPTED)
  async dispatch(@Body() envelope: SecureEnvelope): Promise<SecureDispatchAck> {
    const payload = this.secureTransport.open<SecureDispatchData>(envelope);

    switch (payload.kind) {
      case 'two-factor':
        return this.handleTwoFactor(payload);
      default: {
        const kind: string = (payload as { kind?: string })?.kind ?? 'unknown';
        throw new BadRequestException(`Unsupported dispatch kind: ${kind}`);
      }
    }
  }

  private async handleTwoFactor(
    payload: TwoFactorDispatchData,
  ): Promise<SecureDispatchAck> {
    if (!payload.to || !payload.code) {
      throw new BadRequestException('two-factor payload requires `to` and `code`');
    }

    if (payload.channel === 'whatsapp') {
      const to = payload.to.includes('@')
        ? payload.to
        : `${payload.to}@s.whatsapp.net`;

      const minutes = payload.expiresInMinutes ?? 10;
      const message = [
        `Your verification code is: ${payload.code}`,
        `It expires in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      ].join('\n');

      this.logger.log(`Delivering 2FA code via WhatsApp to ${this.mask(to)}`);
      await this.wpClient.sendTextMessage({ to, message });
      return { status: 'delivered', channel: 'whatsapp', kind: 'two-factor' };
    }

    if (payload.channel === 'email') {
      this.logger.log(`Delivering 2FA code via email to ${this.mask(payload.to)}`);
      await this.emailService.sendTwoFactorCode({
        to: payload.to,
        code: payload.code,
        expiresInMinutes: payload.expiresInMinutes,
      });
      return { status: 'delivered', channel: 'email', kind: 'two-factor' };
    }

    throw new BadRequestException(
      `Unsupported channel: ${String((payload as { channel?: string }).channel)}`,
    );
  }

  /** Mask destinations in logs so they don't leak verbatim to observers. */
  private mask(destination: string): string {
    if (destination.includes('@')) {
      const [user, domain] = destination.split('@');
      const visible = user.slice(0, 2);
      return `${visible}***@${domain}`;
    }
    if (destination.length <= 4) return '***';
    return `${destination.slice(0, 2)}***${destination.slice(-2)}`;
  }
}
