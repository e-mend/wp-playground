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

/**
 * The caller supplied a destination we cannot turn into a WhatsApp JID — an
 * empty string, a non-numeric phone, or a JID kind we refuse to send to
 * (`status@broadcast` and friends).
 */
export class InvalidJidError extends WhatsAppSendError {}

/** `onWhatsApp()` reported the number is not registered on WhatsApp. */
export class NotOnWhatsAppError extends WhatsAppSendError {
  constructor(
    message: string,
    readonly input: string,
  ) {
    super(message);
  }
}

/**
 * A reply targeted a message id the store cannot resolve — either it was never
 * stored or its TTL elapsed. Baileys needs the full original `WAMessage` to
 * build the quote, so there is no way to proceed from the id alone.
 */
export class QuotedMessageNotFoundError extends WhatsAppSendError {
  constructor(
    message: string,
    readonly quotedMessageId: string,
  ) {
    super(message);
  }
}

/** The Baileys socket for the target instance is not currently connected. */
export class InstanceDisconnectedError extends WhatsAppSendError {}
