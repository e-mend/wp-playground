import { proto, WAMessageKey, WASocket } from 'baileys';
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

export type ButtonsTestVariant = 'buttons' | 'template' | 'interactive';

export type SendButtonsTestConfig = {
  to: string;
  /** Restrict to a single variant; omit to send all three. */
  variants?: ButtonsTestVariant[];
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

  /**
   * Resolve a phone number or raw JID to the canonical WhatsApp JID the server
   * recognizes. This MUST be called before sending to a fresh recipient -- the
   * raw `<digits>@s.whatsapp.net` JID is not enough because:
   *   - Brazilian mobile numbers may or may not include the leading `9` after
   *     the DDD; only the server knows which form is registered.
   *   - Baileys 7.x uses LID-based addressing; `onWhatsApp` primes the
   *     LID<->PN mapping so subsequent sends route and encrypt correctly.
   * Without this step `sendMessage` silently appends a local PENDING_SEND
   * message that is never acked by the server (see "USync fetch yielded no
   * results for pending PNs" in the logs).
   */
  async resolveJid(input: string): Promise<string> {
    const phoneOrJid = input.split('@')[0];
    const results = await this.socket.onWhatsApp(phoneOrJid);
    const [match] = results ?? [];
    if (!match?.exists) {
      throw new Error(
        `Number ${input} is not registered on WhatsApp (onWhatsApp returned no match)`,
      );
    }
    if (match.jid !== input) {
      Logger.log(`Resolved ${input} -> ${match.jid}`);
    }
    return match.jid;
  }

  async sendTextMessage({ message, to, quoted }: SendTextMessageConfig) {
    try {
      Logger.log(`Sending text message to ${to}: ${message}`);
      await this.socket.sendMessage(
        to,
        { text: message },
        { ...(quoted ? { quoted } : {}) },
      );
    } catch (error) {
      Logger.error(`Error sending text message to ${to}: ${error}`);
      throw error;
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

  /**
   * Test whether interactive buttons render on the recipient device.
   *
   * `sendMessage` does NOT expose buttons in baileys 7.x, but the wire
   * protocol still defines `buttonsMessage`, `templateMessage` and
   * `interactiveMessage`. We hand-build each shape and ship it through
   * `relayMessage`. WhatsApp generally only renders these for Business /
   * Cloud-API accounts; on regular personal accounts the recipient usually
   * sees nothing or just the text fallback. Use this to find which variant
   * (if any) actually works for a given destination.
   */
  async sendButtonsTest({ to, variants }: SendButtonsTestConfig): Promise<void> {
    const jid = await this.resolveJid(to);
    const enabled = new Set<ButtonsTestVariant>(
      variants ?? ['buttons', 'template', 'interactive'],
    );

    if (enabled.has('buttons')) {
      await this.sendButtonsVariantPlain(jid);
      await this.delay(1500);
    }
    if (enabled.has('template')) {
      await this.sendButtonsVariantTemplate(jid);
      await this.delay(1500);
    }
    if (enabled.has('interactive')) {
      await this.sendButtonsVariantInteractive(jid);
    }
  }

  private async sendButtonsVariantPlain(jid: string): Promise<void> {
    const tag = '[buttons-test:plain]';
    try {
      const message: proto.IMessage = {
        buttonsMessage: {
          contentText: '[1/3] Plain buttonsMessage — legacy quick-reply buttons',
          footerText: 'baileys buttons test',
          headerType: proto.Message.ButtonsMessage.HeaderType.EMPTY,
          buttons: [
            {
              buttonId: 'btn_plain_yes',
              buttonText: { displayText: 'Yes' },
              type: proto.Message.ButtonsMessage.Button.Type.RESPONSE,
            },
            {
              buttonId: 'btn_plain_no',
              buttonText: { displayText: 'No' },
              type: proto.Message.ButtonsMessage.Button.Type.RESPONSE,
            },
            {
              buttonId: 'btn_plain_maybe',
              buttonText: { displayText: 'Maybe' },
              type: proto.Message.ButtonsMessage.Button.Type.RESPONSE,
            },
          ],
        },
      };

      Logger.log(`${tag} relaying buttonsMessage to ${jid}`);
      const id = await this.socket.relayMessage(jid, message, {});
      Logger.log(`${tag} relayed (id=${id})`);
    } catch (error) {
      Logger.error(`${tag} failed:`, error);
    }
  }

  private async sendButtonsVariantTemplate(jid: string): Promise<void> {
    const tag = '[buttons-test:template]';
    try {
      const message: proto.IMessage = {
        templateMessage: {
          hydratedTemplate: {
            hydratedContentText:
              '[2/3] templateMessage.hydratedTemplate — quick-reply + URL + call buttons',
            hydratedFooterText: 'baileys buttons test',
            hydratedButtons: [
              {
                index: 0,
                quickReplyButton: {
                  displayText: 'Quick reply',
                  id: 'btn_template_quick',
                },
              },
              {
                index: 1,
                urlButton: {
                  displayText: 'Open link',
                  url: 'https://github.com/WhiskeySockets/Baileys',
                },
              },
              {
                index: 2,
                callButton: {
                  displayText: 'Call us',
                  phoneNumber: '+1 555 010 1234',
                },
              },
            ],
          },
        },
      };

      Logger.log(`${tag} relaying templateMessage to ${jid}`);
      const id = await this.socket.relayMessage(jid, message, {});
      Logger.log(`${tag} relayed (id=${id})`);
    } catch (error) {
      Logger.error(`${tag} failed:`, error);
    }
  }

  private async sendButtonsVariantInteractive(jid: string): Promise<void> {
    const tag = '[buttons-test:interactive]';
    try {
      const message: proto.IMessage = {
        viewOnceMessage: {
          message: {
            interactiveMessage: {
              header: {
                title:
                  '[3/3] interactiveMessage.nativeFlowMessage — Cloud-API style',
                hasMediaAttachment: false,
              },
              body: {
                text: 'If this renders, the recipient supports Native Flow / interactive buttons (typical of WhatsApp Business / Cloud API).',
              },
              footer: {
                text: 'baileys buttons test',
              },
              nativeFlowMessage: {
                messageVersion: 1,
                buttons: [
                  {
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({
                      display_text: 'Confirm',
                      id: 'btn_interactive_confirm',
                    }),
                  },
                  {
                    name: 'cta_url',
                    buttonParamsJson: JSON.stringify({
                      display_text: 'Open link',
                      url: 'https://github.com/WhiskeySockets/Baileys',
                      merchant_url: 'https://github.com/WhiskeySockets/Baileys',
                    }),
                  },
                  {
                    name: 'cta_call',
                    buttonParamsJson: JSON.stringify({
                      display_text: 'Call us',
                      phone_number: '+15550101234',
                    }),
                  },
                ],
              },
            },
          },
        },
      };

      Logger.log(`${tag} relaying interactiveMessage to ${jid}`);
      const id = await this.socket.relayMessage(jid, message, {});
      Logger.log(`${tag} relayed (id=${id})`);
    } catch (error) {
      Logger.error(`${tag} failed:`, error);
    }
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
