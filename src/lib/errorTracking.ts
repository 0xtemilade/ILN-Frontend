'use client';

/**
 * Error-tracking integration extension (#794).
 *
 * Extends the base error-tracking from Issue 54 to capture browser, OS, and
 * detected wallet version/type as structured context on every error.
 *
 * Design:
 * - Errors go to the Sentry SDK, which the `instrumentation*.ts` entry points initialize.
 *   Without a DSN the SDK has no client and drops them.
 * - Every error is also emitted as an `iln:error` CustomEvent and console-logged, so tests
 *   and dashboards without Sentry still capture context.
 * - `getCompatibilityContext()` from `compatibility.ts` supplies the dimensions
 *   that power the breakdown dashboard (browser / OS / wallet-version).
 */

import * as Sentry from '@sentry/nextjs';
import {
  getCompatibilityContext,
  getCompatibilityTags,
  type CompatibilityContext,
} from './compatibility';
import { trackEvent } from './analytics';

export const ERROR_EVENT = 'iln:error';

export interface ErrorReport {
  error: Error;
  context: CompatibilityContext;
  tags: Record<string, string>;
  extra?: Record<string, unknown>;
  timestamp: string;
}

export function buildErrorReport(
  error: Error,
  extra?: Record<string, unknown>
): ErrorReport {
  const context = getCompatibilityContext();
  const tags = getCompatibilityTags(context);
  return {
    error,
    context,
    tags,
    extra,
    timestamp: new Date().toISOString(),
  };
}

export function reportError(
  error: Error,
  extra?: Record<string, unknown>
): ErrorReport {
  const report = buildErrorReport(error, extra);

  // 1. Forward to Sentry.
  try {
    Sentry.captureException(error, {
      tags: report.tags,
      contexts: {
        browser: { ...report.context.browser },
        os: { ...report.context.os, version: report.context.os.version ?? undefined },
        wallet: { ...report.context.wallet },
        compatibility: { ...report.context },
      },
      extra: { ...extra, viewport: report.context.viewport, language: report.context.language },
    });
  } catch {
    // never throw from error reporting
  }

  // 2. Emit DOM event so any sink (tests, custom dashboard, analytics) can observe.
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(
        new CustomEvent<ErrorReport>(ERROR_EVENT, { detail: report })
      );
    } catch {
      // ignore
    }
    // Also mirror into analytics bridge for lightweight dashboarding without Sentry.
    try {
      trackEvent('error_captured', {
        message: error.message,
        stack: error.stack?.slice(0, 500),
        ...report.tags,
        ...extra,
      });
    } catch {
      // ignore
    }
  }

  // 3. Always log for local debugging.
  console.error(error, { tags: report.tags, extra });

  return report;
}

export function reportMessage(
  message: string,
  extra?: Record<string, unknown>
): ErrorReport {
  return reportError(new Error(message), extra);
}

/**
 * Install global handlers that ensure every uncaught error / unhandled
 * rejection is enriched with compatibility context before it reaches the
 * tracking backend.
 *
 * Call once at app startup (e.g. in `app/Providers.tsx` or `instrumentation-client.ts`).
 * Safe to call multiple times — handlers are idempotent.
 */
let installed = false;

export function installGlobalErrorTracking(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  window.addEventListener('error', (event) => {
    const err = event.error instanceof Error ? event.error : new Error(event.message || 'Unknown error');
    reportError(err, { source: 'window.onerror', filename: event.filename, lineno: event.lineno });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const err = reason instanceof Error ? reason : new Error(String(reason ?? 'Unhandled rejection'));
    reportError(err, { source: 'unhandledrejection' });
  });
}

/**
 * Attach compatibility context to the Sentry scope. Returns the context for convenience.
 */
export function attachCompatibilityContextToSentry(): CompatibilityContext {
  const ctx = getCompatibilityContext();
  const tags = getCompatibilityTags(ctx);
  try {
    Sentry.setTags(tags);
    Sentry.setContext('compatibility', { ...ctx });
    Sentry.setContext('browser', { ...ctx.browser });
    Sentry.setContext('os', { ...ctx.os });
    Sentry.setContext('wallet', { ...ctx.wallet });
  } catch {
    // ignore
  }
  return ctx;
}
