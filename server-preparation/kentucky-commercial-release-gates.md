# Kentucky-first commercial release — operator readiness checklist

Scope confirmed December 30, 2026: Kentucky customers first; expand to
reviewed jurisdictions later. No external free pilots. Current catalog:
Free $0, Business $19/month, Business Pro $49/month, plus applicable tax.
A taxable KY example is $20.14 and $51.94 gross respectively. No exemption
or out-of-state rule is implied by these examples.

This is a release checklist, not deployment authorization or an instruction
to make live provider requests. Production signup, billing, paid AI and
unattended external actions remain off until release is separately verified.
Use fictional records and disposable local D1 first. Do not install these
unnumbered SQL proposals on existing remote databases.

## Owner decision — December 30, 2026

The owner elected to defer the optional detailed **sandbox** Stripe Tax
report as a pre-launch checkpoint. The two existing controlled sandbox
payments and full gross refunds were observed, while the detailed report
had not populated. Do not recreate either transaction, infer a verified
tax report, or mark the tax-report rehearsal passed. Review the existing
report when available; its delayed availability alone is not a launch gate.
This decision does not waive real-customer refund reconciliation, applicable
tax obligations, provider and operator safeguards, independent production
readiness gates, or separate activation approval. No production flags or
accounting controls are changed by this decision.

## Production database baseline and guarded 035 package

The protected production 034 apply completed on December 29 (Actions run
52510440176, protected production apply success). The separate isolated
remote recovery drill passed (50632331683). December 30 direct read-only
Cloudflare inspection confirmed production has exactly 34 ordered recorded
migrations ending in 034, no Kentucky release tables, zero checkout/payment
records and zero active sessions at the instant of review. Do not re-run 034.
A zero session count is not a quiet-window attestation; authentication or
other writes must still be paused and reviewed separately.

The guarded 035 candidate combines only the five pinned live-compatible
SQL proposals into a single generated D1 migration
`035_kentucky_commercial.sql` in a temporary migration directory alongside
the exact 34 original files. It excludes the sandbox-only refund completion
proposal. The source proposals stay in place for existing fictional fixture
tests. The ordinary 034 workflow must not be rerun against a 035 database.
The package compares schema definitions and history, old table counts, empty
new tables, zero payment activity, no sandbox rows, no current login/session,
foreign keys and a recent recovery bookmark. The candidate changes no flags.
Its protected workflow requires a new owner-reviewed main-only environment,
short-lived credentials, a successful same-commit plan, explicit exact
apply confirmation and an actual quiet window. Do not use old initializer
or staging credentials; no automatic retry, restore or change of activation
flags. The workflow is offline-only in pull requests.

## Independent pre-release gates

- [ ] Verify Kentucky sales-tax account status, assigned filing frequency and
  first deadline, classification of the actual offering and customer sourcing.
  Confirm county pre-commencement occupational questionnaire applicability/
  submission separately from its later annual tax return/payment. Do not
  assume the annual deadline authorizes business commencement. Sources:
  https://revenue.ky.gov/Business/Sales-Use-Tax/Pages/default.aspx and
  https://www.pulaskigov.com/wp-content/uploads/2018/10/ord-220_28-1.pdf.
- [ ] Verify exact production provider account, catalog, tax behavior, saved
  customer address digest, support for Kentucky-only pre-payment restriction,
  no automatic renewal charge while held, account/customer/tenant binding and
  release handling. No fee-bearing preview, live charge or tax reversal as a
  rehearsal. Prior controlled sandbox examples already demonstrated gross
  payment and refund; do not recreate them just to obtain a new receipt.
- [ ] Finish exact 035 migration verification and protected production plan/apply;
  review rollback/recovery evidence on separate disposable data. Live refund completion proposal is **not** the
  sandbox completion proposal; do not combine them. No production migration
  or merge inferred from green unit tests.
- [ ] Confirm operator eligibility, session assurance, least-privilege keys
  and independent authorization for both provider-write and local accounting
  boundaries. Bind allowlists privately; no credentials, raw addresses or
  report exports in commits. Review workflow wiring before exposing endpoints.
- [ ] Confirm production support, privacy/deletion/export, backup recovery,
  restricted AI spend, security and status monitoring against exact current
  revision. An isolated staging version can differ from canonical production;
  do not overwrite staging just to make deployment hashes match.
- [ ] Confirm controls remain closed when any precondition is absent, and
  document an explicit production activation plan and kill-switch ownership.

## Draft-only renewal workflow

The indefinite hold must remain in place. The authenticated operator adapter is only reachable in the draft through
the independent default-closed operator endpoint; no scheduler exposes it. A held invoice is first verified
against the exact original subscription, Kentucky billing evidence, period,
catalog and approved ceiling. A single guarded database claim reserves
finalization and audit. Finalization must retain auto-advance disabled.
Before an independent payment claim, re-read the exact open invoice,
payment intent and verified method, and revalidate account/session and
refund/risk/ownership state. Any ambiguous provider outcome is marked for
individual reconciliation; never repeat an ambiguous finalize/pay request.
An eventual signed paid event, not the operator response, owns entitlement.

Remaining: controlled provider rehearsal for both plans, controlled operator interface/release rehearsal, supervised recovery and
alert delivery for incomplete and uncertain attempts,
and reviewed production configuration. Do not enable automatic renewal
collection merely because an initial payment passed.

## Draft-only tax refund accounting

A signed provider event and read-back must establish the full gross refund
on the exact original approved first purchase, a canceled subscription and
the exact account/charge/payment/invoice. A monetary observation is not
completion. Partial, renewal, dispute, zero-tax and unapproved cases require
individual handling; no legacy no-tax fallback.

An authorized distinct operator reviews the actual matching Stripe Tax
refund report in the expected account. Private configuration contains only
the exact audited report reference, invoice and refund IDs, negative base,
tax and gross amounts, region/currency, reviewer and verification timestamp.
No raw report or customer identifiers should be placed in comments/logs.
A separate authenticated completion adapter re-reads provider state and
writes the exact receipt and existing refund policy in one transaction.
A signed replay is acknowledged only with matching durable completion and
current provider proof. No monetary-only webhook acknowledgement.

The separate privileged draft execution adapter uses two independently
confirmed operator actions: cancel the exact subscription with no final
invoice/proration, then refund the original paid invoice PaymentIntent
for the exact gross amount. It requires authenticated account/allowlist,
current approved first purchase, original account/customer/tenant linkage,
no renewal release or risk, one exact invoice, one exact subscription and
no pending invoice items, with an immutable claim/audit before each provider
write and fresh proof after claiming. Missing/paginated/conflicting lists,
any other invoice or subscription, and ambiguous responses remain manual
review cases; no automatic retry. This deliberately narrow policy avoids
cancellation's effects on other finalized invoices. Already canceled
subscriptions qualify only after independently confirming the same exact
cancellation after approval. The original signed event and separate
tax-report receipt still control completion; no separate manual Tax API
reversal is initiated. References:
https://docs.stripe.com/api/subscriptions/cancel and
https://docs.stripe.com/tax/invoicing/refunds.

The dedicated adapter now has local SQLite regression coverage for separate
cancellation/refund claims, gross amount, operator distinction, concurrent
claims, mismatched provider lists, post-claim session revocation, ambiguous
provider calls and the read-only uncertain-state monitor. The fictional
refund submission leaves the paid ledger and restrictions unchanged pending
signed monetary evidence and independently verified tax reversal.

Remaining: real controlled sandbox provider rehearsal of the new adapter,
review of production tax-report receipt handling and correction paths (not waiting for the optional sandbox report), protected operator endpoint deployment and controlled authentication rehearsal,
independent supervised recovery/alerting, and final production readiness. The
completion adapter itself does not issue a refund, tax reversal or provider
write. The draft execution adapter requires an independent disabled-by-default
operator endpoint and per-action allowlist.

## Protected operator API and monitoring

The draft same-origin POST `/api/ky-commercial-operator` requires the independent
master gate and allowlist, an authenticated account, per-action allowlist,
strict small request shape, explicit confirmation, rate reservation, and
all underlying execution/receipt controls. No credentials, refund receipt
data, payment method or amount may be supplied by a client. The monitor is
independently gated, bounded and read-only except for the route rate counter;
it reports incomplete, uncertain, expired and mismatched renewal/refund
attempts, initial Checkout hold/reconciliation failures, and externally initiated observations without granting payment
permission. It never retries or mutates reconciliation state. The hold scan
requires the separate default-closed LIVE_KY_HOLD_MONITOR_ENABLED flag, the
same monitor allowlist and authenticated operator route, exact live account
read-back and at most 10 rows per request. It remains usable when registration
and checkout are deliberately paused. Use kind=hold, cursor="" initially,
then the exact nextCursor until hasMore=false; do the same for renewal,
refund and observation. A failed response or incomplete page sequence is
not a clean scan; repeat the read-only scan from the beginning after review.
Never interpret a single final page as proof that earlier pages were checked.
The draft operator-only browser view at /ky-commercial-monitor.html performs
a deliberate same-origin read-only round-robin scan of all four kinds,
verifies strict cursor progression and response shape, and limits itself
to 24 requests per run. It displays coverage and individual review items
only after a complete scan; an access failure, rate limit, malformed page or
exhausted budget clears details and reports an incomplete scan. The view
never stores or sends records elsewhere, auto-refreshes, or executes recovery.
For large queues, arrange a separately reviewed supervision plan rather than
raising limits or treating partial results as clean. A redacted manual
handoff is available without transmitting or retaining provider references;
the December 30 fictional email receipt and human acknowledgement rehearsal passed. Separate
application-driven alert delivery, acknowledgement, escalation and
controlled recovery rehearsal remain required.
The
Kentucky new checkout context now requires the actual refund/renewal schema,
operator and monitor gates and intersecting allowlists, not just readiness
booleans. Do not turn those flags on merely to pass readiness checks.

Remaining: verify the interface with controlled authenticated accounts and
provider sandbox, implement an independent monitored alert delivery path and
rehearsal of the draft [supervised recovery procedure](kentucky-supervised-recovery-runbook.md), and verify the endpoint remains closed on
all production aliases until separately activated. Monitor scans must cover
every page and stale/uncertain records require individual handling.

## Stop conditions

Stop and reconcile on wrong account/tenant/location, partial or mismatched
amount, changed address/method, missing required real-customer tax receipt evidence, expired/revoked session,
pending refund, risk/dispute, unexpected prior event, or uncertain write.
Keep registration/new checkout and renewal execution disabled until the
required proofs are present. Never waive an unresolved gate to report launch
completion. No real-world external pilot, spending or customer action is
authorized by this preparation checklist.
