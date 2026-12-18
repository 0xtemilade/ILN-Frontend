# Financial Flows Accessibility Gate

Scope: `e2e/core-journeys.spec.ts` and related financial-flow components/tests
(#1339).

## Verified gaps addressed

- Submission form field errors were visually styled but had no alert announcement;
  wizard step changes and submission success were not announced as live status.
- Settlement confirmation (`MarkPaidButton`) had no dialog role, modal semantics,
  focus trap, labelled heading, or Escape handling.
- `PayerSettlementModal` had no dialog role/name, close label, Escape handling, or
  pressed-state semantics on payment-type buttons.
- The wallet signing overlay had no dialog/status semantics.
- Invoice detail status was not exposed as a live status region.
- Governance proposal filter tabs had no group label or pressed-state semantics, and
  new-proposal error text was not associated with `role="alert"`.

## Changes

- Added `role="alert"` to shared/local form field errors and form submit errors;
  added the submission success `role="status"` region and sr-only wizard step
  status announcements in `SubmitInvoiceForm`.
- Made the invoice detail status a polite `role="status"` region with an accessible
  status label.
- Added `role="dialog"`, `aria-modal`, `aria-labelledby`, `useFocusTrap`, Escape
  cancellation, and trigger focus restoration to `MarkPaidButton`.
- Added dialog semantics, focus trap, Escape, accessible close control, group
  labelling, `aria-pressed` payment options, and labelled partial-amount input to
  `PayerSettlementModal` (with submission-time guards).
- Added dialog/status semantics to the signing overlay in `useTransaction`.
- Added a labelled governance filter group with `aria-pressed` tabs and `role="alert"`
  on new-proposal field errors.
- Added an E2E accessibility gate in `e2e/core-journeys.spec.ts` covering:
  - submission: keyboard-invalid payer produces associated `role="alert"`, keyboard
    entry advances via Enter to Step 3 with live step status;
  - funding: keyboard opens the accessible funding dialog, focus moves inside, and
    Escape closes it returning focus to Fund;
  - settlement: keyboard opens the accessible Mark Paid dialog, focus moves inside,
    and Escape returns focus to Mark Paid;
  - governance: keyboard changes filter `aria-pressed` state and keyboard-blurred
    empty title produces an associated alert.
- Added focused unit regressions in `src/components/__tests__/MarkPaidButton.test.tsx`
  and `__tests__/PayerSettlementModal.test.tsx`.

## Fixtures, data sources, and authorization

The E2E gate uses a local Soroban JSON-RPC invoice fixture (valid Stellar addresses,
USDC token metadata, pending/funded status) plus a persisted WalletConnect session
for the connected role. No live contract state or funds are used. Existing
role/status/auth guards remain in the components: funding is shown only for a
connected non-payer/non-freelancer on a pending invoice, settlement only for the
payer on a payable invoice, and submission still requires a connected wallet.

## Observable behavior

| Case | Behavior |
| --- | --- |
| Normal | Visible labels/roles identify controls; errors are announced; dialogs expose names and modal semantics; focus enters dialogs and returns to the trigger after Escape. |
| Repeated | Reopening a dialog resets focus inside; repeated filter changes keep exactly one pressed tab; repeated form blurs keep a single associated error region. |
| Unauthorized | Role-gated actions are absent for mismatched wallets; gate does not replace component authorization checks. |
| Stale | Invoice status updates are in a live region; existing replay/session guards remain in transaction hooks. |
| Interrupted | Escape closes settlement/funding dialogs without submitting; PayerSettlementModal ignores Escape while `submitting`, and MarkPaid ignores Escape while `isPaying`. |

## Compatibility and migration

No API or storage migration. Dialog props and existing visible labels remain
compatible; new ARIA attributes are additive.

## Residual risk

- Automated role/name/focus assertions are not a substitute for a manual screen
  reader pass; the E2E gate does not execute live funding or settlement
  transactions end-to-end (it verifies dialog accessibility and submission review
  readiness).
- `PayerSettlementModal` is currently only referenced by stories/tests, not a
  production route; its new accessibility contract is covered by unit tests but not
  a live route journey.
- `FundConfirmModal` uses the shared focus trap with an inline `onClose` callback;
  rerenders can re-run its focus setup, though tests verify focus stays inside and
  returns on Escape. A future cleanup could memoize that callback.
- `useTransaction` signing overlay has dialog/status semantics but no focus trap
  because it is a non-interactive waiting state; wallet extension dialogs own focus
  while signing.
