'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Wifi, WifiOff, RefreshCw } from 'lucide-react';

export default function OfflinePage() {
  const [isOnline, setIsOnline] = useState(false);

  useEffect(() => {
    setIsOnline(navigator.onLine);

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const handleRetry = () => {
    if (isOnline) {
      window.history.back();
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-surface px-4">
      <div className="w-full max-w-md text-center">
        <div className="mb-8">
          {isOnline ? (
            <Wifi className="mx-auto h-16 w-16 text-primary" aria-hidden="true" />
          ) : (
            <WifiOff className="mx-auto h-16 w-16 text-on-surface-variant" aria-hidden="true" />
          )}
        </div>

        <h1 className="mb-4 font-headline text-2xl font-bold text-on-surface">
          {isOnline ? 'Connection Restored' : "You're Offline"}
        </h1>

        <p className="mb-8 text-on-surface-variant">
          {isOnline
            ? 'Your internet connection has been restored. Reload live balances and invoice states before you act on anything cached.'
            : 'Some features may not be available while you are offline. Cached balances, invoice statuses, and transaction results on this device may be stale and are not live or confirmed.'}
        </p>

        <div className="space-y-4">
          {isOnline ? (
            <button
              onClick={handleRetry}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-6 py-3 font-semibold text-on-primary transition-colors hover:bg-primary/90"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Continue
            </button>
          ) : (
            <>
              <div
                role="note"
                aria-labelledby="offline-financial-data-warning-heading"
                data-testid="offline-financial-data-warning"
                className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-left"
              >
                <h2
                  id="offline-financial-data-warning-heading"
                  className="text-sm font-semibold text-amber-800 dark:text-amber-300"
                >
                  Cached financial data is not live or confirmed
                </h2>
                <p className="mt-1 text-sm text-amber-700 dark:text-amber-400">
                  Balances, invoice statuses, watchlist items, and transaction outcomes saved on
                  this device may be out of date. Do not use them to fund, settle, or confirm a
                  payment. Reconnect and reload before you act.
                </p>
              </div>

              <div className="rounded-xl border border-outline-variant/20 bg-surface-container-low p-4">
                <h2 className="mb-1 font-semibold text-on-surface">Available Offline:</h2>
                <p className="mb-2 text-xs text-on-surface-variant">
                  Last saved snapshots only. These are not live or confirmed.
                </p>
                <ul className="space-y-1 text-sm text-on-surface-variant">
                  <li>• View cached invoices (status may be stale)</li>
                  <li>• Check your last known LP portfolio (balances may be out of date)</li>
                  <li>• Browse watchlist (availability is not live)</li>
                  <li>• View earnings history (historical snapshot, not settlement proof)</li>
                </ul>
              </div>
            </>
          )}

          <Link
            href="/"
            className="block w-full rounded-xl border border-outline-variant/30 bg-surface-container px-6 py-3 font-semibold text-on-surface transition-colors hover:bg-surface-container-high"
          >
            Go to Dashboard
          </Link>
        </div>

        <div className="mt-8 text-xs text-on-surface-variant">
          <p role="status" aria-live="polite">
            Status:{' '}
            <span className={isOnline ? 'text-primary' : 'text-error'}>
              {isOnline ? 'Online' : 'Offline'}
            </span>
          </p>
        </div>
      </div>
    </main>
  );
}
