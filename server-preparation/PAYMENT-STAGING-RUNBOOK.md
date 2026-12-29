# Isolated payment staging — deployment runbook

Status: repository implementation only. No external services have been configured by this document.

## 1. Provision an isolated test project

- Create a separate Cloudflare Pages staging project connected to this repository. Do not turn payment flags on at businesscheck.pages.dev.
- Use the reviewed exact staging origin https://businesscheck-staging.pages.dev. The payment sandbox deliberately rejects every other hostname, including preview deployment aliases, even if its environment and database marker are configured. A hostname change requires a reviewed code change and regression tests, not an environment-only override.
- Create a dedicated staging D1 database. Apply every numbered migration in database/ in ascending order, recording versions. Never copy production customer records.
- Bind only the dedicated staging database as DB, for both login and payments. Do not configure PAYMENT_SANDBOX_DB.
- Verify the database ID in the Cloudflare console before provisioning the marker. Only in the isolated staging database, execute: INSERT INTO payment_sandbox_environment (id,origin,purpose) VALUES (1,'https://businesscheck-staging.pages.dev','isolated_test_only'); Use this exact reviewed staging origin; do not substitute a hostname. The migration leaves this table empty by default. Never insert the marker in production. The marker and origin are defense in depth, not proof of physical isolation.
- Confirm staging login creates sessions in this same database. Never reuse production sessions or customer data.

## 2. Identity and environment

Configure a separate OIDC test client and register the exact staging callback. Store secrets only in the provider/Cloudflare secret settings.

| Variable | Staging value |
| --- | --- |
| CUSTOMER_AUTH_ENABLED | true only after identity setup |
| OIDC_LOGIN_ENABLED | true only after identity setup |
| OIDC_ISSUER | verified issuer |
| OIDC_AUTHORIZATION_ENDPOINT | verified authorization endpoint |
| OIDC_CLIENT_ID | staging client ID |
| OIDC_CLIENT_SECRET | secret |
| OIDC_REDIRECT_URI | https://businesscheck-staging.pages.dev/api/auth-callback |
| PAYMENT_SANDBOX_ORIGIN | https://businesscheck-staging.pages.dev |
| PAYMENT_SANDBOX_ENABLED | false until all prerequisites are verified |
| PAYMENT_SANDBOX_WEBHOOK_RECONCILIATION_ENABLED | false by default; true only for approved staging reconciliation while checkout is paused |
| STRIPE_TEST_SECRET | secret, sk_test_ prefix |
| STRIPE_TEST_WEBHOOK_SECRET | secret, whsec_ prefix, from the staging webhook endpoint |
| STRIPE_TEST_PORTAL_CONFIGURATION | staging bpc_ configuration ID |
| PAYMENT_SANDBOX_TIPS | false until tip tests |
| PAYMENT_SANDBOX_RECOVERY_ENABLED | false until authorized manual recovery tests |
| PAYMENT_SANDBOX_INSPECTION_ENABLED | false until authorized read-only provider inspection tests |
| PAYMENT_SANDBOX_DIAGNOSTICS_ENABLED | true only for staging administrator diagnostics |
| PAYMENT_SANDBOX_ADMIN_ENABLED | false until authorized admin tests |
| PAYMENT_SANDBOX_ADMIN_ACCOUNTS | JSON array of verified staging administrator account IDs; never customer-provided |
| PAYMENT_SANDBOX_POLICY | server JSON, example below |

Keep live email, AI and other optional services disabled unless separately tested. No live Stripe keys belong in this environment.

All sandbox billing, webhook, readiness, refund, fraud, provider inspection and recovery endpoints require the exact `CUSTOMER_AUTH_ENABLED=true` configuration, verified staging origin and database marker. Switching authentication off denies new requests even when a prior session cookie is still valid; it does not revoke the stored cookies or recall already-running requests. This emergency stop also pauses sandbox webhook processing, so review pending event delivery and reconcile before re-enabling. A suspended administrator must be removed from the private allowlist and their sessions revoked when access needs to be withdrawn. No provider credentials or account IDs belong in public source.

All payment administrative routes use the same strict account-ID allowlist (valid server-issued IDs, 1–128 characters). Invalid or missing configuration denies administrative access. Read-only readiness and reconciliation may deliberately remain available while sandbox checkout or administrative mutations are off, but still require enabled customer authentication, a current session, the diagnostics flag, and an allowlisted administrator. Refund approvals, fraud review operations and manual recovery additionally require the administrator enable flag; provider reads and recovery require their separate opt-in flags.

After staging login is working, an allowlisted administrator can visit /api/staging-readiness to check local configuration. It works before payments are enabled, does not expose secret values, and does not verify remote providers. An authorized staging administrator can also open /reconciliation-sandbox.html to inspect unresolved checkout, tip, refund, cancellation and recorded dispute queues. Queue views are read-only and reflect local records; they must never be treated as a complete dispute feed. For a single stored checkout, enable PAYMENT_SANDBOX_INSPECTION_ENABLED in staging and use /api/reconciliation-sandbox?kind=subscription&attempt=LOCAL_ATTEMPT_ID (or kind=tip). This reads the known Stripe test session only, never releases a reservation, and never guesses an unknown session. To test manual recovery, separately enable PAYMENT_SANDBOX_RECOVERY_ENABLED and PAYMENT_SANDBOX_ADMIN_ENABLED on staging. Inspect a known open test checkout confirmed expired and unpaid. Select Release verified expired reservation and explicitly confirm. The server fetches the provider session again, atomically expires the matching local reservation and writes a recovery audit record. Verify that no ledger entry or entitlement changed, that repeated recovery fails safely, and that a signed expiry webhook replay remains harmless. Missing or uncertain session IDs remain blocked for individual review. Disable recovery, diagnostics and inspection after the test. Never mark production ready on this result alone.

## 3. Stripe sandbox

Before enabling checkout, an allowlisted staging administrator can opt in to read-only Stripe price diagnostics. Keep `PAYMENT_SANDBOX_ENABLED=false`, temporarily set both `PAYMENT_SANDBOX_DIAGNOSTICS_ENABLED=true` and `PAYMENT_SANDBOX_INSPECTION_ENABLED=true` in the isolated project, sign in as the verified administrator, and open `/api/staging-readiness?stripePrices=1`. The response lists a fixed status for each configured test plan: `verified`, `invalid_policy`, `credentials_rejected`, `price_not_found`, `provider_rate_limited`, `provider_read_failed`, or `price_mismatch`. Invalid local configuration produces no provider calls. The inspection performs only test-price GET requests and never discloses credentials, provider IDs or raw provider errors; it creates no checkout, entitlement, or ledger record. `stripePriceReadVerified` checks only the configured prices, not checkout creation, webhook delivery or production readiness. Turn off both temporary inspection flags immediately after the diagnostic.

Stripe provider HTTP requests use `redirect: 'manual'` and reject non-success responses without following a redirect. Cloudflare Workers compatibility dates earlier than 2026-12-22 reject `redirect: 'error'` before sending the request unless explicitly opted in; see [Cloudflare Request redirect handling](https://developers.cloudflare.com/workers/runtime-apis/request/). No credentials may be forwarded to redirect destinations. Keep the deployed runtime compatibility date unchanged for this fix.

Stripe-hosted checkout URLs may use either `/c/pay/` or `/g/pay/`. Verify the exact `https://checkout.stripe.com` origin and the exact returned `cs_test_` session identifier in the path before returning the intact provider URL to the browser. Reject lookalike hosts, credentials, extra path segments, and mismatched session IDs. A rejected URL after a successful provider creation remains uncertain until the existing session is reconciled.

Trigger-backed payment, refund, dispute, fraud-decision and manual expiry-recovery writes confirm the exact returned record identifiers rather than requiring a total database change count of one. D1 may count the related ledger, billing and audit writes in the same statement. Missing or ambiguous confirmation is not a successful payment or refund response; inspect the stored record before retrying a potentially committed operation. The regression fixture uses fictional provider snapshots and disposable local D1; it does not replace real signed Stripe sandbox tests.

A new checkout reservation whose read-only price preflight fails can be recorded as `failed` (only if the outcome write succeeds). Any ambiguous result after checkout creation is requested remains `uncertain`, regardless of whether a session identifier was returned. This change never clears previously uncertain reservations. If a previous attempt has no verified provider session ID, reconcile Stripe's test request/session records before authorizing another attempt; do not manually delete or reclassify it based on the local price check alone.

Create sandbox products and monthly recurring USD prices; quantity 1, licensed, per-unit, no trial, no discounts, no automatic tax for this restricted test configuration. Use the two owner-approved new-purchase plans (Business $29/month and Business Pro $59/month). Professional is retired from new checkout and may remain in the private test policy solely to verify historical records, at its actual existing fixture amount and provider price. Do not alter historical price or subscription mappings merely to match launch pricing.

```json
{"enabled":true,"currency":"USD","interval":"month","prices":{"business":{"amountMinor":2900,"providerPriceId":"price_REPLACE_BUSINESS_TEST"},"business_plus":{"amountMinor":5900,"providerPriceId":"price_REPLACE_BUSINESS_PRO_TEST"}}}
```

Configure a sandbox customer portal with invoice history and payment method updates enabled, plan changes disabled, cancellation at period end and no proration. Verify provider response fields against the pinned 2025-08-27.basil API version.

Register a sandbox webhook at https://businesscheck-staging.pages.dev/api/stripe-webhook-sandbox for checkout.session.completed, checkout.session.expired, invoice.paid, invoice.payment_failed, customer.subscription.updated, customer.subscription.deleted, refund.created, refund.updated, charge.dispute.created, charge.dispute.updated, charge.dispute.closed, charge.dispute.funds_withdrawn and charge.dispute.funds_reinstated. Use the endpoint's own signing secret. Verify test-mode delivery and retry behavior. Do not subscribe the live Stripe account.

### Pause checkout without stopping verified event reconciliation

In isolated staging only, set `PAYMENT_SANDBOX_ENABLED=false` and, if deliberately approved, `PAYMENT_SANDBOX_WEBHOOK_RECONCILIATION_ENABLED=true` (exact string). This blocks new customer checkout, tip and portal sessions and the payment-gated refund/fraud routes; it does not cancel previously issued Stripe sessions, interrupt already-running requests, or stop provider-side renewals. Signed test events for existing records can still be received and reconciled, with the same origin, marker, authentication configuration, test credentials, policy, signature, identity and idempotency requirements. No new provider payment is initiated by the webhook. Keep the server-side policy and required secrets valid while reconciling.

The readiness response reports `paymentWebhookReconciliation` and `paymentWebhookReceipt` as configuration flags only; they do not certify successful delivery, provider connectivity or readiness for launch. The latter flag is true when either sandbox flag is exactly true. Set both flags false to stop new webhook processing. Disabling customer authentication also stops webhook receipt. Review missed events and verified provider records before restoring checkout. This setting never enables live billing or public registration.

## 4. Execute the test matrix

Enable PAYMENT_SANDBOX_ENABLED only on the isolated staging project when prerequisites are verified. Sign in with a test owner, then visit /payment-sandbox.html. Use only Stripe-provided test payment details. Do not enter real card data.

- Successful subscription: checkout attempt open then completed; matching activation, one ledger record, paid-through date and correct entitlement.
- Declined/abandoned checkout: no paid access; unresolved attempts require verified expiry or reconciliation. Do not simply delete attempts.
- Duplicate checkout and repeated webhook: no second subscription or ledger entry.
- Reconciliation-only: pause checkout with the opt-in above; deliver a signed test event for a pre-existing checkout or renewal, verify exactly one corresponding record, and verify replay, invalid signature, live-mode payload and new checkout/tip/portal rejection. Restore the default disabled reconciliation flag afterward.
- Test renewal: exactly one additional payment and consecutive paid period. Failed invoice does not erase already-paid access.
- Portal: correct customer invoices, payment method and cancellation at period end; plan changes disabled.
- Refund: visit /refund-sandbox.html, submit a test request as its purchaser, approve it as a separate authorized administrator, verify full refund and cancelled subscription before recording completion. Nonqualifying and partial refunds require manual review.
- Dispute: verify signed dispute observations, response deadlines, and duplicate handling. No dispute observation automatically changes account access or ledger balances.
- Fraud: visit /fraud-sandbox.html as an allowlisted staging administrator, confirm an independently reviewed test allegation and verify only the target test account loses access. Dismissed allegations must not restrict access.
- Tip: explicitly opt in to a one-time test tip; verify tip ledger only and unchanged subscription/usage. Enable PAYMENT_SANDBOX_TIPS only for this test.
- Unauthorized and cross-workspace attempts fail. Production origin must return 503 for all sandbox payment, webhook, refund, fraud, reconciliation and readiness API entry points, even if flags and a marker are misconfigured.
- Record test event IDs securely and verify D1 records, not just the browser redirect. Do not put secrets or payment identifiers into public documentation.

## 5. Remaining blockers before commercial launch

- Provider adapter mock tests for portal, refund, tips and subscription notices passed in the 291 application test run (all passed). Real sandbox end-to-end checks remain mandatory.
- Verify expired checkout recovery and normal-cancellation resubscription against real sandbox responses. Uncertain attempts without a verified session ID, previously cancelled subscriptions, and stale or out-of-order events still need manual reconciliation.
- Complete refund administration, dispute handling, production billing mode isolation and secure production configuration. Existing code deliberately rejects live keys.
- Approve actual customer prices, allowances, taxes, refund terms and cost limits.
- Verify deployed commit, migration state, login, database backups/restoration and public-site functionality.
- Keep the public membership dashboard read-only and checkout disabled until a documented release decision.

No external account access, fees, credentials, deployment or live payment activation are authorized or implied by this runbook.


## 6. Verified staging checkpoint — December 19, 2026

- GitHub main revision `3d83093c18b3a137558a6c85707d9c6a80262f9c` contains the UUID-compatible workspace/checkout metadata fix for subscription renewal and notices. The push workflows for mobile smoke tests (50465672027), database regression (50465672036), and AI endpoint tests (50465672080) all succeeded.
- Cloudflare's existing staging project showed a successful deployment of that exact revision, compiling Functions and publishing the approved 84 assets with `npm run build`.
- Read-only D1 checks in the database named `businesscheck-staging` found two completed checkout attempts, two initial activations, two payment ledger entries, no open or uncertain checkout attempts, zero recorded renewals, and one staging environment marker. A `cancel_scheduled` notice was recorded. These are aggregate observations, not a complete audit of each payment.
- Read-only Stripe sandbox subscription retrieval showed one active test subscription and one canceled test subscription. The staging billing table showed one active Professional record whose paid-through timestamp matched the active provider subscription and one free record without a linked subscription. The canceled subscription's paid-through date matched the recorded cancellation notice. The precise release mechanism was not independently established; the records do not prove an entire normal-cancellation sequence passed.
- The existing sandbox price actually observed for both subscriptions was USD 1.00 monthly; it is a test fixture, not an approved customer price. No real payment, credential change, data modification, or new checkout was performed during this check.

### Next unresolved payment test: real provider renewal

The two existing test subscriptions do not have a test clock attached. Review [Stripe Billing simulation documentation](https://docs.stripe.com/billing/testing#simulate-subscriptions) before creating or advancing a simulation. Preserve existing staging payment evidence, and do not finish a simulation containing records that must be retained.

**Important timing constraint:** `server-preparation/subscription-renewal.js` rejects `paidAt > now`, and migration 020 constrains `paid_at <= recorded_at`. A Stripe simulation advanced beyond the server's actual wall clock may therefore fail reconciliation even if Stripe correctly issues a paid invoice. The analogous notice guard also rejects future observations. Do not weaken these real-time protections, change the production clock, or write synthetic payment rows to force a passing result. Design an explicitly isolated simulation fixture with a provider-verified test clock and a separately scoped logical reconciliation time, if needed; preserve real-time signature validation and production isolation. Test clock behavior must be verified before relying on that approach.

Verify a real signed `invoice.paid` for the correct BusinessCheck checkout/subscription mapping, one new renewal and one ledger entry, the consecutive verified paid period, and replay idempotency. Then verify failed renewal, cancellation/resubscription, refund and other pending cases from the matrix. A synthetic webhook or a provider-only simulation without matched application records is not end-to-end proof. Keep real payments disabled.


### Read-only renewal clock diagnostic

While checkout is paused, and only in the isolated staging project, an allowlisted administrator may temporarily enable the existing PAYMENT_SANDBOX_DIAGNOSTICS_ENABLED and PAYMENT_SANDBOX_INSPECTION_ENABLED flags. Use the precise **local completed checkout attempt reference** from the known internal test purchase, not an arbitrary Stripe subscription or customer identifier. Open `/api/reconciliation-sandbox?kind=renewal&attempt=LOCAL_COMPLETED_ATTEMPT_ID`. No additional service is activated by this GET request. Unknown, inactive or unlinked purchases are not inspected. Disable the flags after inspection.

The server checks the local active billing/initial activation linkage, retrieves only the associated Stripe test subscription, and reports `no_test_clock` if the provider confirms no simulation relationship. For a clock-linked subscription it checks the exact customer, clock object and ready status, latest invoice association, recurring paid invoice, invoice payment, payment intent and captured card charge. It compares the existing pure renewal validator against actual wall time and the provider's verified frozen time, never accepting a browser-supplied timestamp. The Stripe API version remains pinned; see [test clock object](https://docs.stripe.com/api/test_clocks/object?api-version=2025-08-27.basil), [test clock retrieval](https://docs.stripe.com/api/test_clocks/retrieve?api-version=2025-08-27.basil), [subscription](https://docs.stripe.com/api/subscriptions/object?api-version=2025-08-27.basil) and [invoice](https://docs.stripe.com/api/invoices/object?api-version=2025-08-27.basil) reference fields.

`test_clock_validation_only` identifies a provider-verified simulated payment that fits the pure validator's logical time but not the wall-clock validator. `wall_clock_validation_passed` is likewise only validation evidence. Neither result certifies event signature, uniqueness, SQL trigger eligibility, restrictions, actual ledger writes, customer access or commercial readiness. No event ID, payment identifiers, personal details or credentials are returned. Provider mismatch, unsupported payment, changing local state and missing clock evidence remain manual-review outcomes. Normal production and sandbox webhook time/signature checks and database constraints remain unchanged. Do not use the diagnostic to advance a clock, write a future-dated renewal, or grant access. A separate disposable, test-only simulation and verified signature/ledger integration are still necessary for true provider end-to-end proof. The fixture uses mocked Stripe reads and migrated local SQLite; no actual test clock or provider payment is created.

