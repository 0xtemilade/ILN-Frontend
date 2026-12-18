import { describe, expect, it } from 'vitest';
import { isPublicIPv4, isPublicIPv6, mapWithConcurrency, parseWebhookUrl, UnsafeEgressError } from '@/lib/net/safe-egress';

describe('safe egress (#1398)', () => {
  it.each(['127.0.0.1', '10.1.2.3', '169.254.169.254', '172.16.0.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '224.0.0.1'])(
    'rejects private IPv4 %s',
    (ip) => expect(isPublicIPv4(ip)).toBe(false),
  );

  it('accepts a public IPv4 address', () => {
    expect(isPublicIPv4('8.8.8.8')).toBe(true);
  });

  it.each(['::1', '::', 'fc00::1', 'fe80::1', 'ff02::1', '2001:db8::1', '::ffff:10.0.0.1', '::ffff:a00:1'])(
    'rejects non-public IPv6 %s',
    (ip) => expect(isPublicIPv6(ip)).toBe(false),
  );

  it('rejects non-https, credentials and non-default ports', () => {
    expect(() => parseWebhookUrl('http://example.com/x')).toThrow(UnsafeEgressError);
    expect(() => parseWebhookUrl('https://user:pw@example.com/x')).toThrow(UnsafeEgressError);
    expect(() => parseWebhookUrl('https://example.com:8443/x')).toThrow(UnsafeEgressError);
  });

  it('bounds concurrency', async () => {
    let inFlight = 0;
    let peak = 0;
    await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
    });
    expect(peak).toBeLessThanOrEqual(3);
  });
});
