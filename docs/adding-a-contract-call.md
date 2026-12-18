# Adding a contract call

Use this checklist whenever a frontend change adds or changes a Soroban contract call.
The contract ABI is the source of truth; frontend call sites must stay in sync with it.

## Before editing

1. Confirm the function name, argument order, types, and result from the contract ABI or
   manifest. If an ABI manifest or conformance test has landed, use it. Otherwise use the
   pinned contract source at
   [`aa9b7c5`](https://github.com/Invoice-Liquidity-Network/ILN-Smart-Contract/blob/aa9b7c5/contracts/invoice_liquidity/src/lib.rs).
2. Decide whether the call is a read or a write. Reads belong in `src/utils/soroban.ts` or a
   query hook; writes need simulation, signing, submission, and confirmation handling.
3. Identify the UI action name used by `ExpectedTransactionAction` and the cache/query keys
   that should change after confirmation.

## Checklist

### 1. Builder and explicit ScVal types

- Add or update the transaction builder in `src/utils/soroban.ts`.
- Construct every argument with an explicit ScVal type. Do not rely on inferred types for
  financial values, IDs, timestamps, or hashes.
- Keep the argument order identical to the contract ABI.
- Preserve the source account, network passphrase, timeout, and simulation behavior used by
  neighboring builders.

### 2. Frontend types

- Add any request/result types required by the builder and call site.
- Use `bigint` for contract integers that can exceed JavaScript's safe integer range.
- Keep addresses and hashes as strings, and represent status enums with a narrow union.
- Add a fixture type only when the real contract shape is already known.

### 3. Signing preview

- Add the action to `ExpectedTransactionAction` in `src/utils/transactionPattern.ts`.
- Declare the exact argument type variants and human argument schemas.
- Give amounts a semantic token kind and pass the token metadata hint through
  `ExecuteOptions.invoiceToken`.
- Add the action to `TransactionPreviewModal` fixture tests so the human label, amount,
  timestamp, and raw-value expansion are verified.

### 4. Error mapping

- Add contract error codes to `src/lib/contract/errors.ts` when the contract can return a
  new code.
- Define a user-facing title, message, and remediation.
- Preserve wallet rejection and wrong-network classification; do not turn those into generic
  contract failures.
- Add a focused formatter or mapping test for each new code.

### 5. Idempotency

- Define the operation key in `src/lib/pending-transactions.ts` or the existing
  operation-key helper.
- Include the action and every argument that changes the operation's meaning.
- Ensure repeated clicks while the operation is pending return the existing in-flight result,
  and confirmed retries remain idempotent for the documented cache window.

### 6. Cache invalidation

- Add or update query keys in `src/hooks/queries/keys.ts`.
- Invalidate every query that can reflect the changed contract state.
- Prefer targeted invalidation over `invalidateQueries()` when the affected domain is known.
- Verify that the UI refreshes after confirmation, not merely after a wallet signature.

### 7. Tests

- Add builder tests for argument order and explicit ScVal types.
- Add preview-pattern tests for accepted and mismatched payload shapes.
- Add error-mapping tests, including unknown codes.
- Add idempotency tests for duplicate pending calls and confirmed replay.
- Add a component or hook test for the call site and cache invalidation.
- Add a Storybook state when the signing preview or transaction toast changes.

### 8. End-to-end verification

- Exercise the call against the intended testnet contract.
- Confirm the wallet receives one prompt, the transaction is submitted once, and the UI
  refreshes only after confirmation.
- Verify cancellation, wrong-network, duplicate pending, and failed/retry behavior.
- Capture screenshots or a GIF for UI changes and attach them to the PR.

## Worked example: `expire_invoice`

This example assumes the ABI defines `expire_invoice(invoice_id: u64)`. Confirm that signature
against the contract source before using it.

1. **Builder:** add `buildExpireInvoiceTransaction(invoiceId: bigint)` to
   `src/utils/soroban.ts`. Use `nativeToScVal(invoiceId, { type: 'u64' })` and add the
   contract call to a transaction built from the connected account.
2. **Types:** expose `expire_invoice` as an `ExpectedTransactionAction`; add a
   `TransactionArgumentSchema` named `Invoice ID` with kind `invoiceId`.
3. **Preview:** the preview shape is `['u64']`, and the modal renders `#<invoice id>` while
   retaining the raw argument in its expandable details.
4. **Errors:** if the contract adds `InvoiceAlreadyExpired`, map it in
   `src/lib/contract/errors.ts` with a remediation that tells the user the invoice is already
   terminal.
5. **Idempotency:** key the operation as `expire_invoice:<invoiceId>` so a second click for the
   same invoice cannot open another wallet prompt.
6. **Invalidation:** invalidate the invoice detail and invoice-list query keys after confirmed
   settlement.
7. **Tests:** assert the builder emits one `u64`, the preview accepts the exact shape, the
   error maps to the expected remediation, duplicate pending calls coalesce, and the invoice
   query refreshes after success.
8. **E2E:** expire one testnet invoice, verify the state transition and no duplicate transaction,
   then retry cancellation and wrong-network cases.

## Review gate

A contract-call PR is not ready until the checklist is complete or each intentionally omitted
item is explained in the PR description. Link this document from the PR's
"Contract call changes" section.
