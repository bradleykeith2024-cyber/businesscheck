# Reviewed tax refund completion — disposable rehearsal only (December 30, 2026)

The two controlled hosted Checkout transactions and subsequent Stripe sandbox
full refunds are already evidenced in stripe-tax-basic-preparation.md. Their
per-transaction tax reversals were matched to the signed monetary observation.
Do not charge, refund, reverse tax, or redeliver those events again. The existing
approved reviews and outstanding app-side gross balances are intentionally
unchanged.

This additive SQL **proposal** exercises a narrowly scoped app-side completion
contract against copies of migrations 001–034 and the existing tax ledger
proposal. It is not installed in any deployed database, not numbered, and not
called by an application route. The report evidence row is a trusted,
operator-reviewed input: the database cannot independently authenticate a Stripe
receipt or an administrator's privileges. An eventual server adapter must
authenticate a permitted reviewer, require the exact controlled account and
workspace, re-read current provider state in the expected sandbox account,
verify the exact original invoice and refunded charge, and independently verify
the actual Tax refund transaction and matching receipt reference, signed negative
base/tax/gross and currency. Do not expose an arbitrary attestation endpoint,
accept browser-supplied receipt facts, or run this file remotely.

A single proposed write checks the existing signed monetary observation,
individual approval, original initial payment, tenant, cancellation hold,
currency, Kentucky location, negative tax reversal, timestamps, lack of renewal
or unresolved risk, and isolated sandbox marker. The original satisfaction
completion trigger remains the policy authority: it writes the full gross refund,
marks the review complete, returns the workspace to Free, applies the two-month
paid cooldown/second completed satisfaction-refund permanent restriction and
audits the result. Replays, partial/mismatched evidence, zero tax, live tax mode,
duplicate receipts, stale billing and downstream audit failure fail closed and
roll back. Historical unmarked refund behavior remains unchanged. This is
accounting completion only, not money movement, tax filing or reserve settlement.

Local Node SQLite tests: 6 new scenarios plus 7 existing tax-ledger regression
scenarios, all passed on the complete 34-migration baseline. Next gate is the
server-owned reviewer/evidence adapter and real disposable D1 execution,
including alternate-role denial, ambiguous result recovery and session policy
verification. No actual fixture restrictions or ledger changes were applied;
the two previously refunded staging fixtures must not be completed until the
operator has reviewed the consequence of counting both satisfaction refunds
against the controlled purchaser.

Before paid launch, separately implement and rehearse the live version:
location admission prior to payment, exact live exclusive-tax product/price and
registration preflight, atomic live tax reservation, signed initial/renewal/
expiry/failure reconciliation, full-gross refund execution plus reversal
verification, reserve/risk handling, genuine migration recovery, and public
registration/security checks. Verify the supported jurisdiction strategy and
assigned filing frequency/first due date privately. The provider catalog
previews and sandbox success do not authorize live payment, public registration,
external pilot admission or a production migration.
