# Offline Route Financial State Audit

Scope: `app/offline/page.tsx`, `app/offline/__tests__/page.test.tsx`, `e2e/offline.spec.ts` (#1341).

## Verified finding

The offline route previously told users they could "still view cached invoices and
your portfolio" and listed "Check your LP portfolio" without saying those snapshots
could be stale. That wording could present cached balances or invoice statuses as
live or confirmed. The page itself does not fetch, render, or calculate balances or
invoice states; the defect was misleading copy and navigation affordance.

## Changes and data sources

- Data source: browser `navigator.onLine` plus `window` `online`/`offline` events.
  No API, RPC, localStorage, or wallet data is read on this route.
- Offline state now states that cached balances, invoice statuses, and transaction
  results may be stale and are **not live or confirmed**. The "Available Offline:"
  list is prefaced with "Last saved snapshots only. These are not live or confirmed."
  and each item carries a stale-data caveat. A `role="note"` warning block
  (`data-testid="offline-financial-data-warning"`) tells users not to fund, settle,
  or confirm a payment from cached data.
- Online state now asks users to reload live balances and invoice states before
  acting on anything cached.
- Status text is a polite live region (`role="status"`, `aria-live="polite"`), and
  decorative icons are hidden from assistive technology.

## Authorization rules

The offline route requires no authentication and makes no authorization decision.
It never renders wallet-scoped data or exposes private state. The `/` dashboard
link follows the same auth rules as any other route; cached pages must apply their
own auth/wallet checks after navigation.

## Observable behavior

| Case | Behavior |
| --- | --- |
| Normal offline | Heading "You're Offline"; warning note; stale-data caveat on every list item; status `Offline`. |
| Normal online | Heading "Connection Restored"; copy instructs reloading live balances/invoice states; Continue button calls `history.back()`; status `Online`. |
| Repeated events | `online`/`offline` listeners update `isOnline`; listeners are removed on unmount; no financial state is mutated. |
| Unauthorized | No auth gate and no data exposure; no cached financial values are rendered. |
| Stale | Cached financial state is explicitly labeled stale, read-only, and not confirmed; the page gives no fund/settle/confirm action. |
| Interrupted | Browser online-event lag leaves the page showing Offline until the event arrives or a reload re-reads `navigator.onLine`; tests include a reload fallback. No transaction is triggered by the page. |

## Compatibility and migration

No API or storage contract changed. No query-parameter or route contract changed.
`Available Offline:`, `/cached invoices/`, `/LP portfolio/`, and `/earnings history/`
copy remains recognizable for existing tests and bookmarks.

## Residual risk

- `navigator.onLine === true` does not prove the relay/RPC is reachable (captive
  portals and partial outages). The page tells users to reload live state rather
  than claiming connectivity equals confirmed chain state.
- The Continue button returns to browser history; if that entry was served from a
  cached page, its own data freshness rules still apply. The copy explicitly tells
  users to reload live data.
- Service-worker/precache policy is separate; see `docs/PWA_FINANCIAL_ROUTE_AUDIT.md`.
  If a stale document is served, it must not present cached financial data as live.
