import {
  downloadMediaMessage,
  getContentType,
  normalizeMessageContent,
  WAMessage,
  extensionForMediaMessage,
  WAMessageContent,
} from 'baileys';
import { GeneralHandlerConfig, shouldSaveMessageTypes } from './types';
import { PrismaClient } from '@prisma/client';
import { Logger } from '@nestjs/common';
import { toPlain } from 'src/Utils';
import { TextMessage } from './text-message';
import { createWriteStream } from 'fs';
import { join } from 'path';
import { WPClient } from '../wp.client';

export class GeneralHandler {
  private shouldSaveMessage: boolean = false;
  private prisma: PrismaClient;
  private adminSessionId: string;
  private client: WPClient;

  constructor({ shouldSaveMessage, adminSessionId, client }: GeneralHandlerConfig) {
    this.shouldSaveMessage = shouldSaveMessage;
    this.prisma = new PrismaClient();
    this.adminSessionId = adminSessionId;
    this.client = client;
  }

  async handle(message: WAMessage) {
    if (TextMessage.isTextMessage(message)) {
      await new TextMessage({
        isAdmin: message.key.fromMe === true,
        message,
        client: this.client,
      }).handle();
    }
    // if (this.shouldSaveMessage) {
    //   await this.saveMessage(message);
    // }

    // Check if it's a view once message
    // const isViewOnce = message.key.isViewOnce === true;
    
    // const normalizedContent = normalizeMessageContent(message.message);
    // console.log('normalizedContent', normalizedContent);
    // const messageType = getContentType(normalizedContent);
    // const mediaTypes = [
    //   'imageMessage',
    //   'documentMessage',
    //   'videoMessage',
    //   'audioMessage',
    //   'stickerMessage',
    // ];

    // console.log('messageType', messageType, 'isViewOnce:', isViewOnce);
    // if (messageType && mediaTypes.includes(messageType)) {
    //   if (isViewOnce) {
    //     Logger.log('📸 View Once media detected!');
    //   }
    //   console.log('Downloading media:', messageType);
    //   try {
    //     // Download the media
    //     const buffer = await downloadMediaMessage(message, 'buffer', {});

    //     let extension = '.bin';
    //     try {
    //       extension = extensionForMediaMessage(normalizedContent as any);
    //     } catch (e) {
    //       const extensionMap: Record<string, string> = {
    //         imageMessage: '.jpg',
    //         videoMessage: '.mp4',
    //         audioMessage: '.ogg',
    //         documentMessage: '.pdf',
    //         stickerMessage: '.webp',
    //       };
    //       extension = extensionMap[messageType] || '.bin';
    //     }

    //     // Add view_once prefix if it's a view once message
    //     const prefix = isViewOnce ? 'view_once_' : '';
    //     const filename = `${prefix}${message.key.id}.${extension}`;
    //     const filepath = join(process.cwd(), 'downloads', filename);
    //     const writeStream = createWriteStream(filepath);
    //     writeStream.write(buffer);
    //     writeStream.end();
    //     Logger.log(`✅ ${isViewOnce ? 'View once' : 'Regular'} media saved: ${filename}`);
    //   } catch (error) {
    //     Logger.error('Error downloading media:', error);
    //   }
    // }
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
