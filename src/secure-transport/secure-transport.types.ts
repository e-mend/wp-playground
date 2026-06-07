/**
 * Wire format for sensitive payloads exchanged between trusted services.
 *
 * The envelope itself carries no plaintext: every field is either public
 * metadata (version, key id) or part of the AES-256-GCM ciphertext bundle
 * (iv, tag, ciphertext). The `ciphertext` is a base64-encoded JSON-encoded
 * `EncryptedPayload<T>` (see below) — so callers never see partial data.
 *
 * `v` is bumped if/when the algorithm or layout changes. `kid` is an
 * optional opaque key identifier to make graceful rotation possible.
 */
export interface SecureEnvelope {
  v: 1;
  kid?: string;
  iv: string;
  tag: string;
  ciphertext: string;
}

/**
 * Plaintext payload wrapped inside an envelope. `issuedAt` + `nonce` are
 * enforced by the receiver to reject stale or replayed envelopes.
 */
export interface EncryptedPayload<T> {
  issuedAt: string;
  nonce: string;
  data: T;
}

/** Type discriminator for inbound dispatch requests. */
export type SecureDispatchKind = 'two-factor';

export interface TwoFactorDispatchData {
  kind: 'two-factor';
  channel: 'whatsapp' | 'email';
  to: string;
  code: string;
  subject?: string;
  expiresInMinutes?: number;
}

export type SecureDispatchData = TwoFactorDispatchData;

export interface SecureDispatchAck {
  status: 'delivered' | 'accepted';
  channel: 'whatsapp' | 'email';
  kind: SecureDispatchKind;
}
