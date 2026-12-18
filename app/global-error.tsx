'use client';

import { useEffect } from 'react';
import { reportError } from '@/lib/errorTracking';
import './globals.css';

/**
 * Replaces the root layout when it, or anything without a closer boundary, fails to render.
 * Providers (i18n, theme, wallet) are not available here.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    reportError(error, { source: 'app/global-error', digest: error.digest });
  }, [error]);

  return (
    <html lang="en">
      <head>
        <title>Something went wrong | ILN</title>
      </head>
      <body>
        <main className="min-h-screen flex flex-col items-center justify-center gap-4 px-4 text-center">
          <h1 className="text-2xl font-headline">Something went wrong</h1>
          <p className="text-on-surface-variant">
            The page could not be displayed. Check your wallet&apos;s recent activity before
            repeating a transaction.
          </p>
          <button
            type="button"
            onClick={reset}
            className="rounded-xl bg-primary px-4 py-3 text-sm font-bold text-white"
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
