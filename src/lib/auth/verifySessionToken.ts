import { createHmac, timingSafeEqual } from 'node:crypto';
import { NETWORK_PASSPHRASE } from '@/constants';
import { getSEP10Configuration } from '@/lib/auth/sep10';

/**
 * Verifies the SEP-10 session JWT that app/api/auth/verify issues (#1396).
 *
 * Checks the HS256 signature with JWT_SECRET_KEY, then iss, aud, network and
 * exp. Only HS256 is accepted, so "alg: none" and other algorithms fail. Uses
 * node:crypto, so it adds no dependency. Fails closed when SEP-10 config is
 * missing.
 */

export type SessionAuthCode =
  | 'missing_token'
  | 'invalid_token'
  | 'expired_token'
  | 'wrong_issuer'
  | 'wrong_audience'
  | 'wrong_network';

export type SessionAuthResult =
  | { ok: true; account: string }
  | { ok: false; code: SessionAuthCode };

function decodeSegment(segment: string): Buffer {
  return Buffer.from(segment.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

export function verifySessionToken(
  authorization: string | null,
  nowMs: number = Date.now(),
): SessionAuthResult {
  if (!authorization) return { ok: false, code: 'missing_token' };
  const match = authorization.match(/^Bearer\s+(\S+)$/i);
  if (!match) return { ok: false, code: 'invalid_token' };

  const [headerPart, payloadPart, signaturePart, ...rest] = match[1].split('.');
  if (!headerPart || !payloadPart || !signaturePart || rest.length > 0) {
    return { ok: false, code: 'invalid_token' };
  }

  let header: { alg?: unknown };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(decodeSegment(headerPart).toString('utf8'));
    payload = JSON.parse(decodeSegment(payloadPart).toString('utf8'));
  } catch {
    return { ok: false, code: 'invalid_token' };
  }
  if (header.alg !== 'HS256') return { ok: false, code: 'invalid_token' };

  let config: ReturnType<typeof getSEP10Configuration>;
  try {
    config = getSEP10Configuration();
  } catch {
    return { ok: false, code: 'invalid_token' };
  }

  const expected = createHmac('sha256', config.jwtSecret)
    .update(`${headerPart}.${payloadPart}`)
    .digest();
  const supplied = decodeSegment(signaturePart);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return { ok: false, code: 'invalid_token' };
  }

  if (payload.iss !== config.homeDomain) return { ok: false, code: 'wrong_issuer' };
  if (payload.aud !== config.webAuthDomain) return { ok: false, code: 'wrong_audience' };
  if (payload.network !== NETWORK_PASSPHRASE) return { ok: false, code: 'wrong_network' };
  if (typeof payload.exp !== 'number' || payload.exp * 1000 <= nowMs) {
    return { ok: false, code: 'expired_token' };
  }
  if (typeof payload.account !== 'string') return { ok: false, code: 'invalid_token' };

  return { ok: true, account: payload.account };
}
