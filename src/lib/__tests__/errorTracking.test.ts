import { beforeEach, describe, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({
  captureException: vi.fn(),
  setTags: vi.fn(),
  setContext: vi.fn(),
}));
vi.mock('@sentry/nextjs', () => sentry);

import { attachCompatibilityContextToSentry, ERROR_EVENT, reportError } from '../errorTracking';

describe('errorTracking', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('sends errors to the Sentry SDK with compatibility tags', () => {
    const error = new Error('signing failed');
    const report = reportError(error, { source: 'test' });

    expect(sentry.captureException).toHaveBeenCalledTimes(1);
    const [captured, hint] = sentry.captureException.mock.calls[0]!;
    expect(captured).toBe(error);
    expect(hint.tags).toEqual(report.tags);
    expect(Object.keys(hint.tags)).toEqual(
      expect.arrayContaining(['browser.name', 'os.name', 'wallet.type'])
    );
    expect(hint.extra).toMatchObject({ source: 'test' });
  });

  it('never throws and still emits iln:error when the SDK fails', () => {
    sentry.captureException.mockImplementation(() => {
      throw new Error('SDK failure');
    });
    const listener = vi.fn();
    window.addEventListener(ERROR_EVENT, listener);

    expect(() => reportError(new Error('boom'))).not.toThrow();
    expect(listener).toHaveBeenCalledTimes(1);

    window.removeEventListener(ERROR_EVENT, listener);
  });

  it('attaches the compatibility context to the Sentry scope', () => {
    const context = attachCompatibilityContextToSentry();
    expect(sentry.setTags).toHaveBeenCalledWith(
      expect.objectContaining({ 'browser.name': context.browser.name })
    );
    expect(sentry.setContext).toHaveBeenCalledWith('compatibility', context);
  });
});
