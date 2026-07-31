import { Logger } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { getContentType, proto, WAMessage } from 'baileys';
import { toPlain } from 'src/Utils';

/**
 * Module-level client, mirroring `use-mongodb-auth-state.ts`: the store is
 * stateless, so every holder (the socket event handler and the MCP tools) can
 * talk to the same collection through one connection pool.
 */
const prisma = new PrismaClient();

/**
 * How long a message stays resolvable for replies. Long enough that Luna can
 * still quote something from earlier in the day, short enough that the
 * collection does not grow without bound.
 */
const DEFAULT_TTL_HOURS = 72;

function ttlMs(): number {
  const hours = Number(process.env.MESSAGE_STORE_TTL_HOURS);
  return (
    (Number.isFinite(hours) && hours > 0 ? hours : DEFAULT_TTL_HOURS) *
    60 *
    60 *
    1000
  );
}

/**
 * Message store backing the `reply_*` tools.
 *
 * Baileys cannot build a quote from a message id — `sendMessage`'s `quoted`
 * option needs the full original `WAMessage` so it can copy the key and the
 * quoted content into `contextInfo`. So every message we see or send is
 * persisted here, keyed by its WhatsApp id, and the reply tools rehydrate it.
 *
 * Rows carry the protobuf encoding of the message alongside the human-readable
 * `raw` JSON: `toPlain()` turns Buffers into base64 strings and strips empty
 * values, which is fine for inspection but produces a `WAMessage` that Baileys
 * would re-encode incorrectly.
 */
export class MessageStore {
  private indexesEnsured = false;

  constructor(private readonly sessionId: string) {}

  /**
   * Create the MongoDB TTL index that evicts expired rows.
   *
   * Prisma's schema language cannot express `expireAfterSeconds`, so the index
   * is created imperatively. It is `sparse` on purpose: rows written by the
   * general archive path have no `expiresAt` and must not be evicted. Safe to
   * call repeatedly — Mongo treats an identical `createIndexes` as a no-op, and
   * this runs after `prisma db push`, which may drop indexes it does not know.
   */
  async ensureIndexes(): Promise<void> {
    if (this.indexesEnsured) return;
    this.indexesEnsured = true;

    try {
      await prisma.$runCommandRaw({
        createIndexes: 'messages',
        indexes: [
          {
            key: { expiresAt: 1 },
            name: 'messages_expiresAt_ttl',
            expireAfterSeconds: 0,
            sparse: true,
          },
        ],
      });
      Logger.log('MessageStore: TTL index on messages.expiresAt is in place');
    } catch (error) {
      // A conflicting pre-existing index is worth reporting but not fatal: the
      // store still resolves replies, rows just accumulate until it is fixed.
      this.indexesEnsured = false;
      Logger.warn(`MessageStore: could not ensure TTL index: ${String(error)}`);
    }
  }

  /**
   * Persist a message so it can be quoted later. Idempotent per
   * `(sessionId, waMsgId)` because `messages.upsert` can report the same
   * message more than once (`notify` then `append`).
   */
  async save(message: WAMessage, selfJid: string): Promise<void> {
    const waMsgId = message.key?.id;
    if (!waMsgId) {
      Logger.debug('MessageStore: skipping message with no key.id');
      return;
    }

    try {
      const data = {
        ...this.describe(message, selfJid),
        waMsgId,
        sessionId: this.sessionId,
        raw: toPlain(message) as object,
        protoB64: Buffer.from(
          proto.WebMessageInfo.encode(
            proto.WebMessageInfo.fromObject(message),
          ).finish(),
        ).toString('base64'),
        expiresAt: new Date(Date.now() + ttlMs()),
      };

      const { count } = await prisma.message.updateMany({
        where: { sessionId: this.sessionId, waMsgId },
        data,
      });
      if (count === 0) {
        await prisma.message.create({ data });
      }
    } catch (error) {
      // Never let bookkeeping break the message pipeline; the cost of a miss is
      // one unquotable reply, not a dropped conversation.
      Logger.error(`MessageStore: failed to save ${waMsgId}:`, error);
    }
  }

  /**
   * Resolve a stored message back into a `WAMessage` Baileys can quote.
   * Returns undefined when the id is unknown or its TTL elapsed.
   */
  async get(waMsgId: string): Promise<WAMessage | undefined> {
    const row = await prisma.message.findFirst({
      where: { sessionId: this.sessionId, waMsgId },
      orderBy: { createdAt: 'desc' },
    });

    if (!row?.protoB64) {
      return undefined;
    }

    try {
      // The protobuf type makes `key` optional; `WAMessage` does not. Anything
      // this store accepted had a `key.id`, so the decoded message has one too.
      return proto.WebMessageInfo.decode(
        Buffer.from(row.protoB64, 'base64'),
      ) as WAMessage;
    } catch (error) {
      Logger.error(`MessageStore: corrupt payload for ${waMsgId}:`, error);
      return undefined;
    }
  }

  /** The chat a stored message belongs to — where its reply must be addressed. */
  async getChatJid(waMsgId: string): Promise<string | undefined> {
    const row = await prisma.message.findFirst({
      where: { sessionId: this.sessionId, waMsgId },
      orderBy: { createdAt: 'desc' },
      select: { chatJid: true },
    });
    return row?.chatJid ?? undefined;
  }

  /**
   * Flatten a `WAMessage` into the queryable columns. `from`/`to` are written
   * from our own point of view so a stored row reads the same way regardless of
   * which side sent it.
   */
  private describe(message: WAMessage, selfJid: string) {
    const chatJid = message.key?.remoteJid ?? '';
    // In a group the individual sender lives on `participant`; `remoteJid` is
    // the group itself.
    const author =
      message.key?.participant ?? message.key?.participantAlt ?? chatJid;
    const fromMe = message.key?.fromMe === true;

    return {
      from: fromMe ? selfJid : author,
      to: fromMe ? chatJid : selfJid,
      chatJid,
      timestamp: (message.messageTimestamp ?? Date.now()).toString(),
      type:
        (message.message ? getContentType(message.message) : undefined) ??
        'unknown',
    };
  }
}
