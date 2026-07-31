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
  InstanceDisconnectedError,
  InvalidJidError,
  NotOnWhatsAppError,
  QuotedMessageNotFoundError,
  SendBlockedError,
  WhatsAppSendError,
} from '../client/wp.errors';

/**
 * Maps the WhatsApp action layer's expected send refusals to 4xx responses so a
 * deliberate block is reported to the caller instead of bubbling up as a 500.
 * Registered globally (see main.ts), so it covers every endpoint that dispatches
 * a WhatsApp message (POST /whatsapp, POST /secure/dispatch, ...).
 *
 * - SendBlockedError          -> 429 Too Many Requests (anti-ban cap / rate limit / health pause)
 * - ContactRestrictedError    -> 409 Conflict (WhatsApp 463 time-lock; includes `retryAt`)
 * - InvalidJidError           -> 400 Bad Request (unusable destination)
 * - NotOnWhatsAppError        -> 404 Not Found (number is not registered)
 * - QuotedMessageNotFoundError -> 404 Not Found (message store cannot resolve the quote)
 * - InstanceDisconnectedError -> 503 Service Unavailable (socket is down)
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

    if (error instanceof InvalidJidError) {
      this.logger.warn(`Send refused (invalid destination): ${error.message}`);
      response.status(HttpStatus.BAD_REQUEST).json({
        statusCode: HttpStatus.BAD_REQUEST,
        error: 'Invalid JID',
        message: error.message,
      });
      return;
    }

    if (error instanceof NotOnWhatsAppError) {
      this.logger.warn(`Send refused (not on WhatsApp): ${error.message}`);
      response.status(HttpStatus.NOT_FOUND).json({
        statusCode: HttpStatus.NOT_FOUND,
        error: 'Not On WhatsApp',
        message: error.message,
        input: error.input,
      });
      return;
    }

    if (error instanceof QuotedMessageNotFoundError) {
      this.logger.warn(`Send refused (unknown quote): ${error.message}`);
      response.status(HttpStatus.NOT_FOUND).json({
        statusCode: HttpStatus.NOT_FOUND,
        error: 'Quoted Message Not Found',
        message: error.message,
        quotedMessageId: error.quotedMessageId,
      });
      return;
    }

    if (error instanceof InstanceDisconnectedError) {
      this.logger.warn(`Send refused (disconnected): ${error.message}`);
      response.status(HttpStatus.SERVICE_UNAVAILABLE).json({
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        error: 'Instance Disconnected',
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
