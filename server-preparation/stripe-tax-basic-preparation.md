# Stripe Tax Basic — validation and ledger rehearsal (not enabled)

The selected checkout remains flat monthly hosted Stripe Checkout and Free
remains card-free. Stripe Tax Basic is the proposed automatic-tax product;
no paid Tax subscription, provider configuration, live checkout or tax
registration is initiated by this change.

## Implemented candidate components

- `stripe-exclusive-tax-evidence.js` validates exclusive provider tax
  evidence, requires completed calculation, exact approved price and
  positive integer cents, matching invoice/line component breakdown,
  verified US billing location and consistent initial Checkout totals.
  No address/postal code is returned. Positive tax also requires a trusted
  reviewed collection registration for the exact billing region. Legitimate
  zero tax requires a
  separately reviewed exact jurisdiction/reason rule; customer exemptions,
  reverse charges and unsupported jurisdictions require a different
  reviewed path. This intentionally narrow candidate does not compute a
  rate, determine tax obligation or assume that not collecting is correct.
- `stripe-initial-payment.js` provides separate explicit proposed tax
  verification entry points for sandbox/live. They reconstruct the invoice
  payment, PaymentIntent and captured charge using gross (not price) while
  checking the durable expected catalog price. Old wrappers remain on
  their no-collection contract. Only the exact controlled sandbox route can call the sandbox wrapper; no live route is enabled.
- `stripe-tax-ledger-proposal.sql` is **not in database/** and is not a
  numbered migration. It is exercised against disposable copies of the
  complete 34-migration schema. It reserves tax mode before checkout,
  uses a single insert to atomically invoke existing tenant/replay/role
  guards, records exact gross in payment_ledger and preserves the previous
  base-price records. Existing unmarked historical records are unchanged.
  Tax evidence is append-only; separate privacy/retention review is needed
  before adopting this as a real schema migration. Tax-mode refund requests
  can still be submitted and reviewed, but both legacy execution and
  completion are blocked even when automatic tax returned zero. The hold
  is a pre-release safety guard pending a dedicated tax-aware refund path,
  not permission to deny an eligible refund.

- `stripe-tax-refund-evidence.js` is a pure proposed monetary-only
  reconciliation helper for full initial-payment gross refunds, requiring the
  original invoice, exact payment and charge, a single matching succeeded
  full refund record, and a cancelled subscription. It intentionally returns
  `taxReportVerified:false`: no report, API execution, entitlement,
  restriction or reserve release is implemented. Stripe's Tax reporting docs
  describe the automatic decrease for direct refunds of invoice/Checkout
  charges; a second manual tax reversal is not the correct default.

- `stripe-tax-sandbox-checkout.js` is an explicitly gated sandbox-only adapter. It requires the staging origin and database marker, private
  controlled account/workspace allowlist, exact new catalog, test key and
  reviewed provider account. It atomically reserves the attempt and tax mode
  in one D1 batch before any Checkout POST, retrieves active KY registration,
  head-office state, exact exclusive recurring Price and SaaS Product defaults,
  and requests automatic tax with required billing address. Ambiguous requests
  remain blocked pending reconciliation; no browser redirect activates access.
- `stripe-tax-sandbox-reconciliation.js` independently verifies signed
  sandbox events and reconstructs initial/renewal evidence from authenticated
  provider reads and immutable checkout/ledger records. It safely ignores
  unpaid completion and rejects invalid location, zero tax, mismatched tax
  or partial capture. It applies the proposal's single-statement gross ledger
  insert and verifies an unpaid expiry before releasing an attempt.
- `stripe-tax-sandbox-refund.js` verifies a signed refund event against the
  exact individually approved customer request, original invoice/payment,
  charge, cancelled subscription, full captured gross and sandbox identity.
  It records immutable monetary observations only when called by the controlled
  signature-verified staging route. It never initiates funds movement, releases
  reserves, completes reviews or restricts accounts. Actual Stripe Tax report
  adjustment remains mandatory and unverified.
- Local tests use fictional, mocked Stripe responses and all 34 real schema
  migrations in SQLite. The existing disposable D1 upgrade test now includes
  the proposal in a temporary local-only migration directory, exercises real
  D1 batch/RETURNING/deferred-FK behavior and preserves populated history.
  The proposal is still not a numbered repository migration. At code revision
  f6d5ef473839ac07429253f0d55aca304542e9b2, the D1 rehearsal passed, preserving
  populated history, reserving $19/$49 modes, recording $20.14 gross with a
  $19 catalog amount, and rejecting replay. All 597 application tests passed, as did mobile
  smoke and database regression workflows on that revision.

## Controlled staging route integration (configuration remains off)

The existing `payment-sandbox` and `stripe-webhook-sandbox` routes now select
the tax path only for the canonical sandbox marker, completed proposal schema,
and exact server-side experiment settings. No main/live route changes. Once
the proposal schema is present, new legacy no-tax purchases are blocked even
if experimental config is disabled. Tips and portal actions are unavailable
in the experiment. Test-only refunds use the existing authenticated customer
request and separate admin approval, gross amount shown on the review, manual
sandbox-provider cancel/full refund, and a durable signed monetary observation.
A report-pending cancellation cannot release a ledger or account restriction.
A signed tax event must not fall back to a legacy payment handler.

### Private configuration checklist

- Staging project primary origin (not production application) and distinct D1
  binding verified; current staging migration history 034, marker intact,
  pending checkout attempts zero at preflight. No production DB change.
- Keep `PAYMENT_SANDBOX_ENABLED=false` until the exact candidate is deployed
  to the staging project (not the production application) and proposal schema
  installed using an atomic, reviewed local/remote procedure with recovery
  bookmark and pre/postchecks. No public admission change.
- Set `PAYMENT_SANDBOX_TAX_MODE=stripe_automatic_exclusive`,
  `PAYMENT_SANDBOX_TAX_WEBHOOK_ENABLED=true`, exact controlled account/workspace
  pairs in `PAYMENT_SANDBOX_TAX_TEST_PAIRS`, new $19/$49 exclusive recurring
  IDs in `PAYMENT_SANDBOX_TAX_POLICY` (not historical policy), and reviewed
  test account ID in `STRIPE_TEST_EXPECTED_ACCOUNT_ID`. Keep
  `PAYMENT_SANDBOX_TAX_CHECKOUT_ENABLED=false` until preflight. Never publish
  private IDs or secrets. Do not remove tax mode while events remain pending.
- Enable sandbox-only purchase switch for the selected test fixture(s), use
  fictional KY billing details and Stripe's test card (never a real card).
  Verify provider object identities and exact ledger base/tax/gross, then
  disable new checkout. Keep reconciliation enabled until events clear.
  For test refund, approve the individual request with a distinct test admin,
  cancel the exact sandbox subscription (no proration), refund full captured
  gross once, then check immutable monetary observation. Tax report evidence
  is separate and remains pending until independently matched.
- Production paid launch remains blocked: no live route authorization,
  public location policy, tax-aware live refund execution/completion,
  report evidence or legal filing readiness is implied by this experiment.

## Sandbox provider evidence — December 29, 2026

With owner confirmation, the sandbox Tax settings were completed and read
back as active (`livemode=false`). Only a Kentucky state sales-tax
registration was added in Stripe test mode; the owner confirmed Kentucky as
the sole intended jurisdiction. Formal government approval, account number,
and filing schedule are not verified by sandbox registration. No government
registration was submitted as part of this work. The two existing
monthly test products were classified `txcd_10103001` (business-use SaaS)
and their existing prices set to exclusive tax. No live settings, payment,
subscription, invoice or real customer address was created by these tests.
The unrelated $1 sandbox test product was unchanged.

The first sandbox Tax Calculation (original $29/$59 catalog, now historical) for two hypothetical Kentucky line items returned
`standard_rated`, 6%: $29 + $1.74 = $30.74 and $59 + $3.54 = $62.54.
A separate hypothetical Indiana calculation returned `not_collecting`,
zero for both line items. That is evidence of current provider configuration,
not a jurisdictional legal determination or approval of zero-tax sales.
A separate ephemeral subscription invoice preview using the existing Business
price matched the expected exclusive invoice and line tax shapes: draft,
`automatic_tax.status=complete`, pre-tax subtotal $29, tax $1.74, total
$30.74, amount paid zero. This confirms representative preview fields but
is not a real subscription invoice, paid invoice or Checkout acceptance.

On owner approval, the launch catalog was revised to $19 Business and $49
Business Pro, exclusive of tax. Two new monthly Prices were created on the
same sandbox Products and read back as their defaults; prior Prices remain
unchanged for history. The $1 test product remains unchanged. A fresh
hypothetical Kentucky calculation confirmed standard-rated 6%: $19 + $1.14
= $20.14; $49 + $2.94 = $51.94. No subscription was created, repriced, or
charged. Do not select the superseded Prices for new reservations.

All setup and calculated results were read back as sandbox. This only
verifies calculation previews, not Checkout, invoice, renewal, refund or tax
report delivery. No fee-bearing live calculation was run. The initial
reviewed collection region is Kentucky only; review other regions before
admission. Do not infer exemption from `not_collecting` or enable checkout
based on these previews.

## Isolated staging acceptance — December 30, 2026

- The two controlled fictional checkout workspaces completed genuine **test-mode** hosted Checkout at the approved monthly prices. Exact captured invoice amounts were USD 20.14 (19.00 base, 1.14 KY tax) and USD 51.94 (49.00 base, 2.94 KY tax). Signed initial Checkout/invoice delivery and the durable staging ledger matched; both plans activated in staging before the refund tests. No real card was used.
- After separate test administrator approval, only the two matching test subscriptions were canceled without proration or a final invoice. Full refunds succeeded in Stripe for both captured gross amounts. Neither purchase had a prior refund. No live payment, subscription, refund, or customer restriction was created.
- Real Stripe Refund responses omit `livemode`. The staged monetary observation was initially absent because both the authenticated reader and the evidence helper incorrectly required that field. The fix restricts the exception to an exact authenticated Refund read, checks any explicit mode, and retains exact mode checks on the linked charge, invoice, intent, subscription, and signed event. Targeted local tests passed 13/13 including wrong identity, wrong mode, replay, signed endpoint handling, and tax report hold. The staging-only fix was deployed and AI/database CI passed. Temporary staging admin access was restored and verified off; new tax checkout remains closed.
- Provider refunds, signed staging monetary observations and per-transaction Stripe Tax reversals are now independently matched (December 30, 2026). After the owner authorized only the six existing sandbox events, all six were manually redelivered to the canonical staging webhook and returned HTTP 200; Stripe API read-back confirmed zero pending webhooks for each exact event. A read-only query of `sandbox_tax_refund_observations` confirmed both exact refund references match the Stripe Tax transaction receipts, with matching base, tax and gross cents. The original requests remain approved, the application refund ledger remains at zero refunded cents and the staging billing records remain active: there is deliberately no tax-aware completion executor in this candidate. No duplicate charge, refund, reversal, manual ledger change or account restriction was made.

| Plan | Captured base + tax = gross | Stripe Tax refund transaction (base / tax / gross) | Signed staging observation | Pending deliveries |
| --- | --- | --- | --- | --- |
| Business | $19.00 + $1.14 = $20.14 | -$19.00 / -$1.14 / -$20.14 | Exact refund and cents matched | 0 |
| Business Pro | $49.00 + $2.94 = $51.94 | -$49.00 / -$2.94 / -$51.94 | Exact refund and cents matched | 0 |

Both receipt detail pages are in the reviewed BusinessCheckAI sandbox (test mode) and show Kentucky, US, and Refund as the transaction type. This is transaction-level evidence of the automatic tax reversal, not a filed return or verification of an aggregate filing report. Retain the application completion hold until a separately reviewed completion contract can combine immutable evidence, reserve and policy checks. Real provider renewal simulations separate from app-linked checkouts are not end-to-end app renewal acceptance.
- This staging evidence does not authorize merging, applying a production migration, enabling registration or live charges, or finalizing account restrictions. The tax-aware live path, production migration/recovery and filing/operational gates remain incomplete.

## Still blocking paid launch

1. Confirm final tax registrations, product tax code, exact exclusive prices,
   reviewed supported US locations and any valid zero-tax reasons using the
   relevant official authorities and Stripe test-account configuration.
   This proposal initially handles US billing locations only; it should not
   be represented as international or universally tax compliant.
2. Review the isolated adapter and route design, lifecycle/failure recovery,
   controlled account allowlist, exact provider IDs and signed event dispatch.
   The candidate rejects unsupported location/zero-tax only at reconciliation;
   that is not a safe public purchase policy. Establish admission before money
   movement and an individually reviewed correction/refund recovery for any
   unexpected address or tax result. Review explicit receipt presentation and
   verify delayed success, address changes and webhook retries in real sandbox.
3. Review the real migration and exact schema/recovery target separately,
   test D1 atomic trigger behavior and preserve all existing records. This
   candidate passed a disposable local D1 rehearsal, not remote schema application.
4. Update expiry and renewal routing, restricted refund execution and
   reserve/reconciliation contracts. Today's live refund executor and
   migration 034 assume checkout price equals gross; they cannot safely
   execute a taxed refund yet. A signed read-only monetary verification candidate
   is not the dedicated refund executor. Full gross refund and matching Stripe
   tax report reversal must be independently observed in sandbox before release.
5. Perform isolated provider tax checkout, renewal and refund tests for both
   plans, including a legitimate externally reviewed zero-tax case, and
   restore all gates. Document exact tax reporting/filing and operational
   evidence. Stripe documentation says reporting usually updates within 24
   hours but can take up to three days after a sandbox transaction. Confirm
   the actual assigned Kentucky filing frequency/account status separately.
   No fee-bearing provider activation or live customer charges
   until separate explicit approval.

## References
- https://developers.cloudflare.com/d1/worker-api/d1-database/#batch
- https://docs.stripe.com/tax/checkout/page
- https://docs.stripe.com/tax/invoicing
- https://docs.stripe.com/tax/zero-tax
- https://docs.stripe.com/tax/products-prices-tax-codes-tax-behavior
- https://docs.stripe.com/tax/reports
- https://docs.stripe.com/tax/invoicing/refunds
- https://stripe.com/tax/pricing

- https://docs.stripe.com/tax/testing
- https://revenue.ky.gov/News/Pages/Online-Filing-and-Payment-Mandate-for-Sales-and-Excise-Tax-Returns.aspx
