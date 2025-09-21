import { WAMessage } from 'baileys';
import { GeneralHandlerConfig, shouldSaveMessageTypes } from './types';
import { PrismaClient } from '@prisma/client';
import { Logger } from '@nestjs/common';
import { toPlain } from 'src/Utils';
import { TextMessage } from './text-message';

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
      message.key.participantLid ||
      message.key.senderLid ||
      message.key.senderPn ||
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
