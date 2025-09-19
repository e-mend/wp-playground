import makeWASocket, {
  AuthenticationCreds,
  BaileysEventMap,
  Browsers,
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
import { ILogger } from 'baileys/lib/Utils/logger';
import QRCode from 'qrcode';
import NodeCache from 'node-cache';

export type WPClientType = typeof WPClient;

export class WPClient extends WPCActions {
  private groupCache: NodeCache = new NodeCache();
  private retryCount: number = 0;
  private maxRetries: number = 3;
  private authState: any;

  constructor(sessionId: string = 'default') {
    super(sessionId);
  }

  /**
   * Base function to initialize the WhatsApp client
   */
  async initialize(): Promise<void> {
    try {
      this.authState = await useMongoDBAuthState(this.sessionId);

      Logger.log(`Initializing WhatsApp client for session: ${this.sessionId}`);
      Logger.debug('Auth state credentials:', {
        hasNoiseKey: !!this.authState.state.creds.noiseKey,
        hasNoiseKeyPublic: !!this.authState.state.creds.noiseKey?.public,
        hasNoiseKeyPrivate: !!this.authState.state.creds.noiseKey?.private,
        hasSignedIdentityKey: !!this.authState.state.creds.signedIdentityKey,
        noiseKeyPublicType:
          this.authState.state.creds.noiseKey?.public?.constructor?.name,
        noiseKeyPrivateType:
          this.authState.state.creds.noiseKey?.private?.constructor?.name,
        isNoiseKeyPublicBuffer: Buffer.isBuffer(
          this.authState.state.creds.noiseKey?.public,
        ),
        isNoiseKeyPrivateBuffer: Buffer.isBuffer(
          this.authState.state.creds.noiseKey?.private,
        ),
      });

      this.socket = makeWASocket({
        browser: Browsers.windows('Desktop'),
        auth: this.authState.state,
        logger: P(),
        cachedGroupMetadata: (jid) => Promise.resolve(this.groupCache.get(jid)),
        shouldSyncHistoryMessage: () => false,
      });

      this.prepareEvents();
    } catch (error) {
      Logger.error('Error initializing WhatsApp client:', error);
      throw error;
    }
  }

  prepareEvents(): void {
    for (const event of BaileysEventMapKeys) {
      const eventName = changeCase.pascalCase(event);
      const fullEventName = `on${eventName}`;
      const handler = this[fullEventName as keyof this];

      if (typeof handler === 'function') {
        Logger.log(`Event: ${fullEventName}`);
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
      // Reset retry count for auth errors
      this.retryCount = 0;
    }

    if (this.retryCount < this.maxRetries) {
      this.retryCount++;
      Logger.warn(
        `Connection closed. Attempting retry ${this.retryCount}/${this.maxRetries}...`,
      );

      // Wait for a few seconds before retrying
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
  onMessagesUpsert(message: BaileysEventMap['messages.upsert']): void {
    Logger.log(`Message:`, message);
    console.log(message);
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

    if (connection.connection && connection.connection === 'close') {
      Logger.log('Connection closed');
      await this.handleConnectionClose(connection);
    }

    if (connection.connection && connection.connection === 'open') {
      Logger.log('Connection opened successfully');
      this.retryCount = 0;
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
}
