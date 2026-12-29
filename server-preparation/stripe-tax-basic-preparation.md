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
  No address/postal code is returned. Legitimate zero tax requires a
  separately reviewed exact jurisdiction/reason rule; customer exemptions,
  reverse charges and unsupported jurisdictions require a different
  reviewed path. This intentionally narrow candidate does not compute a
  rate, determine tax obligation or assume that not collecting is correct.
- `stripe-initial-payment.js` provides separate explicit proposed tax
  verification entry points for sandbox/live. They reconstruct the invoice
  payment, PaymentIntent and captured charge using gross (not price) while
  checking the durable expected catalog price. Old wrappers remain on
  their no-collection contract. No current API route calls the new wrappers.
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

## Still blocking paid launch

1. Confirm final tax registrations, product tax code, exact exclusive prices,
   reviewed supported US locations and any valid zero-tax reasons using the
   relevant official authorities and Stripe test-account configuration.
   This proposal initially handles US billing locations only; it should not
   be represented as international or universally tax compliant.
2. Integrate a durable tax-mode reservation before provider session creation,
   verified Checkout/subscription/invoice identities and signature gate,
   reviewed automatic tax settings, address hierarchy and explicit receipt
   presentation. Prove that unsupported zero-tax, address changes, delayed
   success and webhook retries cannot activate or double-charge.
3. Review the real migration and exact schema/recovery target separately,
   test D1 atomic trigger behavior and preserve all existing records. This
   rehearsal is local SQLite only, not remote schema application.
4. Update expiry and renewal routing, restricted refund execution and
   reserve/reconciliation contracts. Today's live refund executor and
   migration 034 assume checkout price equals gross; they cannot safely
   execute a taxed refund yet. Full gross refund and matching Stripe tax
   report reversal must be independently observed in sandbox before release.
5. Perform isolated provider tax checkout, renewal and refund tests for both
   plans, including a legitimate externally reviewed zero-tax case, and
   restore all gates. Document exact tax reporting/filing and operational
   evidence. No fee-bearing provider activation or live customer charges
   until separate explicit approval.

## References
- https://docs.stripe.com/tax/checkout/page
- https://docs.stripe.com/tax/invoicing
- https://docs.stripe.com/tax/zero-tax
- https://docs.stripe.com/tax/products-prices-tax-codes-tax-behavior
- https://stripe.com/tax/pricing
