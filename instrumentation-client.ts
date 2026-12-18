// Next.js client instrumentation — runs before hydration.
import * as Sentry from '@sentry/nextjs';
import {
  installGlobalErrorTracking,
  attachCompatibilityContextToSentry,
} from './src/lib/errorTracking';
import { initSentry, sharedSentryOptions } from './src/lib/sentry-config';

try {
  initSentry({
    ...sharedSentryOptions,

    integrations: [
      Sentry.browserTracingIntegration(),
      // Capture errors thrown inside timers and event listeners.
      Sentry.browserApiErrorsIntegration(),
    ],

    // Tag every event with the Vercel deployment URL for correlation with rollback logs.
    initialScope: {
      tags: {
        deployment_url: process.env.NEXT_PUBLIC_VERCEL_URL ?? 'local',
      },
    },

    // Suppress noisy third-party errors that don't affect ILN functionality.
    ignoreErrors: ['ResizeObserver loop limit exceeded', 'Non-Error promise rejection captured'],
  });
  installGlobalErrorTracking();
  attachCompatibilityContextToSentry();
} catch {
  // instrumentation must never break startup
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
