import { z } from 'zod';

/**
 * Shared input/output shapes for the WhatsApp tools.
 *
 * Every `.describe()` here ends up in the JSON Schema the model reads, so they
 * are written for that audience: they explain what a field accepts and what the
 * server will do with it, not what the TypeScript type is.
 */

export const destinationSchema = z
  .string()
  .min(1)
  .describe(
    'Who to send to. Accepts an E.164 phone number (with or without a leading +) ' +
      'or a full WhatsApp JID: "<number>@s.whatsapp.net" for a person, ' +
      '"<id>@g.us" for a group. Phone numbers are verified against WhatsApp ' +
      'before sending; groups are used as given.',
  );

export const textSchema = z
  .string()
  .min(1)
  .max(65536)
  .describe('The message body, as plain text.');

export const idempotencyKeySchema = z
  .string()
  .min(1)
  .max(200)
  .optional()
  .describe(
    'Optional. Reuse the same key when retrying a call you are not sure went ' +
      'through, and the message will be sent at most once. Omit it for ' +
      'genuinely new messages, otherwise the retry is what gets delivered.',
  );

export const sendMessageInput = {
  to: destinationSchema,
  text: textSchema,
  idempotencyKey: idempotencyKeySchema,
};

export const replyMessageInput = {
  quotedMessageId: z
    .string()
    .min(1)
    .describe(
      'Id of the message to quote. Use the "messageId" returned by an earlier ' +
        'send, or the id of a message received from the chat. The message must ' +
        'still be in the store; older messages fall out of it.',
    ),
  text: textSchema,
  idempotencyKey: idempotencyKeySchema,
};

export const sendResultOutput = {
  messageId: z
    .string()
    .describe(
      'WhatsApp id of the message just sent. Pass it as "quotedMessageId" to reply to it.',
    ),
  timestamp: z
    .number()
    .int()
    .describe('Unix time, in seconds, when WhatsApp accepted the message.'),
  to: z.string().describe('The canonical JID the message was delivered to.'),
};
