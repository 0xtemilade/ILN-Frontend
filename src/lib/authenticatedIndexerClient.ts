/**
 * Authenticated indexer request client.
 *
 * Wraps the base indexer fetch boundary with SEP-10 session credentials,
 * forwarding the Bearer token on every authoritative API call and handling
 * 401 responses by clearing the expired session and surfacing a typed error.
 *
 * #1077: Add authenticated indexer request client
 */

import {
  fetchIndexer,
  IndexerClientError,
  type IndexerFetchOptions,
  type IndexerRequestOptions,
  type RawInvoiceEvent,
  validateInvoiceEvents,
} from '@/lib/indexer-client';
import { sep10Session, type ReauthCallback, type Sep10Session } from '@/lib/sep10Session';

export type SessionProvider = () => Sep10Session | null;

export interface AuthenticatedIndexerOptions extends IndexerRequestOptions {
  /** Override which session to use. Defaults to the global sep10Session singleton. */
  sessionProvider?: SessionProvider;
  /** Refresh an absent, expired, or rejected session before a private request. */
  refreshSession?: ReauthCallback;
  /**
   * Called when the server responds with 401. Use this to trigger
   * reauthentication in the UI rather than swallowing the error.
   */
  onUnauthorized?: () => void;
}

const refreshesInFlight = new WeakMap<ReauthCallback, Promise<Sep10Session | null>>();

function isUsableSession(session: Sep10Session | null): session is Sep10Session {
  return (
    !!session &&
    typeof session.token === 'string' &&
    session.token.length > 0 &&
    Number.isFinite(session.expiresAt) &&
    Math.floor(Date.now() / 1000) < session.expiresAt
  );
}

function refreshOnce(
  callback: ReauthCallback,
  persistGlobally: boolean
): Promise<Sep10Session | null> {
  const existing = refreshesInFlight.get(callback);
  if (existing) return existing;

  const refresh = persistGlobally
    ? sep10Session.refresh(callback)
    : Promise.resolve()
        .then(callback)
        .catch(() => null);
  refreshesInFlight.set(callback, refresh);
  void refresh.finally(() => {
    if (refreshesInFlight.get(callback) === refresh) refreshesInFlight.delete(callback);
  });
  return refresh;
}

function unauthorizedError(): IndexerClientError {
  return new IndexerClientError({
    type: 'unauthorized',
    message: 'An authenticated session is required for this request. Please sign in.',
    status: 401,
    boundaryStatus: 'unauthorized',
    isRetryable: false,
  });
}

function headersWithSession(
  headers: Record<string, string> | undefined,
  session: Sep10Session | null
): Record<string, string> {
  const safeHeaders = Object.fromEntries(
    Object.entries(headers ?? {}).filter(([name]) => name.toLowerCase() !== 'authorization')
  );
  if (session) safeHeaders.Authorization = `Bearer ${session.token}`;
  return safeHeaders;
}

async function fetchIndexerAuthenticatedInternal<T>(
  path: string,
  options: IndexerFetchOptions<T> & AuthenticatedIndexerOptions,
  requireSession: boolean
): Promise<T> {
  const { sessionProvider, refreshSession, onUnauthorized, ...fetchOptions } = options;
  const persistGlobally = !sessionProvider;
  const readSession = sessionProvider ? sessionProvider : () => sep10Session.getSession();
  let session = readSession();

  if (!isUsableSession(session) && refreshSession) {
    session = await refreshOnce(refreshSession, persistGlobally);
  }
  if (!isUsableSession(session)) session = null;

  if (requireSession && !session) {
    onUnauthorized?.();
    throw unauthorizedError();
  }

  const request = (requestSession: Sep10Session | null) =>
    fetchIndexer<T>(path, {
      ...fetchOptions,
      headers: headersWithSession(fetchOptions.headers, requestSession),
    });

  try {
    return await request(session);
  } catch (err) {
    if (!(err instanceof IndexerClientError) || err.status !== 401) throw err;

    if (refreshSession) {
      const refreshed = await refreshOnce(refreshSession, persistGlobally);
      if (isUsableSession(refreshed)) {
        try {
          return await request(refreshed);
        } catch (retryError) {
          if (!(retryError instanceof IndexerClientError) || retryError.status !== 401) {
            throw retryError;
          }
          onUnauthorized?.();
          throw retryError;
        }
      }
    } else if (persistGlobally) {
      sep10Session.clearSession('token_expired');
    }

    onUnauthorized?.();
    throw err;
  }
}

/**
 * Authenticated version of fetchIndexer.
 *
 * Attaches a `Authorization: Bearer <token>` header when a valid SEP-10
 * session exists. On a 401 response from the server, it clears the current
 * session (the token is no longer accepted) and re-throws the error so
 * callers can prompt reauthentication.
 */
export async function fetchIndexerAuthenticated<T = unknown>(
  path: string,
  options: IndexerFetchOptions<T> & AuthenticatedIndexerOptions = {}
): Promise<T> {
  return fetchIndexerAuthenticatedInternal(path, options, false);
}

/**
 * Fetch authenticated invoice events. Falls back to unauthenticated if no
 * session is present (public endpoints still work; private ones will 401).
 */
export async function fetchAuthenticatedInvoiceEvents(
  invoiceId: bigint | string,
  options: AuthenticatedIndexerOptions = {}
): Promise<RawInvoiceEvent[]> {
  return fetchIndexerAuthenticated<RawInvoiceEvent[]>(`/invoice/${invoiceId}/events`, {
    ...options,
    validate: validateInvoiceEvents,
  });
}

/**
 * Fetch any resource that requires a valid SEP-10 session.
 * Throws `IndexerClientError { type: 'unauthorized' }` if the session is
 * missing or the server rejects it.
 */
export async function fetchPrivateIndexerResource<T = unknown>(
  path: string,
  options: AuthenticatedIndexerOptions & IndexerFetchOptions<T> = {}
): Promise<T> {
  return fetchIndexerAuthenticatedInternal(path, options, true);
}
