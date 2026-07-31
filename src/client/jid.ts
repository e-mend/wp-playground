import { InvalidJidError } from './wp.errors';

/**
 * JID helpers shared by the action layer and the MCP tools.
 *
 * Callers hand us either an E.164 phone number or a full JID, so every send
 * path has to normalize first. The important distinction is that group chats
 * must never go through `onWhatsApp()` — that lookup only resolves individual
 * numbers and reports "no match" for a group id, which would make every group
 * send look like an unregistered number.
 */

export const INDIVIDUAL_JID_SUFFIX = '@s.whatsapp.net';
export const GROUP_JID_SUFFIX = '@g.us';
export const LID_JID_SUFFIX = '@lid';

/** Suffixes we are willing to dispatch a message to. */
const SENDABLE_SUFFIXES = [
  INDIVIDUAL_JID_SUFFIX,
  GROUP_JID_SUFFIX,
  LID_JID_SUFFIX,
];

export function isJid(input: string): boolean {
  return input.includes('@');
}

export function isGroupJid(input: string): boolean {
  return input.endsWith(GROUP_JID_SUFFIX);
}

/**
 * True when the destination can be addressed as-is. Groups and LIDs are already
 * canonical; an individual `@s.whatsapp.net` JID still needs `onWhatsApp()`
 * because only the server knows which form of the number is registered (e.g.
 * Brazilian mobiles with or without the 9 after the DDD).
 */
export function isPreResolvedJid(input: string): boolean {
  return isGroupJid(input) || input.endsWith(LID_JID_SUFFIX);
}

/** Strip the `+`, separators and any device/agent suffix off a phone number. */
export function toPhoneDigits(input: string): string {
  return input
    .split('@')[0]
    .split(':')[0]
    .replace(/[^0-9]/g, '');
}

/**
 * Validate a caller-supplied destination and return it in a form the action
 * layer can resolve: a full JID is passed through, a phone number is turned
 * into `<digits>@s.whatsapp.net`.
 *
 * Throws {@link InvalidJidError} rather than guessing, so a typo surfaces as a
 * 400 instead of a silently undelivered message.
 */
export function normalizeDestination(input: string): string {
  const trimmed = input?.trim();
  if (!trimmed) {
    throw new InvalidJidError('Destination is empty');
  }

  if (isJid(trimmed)) {
    const suffix = SENDABLE_SUFFIXES.find((candidate) =>
      trimmed.endsWith(candidate),
    );
    if (!suffix) {
      throw new InvalidJidError(
        `Destination "${trimmed}" is not a sendable JID ` +
          `(expected one of ${SENDABLE_SUFFIXES.join(', ')})`,
      );
    }
    if (trimmed.length === suffix.length) {
      throw new InvalidJidError(`Destination "${trimmed}" has no user part`);
    }
    return trimmed;
  }

  const digits = toPhoneDigits(trimmed);
  // Shortest plausible E.164 subscriber number is 7 digits + country code.
  if (digits.length < 8) {
    throw new InvalidJidError(
      `Destination "${input}" is neither a JID nor a plausible E.164 number`,
    );
  }
  return `${digits}${INDIVIDUAL_JID_SUFFIX}`;
}
