# Payment integration and launch gate

Status: sandbox implementation is committed. Provider account setup, remote credentials, actual sandbox transactions and commercial activation remain unverified.

## Deployment order

1. Establish an isolated Cloudflare Pages staging project and D1 database, then apply the numbered migrations and provision its staging marker as described in [the staging runbook](PAYMENT-STAGING-RUNBOOK.md).
2. Configure verified OIDC login for staging; create separate purchaser and administrator test accounts. Verify workspace isolation and session revocation.
3. Configure Stripe test prices, the restricted portal and signed webhook delivery. Keep test secrets in Cloudflare secret settings, never the repository. Do not use live keys.
4. Use the authorized staging readiness endpoint and complete the real sandbox test matrix. Record the deployed commit, test results and migration versions.
5. Resolve uncertain checkouts, disputes, nonqualifying refund workflows, account deletion and other release blockers. Review tax, consumer rights, pricing and AI cost limits before approval.
6. Implement and independently test the production payment configuration, separate from staging. Do not enable commercial checkout until all production release criteria are verified.

## Payment principles

Provider-hosted checkout and billing portal only; BusinessCheck never handles card data. The server selects approved prices and verified workspace identity. Signed webhooks are reconciled with current provider state, and billing mutations are recorded atomically with unique event and payment identifiers. Browser redirects never grant entitlements. Optional tips are separate one-time payments with no extra benefits. No mandatory AI credit purchases or overage charges.

## Pilot launch checklist

- [ ] Cloudflare staging deployment and isolated database confirmed.
- [ ] Backup and restoration exercised.
- [ ] Verified login and administrator permissions confirmed.
- [ ] Test pricing and plan allowances reviewed.
- [ ] Actual Stripe sandbox checkout, renewal, cancellation, expiry, refund, portal and tip flows verified.
- [ ] Failed, disputed and uncertain payments reconciled safely.
- [ ] Production payment integration and independent live-mode release gate implemented.
- [ ] Public pricing, terms, privacy notice, refund policy and support contact approved.
- [ ] Production cost caps and authentication verified.
- [ ] Release approved before accepting payment.

Repository tests alone do not satisfy these boxes. See [production launch gate](PRODUCTION-LAUNCH.md). The provisional Stripe integration does not authorize spending, account creation or activation of live transactions.
