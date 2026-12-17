import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchIndexerAuthenticated,
  fetchPrivateIndexerResource,
} from '../authenticatedIndexerClient';
import { sep10Session, type Sep10Session } from '../sep10Session';
import { proxySuccessEnvelope } from '@/mocks/fixtures/indexer';

const validSession = (token: string): Sep10Session => ({
  token,
  accountId: 'GTEST',
  expiresAt: Math.floor(Date.now() / 1000) + 3600,
  homeDomain: 'example.test',
});

function successResponse() {
  return new Response(JSON.stringify(proxySuccessEnvelope('invoice.events', [])), { status: 200 });
}

function unauthorizedResponse() {
  return new Response(
    JSON.stringify({ ok: false, error: { code: 'unauthorized', message: 'Unauthorized' } }),
    { status: 401 }
  );
}

describe('authenticated indexer client', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(successResponse()));
  });

  afterEach(() => {
    sep10Session.clearSession();
    vi.unstubAllGlobals();
  });

  it('fails a private request before transport when the session is missing', async () => {
    const onUnauthorized = vi.fn();

    await expect(
      fetchPrivateIndexerResource('/private', {
        sessionProvider: () => null,
        onUnauthorized,
      })
    ).rejects.toMatchObject({ type: 'unauthorized', status: 401 });

    expect(fetch).not.toHaveBeenCalled();
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it('refreshes an expired session and replaces caller-supplied authorization', async () => {
    const expiredSession = { ...validSession('expired'), expiresAt: 1 };
    const refreshSession = vi.fn(async () => validSession('fresh'));

    await fetchPrivateIndexerResource('/private', {
      sessionProvider: () => expiredSession,
      refreshSession,
      headers: { Authorization: 'Bearer stale-caller-token', 'X-Trace': 'test' },
    });

    expect(refreshSession).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
    const init = vi.mocked(fetch).mock.calls[0][1] as RequestInit;
    expect(init.headers).toEqual({ Authorization: 'Bearer fresh', 'X-Trace': 'test' });
  });

  it('shares one refresh across concurrent private requests', async () => {
    let resolveRefresh!: (session: Sep10Session | null) => void;
    const refreshSession = vi.fn(
      () => new Promise<Sep10Session | null>((resolve) => (resolveRefresh = resolve))
    );
    const options = { sessionProvider: () => null, refreshSession };
    const first = fetchPrivateIndexerResource('/private/first', options);
    const second = fetchPrivateIndexerResource('/private/second', options);

    await Promise.resolve();
    expect(refreshSession).toHaveBeenCalledOnce();
    resolveRefresh(validSession('shared'));
    await Promise.all([first, second]);

    expect(fetch).toHaveBeenCalledTimes(2);
    for (const [, init] of vi.mocked(fetch).mock.calls) {
      expect((init as RequestInit).headers).toMatchObject({ Authorization: 'Bearer shared' });
    }
  });

  it('retries once with a refreshed token after HTTP 401', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(unauthorizedResponse()).mockResolvedValueOnce(successResponse());
    const refreshSession = vi.fn(async () => validSession('new-token'));

    await fetchIndexerAuthenticated('/private', {
      sessionProvider: () => validSession('old-token'),
      refreshSession,
    });

    expect(refreshSession).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((vi.mocked(fetch).mock.calls[0][1] as RequestInit).headers).toMatchObject({
      Authorization: 'Bearer old-token',
    });
    expect((vi.mocked(fetch).mock.calls[1][1] as RequestInit).headers).toMatchObject({
      Authorization: 'Bearer new-token',
    });
  });

  it('does not clear the global session when a custom provider is rejected', async () => {
    const globalSession = validSession('global-token');
    sep10Session.setSession(globalSession);
    vi.mocked(fetch).mockResolvedValueOnce(unauthorizedResponse());

    await expect(
      fetchIndexerAuthenticated('/private', { sessionProvider: () => validSession('custom-token') })
    ).rejects.toMatchObject({ type: 'unauthorized', status: 401 });

    expect(sep10Session.getSession()).toEqual(globalSession);
  });
});
