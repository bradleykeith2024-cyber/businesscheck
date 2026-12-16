# Production launch gate

Repository CI is not proof of a working live deployment. Complete the following in staging before accepting paying customers. Keep all optional services off until their individual checks pass.

## Cloudflare Pages and D1

- Verify the Pages project uses the intended repository and production branch.
- Use a separate staging D1 database, bound as DB; never copy customer data into staging.
- Back up existing databases before applying pending numbered SQL migrations in ascending order. Record applied migrations. Do not reset an existing database.
- Verify schema and foreign keys on D1, and practice restoration in staging.
- Confirm the AI binding and actual Pages deployment status.

## Customer identity

Keep CUSTOMER_AUTH_ENABLED and OIDC_LOGIN_ENABLED disabled until a managed OpenID Connect provider is configured. Set OIDC_ISSUER, OIDC_AUTHORIZATION_ENDPOINT, OIDC_CLIENT_ID and OIDC_REDIRECT_URI. Store OIDC_CLIENT_SECRET as a Cloudflare secret, not in source control.
For the current Pages hostname, the exact callback is https://businesscheck.pages.dev/api/auth-callback. Use a separate registered callback for staging.

Test registration, verified email, repeat login, account recovery through the identity provider, logout, expired sessions, workspace isolation, role restrictions, data export and deletion. Do not automatically import prototype browser records.

## AI cost control

Keep CUSTOMER_AI_ENABLED disabled until the identity and AI bindings work and CUSTOMER_AI_POLICY contains approved per-plan limits, request rate limits, estimated request costs and the global spending ceiling. Verify failed authentication cannot call the provider. Remove the shared TEST_PASSWORD prototype access from commercial production. Do not promise unlimited usage or activate overage charges.

## Website leads and appointments

Keep WEBSITE_LEADS_ENABLED and WEBSITE_BOOKING_ENABLED disabled until migrations 013–015 and private owner controls work on D1. Test public publishing, required consent, request rate limits, conflicting appointment slots, tenant boundaries and manual contact history.

## Scheduled email

Migrations 016 and 017 must be applied before automation. Deploy workers/booking-email-worker.js and workers/lead-email-worker.js as distinct scheduled Workers with the correct DB binding. Initially keep both sending flags false. Add a cron trigger only after staging tests; a suggested starting cadence is every 15 minutes.

Booking Worker: BOOKING_EMAIL_ENABLED, BOOKING_EMAIL_FROM, BOOKING_EMAIL_DAILY_LIMIT, RESEND_API_KEY.
Lead Worker: LEAD_EMAIL_ENABLED, WEBSITE_LEADS_ENABLED, LEAD_EMAIL_FROM, LEAD_EMAIL_DAILY_LIMIT, LEAD_EMAIL_PUBLIC_ORIGIN, LEAD_WITHDRAWAL_SECRET, RESEND_API_KEY.

The relevant Pages Functions must use matching non-secret feature settings and appropriate secrets, including the same lead withdrawal signing secret. Generate a unique strong signing secret and store it privately. Verify the sender domain and provider terms. Establish a combined spending budget for both Workers; the separate caps are not a shared platform limit. Start with controlled test recipients. Verify consent, revocation, duplicate claims, disabled settings and uncertain delivery before permitting live sending. Provider acceptance is not confirmed delivery.

## Billing

Checkout remains disabled until a payment provider, approved prices, usage limits and refund terms are finalized. Use hosted checkout, signed webhook verification, idempotent reconciliation and a customer billing portal. Test subscription activation, renewal, cancellation, failed payments, refunds and disputes in sandbox. Never activate a paid entitlement from a browser redirect. Optional tips must remain separate from entitlements.

## Release decision

Record the deployed commit, migration versions, configuration checks, test runs, backup/restore evidence and rollback plan. Verify the live site on desktop and mobile. Launch to a small pilot only after account, data and cost protections pass. Keep unverified features labeled unavailable. Do not collect money until checkout, customer access and refund handling are verified.

External setup remains unverified; repository access does not grant Cloudflare, identity-provider, email-provider or payment-provider administration.
