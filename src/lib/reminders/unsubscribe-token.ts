/**
 * Unsubscribe token helpers for payment-reminder emails (#1401).
 *
 * Tokens are HMAC-SHA256(secret, address + ':' + nonce) where:
 * - `secret` is UNSUBSCRIBE_TOKEN_SECRET (must be ≥ 32 characters).
 * - `nonce`  is a per-row random 32-byte hex string stored in
 *   `reminder_preferences.unsubscribe_token`. It is rotated on every
 *   re-subscribe so that old links from past emails stop working.
 *
 * The nonce is never transmitted in the email link; only the HMAC digest
 * (the `token` query parameter) is. That means an attacker who can read
 * the sent URL cannot derive the secret or forge tokens for other addresses.
 *
 * Security properties:
 * - Fails closed: `sign` and `verify` throw a configuration error when the
 *   secret is absent or shorter than 32 characters instead of falling back
 *   to a weaker or predictable value.
 * - Constant-time: `verify` uses `crypto.timingSafeEqual` so the comparison
 *   does not leak timing information about the token value.
 * - Cross-address binding: the HMAC input includes the address, so a valid
 *   token for address A cannot be replayed against address B.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

/** Minimum acceptable length for UNSUBSCRIBE_TOKEN_SECRET. */
const MIN_SECRET_LENGTH = 32;

/**
 * Returns the secret from the environment, throwing a descriptive config error
 * if it is absent or too short. This keeps the failure visible and prevents
 * silent use of a default.
 */
function readSecret(): string {
  const secret = process.env.UNSUBSCRIBE_TOKEN_SECRET ?? '';
  if (secret.length < MIN_SECRET_LENGTH) {
    console.error(
      `[reminders] UNSUBSCRIBE_TOKEN_SECRET is missing or shorter than ${MIN_SECRET_LENGTH} characters. ` +
        'Unsubscribe token operations are disabled.'
    );
    throw new Error('UNSUBSCRIBE_TOKEN_SECRET is not configured');
  }
  return secret;
}

/**
 * Generates a fresh per-row nonce. Store this value in
 * `reminder_preferences.unsubscribe_token`; it is the input to `sign`.
 */
export function generateNonce(): string {
  return randomBytes(32).toString('hex');
}

/**
 * Produces the HMAC digest that is embedded in the unsubscribe URL as `?token=`.
 *
 * @param address  The Stellar public key of the subscriber.
 * @param nonce    The per-row nonce from `reminder_preferences.unsubscribe_token`.
 * @throws If UNSUBSCRIBE_TOKEN_SECRET is unset or too short.
 */
export function sign(address: string, nonce: string): string {
  const secret = readSecret();
  return createHmac('sha256', secret).update(`${address}:${nonce}`).digest('hex');
}

/**
 * Verifies a token from an unsubscribe URL in constant time.
 *
 * Returns `true` only when both the address and nonce bind correctly to the
 * supplied token. Returns `false` on any mismatch.
 *
 * @throws If UNSUBSCRIBE_TOKEN_SECRET is unset or too short (config error, not
 *         a bad-token scenario; callers should return 500 in that case).
 */
export function verify(address: string, nonce: string, token: string): boolean {
  const expected = sign(address, nonce);

  // Pad to equal length before comparison so timingSafeEqual never throws.
  // A length mismatch always means invalid; we still do the comparison to
  // keep the timing profile constant.
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.alloc(a.length);
  Buffer.from(token.length <= a.length * 2 ? token : token.slice(0, a.length * 2), 'hex').copy(b);

  return timingSafeEqual(a, b) && expected === token;
}
