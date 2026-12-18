/**
 * Integration tests for GET and POST /api/reminders/unsubscribe (#1401).
 *
 * Key behavioural contracts under test:
 *   GET   — returns 200 confirmation form; never mutates state.
 *   POST  — verifies HMAC token before mutating; invalid token → 400; DB error → 500.
 *   Cross-address binding: a token for address A is rejected for address B.
 *   Missing secret: returns 500 (config error), not a silently-wrong result.
 *   No 'default-secret' fallback anywhere.
 *   Rate limiting applies to both methods.
 *   Content-Type is always text/html.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from '../app/api/reminders/unsubscribe/route';
import { NextRequest } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase';
import { generateNonce, sign } from '@/lib/reminders/unsubscribe-token';

vi.mock('@/lib/supabase', () => {
  const mock = {
    from: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn(),
  };
  return { getSupabaseAdmin: vi.fn(() => mock) };
});

const VALID_SECRET = 'a-sufficiently-long-secret-key-for-tests';
const ADDRESS_A = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const ADDRESS_B = 'GBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

let mockSupabase: ReturnType<typeof getSupabaseAdmin>;
let ipCounter = 0;

function makeGetRequest(params: Record<string, string>, ip?: string) {
  const url = new URL('http://localhost/api/reminders/unsubscribe');
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new NextRequest(url, {
    headers: { 'x-forwarded-for': ip ?? `10.0.0.${++ipCounter}` },
  });
}

function makePostRequest(body: Record<string, string>, ip?: string) {
  const form = new URLSearchParams(body).toString();
  return new NextRequest('http://localhost/api/reminders/unsubscribe', {
    method: 'POST',
    body: form,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'x-forwarded-for': ip ?? `10.0.0.${++ipCounter}`,
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('UNSUBSCRIBE_TOKEN_SECRET', VALID_SECRET);
  mockSupabase = getSupabaseAdmin() as ReturnType<typeof getSupabaseAdmin>;
  (mockSupabase.from as ReturnType<typeof vi.fn>).mockReturnValue(mockSupabase);
  (mockSupabase.select as ReturnType<typeof vi.fn>).mockReturnValue(mockSupabase);
  (mockSupabase.eq as ReturnType<typeof vi.fn>).mockReturnValue(mockSupabase);
  (mockSupabase.update as ReturnType<typeof vi.fn>).mockReturnValue(mockSupabase);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// ─── GET ─────────────────────────────────────────────────────────────────────

describe('GET /api/reminders/unsubscribe', () => {
  it('returns 200 with a confirmation form containing a hidden address and token', async () => {
    const nonce = generateNonce();
    const token = sign(ADDRESS_A, nonce);
    const res = await GET(makeGetRequest({ address: ADDRESS_A, token }));
    const html = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    // The form must POST back with the original params intact.
    expect(html).toContain('method="POST"');
    expect(html).toContain(ADDRESS_A);
    expect(html).toContain(token);
  });

  it('returns 400 when the address parameter is missing', async () => {
    const res = await GET(makeGetRequest({ token: 'abc' }));
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('Invalid unsubscribe link');
  });

  it('returns 400 when the token parameter is missing', async () => {
    const res = await GET(makeGetRequest({ address: ADDRESS_A }));
    expect(res.status).toBe(400);
  });

  it('returns 400 for a malformed Stellar address', async () => {
    const res = await GET(makeGetRequest({ address: 'not-a-stellar-key', token: 'abc' }));
    expect(res.status).toBe(400);
  });

  it('does NOT call the database (no state mutation on GET)', async () => {
    const nonce = generateNonce();
    const token = sign(ADDRESS_A, nonce);
    await GET(makeGetRequest({ address: ADDRESS_A, token }));
    expect(mockSupabase.from).not.toHaveBeenCalled();
  });
});

// ─── POST ────────────────────────────────────────────────────────────────────

describe('POST /api/reminders/unsubscribe', () => {
  it('disables the preference and returns 200 success page for a valid token', async () => {
    const nonce = generateNonce();
    const token = sign(ADDRESS_A, nonce);

    (mockSupabase.maybeSingle as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { unsubscribe_token: nonce },
      error: null,
    });
    (mockSupabase.update as ReturnType<typeof vi.fn>).mockResolvedValue({ error: null });

    const res = await POST(makePostRequest({ address: ADDRESS_A, token }));
    const html = await res.text();

    expect(res.status).toBe(200);
    expect(html).toContain('unsubscribed');
    expect(mockSupabase.update).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false })
    );
  });

  it('returns 400 (not 200) for an invalid token', async () => {
    const nonce = generateNonce();
    (mockSupabase.maybeSingle as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { unsubscribe_token: nonce },
      error: null,
    });

    const res = await POST(makePostRequest({ address: ADDRESS_A, token: 'invalid_hex_token' }));
    const html = await res.text();

    expect(res.status).toBe(400);
    expect(html).toContain('Invalid unsubscribe link');
    expect(mockSupabase.update).not.toHaveBeenCalled();
  });

  it('rejects a token for address A when submitted with address B (cross-address binding)', async () => {
    const nonce = generateNonce();
    // Token was signed for ADDRESS_A.
    const tokenForA = sign(ADDRESS_A, nonce);

    // But the DB nonce is associated with ADDRESS_B.
    (mockSupabase.maybeSingle as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { unsubscribe_token: nonce },
      error: null,
    });

    const res = await POST(makePostRequest({ address: ADDRESS_B, token: tokenForA }));

    expect(res.status).toBe(400);
    expect(mockSupabase.update).not.toHaveBeenCalled();
  });

  it('returns 400 when the address parameter is missing', async () => {
    const res = await POST(makePostRequest({ token: 'sometoken' }));
    expect(res.status).toBe(400);
  });

  it('returns 400 for a malformed Stellar address', async () => {
    const res = await POST(makePostRequest({ address: 'bad-addr', token: 'sometoken' }));
    expect(res.status).toBe(400);
  });

  it('returns 400 when no nonce is stored for the address (link predates nonce assignment)', async () => {
    (mockSupabase.maybeSingle as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { unsubscribe_token: null },
      error: null,
    });

    const res = await POST(makePostRequest({ address: ADDRESS_A, token: 'anytoken' }));
    expect(res.status).toBe(400);
    expect(mockSupabase.update).not.toHaveBeenCalled();
  });

  it('returns 400 when the preference row does not exist', async () => {
    (mockSupabase.maybeSingle as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: null,
      error: null,
    });

    const res = await POST(makePostRequest({ address: ADDRESS_A, token: 'anytoken' }));
    expect(res.status).toBe(400);
  });

  it('returns 500 on a database fetch error', async () => {
    (mockSupabase.maybeSingle as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: null,
      error: new Error('connection refused'),
    });

    const res = await POST(makePostRequest({ address: ADDRESS_A, token: 'anytoken' }));
    expect(res.status).toBe(500);
    expect(await res.text()).toContain('Something went wrong');
  });

  it('returns 500 on a database update error', async () => {
    const nonce = generateNonce();
    const token = sign(ADDRESS_A, nonce);

    (mockSupabase.maybeSingle as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { unsubscribe_token: nonce },
      error: null,
    });
    (mockSupabase.update as ReturnType<typeof vi.fn>).mockResolvedValue({
      error: new Error('update failed'),
    });

    const res = await POST(makePostRequest({ address: ADDRESS_A, token }));
    expect(res.status).toBe(500);
  });

  it('returns 500 when UNSUBSCRIBE_TOKEN_SECRET is missing (config error, fails closed)', async () => {
    vi.stubEnv('UNSUBSCRIBE_TOKEN_SECRET', '');
    const nonce = generateNonce(); // generateNonce() doesn't need the secret

    (mockSupabase.maybeSingle as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { unsubscribe_token: nonce },
      error: null,
    });

    const res = await POST(makePostRequest({ address: ADDRESS_A, token: 'whatever' }));
    // Must fail closed, not succeed with a default secret.
    expect(res.status).toBe(500);
    expect(mockSupabase.update).not.toHaveBeenCalled();
  });

  it('sets Content-Type text/html on every response', async () => {
    (mockSupabase.maybeSingle as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: null,
      error: null,
    });
    const res = await POST(makePostRequest({ address: ADDRESS_A, token: 'x' }));
    expect(res.headers.get('content-type')).toContain('text/html');
  });
});

// ─── Rate limiting (applies to both methods) ─────────────────────────────────

describe('rate limiting', () => {
  it('returns 429 after 10 GET requests from the same IP', async () => {
    const ip = '203.0.113.11';
    const nonce = generateNonce();
    const token = sign(ADDRESS_A, nonce);

    for (let i = 0; i < 10; i += 1) {
      const res = await GET(makeGetRequest({ address: ADDRESS_A, token }, ip));
      expect(res.status).toBe(200);
    }
    const limited = await GET(makeGetRequest({ address: ADDRESS_A, token }, ip));
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toMatch(/^\d+$/);
  });

  it('returns 429 after 10 POST requests from the same IP', async () => {
    const ip = '203.0.113.12';
    const nonce = generateNonce();
    (mockSupabase.maybeSingle as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: null,
      error: null,
    });

    for (let i = 0; i < 10; i += 1) {
      await POST(makePostRequest({ address: ADDRESS_A, token: 'bad' }, ip));
    }
    const limited = await POST(makePostRequest({ address: ADDRESS_A, token: 'bad' }, ip));
    expect(limited.status).toBe(429);
  });
});

// ─── Regression: no 'default-secret' in token logic ─────────────────────────

describe('no default-secret regression', () => {
  it('a token signed with a valid secret cannot be verified once the secret is removed', async () => {
    const nonce = generateNonce();
    const token = sign(ADDRESS_A, nonce); // signed with VALID_SECRET

    vi.stubEnv('UNSUBSCRIBE_TOKEN_SECRET', '');

    (mockSupabase.maybeSingle as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { unsubscribe_token: nonce },
      error: null,
    });

    const res = await POST(makePostRequest({ address: ADDRESS_A, token }));
    // Must be 500 (config error), not 200 (accepted via fallback).
    expect(res.status).toBe(500);
    expect(mockSupabase.update).not.toHaveBeenCalled();
  });
});
