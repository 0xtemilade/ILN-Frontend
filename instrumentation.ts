/**
 * Next.js instrumentation hook (server).
 *
 * Initializes Sentry for the current server runtime and registers server-side error
 * enrichment for #794. On the server there is no browser/wallet context, but we still tag
 * Node/OS so the dashboard has a consistent schema for SSR failures.
 */
import * as Sentry from '@sentry/nextjs';

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./sentry.server.config');

    // Dynamically import to avoid pulling client-only deps on the server.
    const { reportError } = await import('./src/lib/errorTracking');
    // Next.js reports request errors through `onRequestError`. This covers rejections that
    // happen outside a request, enriched before logging.
    process.on('unhandledRejection', (reason: unknown) => {
      const err = reason instanceof Error ? reason : new Error(String(reason));
      reportError(err, { source: 'server:unhandledRejection' });
    });
  }

  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('./sentry.edge.config');
  }
}

/** Captures errors thrown by route handlers, server components, server actions and the proxy. */
export const onRequestError = Sentry.captureRequestError;
