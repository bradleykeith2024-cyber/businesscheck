# Combined BusinessCheck AI release plan — December 21, 2026

The owner approved the prices and included monthly usage below for launch preparation, an initial $25 estimated monthly platform AI/search spending-reservation ceiling after provider verification, and an invitation-only pilot of up to three external service businesses at no charge. These decisions do not enable checkout, actual provider spending, public registration or any participant's access. No participant has been identified or enrolled by this change.

## 1. Approved launch preparation

| Plan | Monthly USD | Total users per workspace | AI requests | Web searches |
| --- | ---: | ---: | ---: | ---: |
| Free | 0 | 1 | 20 | 3 |
| Professional | 15 | 1 | 200 | 30 |
| Business | 39 | 5 | 500 | 100 |
| Business Plus | 79 | 20 | 1000 | 200 |
| Enterprise | Custom quote | Custom | Custom | Custom |

The included counts are shared per workspace, reset on the first of each calendar month UTC, and a web-search request also consumes one AI request. Counts are not purchasable credits. When an applicable count, rate or budget limit is reached, service pauses without automatic charges. Tips remain optional with no effect on access. Any changes to these terms require review. The public schedule is shown before commercial launch; actual server allowances are governed by verified configuration, not the public page.

The 14-day initial subscription satisfaction guarantee, first qualifying refund's two-month paid-access cooldown, second qualifying refund's permanent account restriction, and separately reviewed abuse enforcement remain subject to final terms, applicable consumer rights and manual review of questionable flags. Do not enable automatic live charging or present payment or refund terms as legally reviewed. Before launch, confirm tax obligations and separately approve detailed checkout disclosures, cancellation, privacy, refund and support terms.

## 2. Provider cost control

The application currently uses Cloudflare Workers AI's Llama 3.3 70B FP8 Fast model, caps output at 2048 tokens, and uses Tavily basic search. Published reference rates checked December 21: [Workers AI model pricing](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/) ($0.293 per million input tokens and $2.253 per million output tokens; context window 24,000); [Tavily rate](https://www.tavily.com/pricing) ($0.008 per credit on pay-as-you-go) and [basic-search credit use](https://help.tavily.com/articles/6938147944-basic-vs-advanced-search-what-s-the-difference). [Stripe US payment pricing](https://stripe.com/pricing) lists 2.9% + $0.30 per domestic card transaction; [Stripe Billing](https://support.stripe.com/questions/changes-to-the-stripe-billing-starter-and-scale-plans) identifies a separate standard 0.70% billing-volume rate.

Illustrative conservative reservations: $0.015 per AI request and $0.010 additional per web search. The model's published rates applied to 24,000 input and 2048 output tokens imply about $0.01165 before overhead and free allocations; the application can reject oversized context or provider requests. Actual invoices, plan-specific allowances, free-tier constraints, provider changes, VAT/taxes, disputes, other infrastructure, email, support and refund costs are not established by this estimate. Do not treat the reservation cap as a provider-invoice guarantee.

| Plan | Maximum estimated monthly AI/search reservation | Illustrative Stripe payments + Billing fee* | Remainder before other costs |
| --- | ---: | ---: | ---: |
| Free | $0.33 | $0.00 | -$0.33 |
| Professional | $3.30 | $0.84 | $10.86 |
| Business | $8.50 | $1.71 | $28.79 |
| Business Plus | $17.00 | $3.15 | $58.85 |

*Conservative cent-rounded estimate at 3.6% + $0.30; actual separate fees and account contract may differ. This is not profit or a prediction. Free usage is subsidized and must be tightly bounded.

The server-only CUSTOMER_AI_POLICY.example.json contains approved plan counts and illustrative estimated per-request/workspace reservations. Its platformCeiling is deliberately null so the runtime validator rejects it. Do not install it as-is. The owner approved an initial $25 estimated global monthly reservation ceiling (25000000 micros) conditional on controlled provider verification. Measure actual test usage and provider usage limits, confirm no unforeseen paid account commitments, and enter a complete policy with that ceiling only in the appropriate environment after explicit activation approval. No provider expenditure is authorized by this plan. Use no additional paid services until independently approved. Initial rate-limit example is six requests per minute per verified account; validate before deployment. Enterprise limits require an individual quote, and no implicit enterprise allowance or entitlement is granted.

The staging-only launch readiness dashboard reports configuration alignment for test prices, plan allowances, workspace and global estimate capacity, provider binding presence, seats and isolated pilot flags. It does not return credentials or internal budgets, call providers by default, or mark production ready. The global estimate checks confirm the intended $25 ceiling and that it covers one fully utilized standard plan, not concurrent customers or actual provider invoices. The existing $1 sandbox fixture intentionally may not match the commercial schedule; do not overwrite existing test subscriptions or classify a price mismatch as a failed provider payment. The test-price diagnostic remains separately opted-in and read-only.

## 3. Billing verification

Latest established code evidence: merge 48cdc5c832be0326b6df522b831a4c88518e591e passed [AI endpoint tests](https://github.com/bradleykeith2024-cyber/businesscheck/actions/runs/50760235846), [database regression](https://github.com/bradleykeith2024-cyber/businesscheck/actions/runs/50760235905), [mobile smoke](https://github.com/bradleykeith2024-cyber/businesscheck/actions/runs/50760235900), and Cloudflare staging and production deployment status checks. The earlier [live monitor](https://github.com/bradleykeith2024-cyber/businesscheck/actions/runs/50753220270) passed 42/42 probes before that merge. These checks do not prove every authenticated or provider workflow.

The PAYMENT-STAGING-RUNBOOK.md records two completed test checkout attempts, two initial activations and ledger entries, and no open/uncertain attempts at its December 19 checkpoint. An active $1 test subscription and a canceled test subscription were observed. Subsequent controlled webhook reconciliation was recorded in FIRST-CUSTOMER-PILOT.md. These are historical test-mode observations, not proof of current provider state.

| Verification | Required evidence before paid launch |
| --- | --- |
| Test price and portal | Authorized inspection of all intended test prices and portal options, with amount, currency, interval and sandbox isolation confirmed |
| Initial payment and denial | Real signed test-mode successful and declined checkout/idempotent activation; no entitlement on browser redirect or failed charge |
| Renewal and failure | Real signed renewal aligned to provider subscription, correct paid-through period and ledger; replay, payment failure and stale event safety |
| Expiry and cancellation | Verified expired/unpaid checkout recovery, cancellation at period end, normal resubscription and reconciliation of any uncertain attempts |
| Refund, dispute and tip | Full qualifying and nonqualifying/partial test cases, reviewed restrictions with isolation, signed dispute handling, separate voluntary test tip, no tier changes from tip |
| Live integration | Implement and independently verify a distinct production payment adapter and mode gate. The present Stripe adapter deliberately rejects live keys. No production checkout, test-key reuse, actual card charges or live billing activation from this runbook |
| Terms, tax, cost and approval | Approved pricing/allowances recorded; independently reviewed tax and customer terms, provider spend limits, backup restoration, privacy and final launch approval still required |

Use the existing restricted test environment and tests in PAYMENT-STAGING-RUNBOOK.md. Do not weaken timestamp or signature controls to force a test-clock renewal. Never create an actual payment, attempt live billing or switch external account settings without specific authorization. The combined code changes are read-only diagnostics and public launch-preparation information, not execution of the real sandbox matrix.

## 4. No-charge pilot (up to three external businesses)

First use existing controlled test accounts and fictional data to recheck deployment, identity isolation, backup restoration, privacy export/deletion review, session revocation, actual handset and feedback administrator gating. Verify the latest staging deployment and stop optional AI, payment, automated email, leads and booking services for the initial pilot. The sandbox payment tests are a separate isolated phase; their flags do not need to be enabled simultaneously with the pilot. The staging readiness dashboard now distinguishes local no-charge pilot configuration (identity, invitation-only admission, privacy flag, feedback administrator configuration if enabled, and paused optional services) from commercial test price and payment readiness. Leave prototype AI, payment inspection, test administration and tips disabled alongside checkout, reconciliation and sending for this phase; read-only local diagnostics may remain enabled. A passing local pilot configuration does not prove account isolation or authorize an invitation.

Pick three consenting owner-operated service businesses from trades such as lawn care, cleaning, painting, handyman or detailing. Begin with one. Record consent privately; confirm the verified sign-in email directly with the participant without requesting passwords. Add only the agreed emails through the separate, private CUSTOMER_EXTERNAL_PILOT_EMAILS list after gates pass and the specific invitation is approved. CUSTOMER_EXTERNAL_PILOT_ENABLED stays off until then. The server rejects more than three external addresses, duplicates, overlaps with internal testers, non-staging origins, missing isolation marker, disabled privacy, or enabled optional services at new sign-in. Keep the existing internal test accounts distinct; never add external customers to the internal test list. Do not rotate addresses to bypass the pilot limit. Withdrawals and phase changes require scoped session revocation; a flag change alone does not revoke existing sessions. Never publish any participant data.

Each participant should create a fictional business profile, customer, quote and job, sign out and back in, verify persistence, and provide voluntary feedback (no real customer details, no money, no external dispatch). Confirm that mobile controls work. Stop the pilot upon identity/isolation/recovery failures and follow the existing scoped withdrawal procedure. Expand to no more than three external participants only after the first passes. A successful pilot does not authorize live billing or registration.

## 5. Release decision

- Approved: standard monthly prices and initial per-workspace included AI/search counts; $25 estimated ceiling after provider verification; initial no-charge pilot scope.
- Implemented: schedule consistency and read-only diagnostic checks; CI regression fixtures.
- Pending: fresh actual provider test matrix; provider spending authorization and observed costs; production billing mode integration; final tax/customer terms; actual handset, live authenticated privacy/withdrawal and production-specific recovery acceptance; specific consenting external participants; explicit paid launch approval.
- Keep public registration and live billing closed. Keep new pilot optional services off until their individual gates pass. Never substitute configuration flags or automated CI for real end-to-end proof.

### Latest verified evidence — December 21, 2026

- Main revision `c4b4740e2335704d2dda0832cd31b5b038f15414`: AI endpoint tests, database regression, mobile browser smoke and canonical deployed revision workflows all report success. The isolated staging Pages deployment displayed the same commit, and the second controlled account successfully loaded its fictional customer workspace.
- The full fictional remote D1 recovery drill [50632331683](https://github.com/bradleykeith2024-cyber/businesscheck/actions/runs/50632331683) passed both its local verification and remote execution jobs, restoring 49 tables, 113 schema objects and 32 migrations and invalidating restored sessions. See DATABASE-RECOVERY.md for scope and caveats. Production-specific recovery and incident reconciliation remain open.
- The staging internal invitation list is stored as a Cloudflare secret. Its full existing value was not visible, so no invitation overwrite or session revocation was attempted. The controlled live withdrawal gate remains open; maintain existing invitations until a verified, exact restoration path is available. No external admission, paid AI, live billing, public registration or additional spending is authorized.
