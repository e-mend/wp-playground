import { WAMessageKey, WASocket } from 'baileys';
import path from 'path';
import axios from 'axios';
import fs from 'fs';
import type { SendTextMessageConfig } from './baileys-types';
import { Logger } from '@nestjs/common';

export type SendImageConfig = {
  to: string;
  image: Buffer | string;
  caption?: string;
};

export type SendDocumentConfig = {
  to: string;
  document: Buffer | string;
  mimetype?: string;
  fileName?: string;
  caption?: string;
};

export class WPCActions {
  protected socket: WASocket;
  protected sessionId: string;

  constructor(sessionId: string = 'default') {
    this.sessionId = sessionId;
  }

  /**
   * Basic functions to interact with the WhatsApp client
   */
  private async downloadProfilePicture({
    profilePicUrl,
    returnType,
  }: {
    profilePicUrl: string;
    returnType: 'buffer' | 'base64';
  }): Promise<string | Buffer | undefined> {
    try {
      const response = await axios({
        method: 'GET',
        url: profilePicUrl,
        responseType: 'stream',
        headers: {
          Origin: 'https://web.whatsapp.com',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
          Referer: 'https://web.whatsapp.com/',
        },
        timeout: 30000,
      });

      const contentType = response.headers['content-type'] as string;
      let extension = '.jpg';

      if (contentType.includes('image/jpeg')) {
        extension = '.jpg';
      } else if (contentType.includes('image/png')) {
        extension = '.png';
      } else if (contentType.includes('image/gif')) {
        extension = '.gif';
      } else if (contentType.includes('image/webp')) {
        extension = '.webp';
      }

      const fileName = `profile_picture_${Date.now()}${extension}`;
      const filePath = path.join('profile_pictures', fileName);
      fs.writeFileSync(filePath, response.data as Buffer);
      const fileBuffer = fs.readFileSync(filePath);

      if (returnType === 'buffer') {
        return fileBuffer as Buffer;
      } else {
        return fileBuffer.toString('base64') as unknown as string;
      }
    } catch (error) {
      console.error('Error downloading profile picture:', error);
      return undefined;
    }
  }

  async sendTextMessage({ message, to, quoted }: SendTextMessageConfig) {
    try {
      console.log('quoted', quoted);
      Logger.log(`Sending text message to ${to}: ${message}`);
      await this.socket.sendMessage(to, {
        text: message,
      },
      {
        ...(quoted ? { quoted } : {}),
      }
    );
    } catch (error) {
      Logger.error(`Error sending text message to ${to}: ${error}`);
    }
  }

  async sendImage({ to, image, caption }: SendImageConfig) {
    try {
      const buffer =
        typeof image === 'string'
          ? fs.readFileSync(path.isAbsolute(image) ? image : path.join(process.cwd(), image))
          : image;
      Logger.log(`Sending image to ${to}`);
      await this.socket.sendMessage(to, {
        image: buffer,
        caption: caption ?? undefined,
      });
    } catch (error) {
      Logger.error(`Error sending image to ${to}:`, error);
    }
  }

  async sendDocument({ to, document, mimetype = 'application/pdf', fileName, caption }: SendDocumentConfig) {
    try {
      const buffer =
        typeof document === 'string'
          ? fs.readFileSync(path.isAbsolute(document) ? document : path.join(process.cwd(), document))
          : document;
      const name = fileName ?? (typeof document === 'string' ? path.basename(document) : 'document.pdf');
      Logger.log(`Sending document to ${to}: ${name}`);
      await this.socket.sendMessage(to, {
        document: buffer,
        mimetype,
        fileName: name,
        caption: caption ?? undefined,
      });
    } catch (error) {
      Logger.error(`Error sending document to ${to}:`, error);
    }
  }
}
