import { describe, expect, it } from 'vitest';
import { buildPageCsp, generateNonce } from '@/lib/security/csp';

function scriptSrc(csp: string): string {
  const directive = csp.split('; ').find((d) => d.startsWith('script-src '));
  if (!directive) throw new Error('no script-src');
  return directive;
}

describe('page CSP script-src (#1399)', () => {
  it('uses a nonce and strict-dynamic, with no unsafe or wildcard sources, in production', () => {
    const script = scriptSrc(buildPageCsp('abc123', false));
    expect(script).toContain("'nonce-abc123'");
    expect(script).toContain("'strict-dynamic'");
    expect(script).not.toContain("'unsafe-inline'");
    expect(script).not.toContain("'unsafe-eval'");
    expect(script).not.toContain('vercel.app');
  });

  it("allows 'unsafe-eval' only in development", () => {
    expect(scriptSrc(buildPageCsp('n', true))).toContain("'unsafe-eval'");
    expect(scriptSrc(buildPageCsp('n', false))).not.toContain("'unsafe-eval'");
  });

  it('gives each request a different nonce', () => {
    const first = generateNonce();
    const second = generateNonce();
    expect(first).not.toEqual(second);
    expect(first.length).toBeGreaterThan(0);
  });
});
