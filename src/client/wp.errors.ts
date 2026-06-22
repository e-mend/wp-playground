/**
 * Domain errors raised by the WhatsApp action layer for *expected* send
 * refusals — a deliberate block, not an internal failure. They are transport
 * agnostic (no HTTP coupling); `WhatsAppSendExceptionFilter` maps them to the
 * appropriate 4xx so a block does not surface to callers as a generic 500.
 */
export class WhatsAppSendError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/**
 * The anti-ban gate refused the send: warm-up daily cap reached, rate limit,
 * health pause, or the identical-message guard. Retrying immediately will keep
 * failing — the caller should back off.
 */
export class SendBlockedError extends WhatsAppSendError {}

/**
 * WhatsApp has the contact under a 463 reach-out time-lock. Sending is refused
 * until `retryAt`; retrying earlier only extends the lock (per the Baileys
 * maintainers), so we surface when it is safe to try again.
 */
export class ContactRestrictedError extends WhatsAppSendError {
  constructor(
    message: string,
    readonly jid: string,
    readonly retryAt: Date,
  ) {
    super(message);
  }
}
