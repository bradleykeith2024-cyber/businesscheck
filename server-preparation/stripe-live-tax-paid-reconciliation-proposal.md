# Live tax paid-event reconciliation candidate

December 30, 2026. Draft only: the release branch now has conditional routing into this module;
the draft branch remains unmerged and the deployed webhook is unchanged. No live billing or public registration was enabled. No
production database or Stripe mutation was performed.

The internal `reconcileLiveTaxPaidEvent` verifies the signed live event before
database/provider access, requires the exact production origin, an absent
sandbox marker, both independent webhook switches, the complete tax schema,
the expected live restricted account credential, and an explicit reviewed
collection policy. The only candidate policy currently modeled is the
verified US/KY registration with no zero-tax reason admitted; this is not a
decision to launch only in Kentucky, nor legal tax advice. Other jurisdictions
and zero-tax treatment require review before use.

For initial purchases the durable live Checkout session and reserved catalog
mode establish ownership and the approved price. For renewals the durable
subscription/customer/workspace, original price and paid-through period are
the boundary. Both re-read the current provider invoice, subscription, invoice
payment, PaymentIntent and captured charge; tax and total must match the
exact catalog base and exclusive tax evidence. Checkout/session metadata is a
secondary check, never the ownership authority. Tax-bearing transactions
cannot enter the old no-tax path by simply submitting base-only amounts.

A single SQL insert and existing activation/renewal triggers record captured
gross while retaining the approved plan price; duplicate event IDs require
matching event type/object and immutable invoice/payment/ledger records.
A duplicate with another signed event ID for the exact payment is checked
against the original event/ledger. A lost write acknowledgement reads back the
exact ledger once without repeating the insert. Existing payment and risk
handlers are unchanged. The module does not start payments, execute refunds or
automatically settle tax reversals.

Disposable SQLite coverage includes both plans, first and renewed payments,
incorrect signature/mode, wrong origin, missing flags and schema, unreviewed
location, wrong account/customer/price, partial capture, unpaid and zero-tax
invoices, replay conflicts and ambiguous write recovery. The real local D1
CI rehearsal adds a fictional production-shaped account and two signed $49
payment snapshots with exact $51.94 capture, using mock GETs only; no remote
binding or real account access.

Still required before deploying or enabling this adapter: reviewed pre-payment jurisdiction
admission (a post-payment refusal is *not* an acceptable checkout safeguard),
durable live tax reservation, explicit tax lifecycle/risk/refund dispatch with
no legacy fallback, full-gross refund and separately verified tax reversal,
provider-side renewals and refund verification, production migration recovery,
and final security checks. The existing isolated-host refund completion still
requires a protected receipt and independent fixture that will not aggregate
the prior buyer's two refunds into an unintended lifetime restriction.
