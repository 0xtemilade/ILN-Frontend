# Mobile Wallet and Transaction Journey Audit

Scope: `e2e/responsive-mobile.spec.ts`, `e2e/support/soroban-rpc-fixture.ts`,
`src/context/WalletContext.tsx` (#1340).

## Verified finding

`WalletContext.signTx` called the Freighter `signTransaction` API for every
provider, even when `selectedProvider === 'walletconnect'`; the imported
`signTransactionWithWalletConnect` helper was unused. A WalletConnect session could
therefore reach the Freighter signing path instead of its own signer. The mobile
suite also had no journey covering reconnect, transaction preview/signing, or
timeout behavior at mobile breakpoints.

## Changes

- `WalletContext.signTx` now selects `signTransactionWithWalletConnect(txXdr,
  { networkPassphrase })` when the selected provider is WalletConnect and keeps the
  Freighter path unchanged. Existing pre-signing guards still run first: cross-tab
  session conflict, network check, session-generation check, and active-address
  validation.
- Added mobile E2E journeys:
  - **Reconnect:** persisted `iln_wallet_provider` + `iln_walletconnect_session`
    restore the address across reload; disconnect clears address/provider/session;
    reload does not resurrect the session; reconnect requires explicitly choosing
    WalletConnect and shows the pairing QR.
  - **Preview and signing:** opening `/freelancer` with a persisted WalletConnect
    session and a deterministic RPC fixture opens the transaction preview. Escape
    cancels without sending and keeps form values. Confirming reaches the
    WalletConnect signer, broadcasts a transaction, and records zero Freighter
    signing requests.
  - **Timeout:** a pending `iln_pending_transactions_v1` entry survives mobile
    reload, no `sendTransaction` occurs, and no blind retry action is shown.
- Added `e2e/support/soroban-rpc-fixture.ts` to answer RPC health/account/simulate/
  send/get locally, including deterministic invoice and token metadata.

## Data sources and authorization

- Session source: documented localStorage wallet contract
  (`iln_wallet_provider`, `iln_walletconnect_session`, `iln_wallet_address`) and
  `WalletContext` reconnect logic.
- Transaction source: contract address/simulation and wallet signature; keys stay
  in the wallet extension/WalletConnect session and never enter frontend storage.
- Authorization: existing wallet/payer/freelancer checks are unchanged; the test
  fixture uses valid Stellar public addresses and a persisted session, not a bypass
  of wallet ownership checks. A Freighter network bridge is installed only to
  satisfy network checks; the test asserts no Freighter signing request occurs.
- Signing does not move real funds in E2E; RPC responses are local fixtures.

## Observable behavior

| Case | Behavior |
| --- | --- |
| Normal | Persisted WalletConnect session reconnects on load; preview opens before signing; confirm signs through WalletConnect and broadcasts once. |
| Repeated | Second reload keeps the same restored session; cancelling a first preview leaves the form intact and a second attempt signs/sends only after confirmation. |
| Unauthorized | Disconnected session renders connect affordance; reconnect requires selecting a provider; no signing request happens without a connected wallet. |
| Stale | In-flight poll from a previous wallet is discarded; stale RPC timeout hash is preserved and a blind resubmit is not offered. |
| Interrupted | Escape closes preview with no signature/send; reload during confirmation keeps the pending hash for later reconciliation. |

## Migration and release notes

No storage or API migration. Existing wallet-session keys are unchanged. WalletConnect
signing no longer falls through to Freighter; this is a behavior fix for connected
WalletConnect users.

## Residual risk

- The WalletConnect signer in this repository is an abstraction that returns/relays
  a signed payload; real relay round-trip and mobile wallet deep-link UX are not
  exercised by these mocked E2E runs and need device/relay verification before
  claiming production WalletConnect completion.
- The E2E RPC fixture returns `FAILED` for `getTransaction` so confirmation polling
  ends without a blind retry; the signing journey asserts preview/signer/broadcast
  behavior, not final on-chain confirmation UI.
- The Freighter bridge implements only network capability; if a future change makes
  `signTx` depend on other Freighter methods, the bridge may need extension.
- The timeout journey reuses the existing persisted-hash contract; it does not prove
  automatic reconciliation success once RPC later reports a terminal status.
