// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Sentry from '@sentry/nextjs';

// Runs the real SDK and intercepts events at the transport, the last step before the network.
const DSN = 'https://key@o1.ingest.sentry.io/1';
const sent: Array<Record<string, any>> = [];

vi.mock('@sentry/nextjs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@sentry/nextjs')>();
  return {
    ...actual,
    init: vi.fn((options: Parameters<typeof actual.init>[0]) =>
      actual.init({
        ...options,
        transport: () => ({
          send: async ([, items]: any) => {
            for (const [header, payload] of items) if (header.type === 'event') sent.push(payload);
            return {};
          },
          flush: async () => true,
        }),
      } as Parameters<typeof actual.init>[0])
    ),
  };
});

async function register(runtime: string, dsn = DSN) {
  vi.stubEnv('NEXT_RUNTIME', runtime);
  vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', dsn);
  const instrumentation = await import('../instrumentation');
  await instrumentation.register();
  return instrumentation;
}

describe('server instrumentation', () => {
  let rejectionListeners: NodeJS.UnhandledRejectionListener[];

  beforeEach(() => {
    rejectionListeners = process.listeners('unhandledRejection');
    sent.length = 0;
    vi.mocked(Sentry.init).mockClear();
    vi.resetModules();
  });

  afterEach(async () => {
    await Sentry.close();
    Sentry.getCurrentScope().setClient(undefined);
    for (const listener of process.listeners('unhandledRejection')) {
      if (!rejectionListeners.includes(listener)) {
        process.removeListener('unhandledRejection', listener);
      }
    }
    vi.unstubAllEnvs();
  });

  it.each(['nodejs', 'edge'])('initializes Sentry for the %s runtime', async (runtime) => {
    await register(runtime);
    expect(Sentry.init).toHaveBeenCalledTimes(1);
    expect(vi.mocked(Sentry.init).mock.calls[0]![0]).toMatchObject({
      dsn: DSN,
      sendDefaultPii: false,
    });
    expect(Sentry.getClient()).toBeDefined();
  });

  it('does not initialize without a DSN', async () => {
    await register('nodejs', '');
    expect(Sentry.init).not.toHaveBeenCalled();
  });

  it('does not initialize twice in the same runtime', async () => {
    await register('edge');
    vi.resetModules();
    await register('edge');
    expect(Sentry.init).toHaveBeenCalledTimes(1);
  });

  it('captures route-handler errors through onRequestError, without credentials', async () => {
    const { onRequestError } = await register('nodejs');
    await onRequestError(
      new Error('signing route failed'),
      {
        path: '/api/dispute',
        method: 'POST',
        headers: { host: 'iln.example', authorization: 'Bearer wallet-session-token' },
      },
      { routerKind: 'App Router', routePath: '/api/dispute', routeType: 'route' }
    );
    await Sentry.flush();

    expect(sent).toHaveLength(1);
    expect(sent[0]!.exception.values[0].value).toBe('signing route failed');
    expect(JSON.stringify(sent[0])).not.toContain('wallet-session-token');
  });
});
