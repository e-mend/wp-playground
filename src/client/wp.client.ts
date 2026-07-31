import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import makeWASocket, {
  AuthenticationCreds,
  BaileysEventMap,
  Browsers,
  Chat,
  Contact,
  fetchLatestBaileysVersion,
  WAMessageStatus,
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
import { MessageStore } from './message-store';
import { PrismaClient } from '@prisma/client';
import { toPlain } from 'src/Utils';

export type WPClientType = typeof WPClient;

/** Number of reconnect attempts that use the fast cadence before slowing down. */
const FAST_RETRY_ATTEMPTS = 3;
/** Delay between the first {@link FAST_RETRY_ATTEMPTS} reconnect attempts. */
const FAST_RETRY_DELAY_MS = 5_000;
/** Delay between every reconnect attempt after the fast ones. */
const SLOW_RETRY_DELAY_MS = 60_000;
/**
 * Hard cap on reconnect attempts. Once exceeded we give up and leave the
 * connection down until the process is restarted (e.g. a Docker restart).
 */
const MAX_RETRY_ATTEMPTS = 6;

export class WPClient
  extends WPCActions
  implements OnModuleInit, OnModuleDestroy
{
  private groupCache: NodeCache = new NodeCache();
  private retryCount: number = 0;
  private generalHandler: GeneralHandler = new GeneralHandler({
    shouldSaveMessage: true,
    adminSessionId: '',
    client: this,
  });
  private prisma: PrismaClient;
  private readonly messageStore: MessageStore;
  private isConnecting: boolean = false;
  private isShuttingDown: boolean = false;
  private isReconnecting: boolean = false;
  private isClearingSession: boolean = false;

  constructor(sessionId: string = process.env.LUNA_SESSION ?? 'default') {
    super(sessionId);
    this.prisma = new PrismaClient();
    this.messageStore = new MessageStore(sessionId);
  }

  /**
   * The reply-resolution store for this session. Consumers that need to quote a
   * message (the MCP `reply_*` tools) look it up here by WhatsApp message id.
   */
  getMessageStore(): MessageStore {
    return this.messageStore;
  }

  /** True when this instance holds a live, logged-in socket. */
  isConnected(): boolean {
    return Boolean(this.socket?.user?.id);
  }

  /** This instance's own JID; undefined until the socket has logged in. */
  getSelfJid(): string | undefined {
    return this.socket?.user?.id;
  }

  public async destroy(): Promise<void> {
    this.isShuttingDown = true;
    try {
      // Flush the warm-up state to disk and clear anti-ban timers before we
      // tear the session down, so the ramp resumes where it left off. Drop the
      // reference so the next initialize() rebuilds it and reloads from disk.
      this.antiban?.destroy();
      this.antiban = undefined as unknown as typeof this.antiban;
      // if (this.socket) {
      //   await this.socket.logout();
      // }
      this.authState.clearSession();
    } catch (error) {
      Logger.warn('Error during socket logout:', error);
    }
  }

  /**
   * Base function to initialize the WhatsApp client
   */
  async initialize(): Promise<void> {
    if (this.isConnecting || this.isShuttingDown) {
      Logger.warn(
        'Already connecting or shutting down, skipping initialization',
      );
      return;
    }

    // if (this.socket) {
    //   Logger.warn('Socket already exists, cleaning up before reinitializing');
    //   try {
    //     await this.socket.logout();
    //   } catch (error) {
    //     Logger.warn('Error during socket cleanup:', error);
    //   }
    // }

    this.isConnecting = true;

    try {
      this.authState = await useMongoDBAuthState(this.sessionId);
      const { version } = await fetchLatestBaileysVersion()

      Logger.log(`Initializing WhatsApp client for session: ${this.sessionId}`);

      this.socket = makeWASocket({
        version,
        browser: Browsers.windows('Chrome'),
        auth: this.authState.state,
        logger: P(),
        cachedGroupMetadata: (jid) => Promise.resolve(this.groupCache.get(jid)),
        shouldSyncHistoryMessage: () => true,
        // Add connection timeout
        connectTimeoutMs: 60000,
      });

      // Spin up the anti-ban warm-up orchestrator for this number before we
      // start routing events. New numbers ramp their daily send volume over the
      // first week instead of blasting messages from a cold start.
      this.initAntiBan();

      // Runs after `prisma db push`, which may drop indexes it does not know
      // about — including the TTL index the reply store depends on.
      await this.messageStore.ensureIndexes();

      this.prepareEvents();
    } catch (error) {
      Logger.error('Error initializing WhatsApp client:', error);
      throw error;
    } finally {
      this.isConnecting = false;
    }
  }

  async onModuleInit(): Promise<void> {
    // await this.initialize();
  }

  async onModuleDestroy(): Promise<void> {
    // await this.destroy();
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

  /** The session identifier this client instance is bound to. */
  getSessionId(): string {
    return this.sessionId;
  }

  /**
   * Inspect the session as it lives in the shared database. In a multi-container
   * deployment the persisted `baileys_auth_keys` rows are the source of truth,
   * so `exists`/`keyCount` reflect the DB rather than this container's socket.
   * `connected` reports whether *this* instance currently holds a live socket.
   */
  async getSessionInfo(): Promise<{
    sessionId: string;
    exists: boolean;
    keyCount: number;
    connected: boolean;
  }> {
    const keyCount = await this.prisma.baileysAuthKey.count({
      where: { sessionId: this.sessionId },
    });

    return {
      sessionId: this.sessionId,
      exists: keyCount > 0,
      keyCount,
      connected: Boolean(this.socket?.user?.id),
    };
  }

  /**
   * Clear the session everywhere and bring the client back up with a fresh QR.
   *
   * The session is persisted in the shared `baileys_auth_keys` collection (the
   * source of truth for a multi-container deployment), so we both wipe those DB
   * rows and tear down this container's in-memory socket / anti-ban state. We
   * then re-initialize so a new QR is produced for re-pairing.
   */
  async clearSession(): Promise<void> {
    Logger.warn(`Clearing session "${this.sessionId}" (DB keys + local state)`);

    // Suppress the auto-reconnect that the intentional socket close below would
    // otherwise trigger via onConnectionUpdate -> handleConnectionClose.
    this.isClearingSession = true;
    try {
      try {
        this.socket?.end(undefined);
      } catch (error) {
        Logger.warn('Error closing socket during clearSession:', error);
      }

      // Flush + drop the anti-ban orchestrator so it rebuilds on next init.
      this.antiban?.destroy();
      this.antiban = undefined as unknown as typeof this.antiban;

      // Wipe the persisted session from the shared database.
      await clearSessionData(this.sessionId);

      this.retryCount = 0;
    } finally {
      this.isClearingSession = false;
    }

    // Bring the client back up so a fresh QR is generated for re-pairing.
    await this.initialize();
  }

  /**
   * Handle connection close by reconnecting indefinitely.
   *
   * We never give up on the connection: the back-off schedule is 1 minute for
   * the first {@link FAST_RETRY_ATTEMPTS} attempts and 30 minutes for every
   * attempt after that. `retryCount` resets to 0 once the connection opens
   * again (see {@link onConnectionUpdate}) so a healthy session always restarts
   * from the fast cadence.
   */
  private async handleConnectionClose(
    connection: BaileysEventMap['connection.update'],
  ): Promise<void> {
    const lastDisconnect = connection.lastDisconnect;
    const errorMessage = lastDisconnect?.error?.message || '';
    const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;

    const isAuthError =
      errorMessage.includes(
        "Cannot read properties of undefined (reading 'public')",
      ) ||
      errorMessage.includes('processHandshake') ||
      errorMessage.includes('noise-handler') ||
      errorMessage.includes('ERR_INVALID_ARG_TYPE') ||
      errorMessage.includes('must be of type string or an instance of Buffer');

    const isConflictError =
      errorMessage.includes('Stream Errored (conflict)') || statusCode === 440;

    if (isConflictError) {
      Logger.warn(
        'Session conflict detected - another instance may be running',
      );
    } else if (isAuthError) {
      Logger.warn('Authentication error detected on the session');
    }

    await this.reconnect();
  }

  /**
   * Reconnect loop with a capped back-off schedule: the first
   * {@link FAST_RETRY_ATTEMPTS} attempts use {@link FAST_RETRY_DELAY_MS}, the
   * rest use {@link SLOW_RETRY_DELAY_MS}, and the loop gives up entirely once
   * {@link MAX_RETRY_ATTEMPTS} is exceeded (leaving the connection down until
   * the process restarts). Guarded by `isReconnecting` so overlapping close
   * events cannot spawn parallel loops. Returns as soon as `initialize()`
   * rebuilds the socket — any further drop re-enters through a new
   * `connection.update` close event — or as soon as the client is shutting
   * down / clearing its session.
   */
  private async reconnect(): Promise<void> {
    if (this.isReconnecting) {
      Logger.warn('Reconnect already in progress, skipping duplicate trigger');
      return;
    }

    this.isReconnecting = true;
    try {
      while (!this.isShuttingDown && !this.isClearingSession) {
        this.retryCount++;

        if (this.retryCount > MAX_RETRY_ATTEMPTS) {
          Logger.error(
            `Reconnect failed after ${MAX_RETRY_ATTEMPTS} attempts. ` +
              'Giving up until the process is restarted.',
          );
          return;
        }

        const retryDelayMs =
          this.retryCount <= FAST_RETRY_ATTEMPTS
            ? FAST_RETRY_DELAY_MS
            : SLOW_RETRY_DELAY_MS;

        Logger.warn(
          `Connection closed. Reconnect attempt ${this.retryCount} in ` +
            `${Math.round(retryDelayMs / 1000)}s...`,
        );
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));

        if (this.isShuttingDown || this.isClearingSession) break;

        try {
          await this.initialize();
          Logger.log(
            `Reconnect attempt ${this.retryCount} initialized successfully`,
          );
          return;
        } catch (error) {
          Logger.error(`Reconnect attempt ${this.retryCount} failed:`, error);
        }
      }
    } finally {
      this.isReconnecting = false;
    }
  }

  /**
   * Event handlers
   */
  async onMessagesUpsert(
    message: BaileysEventMap['messages.upsert'],
  ): Promise<void> {
    Logger.log(`Message:`, message);
    const selfJid = this.socket?.user?.id;
    for (const msg of message.messages) {
      // Feed inbound messages to the anti-ban reply-ratio / contact-graph
      // warmers: a healthy two-way conversation ratio is a strong anti-ban
      // signal, and replying to people who message us is the safest warm-up.
      const remoteJid = msg.key?.remoteJid;
      if (!msg.key?.fromMe && remoteJid) {
        this.antiban?.onIncomingMessage(remoteJid);
      }
      // Both directions are stored: a reply may quote something a friend said
      // or something Luna said earlier.
      if (selfJid) {
        await this.messageStore.save(msg, selfJid);
      }
      await this.generalHandler.handle(msg);
    }
  }

  /**
   * Detect WhatsApp's account-restriction ack (error 463 / MissingTcToken /
   * ReachoutTimelocked) on our outgoing messages.
   *
   * Baileys 7.x emits `messages.update` with `status: ERROR` and
   * `messageStubParameters` containing the error code (`'463'`) and, when
   * applicable, an `ACCOUNT_RESTRICTED_TEXT` marker. See
   * `node_modules/baileys/lib/Socket/messages-recv.js` around line 1558:
   *
   *   ev.emit('messages.update', [{
   *     key,
   *     update: {
   *       status: WAMessageStatus.ERROR,
   *       messageStubParameters: [attrs.error, ACCOUNT_RESTRICTED_TEXT?]
   *     }
   *   }])
   *
   * When we see that, we mark the contact in the in-memory restriction
   * registry (inherited from `WPCActions`) so `sendTextMessage` will refuse
   * further sends to that JID until the window expires. Retrying a 463 just
   * extends the WA-side time-lock — the maintainer commentary is explicit
   * about this.
   */
  async onMessagesUpdate(
    updates: BaileysEventMap['messages.update'],
  ): Promise<void> {
    for (const { key, update } of updates) {
      const stubParams = update?.messageStubParameters;
      const is463 =
        update?.status === WAMessageStatus.ERROR &&
        Array.isArray(stubParams) &&
        stubParams.some((p) => String(p) === '463');

      if (!is463) continue;

      const remoteJid = key?.remoteJid;
      const fromMe = key?.fromMe;
      const msgId = key?.id;

      Logger.warn(
        `messages.update: 463 ack for msg=${msgId} remoteJid=${remoteJid} fromMe=${fromMe} stubParams=${JSON.stringify(stubParams)}`,
      );

      if (fromMe && remoteJid) {
        this.markContactRestricted(remoteJid);
        // Let the anti-ban health monitor / timelock guard learn about the 463
        // so it can raise the ban-risk score and back off future sends.
        this.antiban?.afterSendFailed('463');
      }
    }
  }

  async onMessagingHistorySet(
    history: BaileysEventMap['messaging-history.set'],
  ): Promise<void> {
    Logger.log(`Messaging History:`, history);

    try {
      // for (const msg of history.messages) {
      //   await this.generalHandler.saveMessage(msg);
      // }

      for (const chat of history.chats) {
        await this.saveChat(chat);
      }

      for (const contact of history.contacts) {
        await this.upsertContact(contact);
      }
    } catch (error) {
      Logger.error(`Error onMessagingHistorySet:`, error);
    }
  }

  // async onChatsUpsert(chats: BaileysEventMap['chats.upsert']): Promise<void> {
  //   Logger.log(`Chats:`, chats);
  //   for (const chat of chats) {
  //     await this.saveChat(chat);
  //   }
  // }

  async onConnectionUpdate(
    connection: BaileysEventMap['connection.update'],
  ): Promise<void> {
    Logger.log('Connection Update:', connection);
    Logger.log('Number:', this.socket?.user?.id.removeMiddle());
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
      const statusCode = (connection.lastDisconnect?.error as any)?.output
        ?.statusCode;
      this.antiban?.onDisconnect(
        statusCode ?? connection.lastDisconnect?.error?.message ?? 'close',
      );

      // Skip auto-reconnect when we closed the socket on purpose (shutdown or a
      // session clear that re-initializes itself).
      if (this.isShuttingDown || this.isClearingSession) {
        Logger.log(
          'Connection closed intentionally (shutdown/clear) — skipping reconnect',
        );
        return;
      }

      await this.handleConnectionClose(connection);
    }

    if (connection.connection === 'open') {
      Logger.log('Connection opened successfully');
      this.antiban?.onReconnect();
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
        client: this,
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

  async onContactsUpsert(contacts: BaileysEventMap['contacts.upsert']): Promise<void> {
    Logger.log(`Contacts:`, contacts);
    for (const contact of contacts) {
      await this.upsertContact(contact);
    }
  }

  async onContactsUpdate(contacts: BaileysEventMap['contacts.update']): Promise<void> {
    Logger.log(`Contacts:`, contacts);
    for (const contact of contacts) {
      await this.upsertContact(contact);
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
      waChatId?.includes('@g.us') ||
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
        waChatId: waChatId || '',
        raw: toPlain(chat),
        ...groupItens,
      },
    });
  }

  private async upsertContact(contact: Partial<Contact>): Promise<void> {
    if (!contact.id) {
      return;
    }

    const pushName = contact.name ?? contact.notify;

    await this.prisma.contact.upsert({
      where: { jid: contact.id },
      update: {
        ...(pushName !== undefined && { pushName }),
        ...(contact.verifiedName !== undefined && {
          verifiedName: contact.verifiedName,
        }),
        ...(contact.imgUrl !== undefined && { imgUrl: contact.imgUrl }),
        ...(contact.status !== undefined && { status: contact.status }),
        ...(contact.lid !== undefined && { lid: contact.lid }),
        raw: toPlain(contact) as object,
      },
      create: {
        pushName,
        jid: contact.id,
        verifiedName: contact.verifiedName,
        imgUrl: contact.imgUrl ?? undefined,
        status: contact.status,
        lid: contact.lid,
        raw: toPlain(contact) as object,
      },
    });
  }
}
