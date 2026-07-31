import {
  AuthenticationState,
  proto,
  WAMessage,
  WAMessageKey,
  WASocket,
} from 'baileys';
import path from 'path';
import axios from 'axios';
import fs from 'fs';
import {
  AntiBan,
  type AntiBanStats,
  type SendDecision,
  type WarmUpStatus,
} from 'baileys-antiban';
import type { SendTextMessageConfig } from './baileys-types';
import {
  ContactRestrictedError,
  NotOnWhatsAppError,
  SendBlockedError,
} from './wp.errors';
import { isPreResolvedJid, normalizeDestination } from './jid';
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

/**
 * Default time-lock window applied to a contact after we observe a 463 ack.
 * WhatsApp's reach-out time-lock is typically counted in hours, but we keep it
 * conservative: once the server rejects a send with 463, we refuse further
 * outbound 1:1 messages to that contact for 24h. Retrying earlier just
 * extends the lock (see baileys messages-recv.js comment at line 1518).
 */
const CONTACT_RESTRICTION_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * In-memory restriction registry. The key is the canonical JID we tried to
 * send to (whatever Baileys reported in `update.key.remoteJid`), the value is
 * the unix timestamp (ms) after which we will try again.
 */
export type RestrictedContactsMap = Map<string, number>;

export class WPCActions {
  protected socket: WASocket;
  protected sessionId: string;
  /**
   * Set by `WPClient` after `useMongoDBAuthState` resolves. Exposed as
   * protected so the action layer can inspect the `tctoken` keystore (the
   * piece the WA maintainer commentary calls "always store/fetch using LID")
   * before dispatching a 1:1 message.
   */
  protected authState!: {
    state: AuthenticationState;
    saveCreds: (...args: any[]) => any;
    clearSession: () => any;
  };
  /**
   * Populated by `WPClient.onMessagesUpdate` when a 463 ack arrives. Used by
   * `sendTextMessage` to short-circuit before we burn more reach-out budget.
   */
  protected restrictedContacts: RestrictedContactsMap = new Map();

  /**
   * `baileys-antiban` orchestrator. Gates every outbound message through a
   * warm-up ramp (new numbers start at ~20 msgs/day and grow ~1.8x daily for
   * the first week) plus human-like Gaussian send delays, per-minute/hour/day
   * rate limits and a ban-risk health monitor. Created by `initAntiBan()` when
   * the bot's socket is initialized; warm-up progress is persisted per session
   * so a restart does not reset the ramp. See https://github.com/kobie3717/baileys-antiban
   */
  protected antiban!: AntiBan;

  constructor(sessionId: string = 'default') {
    this.sessionId = sessionId;
  }

  /**
   * Create the `baileys-antiban` orchestrator for this bot/number. Idempotent:
   * safe to call on every `initialize()` (e.g. after a reconnect).
   *
   * Warm-up is the headline feature here — a freshly created number is under
   * heavy WhatsApp scrutiny, so we ramp daily volume from `day1Limit` upward by
   * `growthFactor` for `warmupDays` before lifting the cap. Progress (per-day
   * counts, start time, last-active time) is persisted to
   * `antiban-state/<sessionId>.json`, so the ramp survives process restarts and
   * automatically re-enters warm-up after `inactivityThresholdHours` of silence.
   */
  protected initAntiBan(): void {
    if (this.antiban) return;

    const safeId = this.sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const stateDir = path.join(process.cwd(), 'antiban-state');
    fs.mkdirSync(stateDir, { recursive: true });
    const persistPath = path.join(stateDir, `${safeId}.json`);

    this.antiban = new AntiBan({
      // Conservative preset = safest rate limits / longest delays. Good default
      // for a number that is still building trust with WhatsApp.
      preset: 'conservative',
      // Explicit 7-day warm-up ramp. With day1Limit=20 and growthFactor=1.8 the
      // documented daily caps are 20 -> 36 -> 65 -> 117 -> 210 -> 378 -> 680,
      // then uncapped from day 8. A fixed growthFactor keeps the ramp
      // predictable across restarts (the library would otherwise randomize it).
      warmupDays: 7,
      day1Limit: 20,
      growthFactor: 1.8,
      inactivityThresholdHours: 72,
      persist: persistPath,
      // The library logs verbosely; we surface our own warm-up lines instead.
      logging: false,
    });

    const warm = this.antiban.getStats().warmUp;
    Logger.log(
      `AntiBan ready for session "${this.sessionId}": warm-up ${warm.phase} ` +
        `(day ${warm.day}/${warm.totalDays}, today ${warm.todaySent}/${warm.todayLimit}, ` +
        `${Math.round(warm.progress * 100)}% through ramp). State: ${persistPath}`,
    );
  }

  /**
   * Run an outbound send through the anti-ban gate: ask `beforeSend` whether the
   * message is allowed (warm-up cap, rate limit, identical-message guard, health
   * pause), honour the recommended human-like delay, then record success/failure
   * so the warm-up counters and health monitor stay accurate.
   *
   * Throws when the gate refuses the send (e.g. warm-up daily limit reached) so
   * callers surface the reason instead of silently dropping the message.
   */
  protected async gateOutgoing<T>(
    recipient: string,
    content: string,
    send: () => Promise<T>,
  ): Promise<T> {
    if (!this.antiban) this.initAntiBan();

    const decision: SendDecision = await this.antiban.beforeSend(
      recipient,
      content,
    );
    const warmTag =
      decision.warmUpDay != null ? ` warmUpDay=${decision.warmUpDay}` : '';

    if (!decision.allowed) {
      const message =
        `AntiBan blocked send to ${recipient}: ${decision.reason ?? 'not allowed'} ` +
        `(risk=${decision.health.risk}, score=${decision.health.score}${warmTag}).`;
      Logger.warn(message);
      throw new SendBlockedError(message);
    }

    if (decision.delayMs > 0) {
      Logger.debug(
        `AntiBan: holding ${decision.delayMs}ms before send to ${recipient}${warmTag}`,
      );
      await this.delay(decision.delayMs);
    }

    try {
      const result = await send();
      this.antiban.afterSend(recipient, content);
      const warm = this.antiban.getStats().warmUp;
      Logger.log(
        `AntiBan: sent to ${recipient}. Warm-up ${warm.phase} day ${warm.day}/${warm.totalDays} ` +
          `(${warm.todaySent}/${warm.todayLimit} today).`,
      );
      return result;
    } catch (error) {
      this.antiban.afterSendFailed(
        String((error as Error)?.message ?? error),
      );
      throw error;
    }
  }

  /**
   * Current warm-up status for this number (phase, day, today's cap and how many
   * have been sent). Initializes the orchestrator on demand so it is safe to
   * call before the socket connects.
   */
  public getWarmupStatus(): WarmUpStatus {
    if (!this.antiban) this.initAntiBan();
    return this.antiban.getStats().warmUp;
  }

  /** Full anti-ban stats (warm-up + rate limiter + health + more). */
  public getAntiBanStats(): AntiBanStats {
    if (!this.antiban) this.initAntiBan();
    return this.antiban.getStats();
  }

  /**
   * Returns true if the contact has been recently observed to reject our
   * sends with error 463. Lazily evicts expired entries.
   */
  public isContactRestricted(jid: string): boolean {
    const expiresAt = this.restrictedContacts.get(jid);
    if (!expiresAt) return false;
    if (expiresAt <= Date.now()) {
      this.restrictedContacts.delete(jid);
      return false;
    }
    return true;
  }

  /**
   * Mark a contact as restricted for the next `ttlMs` milliseconds. Called
   * from `WPClient.onMessagesUpdate` when we see a 463 ack.
   */
  public markContactRestricted(
    jid: string,
    ttlMs: number = CONTACT_RESTRICTION_TTL_MS,
  ): void {
    const expiresAt = Date.now() + ttlMs;
    this.restrictedContacts.set(jid, expiresAt);
    Logger.warn(
      `Contact ${jid} marked as restricted (463) until ${new Date(expiresAt).toISOString()}`,
    );
  }

  /**
   * Look up the stored `tctoken` for a contact. Mirrors what
   * baileys/Socket/messages-send.js does internally before attaching the
   * `<tctoken>` node: resolve the destination to its LID (via the
   * lid-mapping store) and read `keystore.get('tctoken', [<lid>])`.
   *
   * Returns `undefined` when:
   *   - there is no stored token (cold contact, never received a
   *     `privacy_token` notification, never had a `chat.tcToken` from history
   *     sync, etc.)
   *   - the LID for the destination can't be resolved (auth state lost it)
   *
   * The actual stanza attachment happens inside Baileys; this helper only
   * exists so the application layer can warn callers BEFORE we dispatch a
   * cold reach-out that the server will reject with 463.
   */
  protected async lookupStoredTcToken(jid: string): Promise<
    | {
        storageJid: string;
        token: Buffer;
        timestamp?: string | number;
      }
    | undefined
  > {
    try {
      const lidMapping = (this.socket as any)?.signalRepository?.lidMapping;
      if (!lidMapping) return undefined;

      const storageJid: string = jid.includes('@lid')
        ? jid
        : (await lidMapping.getLIDForPN(jid)) ?? jid;

      const data = await this.authState.state.keys.get('tctoken' as any, [
        storageJid,
      ]);
      const entry = (data as any)?.[storageJid];
      const token: Buffer | undefined = entry?.token;
      if (!token?.length) return undefined;

      return {
        storageJid,
        token,
        timestamp: entry?.timestamp,
      };
    } catch (error) {
      Logger.debug(`lookupStoredTcToken failed for ${jid}: ${String(error)}`);
      return undefined;
    }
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
   *
   * Groups and LIDs are already canonical and are returned untouched —
   * `onWhatsApp` only resolves individual phone numbers and reports "no match"
   * for a group id.
   */
  async resolveJid(input: string): Promise<string> {
    const destination = normalizeDestination(input);
    if (isPreResolvedJid(destination)) {
      return destination;
    }

    const phoneOrJid = destination.split('@')[0];
    const results = await this.socket.onWhatsApp(phoneOrJid);
    const [match] = results ?? [];
    if (!match?.exists) {
      throw new NotOnWhatsAppError(
        `Number ${input} is not registered on WhatsApp (onWhatsApp returned no match)`,
        input,
      );
    }
    if (match.jid !== destination) {
      Logger.log(`Resolved ${input} -> ${match.jid}`);
    }
    return match.jid;
  }

  /**
   * Send a 1:1 text message. Implements the application half of the WA
   * maintainer's tcToken / 463-prevention recipe:
   *
   *   1. Resolve the destination via `onWhatsApp` (forces the USync LID
   *      lookup explicitly instead of letting the send-side issue it with
   *      no error surface, which is what produces the
   *      `USync fetch yielded no results for pending PNs` warning).
   *   2. Refuse to dispatch if the contact is in the in-memory restriction
   *      registry — retrying a 463 just extends the time-lock.
   *   3. Inspect the stored `tctoken/<lid>` so the bot logs whether the
   *      outgoing stanza will carry a tctoken (Baileys attaches it
   *      automatically inside `messages-send.js`, but visibility matters).
   *
   * Returns the message Baileys built for the send, so callers that need the
   * resulting id (the MCP tools report `{messageId, timestamp}`) do not have to
   * wait for the `messages.upsert` echo.
   */
  async sendTextMessage({
    message,
    to,
    quoted,
  }: SendTextMessageConfig): Promise<WAMessage | undefined> {
    let jid: string;
    try {
      jid = await this.resolveJid(to);
    } catch (error) {
      Logger.error(
        `Refusing to send to ${to}: JID resolution failed (${String(error)})`,
      );
      throw error;
    }

    if (this.isContactRestricted(jid)) {
      const expiresAt = this.restrictedContacts.get(jid)!;
      const error = new ContactRestrictedError(
        `Contact ${jid} is currently restricted by WhatsApp (error 463). ` +
          `Skipping send until ${new Date(expiresAt).toISOString()}. ` +
          `Per the Baileys maintainers: do not retry — it extends the time-lock.`,
        jid,
        new Date(expiresAt),
      );
      Logger.warn(error.message);
      throw error;
    }

    const tcToken = await this.lookupStoredTcToken(jid);
    if (tcToken) {
      Logger.debug(
        `Outgoing send to ${jid} will carry tctoken (storageJid=${tcToken.storageJid}, len=${tcToken.token.length})`,
      );
    } else {
      Logger.warn(
        `No stored tctoken for ${jid} — this looks like a cold reach-out. ` +
          `If the bot's account is under WA reach-out time-lock, the server will ack with 463 ` +
          `and Baileys will emit messages.update with status=ERROR. Have the recipient message ` +
          `the bot first to establish a privacy token.`,
      );
    }

    try {
      Logger.log(`Sending text message to ${jid}: ${message}`);
      return await this.gateOutgoing(jid, message, () =>
        this.socket.sendMessage(
          jid,
          { text: message },
          { ...(quoted ? { quoted } : {}) },
        ),
      );
    } catch (error) {
      Logger.error(`Error sending text message to ${jid}: ${error}`);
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
      await this.gateOutgoing(to, `[image]${caption ? ` ${caption}` : ''}`, () =>
        this.socket.sendMessage(to, {
          image: buffer,
          caption: caption ?? undefined,
        }),
      );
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
      await this.gateOutgoing(to, `[document:${name}]`, () =>
        this.socket.sendMessage(to, {
          document: buffer,
          mimetype,
          fileName: name,
          caption: caption ?? undefined,
        }),
      );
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
