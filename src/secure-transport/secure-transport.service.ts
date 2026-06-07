import {
  BadRequestException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'crypto';
import type {
  EncryptedPayload,
  SecureEnvelope,
} from './secure-transport.types';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const NONCE_BYTES = 16;

/** How long an envelope is considered fresh, in milliseconds. */
const MAX_ENVELOPE_AGE_MS = 5 * 60 * 1000;

/** How long to remember a processed nonce to prevent replay. */
const NONCE_RETENTION_MS = MAX_ENVELOPE_AGE_MS * 2;

/**
 * Authenticated encryption channel between trusted services.
 *
 * Uses AES-256-GCM with a 32-byte key derived from `SECURE_TRANSPORT_SECRET`
 * via SHA-256 (so any reasonably long shared secret works, regardless of
 * length or encoding). Each envelope carries a fresh IV, an auth tag, a
 * timestamp and a nonce; the receiver rejects stale envelopes and refuses
 * to process the same nonce twice within the retention window.
 *
 * The same service runs in both producer and consumer applications — they
 * only need to share the secret.
 */
@Injectable()
export class SecureTransportService {
  private readonly logger = new Logger(SecureTransportService.name);
  private readonly key: Buffer;
  private readonly seenNonces = new Map<string, number>();

  constructor() {
    const secret = process.env.SECURE_TRANSPORT_SECRET;
    if (!secret || secret.trim().length < 16) {
      throw new Error(
        'SECURE_TRANSPORT_SECRET must be set to a strong shared secret ' +
          '(>= 16 chars). Generate one with: openssl rand -hex 32',
      );
    }
    this.key = createHash('sha256').update(secret, 'utf8').digest();
  }

  /** Encrypt arbitrary JSON-serialisable data into a transport envelope. */
  seal<T>(data: T): SecureEnvelope {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.key, iv);

    const payload: EncryptedPayload<T> = {
      issuedAt: new Date().toISOString(),
      nonce: randomBytes(NONCE_BYTES).toString('hex'),
      data,
    };

    const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();

    return {
      v: 1,
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    };
  }

  /**
   * Decrypt and authenticate an envelope.
   *
   * Throws `BadRequestException` for malformed envelopes and
   * `UnauthorizedException` for anything that fails integrity, freshness
   * or replay checks — there is no recovery path, the caller should reject.
   */
  open<T>(envelope: SecureEnvelope): T {
    this.assertEnvelopeShape(envelope);

    const iv = Buffer.from(envelope.iv, 'base64');
    const tag = Buffer.from(envelope.tag, 'base64');
    const ciphertext = Buffer.from(envelope.ciphertext, 'base64');

    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
      throw new BadRequestException('Malformed secure envelope: bad iv/tag size');
    }

    let plaintext: Buffer;
    try {
      const decipher = createDecipheriv(ALGORITHM, this.key, iv);
      decipher.setAuthTag(tag);
      plaintext = Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
      ]);
    } catch (err) {
      this.logger.warn(`Failed to authenticate envelope: ${(err as Error).message}`);
      throw new UnauthorizedException('Secure envelope failed integrity check');
    }

    let payload: EncryptedPayload<T>;
    try {
      payload = JSON.parse(plaintext.toString('utf8')) as EncryptedPayload<T>;
    } catch {
      throw new BadRequestException('Secure envelope plaintext is not valid JSON');
    }

    this.assertFresh(payload);
    this.assertNotReplayed(payload.nonce);

    return payload.data;
  }

  // ── Replay & freshness checks ─────────────────────────────────────────

  private assertEnvelopeShape(envelope: SecureEnvelope): void {
    if (
      !envelope ||
      envelope.v !== 1 ||
      typeof envelope.iv !== 'string' ||
      typeof envelope.tag !== 'string' ||
      typeof envelope.ciphertext !== 'string'
    ) {
      throw new BadRequestException('Malformed secure envelope');
    }
  }

  private assertFresh<T>(payload: EncryptedPayload<T>): void {
    const issuedAt = Date.parse(payload.issuedAt ?? '');
    if (Number.isNaN(issuedAt)) {
      throw new UnauthorizedException('Secure envelope has no valid issuedAt');
    }
    const age = Date.now() - issuedAt;
    if (age > MAX_ENVELOPE_AGE_MS || age < -MAX_ENVELOPE_AGE_MS) {
      throw new UnauthorizedException('Secure envelope is stale or has skewed clock');
    }
  }

  private assertNotReplayed(nonce: string): void {
    if (typeof nonce !== 'string' || nonce.length < 8) {
      throw new UnauthorizedException('Secure envelope has no valid nonce');
    }

    this.pruneNonces();

    const previous = this.seenNonces.get(nonce);
    if (previous !== undefined) {
      // Constant-time check is overkill here but cheap and good hygiene.
      const a = Buffer.from(nonce);
      const b = Buffer.from(nonce);
      if (timingSafeEqual(a, b)) {
        throw new UnauthorizedException('Secure envelope nonce already used');
      }
    }
    this.seenNonces.set(nonce, Date.now());
  }

  private pruneNonces(): void {
    const cutoff = Date.now() - NONCE_RETENTION_MS;
    for (const [nonce, ts] of this.seenNonces) {
      if (ts < cutoff) {
        this.seenNonces.delete(nonce);
      }
    }
  }
}
