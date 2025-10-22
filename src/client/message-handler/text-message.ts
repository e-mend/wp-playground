import type { WAMessage } from 'baileys';
import { WPClient } from '../wp.client';
import type { TextMessageConfig } from './types';
import axios from 'axios';
import fs from 'fs';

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
    // if (!this.isAdmin) {
    //   return;
    // }
    const message = this.getMessage();
    const to = this.getTo();
    if (message && to && message.startsWith('@lua')) {
      const response = await axios.post(`http://localhost:11434/api/generate`, {
        prompt: message.replace('@lua', ''),
        model: 'gemma3:1b',
        stream: false,
      });
      console.log(response.data);
      fs.writeFileSync('response.json', JSON.stringify(response.data, null, 2));
      const responseText = response.data.response;
      await this.client.sendTextMessage({
        message: `!Lua: \n\n ${responseText}`,
        to,
      });
    }
  }

  private getTo() {
    return (
      this.message.key?.remoteJid ||
      this.message.key?.participant ||
      this.message.key?.id ||
      this.message.key?.participantAlt ||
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
