// Loaded by `register()` in instrumentation.ts for the Node.js runtime.
import { initSentry, sharedSentryOptions } from './src/lib/sentry-config';

// Any error on the transaction-signing API routes is treated as P1 —
// alert rules in Sentry are configured to page immediately for these paths.
// See docs/sentry-integration.md for the full alert configuration.
initSentry(sharedSentryOptions);
