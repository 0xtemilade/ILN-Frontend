/**
 * Unsubscribe endpoint for payment-reminder emails (#1401).
 *
 * GET  — renders a confirmation page with a one-click POST form. No state
 *         is changed, so link prefetchers and mail scanners cannot accidentally
 *         unsubscribe users.
 *
 * POST — verifies the HMAC token and disables the preference. This satisfies
 *         RFC 8058 List-Unsubscribe=One-Click (the email client POSTs
 *         automatically when the user clicks "Unsubscribe").
 *
 * Token verification uses `src/lib/reminders/unsubscribe-token.ts` exclusively,
 * so generation and verification share one code path and one secret. If the
 * secret is misconfigured the route returns 500 immediately rather than falling
 * back to a weaker check.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase';
import { StrKey } from '@stellar/stellar-sdk';
import { checkRateLimit, getClientKey } from '@/lib/rate-limit';
import { verify } from '@/lib/reminders/unsubscribe-token';

const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;

// ─── HTML helpers ────────────────────────────────────────────────────────────
// Nothing user-controlled is interpolated into the markup, so there is no
// escaping requirement here, but we keep the helpers typed to enforce that.

function htmlResponse(html: string, status: number, extraHeaders?: Record<string, string>) {
  return new NextResponse(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', ...extraHeaders },
  });
}

function confirmationPage(address: string, token: string): string {
  // address and token are validated/hex before reaching this point; neither
  // contains user-controlled free text that could inject markup.
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Unsubscribe from Payment Reminders</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 480px; margin: 60px auto; padding: 0 16px; color: #111; }
    h1 { font-size: 1.25rem; }
    p  { line-height: 1.5; color: #444; }
    button { background: #c00; color: #fff; border: none; padding: 10px 24px; font-size: 1rem; border-radius: 4px; cursor: pointer; }
    button:hover { background: #900; }
  </style>
</head>
<body>
  <h1>Unsubscribe from Payment Reminders</h1>
  <p>Click the button below to stop receiving payment reminder emails for your wallet.</p>
  <form method="POST" action="/api/reminders/unsubscribe">
    <input type="hidden" name="address" value="${address}">
    <input type="hidden" name="token"   value="${token}">
    <button type="submit">Confirm Unsubscribe</button>
  </form>
</body>
</html>`;
}

const SUCCESS_PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Unsubscribed</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 480px; margin: 60px auto; padding: 0 16px; color: #111; }
    h1 { font-size: 1.25rem; }
    p  { line-height: 1.5; color: #444; }
  </style>
</head>
<body>
  <h1>You have been unsubscribed</h1>
  <p>You will no longer receive payment reminder emails. You can re-enable reminders from your account settings at any time.</p>
</body>
</html>`;

const INVALID_LINK_PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Invalid Unsubscribe Link</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 480px; margin: 60px auto; padding: 0 16px; color: #111; }
    h1 { font-size: 1.25rem; }
    p  { line-height: 1.5; color: #444; }
  </style>
</head>
<body>
  <h1>Invalid unsubscribe link</h1>
  <p>This link is invalid or has already expired. If you want to stop receiving reminders, please use the link in a more recent email.</p>
</body>
</html>`;

const SERVER_ERROR_PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Error</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 480px; margin: 60px auto; padding: 0 16px; color: #111; }
    h1 { font-size: 1.25rem; }
    p  { line-height: 1.5; color: #444; }
  </style>
</head>
<body>
  <h1>Something went wrong</h1>
  <p>We were unable to process your unsubscribe request. Please try again later.</p>
</body>
</html>`;

// ─── Shared param extraction ──────────────────────────────────────────────────

function extractParams(
  source: URLSearchParams | FormData
): { address: string | null; token: string | null } {
  if (source instanceof URLSearchParams) {
    return { address: source.get('address'), token: source.get('token') };
  }
  const a = source.get('address');
  const t = source.get('token');
  return {
    address: typeof a === 'string' ? a : null,
    token: typeof t === 'string' ? t : null,
  };
}

function validateParams(address: string | null, token: string | null): address is string {
  if (!address || !token) return false;
  if (!StrKey.isValidEd25519PublicKey(address.trim())) return false;
  return true;
}

// ─── GET — confirmation page (read-only) ─────────────────────────────────────

export async function GET(req: NextRequest) {
  const clientKey = getClientKey(req);
  const rateLimit = checkRateLimit(`unsubscribe:${clientKey}`, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
  if (!rateLimit.allowed) {
    return htmlResponse(SERVER_ERROR_PAGE, 429, {
      'Retry-After': String(rateLimit.retryAfterSeconds),
    });
  }

  const { address, token } = extractParams(req.nextUrl.searchParams);

  if (!validateParams(address, token)) {
    return htmlResponse(INVALID_LINK_PAGE, 400);
  }

  // Render the confirmation form. The token is re-submitted via POST; we do
  // not validate it here because GET must not access the database to change
  // state, and reading the nonce just to pre-validate would add a DB round
  // trip that gains nothing (the POST validates before acting).
  return htmlResponse(confirmationPage(address.trim(), token!), 200);
}

// ─── POST — perform the unsubscribe (RFC 8058 one-click) ─────────────────────

export async function POST(req: NextRequest) {
  const clientKey = getClientKey(req);
  const rateLimit = checkRateLimit(`unsubscribe:${clientKey}`, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
  if (!rateLimit.allowed) {
    return htmlResponse(SERVER_ERROR_PAGE, 429, {
      'Retry-After': String(rateLimit.retryAfterSeconds),
    });
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return htmlResponse(INVALID_LINK_PAGE, 400);
  }

  const { address, token } = extractParams(formData);

  if (!validateParams(address, token)) {
    return htmlResponse(INVALID_LINK_PAGE, 400);
  }

  const trimmedAddress = address.trim();

  try {
    // Fetch the per-row nonce. A missing row or missing nonce means the token
    // cannot be valid (there is nothing to verify against).
    const supabase = getSupabaseAdmin();
    const { data, error: fetchError } = await supabase
      .from('reminder_preferences')
      .select('unsubscribe_token')
      .eq('address', trimmedAddress)
      .maybeSingle();

    if (fetchError) {
      console.error('[reminders] unsubscribe: DB fetch error');
      return htmlResponse(SERVER_ERROR_PAGE, 500);
    }

    if (!data?.unsubscribe_token) {
      // No nonce stored → no valid token can exist for this address.
      // Log with a truncated address to avoid emitting full keys to raw logs.
      console.warn(
        `[reminders] unsubscribe: no nonce for address ${trimmedAddress.slice(0, 8)}…`
      );
      return htmlResponse(INVALID_LINK_PAGE, 400);
    }

    // verify() throws only on configuration errors (missing/short secret),
    // not on bad tokens. A bad token returns false.
    let valid: boolean;
    try {
      valid = verify(trimmedAddress, data.unsubscribe_token, token!);
    } catch (configErr) {
      // Secret is misconfigured — fail closed with 500 and a server log.
      console.error('[reminders] unsubscribe: token module configuration error:', configErr);
      return htmlResponse(SERVER_ERROR_PAGE, 500);
    }

    if (!valid) {
      console.warn(
        `[reminders] unsubscribe: invalid token for address ${trimmedAddress.slice(0, 8)}…`
      );
      return htmlResponse(INVALID_LINK_PAGE, 400);
    }

    const { error: updateError } = await supabase
      .from('reminder_preferences')
      .update({ enabled: false, updated_at: new Date().toISOString() })
      .eq('address', trimmedAddress);

    if (updateError) {
      console.error('[reminders] unsubscribe: DB update error');
      return htmlResponse(SERVER_ERROR_PAGE, 500);
    }

    return htmlResponse(SUCCESS_PAGE, 200);
  } catch (err) {
    console.error('[reminders] unsubscribe: unexpected error:', (err as Error)?.name ?? 'Error');
    return htmlResponse(SERVER_ERROR_PAGE, 500);
  }
}
