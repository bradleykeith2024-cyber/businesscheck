# Production launch gate

Repository CI is not proof of a working live deployment. Complete the following in staging before accepting paying customers. Keep all optional services off until their individual checks pass.

## Cloudflare Pages and D1

- Verify the Pages project uses the intended repository and production branch. For a new isolated staging Pages project, set root to the repository root, build command to npm run build, and build output directory to dist. The explicit public asset list in scripts/build-pages.mjs excludes migrations, server-only modules, tests and internal runbooks. Keep functions/ at the project root, outside dist. Test this build on staging before changing existing production settings. See https://developers.cloudflare.com/pages/configuration/build-configuration/ and https://developers.cloudflare.com/pages/functions/get-started/.
- Never publish the repository root as static output. Verify the generated build and browser imports in CI, then confirm that /database/ and internal runbooks are not served as source files by the staged site. Check the actual production build settings separately.
- Use a separate staging D1 database, bound as DB; never copy customer data into staging.
- Back up existing databases before applying pending numbered SQL migrations in ascending order. Record applied migrations. Do not reset an existing database.
- Verify schema and foreign keys on D1, and practice restoration in staging. Follow DATABASE-RECOVERY.md and the local backup-recovery regression test; a local rehearsal alone is not a remote restore.
- Confirm the AI binding and actual Pages deployment status.

## Customer identity

Keep CUSTOMER_AUTH_ENABLED and OIDC_LOGIN_ENABLED disabled until a managed OpenID Connect provider is configured. Set OIDC_ISSUER, OIDC_AUTHORIZATION_ENDPOINT, OIDC_CLIENT_ID and OIDC_REDIRECT_URI. Store OIDC_CLIENT_SECRET as a Cloudflare secret, not in source control.
For the current Pages hostname, the exact callback is https://businesscheck.pages.dev/api/auth-callback. Use a separate registered callback for staging.

For controlled internal testing only, `CUSTOMER_PILOT_EMAILS` is a private JSON array of verified internal tester addresses (maximum 100). External participants use the separate `CUSTOMER_EXTERNAL_PILOT_EMAILS` private list (maximum three distinct addresses with no internal overlap) and `CUSTOMER_EXTERNAL_PILOT_ENABLED=true`, only after individual consent, owner approval and all no-charge pilot gates in COMBINED-LAUNCH-PLAN.md pass. Begin with one participant. External admission requires the isolated staging hostname, matching OIDC callback and sandbox origin, verified isolation marker, enabled identity and privacy controls, and paused optional services. See `pilot-admission.js` for the runtime checks. Do not put external participants in the internal list, rotate addresses to bypass the limit, or commit real addresses. Default admission is denied before provisioning; removal prevents new login but does not invalidate existing sessions. Revoke existing sessions separately. Public registration remains closed.

### Withdraw pilot access (owner-approved operation)

1. Confirm the participant's verified identity and the exact server-side account ID privately; the stored signup email is not necessarily the provider's current email. Do not identify a target from a browser-supplied account ID or guess from a display name.
2. Remove the participant's verified email from the intended environment's pilot allowlist. Confirm the updated deployment is active and fresh login is denied before relying on the change. If urgent access containment is needed, keep the customer service closed until both admission and session withdrawal are verified.
3. On the independently verified database for that environment, inspect the count of the confirmed account's unrevoked, unexpired sessions only. With separate owner authorization, execute the scoped parameterized statement `UPDATE account_sessions SET revoked_at=? WHERE account_id=? AND revoked_at IS NULL AND expires_at>?`, binding the current Unix time in seconds, the verified account ID, and the same time. Check the number of affected rows and recheck that none remain. Do not expose session tokens, revoke other accounts, delete customer data, or apply a fraud restriction merely for withdrawal.
4. In a controlled staging rehearsal, verify a previously issued cookie can no longer access the session, workspaces or documents APIs, while another invited account still works. A new invitation must require a new verified login; revoked cookies must remain invalid. Document only non-sensitive results. Account data remains retained under the separate privacy process.

The allowlist and revocation are separate operations, not an atomic access switch; requests already in flight are not recalled. This is a manual procedure, not a new administrative API. Rehearse with fictional records before real pilot withdrawal.


Keep WORKSPACE_PRIVACY_ENABLED off until migration 032, the owner-only export, and manual deletion-request review are verified; see WORKSPACE-PRIVACY.md. Do not treat pending requests as completed deletion.

Test registration, verified email, repeat login, account recovery through the identity provider, logout, expired sessions, workspace isolation, role restrictions, data export and deletion. Do not automatically import prototype browser records.

## AI cost control

Keep CUSTOMER_AI_ENABLED disabled until the identity and AI bindings work and CUSTOMER_AI_POLICY contains approved per-plan limits, request rate limits, estimated request costs and the global spending ceiling. Verify failed authentication cannot call the provider. Both chat authorization and the owner membership dashboard use the same policy validation: the policy must contain a free plan, nonnegative integer plan allowances, and positive integer request costs, platform ceiling and rate limit (all safe integers, including combined AI and search cost). A malformed or incomplete policy returns 503 for authenticated AI requests and suppresses advertised allowances; an explicitly configured zero plan allowance remains valid and denies usage. These are estimated reservation costs, not a guarantee of the provider invoice amount. Remove the shared TEST_PASSWORD prototype secret from commercial production and staging. The shared-password route additionally requires `PROTOTYPE_AI_ENABLED=true` and is denied whenever customer authentication, pilot admission or OIDC login is enabled. Keep `PROTOTYPE_AI_ENABLED` unset in both deployed customer environments; use it only for an isolated non-customer prototype with synthetic data. When customer AI is disabled, requests on customer deployments must return HTTP 503 before any AI or web-search provider calls. This intentionally disables old password-based AI generation on the customer-facing preview; the non-AI workflows remain available. Configuration removal is still a separate owner-approved operation. Do not promise unlimited usage or activate overage charges.

Rate-limit admission requires a successful D1 write returning the exact scope, window and count. A confirmed full window returns HTTP 429; failed or ambiguous rate storage returns HTTP 503 without calling AI or search, exporting workspace data, or changing a deletion request. The same helper protects both privacy and AI APIs. A fixed-window cap is per verified account and purpose, not a rolling-window quota; it does not replace monthly spending reservations. The combined workspace and platform spending reservation likewise requires the exact returned request identity before either provider is called. Confirmed allowance exhaustion returns HTTP 429; unrelated database failures and missing, wrong or ambiguous reservation results return HTTP 503, without exposing storage errors. An uncertain write may already have reserved allowance, so do not automatically retry the reservation or reverse its counters.

## Paid team feature gate (provisional)
 
`CUSTOMER_TEAM_PLAN_REQUIRED=true` enables atomic server-side plan checks for creating and accepting team invitations. Until plan assignments are approved, leave it unset in the invitation-only pilot; do not treat an unset flag as commercial entitlement enforcement. The existing proposed feature map permits the Business and Business Plus plans only. Enterprise has no implicit grant. The billing record must be active and paid through a future date; active permanent restrictions or paid cooldowns deny paid invitation operations. Owner authorization and plan checks are part of the same SQL write, so a downgrade blocks acceptance of an outstanding invitation. Owners can still inspect and cancel invitations and manage existing access. When the gate is enabled, `CUSTOMER_TEAM_SEAT_LIMITS` must also be a valid explicit JSON object containing only integer `business` and `business_plus` total-seat limits (1–1000). No default limits are assumed; missing or invalid configuration denies invitation creation and acceptance. The owner counts as a seat, unexpired pending invitations reserve capacity, and cancellation or expiry releases it. Acceptance rechecks active membership count atomically and does not double-count its pending invitation. Existing memberships are not automatically removed if a limit is reduced; an over-cap workspace cannot add members. The owner membership dashboard reports configured limits and pending seats. New administrator promotions also require a current eligible paid plan, valid capacity configuration, active membership count within the cap, and no active paid restriction on either the owner or target; the check is part of the same SQL update. Owners retain read, demotion and removal controls even if payments lapse or configuration is missing. This gate does not suspend existing members or administrators after downgrade and does not enforce every paid feature. Approve tier limits and an existing-member downgrade policy before commercial registration; do not silently delete memberships or customer data. Test the flag in isolated staging with synthetic billing records, not real transactions, before production activation.

## Website leads and appointments

Keep WEBSITE_LEADS_ENABLED and WEBSITE_BOOKING_ENABLED disabled until migrations 013–015 and private owner controls work on D1. Test public publishing, required consent, request rate limits, conflicting appointment slots, tenant boundaries and manual contact history.

## Scheduled email

Migrations 016 and 017 must be applied before automation. Deploy workers/booking-email-worker.js and workers/lead-email-worker.js as distinct scheduled Workers with the correct DB binding. Initially keep both sending flags false. Add a cron trigger only after staging tests; a suggested starting cadence is every 15 minutes.

Booking Worker: BOOKING_EMAIL_ENABLED, BOOKING_EMAIL_FROM, BOOKING_EMAIL_DAILY_LIMIT, RESEND_API_KEY.
Lead Worker: LEAD_EMAIL_ENABLED, WEBSITE_LEADS_ENABLED, LEAD_EMAIL_FROM, LEAD_EMAIL_DAILY_LIMIT, LEAD_EMAIL_PUBLIC_ORIGIN, LEAD_WITHDRAWAL_SECRET, RESEND_API_KEY.

The relevant Pages Functions must use matching non-secret feature settings and appropriate secrets, including the same lead withdrawal signing secret. Generate a unique strong signing secret and store it privately. Verify the sender domain and provider terms. Establish a combined spending budget for both Workers; the separate caps are not a shared platform limit. Start with controlled test recipients. Verify consent, revocation, duplicate claims, disabled settings and uncertain delivery before permitting live sending. Provider acceptance is not confirmed delivery.

## Billing

Checkout remains disabled until a payment provider, approved prices, usage limits and refund terms are finalized. Use hosted checkout, signed webhook verification, idempotent reconciliation and a customer billing portal. Test subscription activation, renewal, cancellation, failed payments, refunds and disputes in sandbox. Never activate a paid entitlement from a browser redirect. Optional tips must remain separate from entitlements.

## Staging setup order

1. Open the Cloudflare dashboard, create a separate Pages project connected to this repository, configure npm run build and dist, and record its exact hostname and deployed commit.
2. Create a separate D1 database and bind it as DB in staging only. Apply all numbered migrations (currently through 032), recording applied versions. Verify the actual database ID before any writes. Follow the isolated payment runbook for the staging marker.
3. Configure a managed OIDC test client and the exact callback for that hostname. Set pilot allowlist privately; enable customer authentication and pilot admission only for invited test addresses.
4. Verify /account.html, the complete sign-in/logout flow, and workspace persistence using fictional records. Enable PILOT_FEEDBACK_ENABLED and set PILOT_FEEDBACK_ADMIN_ACCOUNTS only after checking owner access and the separate administrator account. Keep AI, automated mail and payments disabled initially.
5. After setting the diagnostic flag and allowlisted staging administrator account as described in PAYMENT-STAGING-RUNBOOK.md, open /launch-readiness.html. Treat the page as local configuration evidence only, not provider connectivity or production approval.

## Small customer pilot

Start with one to three invited small service businesses after staging, privacy, account isolation and cost protections pass. Test desktop and mobile sign-in, automatic selection of a single workspace, profile save and reload, customer management, quote preparation and jobs. Ask testers to use fictional records until data protection and deletion are verified. Keep payment, email automation and AI disabled until their independent release gates pass. Collect feedback and resolve blockers before requesting payment or inviting more customers.

## Release decision

Record the deployed commit, migration versions, configuration checks, test runs, backup/restore evidence and rollback plan. Verify the live site on desktop and mobile. Launch to a small pilot only after account, data and cost protections pass. Keep unverified features labeled unavailable. Do not collect money until checkout, customer access and refund handling are verified.

External setup remains unverified; repository access does not grant Cloudflare, identity-provider, email-provider or payment-provider administration.

## Canonical revision check

A successful Cloudflare build does not establish which revision the canonical host serves. Pages builds validate the injected CF_PAGES_COMMIT_SHA against the actual Git checkout, then write a public release-info.json containing only the public repository SHA. The generated _headers entry prevents browser/CDN caching of that marker. Local builds without the Pages environment write a null revision; this cannot pass the live check. See [Cloudflare build environment variables](https://developers.cloudflare.com/pages/configuration/build-configuration/) and [static response headers](https://developers.cloudflare.com/pages/configuration/headers/).

The Canonical deployment revision GitHub workflow checks the pages.dev production and staging hosts and both custom domains against the exact main commit, with bounded retries while deployment propagates. It follows only the exact www-to-apex HTTPS redirect, makes no authenticated requests and transmits no customer data; it is separate from application/API smoke tests. Do not treat a build, preview URL, or revision marker as proof of authentication, configuration, provider testing, data isolation or production readiness. Investigate a mismatch before relying on a deploy; never switch to a preview alias to bypass origin restrictions. If a newer main commit supersedes the checked revision, rely on the newer workflow. 
