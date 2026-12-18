# Notification Preference Persistence Audit

Scope: `src/components/NotificationBell.tsx`, `src/hooks/useLPSettings.ts`,
`src/utils/notificationHelpers.ts`, and related tests/docs (#1343).

## Verified findings

1. Notification preferences (categories, in-app toggle, email toggle, and email
   address) were stored inside the global `iln-lp-settings` key. Any wallet, or an
   unauthenticated session, read and overwrote the same object. Switching wallets
   could apply or overwrite another wallet's preferences and email address.
2. `NotificationBell` kept its open drawer, degraded-service marker, pulse
   announcement, and previous unread count when the wallet address changed or the
   session disconnected.
3. The notification poll checked only `address`, not `isConnected`, and the bell
   returned `null` only when disconnected after state was already rendered.

## Changes

- Added `notificationPreferencesStorageKey(walletAddress)` in
  `src/utils/notificationHelpers.ts`: `iln-notification-preferences:<walletAddress>`.
- `useLPSettings` now:
  - loads `minReputation` from `iln-lp-settings` and no longer writes notification
    preferences there;
  - ignores and strips legacy `notificationPreferences` from `iln-lp-settings`
    while preserving `minReputation`;
  - loads/persists notification preferences only for the currently connected wallet;
  - returns defaults and makes no storage or Supabase writes when unauthenticated;
  - normalizes unknown/missing category or boolean fields, and falls back to
    defaults for malformed JSON or blocked storage;
  - listens for `storage` events only for the active wallet key and never exposes a
    previous wallet's in-memory preferences while the address change catches up.
- `NotificationBell` resets wallet-scoped UI state on address/disconnect changes,
  suppresses cross-wallet unread announcements, and polls only while both connected
  and addressed. A stale in-flight poll from the previous wallet is still discarded.
- Updated tests: `src/hooks/__tests__/useLPSettings.test.ts` and
  `src/components/__tests__/NotificationBell.test.tsx`.

## Data sources and authorization

- Preferences: browser localStorage, keyed by the connected wallet address from
  `WalletContext`.
- Reminder sync: existing Supabase `reminder_preferences` upsert/update, still sent
  only when a wallet address is connected. Server-side RLS/service policy is not
  changed by this frontend fix.
- Bell feed: `GET /api/notifications/[address]` only when `address && isConnected`.
- Unauthenticated sessions have no persisted notification preferences and make no
  reminder sync request.

## Observable behavior

| Case | Behavior |
| --- | --- |
| Normal | Connected wallet loads its own key merged over defaults; updates persist to that key and keep existing Supabase sync. Bell polls only for the connected wallet. |
| Repeated | Repeated updates merge categories/booleans and overwrite only the active wallet key; same-wallet `storage` events refresh that wallet. No duplicate storage key or shadow preference state is written. |
| Unauthorized / unauthenticated | No connected wallet: defaults are returned in memory, `updateNotificationPreferences` is a no-op (no localStorage write, no Supabase call), and the bell renders nothing and does not fetch. |
| Stale / wallet switch | Wallet A preferences are never returned for wallet B; B starts from defaults until its own key loads. Bell closes an open drawer, clears degraded state, and drops A's announcement. A stale in-flight poll is ignored. |
| Interrupted / corrupt | Malformed legacy or wallet-scoped JSON falls back to defaults and logs; storage quota/write exceptions keep in-memory state and log; Supabase errors log as before. |

## Migration and compatibility

- Legacy global `iln-lp-settings.notificationPreferences` cannot be safely assigned
  to any wallet, so it is discarded on load and stripped from the stored object.
  `minReputation` is preserved. Users may need to re-enter email/notification
  preferences once; no email is copied across wallets.
- No API route or response shape changed. The new storage key is additive; old
  wallet-scoped notification feed/read keys are unchanged.

## Residual risk

- localStorage remains readable by same-origin JavaScript under an XSS compromise;
  wallet-scoped email records persist until overwritten or manually cleared, even
  after disconnect, but are not loaded without the matching wallet.
- Supabase `reminder_preferences` authorization depends on server/RLS configuration;
  this change only fixes client-side scoping and request gating.
- A restriction race remains possible while `NotificationContext` swaps its
  notification list on address change (it reloads in an effect); the preference
  hook and bell UI state are guarded immediately, but a separate pass could make
  the notification list synchronously wallet-scoped.
- Wallet address case normalization is not applied by the key helper beyond trimming;
  callers pass the same address form returned by `WalletContext`.
