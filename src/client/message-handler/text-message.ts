import type { WAMessage } from 'baileys';
import { WPClient } from '../wp.client';
import type { TextMessageConfig } from './types';

export class TextMessage {
  private readonly client: WPClient;
  private readonly message: WAMessage;
  private readonly isAdmin: boolean;

  constructor({ isAdmin, message }: TextMessageConfig) {
    this.client = WPClient.getInstance();
    this.isAdmin = isAdmin;
    this.message = message;
  }

  static isTextMessage(message: WAMessage) {
    const innerMsg = message.message;
    return innerMsg?.conversation || innerMsg?.extendedTextMessage?.text;
  }

  async handle() {
    if (!this.isAdmin) {
      return;
    }
    const message = this.getMessage();
    const to = this.getTo();
    if (message && to && message.startsWith('@lua')) {
      await this.client.sendTextMessage({
        message: `!lua:${this.message.key.fromMe ? 'Admin' : 'User'}${message}`,
        to,
      });
    }
  }

  private getTo() {
    return (
      this.message.key.remoteJid ||
      this.message.key.participant ||
      this.message.key.id ||
      this.message.key.senderLid ||
      this.message.key.participantLid ||
      this.message.key.senderPn ||
      null
    );
  }

  private getMessage() {
    return (
      this.message.message?.conversation ||
      this.message.message?.extendedTextMessage?.text ||
      null
    );
  }
}
