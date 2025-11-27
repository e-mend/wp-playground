import {
  downloadMediaMessage,
  getContentType,
  normalizeMessageContent,
  WAMessage,
  extensionForMediaMessage,
} from 'baileys';
import { GeneralHandlerConfig, shouldSaveMessageTypes } from './types';
import { PrismaClient } from '@prisma/client';
import { Logger } from '@nestjs/common';
import { toPlain } from 'src/Utils';
import { TextMessage } from './text-message';
import { createWriteStream } from 'fs';
import { join } from 'path';

export class GeneralHandler {
  private shouldSaveMessage: boolean = false;
  private prisma: PrismaClient;
  private adminSessionId: string;

  constructor({ shouldSaveMessage, adminSessionId }: GeneralHandlerConfig) {
    this.shouldSaveMessage = shouldSaveMessage;
    this.prisma = new PrismaClient();
    this.adminSessionId = adminSessionId;
  }

  async handle(message: WAMessage) {
    if (TextMessage.isTextMessage(message)) {
      await new TextMessage({
        isAdmin: message.key.fromMe === true,
        message,
      }).handle();
    }
    if (this.shouldSaveMessage) {
      await this.saveMessage(message);
    }

    const normalizedContent = normalizeMessageContent(message as any);
    console.log('normalizedContent', normalizedContent);
    const messageType = getContentType(normalizedContent as any);
    const mediaTypes = [
      'imageMessage',
      'documentMessage',
      'videoMessage',
      'audioMessage',
      'stickerMessage',
    ];

    if (messageType && mediaTypes.includes(messageType)) {
      try {
        // Download the media
        const buffer = await downloadMediaMessage(message, 'buffer', {});

        let extension = '.bin';
        try {
          extension = extensionForMediaMessage(normalizedContent as any);
        } catch (e) {
          const extensionMap: Record<string, string> = {
            imageMessage: '.jpg',
            videoMessage: '.mp4',
            audioMessage: '.ogg',
            documentMessage: '.pdf',
            stickerMessage: '.webp',
          };
          extension = extensionMap[messageType] || '.bin';
        }

        const filename = `${message.key.id}.${extension}`;
        const filepath = join('./downloads', filename);
        const writeStream = createWriteStream(filepath);
        writeStream.write(buffer);
        writeStream.end();
      } catch (error) {
        console.error('Error downloading media:', error);
      }
    }
  }

  async saveMessage(message: WAMessage) {
    try {
      const innerMsg = message.message;
      if (
        innerMsg &&
        Object.keys(innerMsg).some((key) =>
          shouldSaveMessageTypes.includes(key),
        )
      ) {
        await this.prisma.message.create({
          data: {
            ...this.getMessageInfo(message),
            raw: toPlain(message),
          },
        });
      }
    } catch (error) {
      Logger.error(`Error on saveMessage:`, error);
    }
  }

  private getMessageInfo(message: WAMessage) {
    const anyJid =
      message.key.remoteJid ||
      message.key.participant ||
      message.key?.participant ||
      message.key?.participantAlt ||
      'unknown';
    return {
      from: message.key.fromMe === true ? this.adminSessionId : anyJid,
      to: message.key.fromMe === true ? anyJid : this.adminSessionId,
      timestamp: (message.messageTimestamp || Date.now()).toString(),
      type: this.getMessageType(message) || 'unknown',
      waMsgId: message.key.server_id || message.key.id || 'unknown',
    };
  }

  private getMessageType(message: WAMessage) {
    if (!message.message) return 'none';
    return Object.keys(message.message).find((key) =>
      shouldSaveMessageTypes.includes(key),
    );
  }
}
