import { NextResponse, type NextRequest } from 'next/server';
import { buildPageCsp, generateNonce } from '@/lib/security/csp';

/**
 * Sets a fresh CSP nonce on every page request (#1399). The nonce goes in the
 * request's Content-Security-Policy header, so Next.js applies it to its own
 * inline scripts, and in the x-nonce header, which the root layout reads for
 * the theme bootstrap script.
 */
export function proxy(request: NextRequest) {
  const nonce = generateNonce();
  const csp = buildPageCsp(nonce, process.env.NODE_ENV === 'development');

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: '/((?!api|_next/static|_next/image|favicon.ico|icons|manifest|sw.js|workbox-.*).*)',
      missing: [{ type: 'header', key: 'next-router-prefetch' }],
    },
  ],
};
