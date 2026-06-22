import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ContactRestrictedError,
  SendBlockedError,
  WhatsAppSendError,
} from '../client/wp.errors';

/**
 * Maps the WhatsApp action layer's expected send refusals to 4xx responses so a
 * deliberate block is reported to the caller instead of bubbling up as a 500.
 * Registered globally (see main.ts), so it covers every endpoint that dispatches
 * a WhatsApp message (POST /whatsapp, POST /secure/dispatch, ...).
 *
 * - SendBlockedError      -> 429 Too Many Requests (anti-ban cap / rate limit / health pause)
 * - ContactRestrictedError -> 409 Conflict (WhatsApp 463 time-lock; includes `retryAt`)
 *
 * Anything that is not a WhatsAppSendError is left for the default handler.
 */
@Catch(WhatsAppSendError)
export class WhatsAppSendExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(WhatsAppSendExceptionFilter.name);

  catch(error: WhatsAppSendError, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();

    if (error instanceof ContactRestrictedError) {
      this.logger.warn(`Send refused (restricted): ${error.message}`);
      response.status(HttpStatus.CONFLICT).json({
        statusCode: HttpStatus.CONFLICT,
        error: 'Contact Restricted',
        message: error.message,
        jid: error.jid,
        retryAt: error.retryAt.toISOString(),
      });
      return;
    }

    if (error instanceof SendBlockedError) {
      this.logger.warn(`Send refused (anti-ban): ${error.message}`);
      response.status(HttpStatus.TOO_MANY_REQUESTS).json({
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        error: 'Send Blocked',
        message: error.message,
      });
      return;
    }

    // Unknown WhatsAppSendError subtype: still a deliberate refusal, not a 500.
    this.logger.warn(`Send refused: ${error.message}`);
    response.status(HttpStatus.CONFLICT).json({
      statusCode: HttpStatus.CONFLICT,
      error: 'WhatsApp Send Error',
      message: error.message,
    });
  }
}
