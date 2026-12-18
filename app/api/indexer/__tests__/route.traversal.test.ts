/**
 * Regression tests for the path-traversal vulnerability described in #1400.
 *
 * The legacy `GET /api/indexer?path=` handler used a startsWith allow-list
 * that the WHATWG URL parser's dot-segment normalisation could bypass:
 *   https://indexer/invoice/../admin/x  →  https://indexer/admin/x
 *
 * These tests verify that neither route under /api/indexer/* reaches the
 * upstream indexer for traversal-style inputs, using MSW with
 * `onUnhandledRequest: 'error'` so any stray upstream call fails the suite.
 *
 * Covers:
 *   • Legacy stub route (GET /api/indexer):        must return 410, no upstream call.
 *   • Hardened catch-all  (GET /api/indexer/[…]):  must return 404 for unknown resources
 *                                                   derived from traversal segments, no
 *                                                   upstream call.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';
import { GET as legacyGET } from '../route';
import { GET as proxyGET } from '../[...path]/route';

// ─── MSW server configured to error on any unhandled request ─────────────────
// This is the key guard: if either handler leaks a request to the upstream,
// the test fails immediately with an unhandled-request error.

const upstreamBase = 'https://indexer.internal.example';

const traversalServer = setupServer(
  // Catch-all that should never be reached; fail loudly if it is.
  http.get(`${upstreamBase}/*`, () => {
    throw new Error('UPSTREAM CONTACTED — traversal bypass detected');
  })
);

beforeEach(() => {
  traversalServer.listen({ onUnhandledRequest: 'error' });
  vi.stubEnv('INDEXER_URL', upstreamBase);
  vi.stubEnv('INDEXER_API_KEY', 'sk_traversal_test_key');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  traversalServer.close();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// ─── Legacy stub (/api/indexer?path=…) ───────────────────────────────────────

describe('legacy stub: GET /api/indexer', () => {
  it('returns 410 Gone for a plain traversal path and never contacts the upstream', async () => {
    const res = await legacyGET(
      new NextRequest('http://localhost/api/indexer?path=/invoice/../admin/secret')
    );
    expect(res.status).toBe(410);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.json();
    expect(body).toMatchObject({ ok: false, error: { code: 'not_found' } });
  });

  it('returns 410 Gone for a percent-encoded dot-segment and never contacts the upstream', async () => {
    const res = await legacyGET(
      new NextRequest('http://localhost/api/indexer?path=/invoice/%2e%2e/admin/secret')
    );
    expect(res.status).toBe(410);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('returns 410 Gone even for a formerly-allowed path and never contacts the upstream', async () => {
    const res = await legacyGET(
      new NextRequest('http://localhost/api/indexer?path=/invoice/7/events')
    );
    expect(res.status).toBe(410);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('returns 410 Gone with no query string at all', async () => {
    const res = await legacyGET(new NextRequest('http://localhost/api/indexer'));
    expect(res.status).toBe(410);
  });
});

// ─── Hardened catch-all (/api/indexer/[...path]) ─────────────────────────────

function callProxy(rawPath: string) {
  const url = new URL(`http://localhost/api/indexer/${rawPath}`);
  // Segments after /api/indexer/ — mirrors what Next.js hands the handler.
  const segments = url.pathname.replace('/api/indexer/', '').split('/').filter(Boolean);
  return proxyGET(new NextRequest(url), { params: Promise.resolve({ path: segments }) });
}

describe('hardened proxy: traversal via dot-segments is rejected before upstream contact', () => {
  it('rejects /invoice/../admin/x (decoded dot-segments, normalised by URL)', async () => {
    // The URL constructor normalises /invoice/../admin/x → /admin/x, so the
    // path segments handed to Next.js are ['admin', 'x'] — not an allow-listed
    // resource, so loadIndexerResource must return 404 without calling upstream.
    const res = await callProxy('invoice/../admin/x');
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body).toMatchObject({ ok: false, error: { code: 'unknown_resource' } });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('rejects /invoice/%2e%2e/admin/x (percent-encoded dot-segments)', async () => {
    // %2e%2e is decoded to .. by the URL parser; after normalisation the path
    // becomes /admin/x — again not allow-listed.
    const res = await callProxy('invoice/%2e%2e/admin/x');
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body).toMatchObject({ ok: false, error: { code: 'unknown_resource' } });
  });

  it('rejects an entirely fabricated resource path that looks like an internal endpoint', async () => {
    const res = await callProxy('admin/keys');
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe('unknown_resource');
  });

  it('rejects a traversal that tries to exit the indexer path space with double-slash', async () => {
    const res = await callProxy('invoice//../../etc/passwd');
    expect(res.status).toBe(404);
  });
});
