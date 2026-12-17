import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * Outbound-request guard for user-supplied webhook URLs (#1398).
 *
 * - Only https URLs on the default port, without credentials.
 * - Every resolved address must be public unicast. Loopback, private, link-local,
 *   CGNAT, multicast, documentation and IPv6 ULA ranges are rejected, including
 *   IPv4-mapped IPv6 addresses.
 * - Delivery never follows redirects, aborts after a timeout, and reads no body.
 *
 * Known limitation: the address checked here is not pinned for the connection,
 * so DNS rebinding between the check and the connect is not blocked. Closing
 * that needs a dispatcher that connects to the validated IP.
 */

export class UnsafeEgressError extends Error {}

export function isPublicIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
  if (a === 169 && b === 254) return false; // link-local, includes cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 192 && b === 168) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  if (a >= 224) return false; // multicast, reserved, broadcast
  return true;
}

export function isPublicIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  // IPv4-mapped, dotted (::ffff:10.0.0.1) or hex (::ffff:a00:1) form.
  const dotted = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) return isPublicIPv4(dotted[1]);
  const hex = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return isPublicIPv4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  if (lower === '::' || lower === '::1') return false;
  if (/^f[cd]/.test(lower)) return false; // fc00::/7 unique-local
  if (/^fe[89ab]/.test(lower)) return false; // fe80::/10 link-local
  if (lower.startsWith('ff')) return false; // multicast
  if (lower.startsWith('2001:db8')) return false; // documentation
  return true;
}

export function isPublicIp(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPublicIPv4(ip);
  if (version === 6) return isPublicIPv6(ip);
  return false;
}

/** Syntax checks only: https, no credentials, default port. */
export function parseWebhookUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeEgressError('Invalid URL');
  }
  if (url.protocol !== 'https:') throw new UnsafeEgressError('Webhook URL must be https');
  if (url.username || url.password) throw new UnsafeEgressError('Credentials are not allowed in webhook URLs');
  if (url.port && url.port !== '443') throw new UnsafeEgressError('Only the default https port is allowed');
  return url;
}

/** Resolves the host and rejects it unless every address is public unicast. */
export async function assertPublicHost(hostname: string): Promise<void> {
  // URL.hostname keeps brackets around IPv6 literals.
  const host = hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) {
    if (!isPublicIp(host)) throw new UnsafeEgressError('Webhook host is not a public address');
    return;
  }
  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new UnsafeEgressError('Webhook host could not be resolved');
  }
  if (addresses.length === 0) throw new UnsafeEgressError('Webhook host could not be resolved');
  if (addresses.some((a) => !isPublicIp(a.address))) {
    throw new UnsafeEgressError('Webhook host resolves to a non-public address');
  }
}

export async function assertSafeWebhookUrl(raw: string): Promise<URL> {
  const url = parseWebhookUrl(raw);
  await assertPublicHost(url.hostname);
  return url;
}

export interface WebhookDeliveryResult {
  ok: boolean;
  status?: number;
  error?: string;
}

/**
 * POSTs JSON to a validated webhook URL. A 3xx is a failure (redirects are not
 * followed) and the response body is not read.
 */
export async function postWebhook(
  raw: string,
  body: unknown,
  timeoutMs = 5000,
): Promise<WebhookDeliveryResult> {
  let url: URL;
  try {
    url = await assertSafeWebhookUrl(raw);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unsafe webhook URL' };
  }
  try {
    const res = await fetch(url.toString(), {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    await res.body?.cancel().catch(() => undefined);
    return { ok: res.status >= 200 && res.status < 300, status: res.status };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Delivery failed' };
  }
}

/** Runs `fn` over `items` with at most `limit` calls in flight. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}
