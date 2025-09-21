export type GeneralHandlerConfig = {
  shouldSaveMessage: boolean;
  adminSessionId: string;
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
