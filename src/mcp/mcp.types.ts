import { Logger } from '@nestjs/common';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { WhatsAppSendError } from '../client/wp.errors';

/** What every send/reply tool reports back. */
export type SendResult = {
  messageId: string;
  timestamp: number;
  to: string;
};

/**
 * A successful tool result. `structuredContent` is what a program reads (it is
 * validated against the tool's output schema); the text block is what a model
 * reads, so it should be a sentence rather than a JSON dump.
 */
export function toolOk<T extends Record<string, unknown>>(
  structuredContent: T,
  summary: string,
): CallToolResult {
  return {
    content: [{ type: 'text', text: summary }],
    structuredContent,
  };
}

/**
 * A failed tool result.
 *
 * Failures are reported as `isError` results rather than thrown JSON-RPC
 * errors: the caller is a model that should see *why* the send was refused and
 * decide what to do (wait out a throttle, pick another recipient) instead of
 * having the whole tool call fail at the protocol level.
 *
 * The `WhatsAppSendError` subclass name doubles as a stable machine-readable
 * code — the base class assigns `name` from the constructor.
 */
export function toolFail(error: unknown, logger: Logger): CallToolResult {
  if (error instanceof WhatsAppSendError) {
    logger.warn(`Tool refused: ${error.name}: ${error.message}`);
    return {
      content: [{ type: 'text', text: `${error.name}: ${error.message}` }],
      isError: true,
    };
  }

  const message = error instanceof Error ? error.message : String(error);
  logger.error(`Tool failed unexpectedly: ${message}`, (error as Error)?.stack);
  return {
    content: [{ type: 'text', text: `InternalError: ${message}` }],
    isError: true,
  };
}

/**
 * Baileys reports `messageTimestamp` as a number or a protobuf Long depending
 * on where the message came from.
 */
export function toUnixSeconds(value: unknown): number {
  if (typeof value === 'number') return value;
  if (
    value &&
    typeof (value as { toNumber?: () => number }).toNumber === 'function'
  ) {
    return (value as { toNumber: () => number }).toNumber();
  }
  return Math.floor(Date.now() / 1000);
}
