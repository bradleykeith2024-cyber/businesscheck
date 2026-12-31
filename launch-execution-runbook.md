# BusinessCheck AI — controlled launch execution runbook

**Your business. Understood. Improved. Growing.**

This is an internal execution checklist, not a claim of production readiness or an instruction to enable paid services. Tracking issue: #64; workstreams #57–#63.

## Current launch path — owner decision, December 28, 2026

Proceed directly toward commercial release without admitting free external pilot testers. External pilot recruitment, enrollment, feedback collection and expansion are **skipped, not completed**; leave external pilot admission disabled and do not send any pending pilot invitation or follow-up. Test with the existing authorized controlled accounts and fictional records only. Retain all internal acceptance, recovery, security, support, commercial billing, refund, privacy, cost and owner-approval gates. Skipping a pilot is not permission to charge customers, spend money, modify production data or activate paid AI, public registration or live billing. Pilot-specific historical drafts below are archived, not current launch material.

## Release order and acceptance

1. **Autopilot (#57):** prove owner-only access, explicit approve/postpone/restore, no duplicate pending tasks, one recorded review per day, revision-conflict recovery, persistence across reload, and no externally executed effects. Background scheduling remains off until a bounded, idempotent server-side worker with a kill switch and private staging evidence exists.
2. **AI Advisor (#58):** verify the draft derives from evidence, goal, approved task counts and focus. Do not include customers' names, contact details, individual records or competitor free text. Mock provider acceptance first. Real provider connectivity and consumption remain separately gated; workspace and global reservation must be enforced server-side. Approved initial planning ceiling: $25 estimated per month after verification, not permission to incur expense.
3. **Website Builder (#59):** test layouts, themes, input escaping, preview sandbox, valid contact links, mobile rendering, save/reload and HTML export. Never publish automatically. Public lead form needs verified tenant-bound routing, consent, rate limits, spam controls and no secrets in HTML. Explicit owner confirmation is required to publish; self-hosted export is available first.
4. **Onboarding (#60):** as owner, save a fictional profile, open customers/quotes/finances, open health dashboard, observe insufficiency honestly, review growth goal, then save a website draft. As member/viewer, confirm restricted tools aren't offered. Verify narrow screens and keyboard navigation. Record real results, not guessed completion.
5. **Controlled internal acceptance (#61):** use separate existing authorized controlled owner accounts and an ordinary member test to confirm account isolation, create/reload only fictional records, test revision conflicts, verify logout and anonymous protected APIs; keep registration closed, no paid AI, no live payments, no external notification delivery. Test feedback and withdrawal with authorized access. No external free-pilot recruitment or admission. Record actual internal test dates, redacted results, failures and fixes; do not claim external validation or store personal details in the public repo.
6. **Launch readiness (#62):** run database, AI endpoint, responsive browser and live revision checks; compare test pricing and allowance policy, check Stripe sandbox flags and signed test webhook reconciliation, support routing, DNS and DMARC reporting, export and account isolation. Obtain separate approval before paid provider calls, live checkout or opening public registration. Preserve clear membership terms, dispute/refund review, published cost limits and abuse protections. No additional spending.
7. **Customer acquisition (#63):** use truthful preview landing page and owner-reviewed drafts. Prepare truthful commercial launch material for suitable small service businesses and free acquisition channels; do not imply external pilot feedback or active paid features. No unsolicited sending from this runbook, paid advertising, contact harvesting or claims of results.

## Internal acceptance walkthrough (fictional data, controlled test account)
- Sign in; personalize business profile and choose correct workspace.
- Save fictional customers and follow-up dates. Create and record a fictional invoice payment/expense in the legitimate workspace workflow; never actually transact.
- Review Health Dashboard: record evidence percentage; insufficient data must be honest. Use two completed reporting months when checking momentum.
- Save goal; compare a manually verified public competitor observation or fictional sample labeled as such; approve one internal task, postpone another, restore it, save today's review; refresh/reload and check persistence.
- Select an advisor focus, prepare a draft; do not submit it if provider use is not enabled/approved.
- Save website draft and preview all layouts. Download HTML and check call/text/email actions, no real publishing.
- Verify sign-out and role/tenant isolation via authenticated controlled accounts and anonymous endpoint tests.
- Log pass, fail, blocked and evidence separately. Resolve failures before commercial activation; collect optional internal feedback after controlled acceptance.

## Release communication drafts (not sent; pilot materials archived)

**Landing-page headline:** Your business. Understood. Improved. Growing.

**Supporting copy:** A clearer view of your small service business. Track customers, finances, opportunities and a practical growth plan in one workspace. Review recommendations, decide what to improve and build your business website.

**Pilot invitation draft**

Subject: Invitation to try BusinessCheck AI

Hi [business contact],

BusinessCheck AI is being built for small service businesses that want a clearer view of daily operations and practical next steps for growth. We are preparing a limited, no-charge pilot and would welcome your feedback if you are interested.

The pilot includes business-management tools, a health dashboard with explainable recommendations, an owner-controlled roadmap, and a private website builder. Some AI and automation features are still being tested and may be unavailable. There is no paid subscription required for this pilot.

If you would like to be considered, reply to support@businesscheckai.com. We will confirm eligibility and access details before onboarding.

BusinessCheck AI | Your business. Understood. Improved. Growing.

**Follow-up draft (only for approved recipients and where appropriate):** We wanted to check whether you were interested in trying the limited BusinessCheck AI pilot. If not, no action is needed. Reply if you would like details or would prefer not to receive a follow-up.

## Owner approval gates

No public registration, real provider usage or live billing may be switched on by routine implementation. Never send outreach or publish a customer site based only on a recommendation. Stop when reserved spending, new third-party transmission, external business admission or irreversible actions need consent. If a workstream is blocked, continue independent safe preparation and report the blocker. Record actual test results in linked issues.


## Isolated scheduling and staged approvals

The review entry point in `workers/autopilot-staging-worker.js` is not a deployed Worker, a cron registration, or a public endpoint. Production Pages only receives the shared deterministic snapshot module.

Before an isolated scheduled execution is approved, verify the physical staging D1 binding and existing `isolated_test_only` marker separately. Configure an explicitly approved, distinct staging Worker with no provider bindings, an explicit kill switch (`AUTOPILOT_STAGING_ENABLED`, off by default), exact sandbox origin, internal test-only identity settings and a JSON list of at most three controlled workspace/owner ID pairs. Never put real identifiers into repository issues or commits. Disable external admission and every optional service flag. Existing open-tool monitoring permission is not enough: the fictional owner must explicitly allow private daily reviews. A review can only write a snapshot (one UTC day, max 30); simultaneous manual review, pause or edit must win the revision race. Do not register a schedule or enable a Worker without separate owner approval. A staged trigger test is still pending, and code deployment to Pages is not evidence it ran.

## Owner approval packet (separate decisions, all pending)

| Decision | Evidence required before requesting approval | Default |
|---|---|---|
| One isolated staging scheduled review | Confirm distinct D1 identity/marker, controlled owner/workspace, explicit owner opt-in, all optional services off, test idempotence and restore kill switch | Do not install trigger |
| Real AI connection | Mock succeeds; exact paid provider estimate, server-side budget/rate/allowances verified, no history/profile by default for Advisor | No real provider or spend |
| Website publishing | Owner reviews exact public details and destination/privacy notice, tenant routing, consent, spam controls, unpublish and browser tests | Export locally only; lead intake off |
| Controlled internal acceptance | Controlled real-account isolation and logout, feedback access, privacy/export, withdrawal and observed no-charge behavior | No external admissions or sends; external pilot skipped |
| Test billing/provider inspection | Isolated staging role and key formats, signed mock reconciliation, explicit scope and test restoration | No actual provider call |
| Live billing and public registration | Review commercial terms, refund/support route, test checkout/webhook, recovery and privacy, cost guardrails, release sign-off | Disabled |
| Outreach | Review exact recipients, message, channel and follow-up permission | Drafts only |

## Support, data and payment acceptance record

- Support primary contact: support@businesscheckai.com. Before release verify the real mailbox receives/replies to a controlled approved test; verify Google domain/MX, SPF, DKIM and DMARC monitoring and check report destination. This run does not send mail and current delivery/DNS is not established by repository checks.
- Review support requests with an owner-controlled queue: access issue, billing/refund question, incorrect business data, export/deletion request, bug report. Acknowledge and verify the workspace and ownership through authenticated channels; never ask for passwords, card numbers, OAuth tokens or private exports over email. Deletion requests require manual review and are not automatic deletions. No promise of a resolution SLA until it has been approved.
- Historical early preparation pricing (superseded, not an offer): Free $0, Professional $15, Business $39 (5 users), Business Plus $79 (20 users), Enterprise custom. The December 29 approved launch catalog is Free $0, Business $19 (5 users), Business Pro $49 (20 users), prices before applicable tax. Workspace AI request/search quotas respectively 20/3, 200/30, 500/100, 1,000/200; web search uses an AI request too. No credit packs, overage purchases or mandatory tips. Actual live checkout remains off. Review applicable terms, refund and abuse policy before charging; do not treat legitimate refund requests as abuse. Manual review required before permanent restrictions.
- The local test suite uses fictional records, synthetic sessions, SQLite and mock providers. It can prove application-level tenant/role checks, revision conflict, data export scope, manual deletion workflow, logout, disabled provider and billing gates, and publication denial. It cannot prove deployed OIDC identity, physical D1 isolation, real Stripe event delivery, DNS, actual support response or external customer consent. Track those as blocked until evidence is available.

## Acquisition preparation — reusable drafts, not sent or published (pilot-specific drafts archived)

**Landing-page subheading draft:** Know what needs attention, choose your next improvement, and manage business growth in one place. Designed for small service businesses. The current preview includes private workspaces and planning tools; AI provider access, background scheduling and hosted customer publishing are not yet generally available.

**Free channel checklist:** Owner-reviewed educational posts about follow-ups, service pricing and record quality; a fictional screenshot demo of the health dashboard; a business website checklist; appropriate local business group participation under its rules. No claimed results, fake testimonials, unsolicited bulk messaging or paid ads.

**Social draft:** Your business. Understood. Improved. Growing. BusinessCheck AI is building practical tools for small service businesses: organize records, review business health, plan improvements and create a private website draft. We are preparing a controlled no-charge pilot. Contact support@businesscheckai.com to learn more; invitations are individually reviewed.

**Qualification rubric:** Small service business with an owner who wants to improve record-keeping, follow-up or website clarity; willing to test with fictional data first and provide voluntary feedback. No minimum revenue claims or automatic enrollment. Ask for consent before collecting any contact information or using feedback publicly. Store only approved contact channel, stage, next action and consent status in private authorized storage; never commit names or emails to GitHub.

**Pilot follow-up questions (unsent):** Which daily business task is hardest? Did the health score explain missing evidence? Was the next step understandable? Could you save and preview your website? What was confusing? Would you choose to continue? Feedback is voluntary; do not imply answers affect eligibility.

## Direct commercial activation sequence (not approved or enabled)

- [ ] Exact current release revision; passed post-upgrade closed-state monitor and application/database/mobile regression; resolve any onboarding record-verification warning and repeat controlled account acceptance.
- [ ] Confirm isolated staging migration 034, production's exact migration history and database identity, recovery point and non-destructive plan; separately approve the production migration only when ready.
- [ ] Verify actual commercial catalog/terms and entitlements, tax/business registration status, Stripe test-mode checkout and signed webhook reconciliation, refund execution safeguards and reserves, privacy/export and support; no actual charge in verification.
- [ ] Confirm AI policy and actual provider cost/limits, including server-side reservation cap; separate approval for a bounded real provider test and any commercial paid AI activation. No spending without approval.
- [ ] Obtain explicit approval for exact production live configuration, including rollback/disable plan, public registration and live billing; verify readiness and activation with narrow, non-customer-mutating checks. Use truthful launch communications only after individual authorization for publishing/sending.

No external participant evidence is required by the new path. Any unresolved technical, compliance or payment gate remains a blocker. Record pass/fail/pending evidence in #64; do not treat a skipped pilot as passed.

## Live refund execution gate (implementation, not enabled)

- Migration 034 introduces an immutable, one-attempt-per-payment execution ledger. Apply only the pending migration after local D1 verification, an isolated staging rehearsal, confirmed bindings, backup/recovery evidence and separate owner approval. No remote migration is run by CI.
- Before enabling paid checkout, configure and verify the independently protected refund-request, refund-admin, live webhook and refund-execution gates, restricted Stripe permissions, actual reserve coverage and operator cancellation/reconciliation procedures. The exact eligible catalog now uses the owner-approved December 29 revision: $19 Business / $49 Business Pro monthly prices; the older preparation figures above are historical, not a live checkout offer. Review current membership page and policy together before launch.
- An authorized operator reviews the existing request, confirms the original eligible full card payment, and separately verifies cancellation of the matching subscription using the authorized Stripe account. The execution endpoint will not cancel subscriptions, send money for partial/renewal/disputed payments, or permit the purchaser to execute their own refund. The execution action requires exact explicit consent and independently enabled configuration. No customer-facing execution control exists.
- Submission is not completion. Only signed, verified provider reconciliation may mark a qualified refund completed, restore free entitlement, and apply the satisfaction-refund policy. An uncertain or reserved attempt must be individually reconciled with Stripe and the durable ledger; never re-submit it or remove a reservation to get around a lost response. Stripe API v1 idempotency keys may expire after at least 24 hours (https://docs.stripe.com/api/idempotent_requests); the local immutable reservation remains.
- Stripe documentation for exact original-charge refund parameters: https://docs.stripe.com/api/refunds/create. No real provider operation or spending is authorized by this implementation.

### Administrator refund console
The unlinked no-index `/refund-admin-live.html` shell accesses only the same-origin authenticated, allowlisted administrator queue. The read-only list never includes provider references; an individual non-self approved candidate may show the exact local payment/subscription references only when execution is configured. No provider reads occur in this view. Existing reserved/submitted/uncertain records expose only their operational references for authorized reconciliation. Separate approval never submits money, and the execution form requires the operator's manual cancellation confirmation plus the exact typed action. The server verifies cancellation independently. If an action is unconfirmed, no repeated submission is made; refresh and reconcile the original record first. Static page deployment is not an enabled admin service.

## Guarded production 032 → 034 release preparation

This is implementation only. The new manual workflow `.github/workflows/production-upgrade-034.yml` is not a deployment or authorization to change production. Isolated staging already completed 033/034 and controlled-account post-repair acceptance passed. The current approved commercial catalog is Free $0, Business $19/month (5 seats), Business Pro $49/month (20 seats). Older pilot pricing/drafts are historical.

1. Review and merge only the tested code, confirm exact main revision and all applicable CI. Run `verify-only` with no cloud credentials; confirm guarded fixtures and disposable D1 rehearsal pass.
2. Before any remote dispatch, separately configure a new protected `production-d1-upgrade-034` GitHub environment with required owner reviewer, main branch only, administrator bypass disabled; confirm exact production database/account privately. Never reuse staging or old initializer credentials. Store only the verified production IDs and a separately authorized short-lived D1 credential in its encrypted environment secrets (`PRODUCTION_D1_ID`, `PRODUCTION_CF_ACCOUNT_ID`, `PRODUCTION_CF_D1_TOKEN`); check scope/expiration, then revoke/delete the temporary token and secret after the approved operations. Do not expose IDs, values, recovery bookmarks or individual records in public logs/issues.
3. Dispatch `plan` against exact approved main SHA only with owner-reviewed protection. It checks the distinct production and staging inventory, exact 32-history and 48 existing table inventory, all record counts, absence of a sandbox marker, FKs and a fresh recovery point; no migration is performed. Capture run ID and recovery timestamp privately. Stop if any check fails or the token expires.
4. Separately obtain explicit owner authorization and a genuine protected quiet maintenance window (no application or automated writes). Confirm previous successful protected plan run ID on exact same main SHA, select `apply`, enter exact confirmation **UPGRADE businesscheck-production TO 034**, and attest the quiet window. The protected job requires independent owner review. It repeats identity, recovery and all count checks, then applies only pending 033/034 once and checks 34 ordered migrations, old counts, absent marker, all three empty new tables, new named indexes/triggers and foreign keys. It does not activate any commercial flags.
5. On failed/uncertain apply or postcheck, stop without automatic retry, restore or further changes. Inspect ordered history and actual schema privately, preserve the recovery evidence and seek explicit approval for any recovery. A quiet-window attestation is operational, not a programmatic lock; matching counts do not prove identical existing row contents. Additive migration bytes are pinned and tested; no data correction is part of this procedure.
6. After a verified upgrade, revoke the short-lived credential, remove only its environment secret, confirm canonical/closed-state and authorized production workflows; then separately review Stripe test/live configuration, refund reserves, privacy/support and approved AI limits. Public registration and all live charges remain disabled until an explicit final go-live decision.

No production plan, apply, environment creation, credential issuance or activation is inferred from a code review.
