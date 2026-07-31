import { Injectable, Logger } from '@nestjs/common';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { WAMessage } from 'baileys';
import { WPClient } from '../../client/wp.client';
import {
  InstanceDisconnectedError,
  QuotedMessageNotFoundError,
} from '../../client/wp.errors';
import { normalizeDestination } from '../../client/jid';
import { IdempotencyCache } from '../../common/idempotency';
import { SendResult, toolFail, toolOk, toUnixSeconds } from '../mcp.types';
import {
  replyMessageInput,
  sendMessageInput,
  sendResultOutput,
} from './schemas';

/**
 * The text-messaging tools Luna's own number exposes over MCP.
 *
 * Media and the impersonation variants that send as the user's number are
 * separate tools; keeping them apart is deliberate, so that sending as someone
 * else is always an explicit choice a caller has to make by name.
 */
@Injectable()
export class MessagingTools {
  private readonly logger = new Logger(MessagingTools.name);
  private readonly idempotency = new IdempotencyCache<SendResult>(
    MessagingTools.name,
  );

  constructor(private readonly luna: WPClient) {}

  register(server: McpServer): void {
    server.registerTool(
      'send_message',
      {
        title: 'Send a WhatsApp message',
        description:
          "Send a text message from Luna's own WhatsApp number to a person or a group. " +
          'This starts a new message in the chat; to answer a specific message so it ' +
          'appears quoted, use reply_message instead.',
        inputSchema: sendMessageInput,
        outputSchema: sendResultOutput,
        annotations: { readOnlyHint: false, openWorldHint: true },
      },
      async ({ to, text, idempotencyKey }) => {
        try {
          const result = await this.idempotency.run(idempotencyKey, () =>
            this.send(to, text),
          );
          return toolOk(
            result,
            `Sent to ${result.to} as message ${result.messageId}.`,
          );
        } catch (error) {
          return toolFail(error, this.logger);
        }
      },
    );

    server.registerTool(
      'reply_message',
      {
        title: 'Reply to a WhatsApp message',
        description:
          "Reply to a specific message from Luna's own WhatsApp number, so the original " +
          'is quoted above the reply. The chat is taken from the quoted message, so ' +
          'there is no recipient to supply. Use this whenever you are responding to ' +
          'something in particular, especially in a busy group.',
        inputSchema: replyMessageInput,
        outputSchema: sendResultOutput,
        annotations: { readOnlyHint: false, openWorldHint: true },
      },
      async ({ quotedMessageId, text, idempotencyKey }) => {
        try {
          const result = await this.idempotency.run(idempotencyKey, () =>
            this.reply(quotedMessageId, text),
          );
          return toolOk(
            result,
            `Replied to ${quotedMessageId} in ${result.to} as message ${result.messageId}.`,
          );
        } catch (error) {
          return toolFail(error, this.logger);
        }
      },
    );
  }

  private async send(
    to: string,
    text: string,
    quoted?: WAMessage,
  ): Promise<SendResult> {
    // Validate the destination before the connectivity gate. A malformed
    // address is the caller's to fix and stays wrong on the next attempt,
    // whereas a disconnected socket is transient — reporting the transient
    // problem first would send a caller into a retry loop over a typo.
    const destination = normalizeDestination(to);
    this.assertConnected();

    const sent = await this.luna.sendTextMessage({
      to: destination,
      message: text,
      quoted,
    });

    const messageId = sent?.key?.id;
    if (!sent || !messageId) {
      throw new Error('WhatsApp accepted the send but returned no message id');
    }

    // Store our own outgoing message right away rather than waiting for the
    // `messages.upsert` echo, so a caller can reply to what it just sent.
    const selfJid = this.luna.getSelfJid();
    if (selfJid) {
      await this.luna.getMessageStore().save(sent, selfJid);
    }

    return {
      messageId,
      timestamp: toUnixSeconds(sent.messageTimestamp),
      to: sent.key?.remoteJid ?? destination,
    };
  }

  private async reply(
    quotedMessageId: string,
    text: string,
  ): Promise<SendResult> {
    const store = this.luna.getMessageStore();
    const quoted = await store.get(quotedMessageId);

    if (!quoted) {
      throw new QuotedMessageNotFoundError(
        `No stored message with id "${quotedMessageId}"; it was never seen by ` +
          `this instance or it has aged out of the store.`,
        quotedMessageId,
      );
    }

    const chatJid =
      quoted.key?.remoteJid ?? (await store.getChatJid(quotedMessageId));
    if (!chatJid) {
      throw new QuotedMessageNotFoundError(
        `Stored message "${quotedMessageId}" has no chat to reply into`,
        quotedMessageId,
      );
    }

    return this.send(chatJid, text, quoted);
  }

  private assertConnected(): void {
    if (!this.luna.isConnected()) {
      throw new InstanceDisconnectedError(
        "Luna's WhatsApp socket is not connected; the message was not sent",
      );
    }
  }
}
