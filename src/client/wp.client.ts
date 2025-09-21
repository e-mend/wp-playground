import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import makeWASocket, {
  AuthenticationCreds,
  BaileysEventMap,
  Browsers,
  Chat,
  Contact,
} from 'baileys';
import {
  useMongoDBAuthState,
  clearSessionData,
} from '../auth/use-mongodb-auth-state';
import { BaileysEventMapKeys } from './baileys-types';
import * as changeCase from 'change-case';
import { Logger } from '@nestjs/common';
import P from 'pino';
import { WPCActions } from './wp.actions';
import QRCode from 'qrcode';
import NodeCache from 'node-cache';
import { GeneralHandler } from './message-handler/general-handler';
import { PrismaClient } from '@prisma/client';
import { toPlain } from 'src/Utils';

export type WPClientType = typeof WPClient;

export class WPClient
  extends WPCActions
  implements OnModuleInit, OnModuleDestroy
{
  private groupCache: NodeCache = new NodeCache();
  private retryCount: number = 0;
  private maxRetries: number = 3;
  private authState: any;
  private generalHandler: GeneralHandler;
  private prisma: PrismaClient;
  private static instance: WPClient;

  constructor(sessionId: string = 'default') {
    super(sessionId);
    this.prisma = new PrismaClient();
  }

  public static getInstance(sessionId: string = 'default'): WPClient {
    if (!WPClient.instance) {
      WPClient.instance = new WPClient(sessionId);
    }
    return WPClient.instance;
  }

  /**
   * Base function to initialize the WhatsApp client
   */
  async initialize(): Promise<void> {
    try {
      this.authState = await useMongoDBAuthState(this.sessionId);

      Logger.log(`Initializing WhatsApp client for session: ${this.sessionId}`);

      this.socket = makeWASocket({
        browser: Browsers.windows('Desktop'),
        auth: this.authState.state,
        logger: P(),
        cachedGroupMetadata: (jid) => Promise.resolve(this.groupCache.get(jid)),
        shouldSyncHistoryMessage: () => true,
      });

      this.prepareEvents();
    } catch (error) {
      Logger.error('Error initializing WhatsApp client:', error);
      throw error;
    }
  }

  async onModuleInit(): Promise<void> {
    await this.initialize();
  }

  async onModuleDestroy(): Promise<void> {
    await this.logout();
    await this.prisma.$disconnect();
  }

  prepareEvents(): void {
    for (const event of BaileysEventMapKeys) {
      const eventName = changeCase.pascalCase(event);
      const fullEventName = `on${eventName}`;
      const handler = this[fullEventName as keyof this];

      Logger.log(
        `Event: \x1b[33m${fullEventName}\x1b[0m : \x1b[${typeof handler === 'function' ? '37mtrue' : '31mfalse'}\x1b[0m`,
      );
      if (typeof handler === 'function') {
        this.socket.ev.on(event, (eventData) => {
          (handler as (data: any) => void).call(this, eventData);
        });
      }
    }
  }

  /**
   * Basic functions to interact with the WhatsApp client
   */
  async logout(): Promise<void> {
    await this.socket.logout();
  }

  /**
   * Handle connection close with retry logic
   */
  private async handleConnectionClose(
    connection: BaileysEventMap['connection.update'],
  ): Promise<void> {
    const lastDisconnect = connection.lastDisconnect;
    const errorMessage = lastDisconnect?.error?.message || '';

    const isAuthError =
      errorMessage.includes(
        "Cannot read properties of undefined (reading 'public')",
      ) ||
      errorMessage.includes('processHandshake') ||
      errorMessage.includes('noise-handler') ||
      errorMessage.includes('ERR_INVALID_ARG_TYPE') ||
      errorMessage.includes('must be of type string or an instance of Buffer');

    if (isAuthError) {
      Logger.warn('Authentication error detected, clearing session data...');
      await clearSessionData(this.sessionId);
      this.retryCount = 0;
    }

    if (this.retryCount < this.maxRetries) {
      this.retryCount++;
      Logger.warn(
        `Connection closed. Attempting retry ${this.retryCount}/${this.maxRetries}...`,
      );

      await new Promise((resolve) => setTimeout(resolve, 5000));

      try {
        await this.initialize();
        Logger.log(`Retry ${this.retryCount} successful`);
      } catch (error) {
        Logger.error(`Retry ${this.retryCount} failed:`, error);

        if (this.retryCount >= this.maxRetries) {
          Logger.error(
            'Maximum retry attempts reached. Stopping reconnection attempts.',
          );
        }
      }
    } else {
      Logger.error(
        'Maximum retry attempts reached. Connection will not be retried.',
      );
    }
  }

  /**
   * Event handlers
   */
  async onMessagesUpsert(
    message: BaileysEventMap['messages.upsert'],
  ): Promise<void> {
    Logger.log(`Message:`, message);
    for (const msg of message.messages) {
      await this.generalHandler.handle(msg);
    }
  }

  async onMessagingHistorySet(
    history: BaileysEventMap['messaging-history.set'],
  ): Promise<void> {
    Logger.log(`Messaging History:`, history);

    try {
      for (const msg of history.messages) {
        await this.generalHandler.saveMessage(msg);
      }

      for (const chat of history.chats) {
        await this.saveChat(chat);
      }

      for (const contact of history.contacts) {
        await this.saveContact(contact);
      }
    } catch (error) {
      Logger.error(`Error onMessagingHistorySet:`, error);
    }
  }

  // async onChatsUpsert(chats: BaileysEventMap['chats.upsert']): Promise<void> {
  //   Logger.log(`Chats:`, chats);
  //   for (const chat of chats) {
  //     const chat = await prisma.chat.create({
  //       data: {
  //         sessionId: this.sessionId,
  //         raw: chat,
  //       },
  //     });
  //   }
  // }

  async onConnectionUpdate(
    connection: BaileysEventMap['connection.update'],
  ): Promise<void> {
    Logger.log('Connection Update:', connection);
    if (connection.qr && typeof connection.qr === 'string') {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
      const qrString: string = await QRCode.toString(connection.qr, {
        type: 'terminal',
        small: true,
      });
      Logger.log(`QR Code:\n${qrString}`);
    }

    if (connection.connection === 'close') {
      Logger.log('Connection closed');
      await this.handleConnectionClose(connection);
    }

    if (connection.connection === 'open') {
      Logger.log('Connection opened successfully');
      this.retryCount = 0;
    }

    if (connection.connection === 'connecting') {
      Logger.log('Connection connecting');
      Logger.log('Socket user:', this.socket.user);

      if (!this.socket.user?.id) {
        return;
      }

      this.generalHandler = new GeneralHandler({
        shouldSaveMessage: true,
        adminSessionId: this.socket.user.id.removeMiddle() || '',
      });
    }
  }

  async onCredsUpdate(creds: BaileysEventMap['creds.update']): Promise<void> {
    Logger.debug('Received credentials update:', creds);
    if (this.authState) {
      await this.authState.saveCreds(creds as AuthenticationCreds);
    } else {
      Logger.warn('Auth state not available, reinitializing...');
      const state = await useMongoDBAuthState(this.sessionId);
      await state.saveCreds(creds as AuthenticationCreds);
    }
  }

  /**
   * Random data handlers
   */
  private async saveChat(chat: Chat): Promise<void> {
    const chatJid = chat.newJid || chat.oldJid;
    const chatLid = chat.accountLid || chat.lidJid;
    const waChatId = chat.id;
    let isGroup = false;
    let groupItens = {};

    if (
      chatJid?.includes('@g.us') ||
      waChatId.includes('@g.us') ||
      chatLid?.includes('@g.us')
    ) {
      isGroup = true;
      groupItens = {
        description: chat.description,
        participants: chat.participant,
      };
    }

    await this.prisma.chat.create({
      data: {
        isGroup,
        pushName: chat.name,
        jid: chatJid,
        lid: chatLid,
        pn: chat.pnJid,
        waChatId,
        raw: toPlain(chat),
        ...groupItens,
      },
    });
  }

  private async saveContact(contact: Contact): Promise<void> {
    await this.prisma.contact.create({
      data: {
        pushName: contact.name,
        jid: contact.jid,
        verifiedName: contact.verifiedName,
        imgUrl: contact.imgUrl,
        status: contact.status,
        lid: contact.lid,
        raw: toPlain(contact),
      },
    });
  }
}
