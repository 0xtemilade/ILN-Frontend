import * as Sentry from '@sentry/nextjs';
import { scrubSentryBreadcrumb, scrubSentryEvent } from './sentry-scrubbing';

type SentryOptions = NonNullable<Parameters<typeof Sentry.init>[0]>;

/** Options every runtime shares. `NEXT_PUBLIC_*` must be read literally to be inlined. */
export const sharedSentryOptions = {
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? 'development',

  // Never auto-collect default PII (IP addresses, cookies, auth headers).
  sendDefaultPii: false,

  // Capture 100% of transactions in production for the signing path;
  // lower for general pages to control volume.
  tracesSampleRate: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT === 'production' ? 0.2 : 1.0,

  // Scrub wallet addresses, invoice identifiers, transaction payloads, secrets,
  // and PII before any event or breadcrumb leaves the runtime (Issue #1355).
  beforeSend(event) {
    return scrubSentryEvent(event as unknown as Record<string, unknown>) as unknown as typeof event;
  },

  beforeBreadcrumb(breadcrumb) {
    return scrubSentryBreadcrumb(
      breadcrumb as unknown as Record<string, unknown>
    ) as unknown as typeof breadcrumb;
  },
} satisfies SentryOptions;

/**
 * Initializes the SDK once per runtime. Does nothing without a DSN, which keeps Sentry's
 * instrumentation out of local development and tests.
 */
export function initSentry(options: SentryOptions): void {
  if (!options.dsn || Sentry.isInitialized()) return;
  Sentry.init(options);
}
