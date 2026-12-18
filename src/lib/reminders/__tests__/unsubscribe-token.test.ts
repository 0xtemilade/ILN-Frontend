/**
 * Unit tests for the HMAC unsubscribe-token module (#1401).
 *
 * Covers:
 *   - Round-trip: sign then verify succeeds.
 *   - Cross-address binding: a token for address A is rejected for address B.
 *   - Cross-nonce binding: a token signed with one nonce is rejected for another.
 *   - Tampered token: any single-character modification fails verification.
 *   - Missing secret: sign/verify throw instead of falling back to a default.
 *   - Short secret: sign/verify throw when secret is below the 32-char minimum.
 *   - generateNonce: returns a 64-character hex string and is unique across calls.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateNonce, sign, verify } from '../unsubscribe-token';

const VALID_SECRET = 'a-sufficiently-long-secret-key-for-tests';
const ADDRESS_A = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const ADDRESS_B = 'GBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

beforeEach(() => {
  vi.stubEnv('UNSUBSCRIBE_TOKEN_SECRET', VALID_SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('generateNonce', () => {
  it('returns a 64-character lowercase hex string', () => {
    const nonce = generateNonce();
    expect(nonce).toMatch(/^[0-9a-f]{64}$/);
  });

  it('returns a different value on each call', () => {
    expect(generateNonce()).not.toBe(generateNonce());
  });
});

describe('sign + verify round-trip', () => {
  it('verifies a freshly signed token', () => {
    const nonce = generateNonce();
    const token = sign(ADDRESS_A, nonce);
    expect(verify(ADDRESS_A, nonce, token)).toBe(true);
  });

  it('produces a 64-character hex token', () => {
    const token = sign(ADDRESS_A, generateNonce());
    expect(token).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('cross-address binding', () => {
  it('rejects a token generated for address A when verified against address B', () => {
    const nonce = generateNonce();
    const tokenForA = sign(ADDRESS_A, nonce);
    expect(verify(ADDRESS_B, nonce, tokenForA)).toBe(false);
  });
});

describe('cross-nonce binding', () => {
  it('rejects a token generated with one nonce when verified with a different nonce', () => {
    const nonceA = generateNonce();
    const nonceB = generateNonce();
    const token = sign(ADDRESS_A, nonceA);
    expect(verify(ADDRESS_A, nonceB, token)).toBe(false);
  });
});

describe('tampered token', () => {
  it('rejects a token with the first character changed', () => {
    const nonce = generateNonce();
    const token = sign(ADDRESS_A, nonce);
    const tampered = (token[0] === 'a' ? 'b' : 'a') + token.slice(1);
    expect(verify(ADDRESS_A, nonce, tampered)).toBe(false);
  });

  it('rejects a token with the last character changed', () => {
    const nonce = generateNonce();
    const token = sign(ADDRESS_A, nonce);
    const tampered = token.slice(0, -1) + (token.at(-1) === 'a' ? 'b' : 'a');
    expect(verify(ADDRESS_A, nonce, tampered)).toBe(false);
  });

  it('rejects an empty string', () => {
    const nonce = generateNonce();
    expect(verify(ADDRESS_A, nonce, '')).toBe(false);
  });

  it('rejects a truncated token', () => {
    const nonce = generateNonce();
    const token = sign(ADDRESS_A, nonce);
    expect(verify(ADDRESS_A, nonce, token.slice(0, 32))).toBe(false);
  });
});

describe('missing or short secret — fails closed', () => {
  it('sign throws when UNSUBSCRIBE_TOKEN_SECRET is not set', () => {
    vi.stubEnv('UNSUBSCRIBE_TOKEN_SECRET', '');
    expect(() => sign(ADDRESS_A, generateNonce())).toThrow();
  });

  it('verify throws when UNSUBSCRIBE_TOKEN_SECRET is not set', () => {
    const nonce = generateNonce();
    const token = sign(ADDRESS_A, nonce); // signed while secret is still valid
    vi.stubEnv('UNSUBSCRIBE_TOKEN_SECRET', '');
    expect(() => verify(ADDRESS_A, nonce, token)).toThrow();
  });

  it('sign throws when secret is shorter than 32 characters', () => {
    vi.stubEnv('UNSUBSCRIBE_TOKEN_SECRET', 'too-short');
    expect(() => sign(ADDRESS_A, generateNonce())).toThrow();
  });

  it('verify throws when secret is shorter than 32 characters', () => {
    const nonce = generateNonce();
    const token = sign(ADDRESS_A, nonce);
    vi.stubEnv('UNSUBSCRIBE_TOKEN_SECRET', 'too-short');
    expect(() => verify(ADDRESS_A, nonce, token)).toThrow();
  });

  it('the error message does not include the secret value', () => {
    vi.stubEnv('UNSUBSCRIBE_TOKEN_SECRET', '');
    let message = '';
    try {
      sign(ADDRESS_A, generateNonce());
    } catch (err) {
      message = (err as Error).message;
    }
    // The secret is empty here, but confirm no secret value ever leaks even
    // when it is set to a non-empty too-short value.
    vi.stubEnv('UNSUBSCRIBE_TOKEN_SECRET', 'short');
    try {
      sign(ADDRESS_A, generateNonce());
    } catch (err) {
      message += (err as Error).message;
    }
    expect(message).not.toContain('short');
  });
});

describe('no default-secret fallback', () => {
  it('a token signed while secret was set is NOT verified after secret is removed', () => {
    const nonce = generateNonce();
    const token = sign(ADDRESS_A, nonce);
    vi.stubEnv('UNSUBSCRIBE_TOKEN_SECRET', '');
    // verify must throw (config error), not silently succeed with a fallback.
    expect(() => verify(ADDRESS_A, nonce, token)).toThrow();
  });
});
