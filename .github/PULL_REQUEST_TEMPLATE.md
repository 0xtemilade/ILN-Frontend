## Summary

<!-- What does this PR do and why? Provide a brief summary of the overall goal — link to context (issue, design doc, discussion). -->

## Related Issue

Closes #

## Complexity

<!-- Pick one. Helps reviewers gauge how much time to set aside. -->

- [ ] Trivial
- [ ] Medium
- [ ] High

## Type of Change

<!-- Check all that apply. -->

- [ ] Feature
- [ ] Fix
- [ ] Docs
- [ ] Perf
- [ ] Test

## Contract call changes

<!-- Required for any PR that adds or changes a Soroban contract call. -->

- [ ] Not applicable
- [ ] I followed the [contract call checklist](../docs/adding-a-contract-call.md)
- [ ] Builder, explicit ScVal types, preview shape, errors, idempotency, cache invalidation,
      tests, and E2E verification were reviewed

## Detailed Changes & Rationale

<!-- Describe the specific changes made and why. For multi-part or non-trivial PRs, break down changes by feature, component, or task. -->

### 1. Key Changes

-

### 2. Implementation Details

-

## Files Changed Summary

<!-- Optional summary list of created, modified, or deleted files to aid review. -->

- **Created**:
- **Modified**:
- **Deleted**:

## Breaking Changes

<!-- Does this PR introduce breaking API, configuration, or data format changes? -->

- [ ] No breaking changes
- [ ] Yes (describe impact and migration steps below):

## Screenshots

<!-- Required for any visual/UI change. Before/after side-by-side is ideal. Delete this section if there's no visual change. -->

## Test Coverage

<!-- What did you add or run to verify this works? -->

- [ ] Unit tests added/updated (`npm test`)
- [ ] E2E tests added/updated (`npm run test:e2e`)
- [ ] Storybook stories added/updated for new/changed components
- [ ] Manual testing completed
- [ ] Coverage thresholds maintained (90% lines/functions, 80% branches)

## Accessibility

- [ ] Keyboard tested: Yes
- [ ] Keyboard tested: No / Not applicable

## Checklist

- [ ] Code follows project style guidelines (`npm run lint`)
- [ ] Self-review completed
- [ ] Comments added for complex logic
- [ ] Documentation updated (README, DESIGN.md, architecture docs) if needed
- [ ] No new console warnings or errors
- [ ] All tests passing locally
- [ ] **Mock-Replacement Verification**: If this PR claims to close a "replace mock", "implement real", or "wire live" issue, I have verified that the specific mock pattern (e.g. `Math.random()` fake hash, in-memory mock mutation, unused signer parameter, `MOCK_*` stub) is genuinely removed in the diff, and any status docs match the code.
- [ ] **Linked-Issue Behavior Verification**: Confirmed that the actual behavior change described in the linked issue is present in the PR diff, not just that CI is green.
