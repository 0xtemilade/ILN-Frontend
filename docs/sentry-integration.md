# Sentry Error-Tracking Integration

_Addresses Issue #706 — production error tracking for faster incident detection, with source maps, severity-appropriate alerting, and CSP violation feed integration._

---

## Why Sentry

Prior to this integration, ILN-Frontend had **no production error tracking**. Detection of a runtime incident depended entirely on user reports or a manual check of Vercel function logs — a gap that the game-day exercise (Issue #704) confirmed adds 15–45 minutes to detection time for a SEV-1 transaction-signing incident.

Sentry provides:
- Real-time error aggregation with full stack traces (including minified Next.js builds, thanks to source map upload)
- Custom alerting with per-route severity thresholds
- A unified detection pipeline alongside CSP violation reports (Issue #24)

---

## Package

`@sentry/nextjs` is the official Next.js SDK. It instruments both client and server runtimes and integrates with the Next.js build pipeline for automatic source map upload.

The package was added to `dependencies`:

```json
"@sentry/nextjs": "10.78.0"
```

Version 10 is required. Next.js 16 builds with Turbopack, which does not run webpack plugins: version 9 skips source map upload under Turbopack and does not list Next.js 16 as a supported peer. Version 10 uploads from Next's `runAfterProductionCompile` hook instead.

---

## Configuration Files

Sentry is initialized through the Next.js instrumentation files, which Turbopack and webpack both load. Nothing depends on webpack injecting a config file.

| File                          | Role                                                                                                      |
| ----------------------------- | --------------------------------------------------------------------------------------------------------- |
| `instrumentation-client.ts`   | Initializes the browser SDK before hydration and reports router transitions                               |
| `instrumentation.ts`          | `register()` loads the config for the current server runtime; `onRequestError` captures request errors     |
| `sentry.server.config.ts`     | Node.js runtime (API routes, server components)                                                           |
| `sentry.edge.config.ts`       | Edge runtime                                                                                              |
| `src/lib/sentry-config.ts`    | Options shared by all runtimes (DSN, sampling, PII scrubbing) and the `initSentry` guard                   |
| `src/lib/errorTracking.ts`    | `reportError()` sends handled errors to the SDK with browser, OS and wallet tags                          |
| `app/global-error.tsx`        | Reports errors that crash the root layout                                                                 |

`initSentry` does nothing when `NEXT_PUBLIC_SENTRY_DSN` is empty or the SDK is already initialized, so local development runs without Sentry unless you set a DSN.

Do not add a `sentry.client.config.ts`. The SDK injects that file into webpack builds, which would initialize the browser SDK a second time.

The browser sends events directly to the DSN's host, so `buildPageCsp` in `src/lib/security/csp.ts` (applied per request by `proxy.ts`) adds that origin to the page CSP `connect-src` directive.

---

## Alert Configuration

### Transaction-Signing Path (SEV-1 trigger)

Any error touching the Soroban transaction-signing flow pages immediately rather than aggregating:

- **Routes monitored:** `/i/[id]` (invoice detail / signing prompt), `/api/sign-transaction`, `/api/submit-transaction`
- **Alert rule:** Error count ≥ 1 on any of these routes within a 1-minute window → PagerDuty / Slack `#sec-incidents`
- **Rationale:** A single error on the signing path in production is either a genuine bug or an active incident. There is no acceptable threshold above zero.

### General Error Budget

| Severity | Condition | Action |
|---|---|---|
| P1 | Any new issue type on signing path | Immediate Slack `#sec-incidents` + PagerDuty page |
| P2 | Error rate > 1% of sessions | Slack `#frontend-alerts` |
| P3 | New issue type unrelated to signing | Daily digest email to frontend team |

### CSP Violation Feed Integration

CSP violations are not forwarded to Sentry yet: the app has no `/api/csp-report` endpoint and the policy sets no `report-uri`. Use Sentry's security endpoint for the project (_Settings → Security Headers_) when adding one.

---

## Environment Variables

Add the following to `.env.local` (development) and Vercel project settings (production):

```bash
# Required
NEXT_PUBLIC_SENTRY_DSN=https://<key>@<org>.ingest.sentry.io/<project-id>
SENTRY_ORG=invoice-liquidity-network
SENTRY_PROJECT=iln-frontend
SENTRY_AUTH_TOKEN=<token-from-sentry-settings>   # for source map upload at build time

# Optional — disables tracing in non-production environments
NEXT_PUBLIC_SENTRY_ENVIRONMENT=production  # or staging / development
```

The `SENTRY_AUTH_TOKEN` is a CI secret — add it in Vercel project settings under _Environment Variables_ and restrict it to the **Production** and **Preview** environments. Never commit it.

---

## Source Maps

`withSentryConfig` uploads source maps at the end of `next build` when `SENTRY_AUTH_TOKEN` is set. The CI `build` job passes the `SENTRY_ORG`, `SENTRY_PROJECT` and `SENTRY_AUTH_TOKEN` repository secrets; GitHub does not expose them to pull requests from forks, so those builds skip the upload. This means stack traces in Sentry show the original TypeScript source lines rather than minified output.

Source maps are **deleted from the build output after upload** (`deleteSourcemapsAfterUpload: true`), and browser source maps are not generated at all without a token, so they are never publicly downloadable.

---

## Verifying the Integration

After deploying with the Sentry config active:

1. Open the app in a browser with the console visible.
2. In the browser console, run `setTimeout(() => { throw new Error('test-event') })`.
3. Navigate to the Sentry dashboard → _ILN Frontend_ project → _Issues_.
4. Confirm the `test-event` issue appears within 30 seconds.
5. Click the issue — verify the stack trace resolves to TypeScript source lines (confirms source maps are working).
6. Delete the test event from Sentry.

For the alert rules, verify by triggering a test alert from Sentry's _Alerts_ → _Send Test Notification_ on the signing-path alert rule.

---

## Rollout Checklist

- [ ] Add `@sentry/nextjs` to `package.json` and run `pnpm install`.
- [ ] Initialize the SDK in `instrumentation-client.ts` and `instrumentation.ts` (see [Configuration Files](#configuration-files)).
- [ ] Update `next.config.ts` with `withSentryConfig` wrapper (committed in this branch).
- [ ] Add `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN` to Vercel project settings.
- [ ] Configure alert rules in Sentry dashboard (P1 signing-path, P2 general error rate).
- [ ] Verify integration in staging (step-by-step above).
- [ ] Update `incident-response.md` Section 6.1 to reference Sentry as a detection mechanism (done in this PR).

---

## Related

- [Incident Response Process](./incident-response.md)
- [Game-Day Exercise Report](./game-day-exercise-report.md)
- [Compromised Dependency Playbook](./compromised-dependency-playbook.md)

---

## Admin Audit Logging (Issue #918)

Every privileged action on `/admin` and `/admin/flags` is emitted as a Sentry event via `src/lib/auditLog.ts`. This provides a queryable, accountable trail for incident investigation.

### What is logged

| Surface | Event | Trigger point |
|---|---|---|
| `/admin` | `protocol.pause_requested` | Admin clicks Pause/Unpause button |
| `/admin` | `protocol.pause_confirmed` | Admin confirms in the dialog |
| `/admin` | `protocol.pause_succeeded` / `_failed` | Contract call resolves |
| `/admin` | `protocol.unpause_*` | Same lifecycle for unpause |
| `/admin` | `governance.execute_requested` / `_confirmed` / `_succeeded` / `_failed` | Execute ready proposals flow |
| `/admin` | `token.approve_submitted` / `_succeeded` / `_failed` | Approve token form submission |
| `/admin` | `token.remove_requested` / `_confirmed` / `_succeeded` / `_failed` | Remove token flow |
| `/admin/flags` | `flags.viewed` | Admin wallet mounts the flags panel |

### Querying in Sentry

All events carry three custom tags queryable in **Discover** or the Issues search bar:

```
admin_audit.action:protocol.pause_confirmed
admin_audit.actor:G<wallet-address>
admin_audit.page:/admin
```

Example Discover query to pull a full admin session audit trail:

```
admin_audit.actor:G<ADDRESS> AND admin_audit.action:*
```

### Design constraints

- **Fire-and-forget**: `logAdminAction` never throws. A Sentry failure produces a `console.warn` but never blocks or crashes the UI.
- **No secrets**: the `actor` field is the admin wallet address (public on-chain identity). Private keys, API tokens, and env var values are never included.
- **Fingerprinting**: events fingerprint on `[admin_audit, action]` so repeated identical events group in Sentry rather than flooding the issue list.
- **Level `info`**: admin audit events are not errors. They use `level: 'info'` so they appear in Discover/Performance but do not trigger P1/P2 error-rate alerts.
