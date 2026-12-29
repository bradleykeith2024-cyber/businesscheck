# December 29 launch price decision

New subscriptions: Free $0 (one user), Business $19/month (up to five
users), Business Pro $49/month (up to twenty users), prices before applicable
tax. The approved included AI/search allowance schedule remains unchanged
pending actual provider cost/limits verification; no credit packs, mandatory
tips, extra usage sales or overages. This is a preparation change, not a
published live checkout or paid AI authorization.

## New purchase versus historical contract

- Server-side new checkout authorization and the live two-Price preflight
  accept only the new amounts with their approved server-selected IDs.
  Sandbox lists hide old or arbitrary amounts; the provider adapter
  independently rejects a stale amount even if handed a reservation.
- Pricing JSON, launch diagnostics, planned membership cards and owner
  checkout options agree. The tax-mode ledger proposal accepts only the
  revised new-purchase catalog. Existing SQL migrations, payment ledger
  entries, original checkout records, refund review amounts and subscription
  renewals remain unchanged.
- Earlier sandbox Prices are not overwritten, archived or retroactively
  substituted. Before switching server config, verify no creating/open/
  uncertain old attempts remain. If one exists, complete its authorized
  recovery against original provider evidence; do not substitute a new
  price, expire a potentially paid session without checking it, or delete
  a durable reservation. The initial-payment contract intentionally
  requires the original approved ID/amount. Completed subscriptions
  renew and reconcile against their own durable original Price and amount.
- New test prices were created on the existing two sandbox Products and
  made defaults (both monthly USD, exclusive tax). Existing Kentucky
  sandbox registration and business-use SaaS product classification were
  preserved. A hypothetical KY Stripe Tax preview returned standard-rated
  6% for both: $19 + $1.14 = $20.14; $49 + $2.94 = $51.94. No actual
  subscription was created, changed or charged.

## Before integrating with hosted staging

Use the new exact sandbox Price IDs in the private staging-only
PAYMENT_SANDBOX_POLICY once the tested branch and physical environment
boundaries are reviewed. Do not publish provider IDs, credentials, home
office address or customer details in this public repository. Confirm the
historical attempts are resolved, validate read-only price preflight and the
registration, checkout, invoice, renewal, refund and tax safety gates. Keep
sandbox creation/webhooks and all paid/live access off except for separately
authorized isolated testing windows. Restore and verify all flags afterward.
Do not create live prices, enable Stripe Tax on any live subscription or
enable live billing from this preparation increment.

No new prices or payment changes have been made in the live Stripe account.
