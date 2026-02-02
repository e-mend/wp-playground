import { WPClient } from '../wp.client';
import { WAMessage } from 'baileys';

export type GeneralHandlerConfig = {
  shouldSaveMessage: boolean;
  adminSessionId: string;
  client: WPClient;
};

export const shouldSaveMessageTypes = [
  'conversation',
  'imageMessage',
  'audioMessage',
  'videoMessage',
  'documentMessage',
  'contactMessage',
  'extendedTextMessage',
  'stickerMessage',
];

export const ephemeralMessageTypes = [
  'ephemeralMessage',
  'viewOnceMessage',
  'documentWithCaptionMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'editedMessage',
];

export type TextMessageConfig = {
  isAdmin: boolean;
  message: WAMessage;
  client: WPClient;
};
