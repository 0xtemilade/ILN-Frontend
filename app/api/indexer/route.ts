import { NextResponse } from 'next/server';
import type { IndexerErrorEnvelope } from '@/lib/indexer/types';

/**
 * Legacy `?path=` indexer proxy — removed in #1400.
 *
 * The old handler forwarded a caller-controlled `?path=` query parameter after
 * only a startsWith allow-list check. URL normalisation under the WHATWG URL
 * parser allowed dot-segment traversal (`/invoice/../admin/x` →
 * `/admin/x`) to bypass that check, turning the allow-list cosmetic.
 * Additionally the handler had no rate limit and sourced credentials from an
 * exported module constant that client bundles could reach.
 *
 * All current clients target the hardened catch-all proxy at
 * `app/api/indexer/[...path]/route.ts` instead. This stub returns 410 Gone
 * with `Cache-Control: no-store` so any stale bookmark or cached client learns
 * immediately that the endpoint is gone, without contacting the upstream indexer.
 */
export const dynamic = 'force-dynamic';

const body: IndexerErrorEnvelope = {
  ok: false,
  error: {
    code: 'not_found',
    message:
      'This indexer proxy endpoint has been removed. Use /api/indexer/<resource> instead.',
  },
};

export async function GET() {
  return NextResponse.json(body, {
    status: 410,
    headers: { 'Cache-Control': 'no-store' },
  });
}
