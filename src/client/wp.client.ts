import makeWASocket, {
  AuthenticationCreds,
  BaileysEventMap,
  Browsers,
} from 'baileys';
import { useMongoDBAuthState } from '../auth/use-mongodb-auth-state';
import { BaileysEventMapKeys } from './baileys-types';
import * as changeCase from 'change-case';
import { Logger } from '@nestjs/common';
import { WPCActions } from './wp.actions';
import { ILogger } from 'baileys/lib/Utils/logger';
import QRCode from 'qrcode';
import NodeCache from 'node-cache';

export type WPClientType = typeof WPClient;

export class WPClient extends WPCActions {
  private groupCache: NodeCache = new NodeCache();

  constructor(sessionId: string = 'default') {
    super(sessionId);
  }

  /**
   * Base function to initialize the WhatsApp client
   */
  async initialize(): Promise<void> {
    const state = await useMongoDBAuthState(this.sessionId);

    this.socket = makeWASocket({
      browser: Browsers.windows('Desktop'),
      auth: state.state,
      logger: {
        level: 'info',
        child: () => ({
          level: 'info',
          child: () => this as unknown as ILogger,
          trace: (...args: any[]) => Logger.verbose(args),
          info: (...args: any[]) => Logger.log(args),
          debug: (...args: any[]) => Logger.debug(args),
          warn: (...args: any[]) => Logger.warn(args),
          error: (...args: any[]) => Logger.error(args),
        }),
        trace: (...args: any[]) => Logger.verbose(args),
        info: (...args: any[]) => Logger.log(args),
        debug: (...args: any[]) => Logger.debug(args),
        warn: (...args: any[]) => Logger.warn(args),
        error: (...args: any[]) => Logger.error(args),
      },
      cachedGroupMetadata: (jid) => Promise.resolve(this.groupCache.get(jid)),
      shouldSyncHistoryMessage: () => false,
    });

    this.prepareEvents();
  }

  prepareEvents(): void {
    for (const event of BaileysEventMapKeys) {
      const eventName = changeCase.pascalCase(event);
      const fullEventName = `on${eventName}`;
      Logger.log(`Event: ${fullEventName}`);
      const handler = this[fullEventName as keyof this];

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
   * Event handlers
   */
  onMessageUpsert(message: BaileysEventMap['messages.upsert']): void {
    Logger.log(`Message:`, message);
  }

  async onConnectionUpdate(
    connection: BaileysEventMap['connection.update'],
  ): Promise<void> {
    Logger.log(connection);
    if (connection.qr && typeof connection.qr === 'string') {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
      const qrString: string = await QRCode.toString(connection.qr, {
        type: 'terminal',
        small: true,
      });
      Logger.log(`QR Code:\n${qrString}`);
    }
  }

  async onCredsUpdate(creds: BaileysEventMap['creds.update']): Promise<void> {
    Logger.log(creds);
    const state = await useMongoDBAuthState(this.sessionId);
    await state.saveCreds(creds as AuthenticationCreds);
  }
}
