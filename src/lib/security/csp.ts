/**
 * Content-Security-Policy for HTML pages (#1399).
 *
 * script-src uses a per-request nonce and 'strict-dynamic', with no
 * 'unsafe-inline' and no host wildcards. 'unsafe-eval' is added only in
 * development, where the Next.js dev tooling needs it.
 */

export function generateNonce(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function buildPageCsp(nonce: string, isDev: boolean): string {
  const scriptSrc = ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'"];
  if (isDev) scriptSrc.push("'unsafe-eval'");

  return [
    "default-src 'self'",
    `script-src ${scriptSrc.join(' ')}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: https:",
    "media-src 'self'",
    [
      "connect-src 'self'",
      'https://stellar.expert',
      'https://horizon.stellar.org',
      'https://horizon-testnet.stellar.org',
      'https://rpc-futurenet.stellar.org',
      'https://soroban-testnet.stellar.org',
      'https://soroban-rpc.stellar.org',
      'https://*.supabase.co',
      'https://api.github.com',
    ].join(' '),
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    'upgrade-insecure-requests',
  ].join('; ');
}
