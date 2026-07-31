import { Logger } from '@nestjs/common';

/** Default window during which a repeated key returns the first result. */
const DEFAULT_TTL_MS = 10 * 60 * 1000;

type Entry<T> = {
  /** Held while the first call is still running so concurrent retries join it. */
  result: Promise<T>;
  expiresAt: number;
};

/**
 * Dedupes operations by a caller-supplied key.
 *
 * MCP tool calls carry an optional `idempotencyKey` precisely because a retry
 * after a timeout must not send a second WhatsApp message. Keys are held in
 * memory only: a process restart forgets them, which is the right trade-off
 * here — the window that matters is a client retry seconds later, and paying
 * for a database round-trip on every send to cover a restart is not worth it.
 */
export class IdempotencyCache<T> {
  private readonly entries = new Map<string, Entry<T>>();

  constructor(
    private readonly label: string,
    private readonly ttlMs: number = DEFAULT_TTL_MS,
  ) {}

  /**
   * Run `operation` unless `key` was already seen, in which case the original
   * result is replayed. An undefined key means "no dedupe" — the caller opted
   * out, so the operation always runs.
   *
   * A failed operation is evicted so a retry can genuinely retry.
   */
  async run(key: string | undefined, operation: () => Promise<T>): Promise<T> {
    if (!key) {
      return operation();
    }

    this.prune();

    const existing = this.entries.get(key);
    if (existing) {
      Logger.warn(
        `${this.label}: replaying result for idempotency key "${key}"`,
      );
      return existing.result;
    }

    const result = operation();
    this.entries.set(key, { result, expiresAt: Date.now() + this.ttlMs });

    try {
      return await result;
    } catch (error) {
      this.entries.delete(key);
      throw error;
    }
  }

  private prune(): void {
    const now = Date.now();
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) {
        this.entries.delete(key);
      }
    }
  }
}
