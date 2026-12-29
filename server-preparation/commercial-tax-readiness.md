# Commercial tax readiness — proposed integration contract

**Do not enable paid checkout.** This increment detects incompatible tax
settings or tax amounts in the existing no-collection Stripe path. It is
not a tax engine, not a conclusion that any customer is exempt, and not
permission to configure a fee-bearing provider product or charge anyone.

## Current gap

The approved monthly catalog prices are USD 19 and USD 49 before any
applicable separately collected tax (Free remains USD 0). The current
checkout adapter sends automatic tax disabled. Its initial payment and
renewal reconciliation, subscription activation triggers and refund
eligibility assume the charge equals the catalog amount. Merely enabling
automatic tax or attaching a tax rate in the provider dashboard is unsafe.
A taxed or otherwise uncertain payment must be reconciled, never retried
or manually marked paid to bypass amount/identity checks.

The defensive checks reject explicit automatic-tax enablement, configured
rates or tax entries, nonzero Checkout tax, and inconsistencies between an
invoice's total with and without tax. Missing optional fields retain the
existing exact-price and provider-identity checks; absence of such fields
is not tax eligibility evidence. Both sandbox and live reconciliation stay
on their existing no-collection contract.

## Preparation checklist — no provider calls or costs

1. Confirm launch jurisdictions, sourcing/location evidence, exact product
   classification, applicable exemptions and filing obligations with the
   relevant authority or qualified adviser. Kentucky's Department of
   Revenue discusses hosted prewritten software and AI in Sales Tax Facts,
   Winter 2025/2026, page 6. Do not treat a Kentucky rate as universal.
2. Choose a separately reviewed tax calculation method and price behavior.
   Stripe Tax Basic's published Checkout/Billing calculation fee is
   transaction-based (0.5% where registered); review current pricing and
   obtain owner authorization before activation. Do not enroll in a paid
   subscription. A manually maintained rate/location system would require
   separately verified jurisdiction, exemption, rate and renewal controls;
   it is not a substitute for those controls.
3. Design a provider-confirmed schema that records base catalog price,
   tax amount, gross amount, currency, tax calculation status, and minimally
   necessary tax classification/jurisdiction evidence linked to the durable
   checkout or renewal payment. Preserve historical no-tax records. Do not
   store or publish unnecessary customer addresses, tax IDs or credentials.
4. Validate that the customer sees the total before paying. For a taxed
   invoice, reconcile the price, verified tax components, currency, paid
   total and captured charge against the linked provider objects. Never
   trust frontend tax arithmetic or a redirect as proof of payment.
5. Refactor initial activation, renewal, expiry/reconciliation, settlement,
   refund reserves, eligibility and execution to distinguish catalog price
   from full verified captured amount. Require full gross reversal when a
   qualifying full refund includes collected tax; verify provider tax and
   ledger reversal reports before completion. Preserve existing reservation,
   signature, tenant, replay, risk and cancellation guards.
6. Exercise mock matrix first, then separately authorized isolated provider
   sandbox: both plans, known jurisdiction examples, another jurisdiction,
   legitimately zero-tax cases, missing/changed address, inconsistent tax,
   delayed or replayed payment, renewal, and full refund with tax and tax
   report reversal. No new real customer, subscription, tax service charge,
   or live provider write in preparation.
7. Verify receipt and filing reconciliation, signed webhook delivery,
   regression and isolated schema migration/recovery before requesting a
   separately approved production activation.

## Hypothetical acceptance fixtures (not universal customer totals)

For a hypothetical properly classified taxable Kentucky sale at a verified
6% exclusive tax rate:

| Plan | Base cents | Tax cents | Gross cents |
| --- | ---: | ---: | ---: |
| Business | 1900 | 114 | 2014 |
| Business Pro | 4900 | 294 | 5194 |

The current no-collection adapters must reject these gross charges;
future tax-aware adapters must admit only properly reconstructed and
verified charges. Inclusive-tax or exemption handling is a separate
reviewed contract.

## References

- Kentucky Department of Revenue, [Sales Tax Facts, Winter 2025/2026](https://revenue.ky.gov/News/Publications/Sales%20Tax%20Newsletters/Sales%20Tax%20Facts%20Winter%202025-2026.pdf), p. 6.
- [Kentucky Sales and Use Tax](https://revenue.ky.gov/Business/Sales-Use-Tax/Pages/default.aspx).
- Stripe [Checkout Session](https://docs.stripe.com/api/checkout/sessions/object?api-version=2025-08-27.basil), [Invoice](https://docs.stripe.com/api/invoices/object?api-version=2025-08-27.basil), [Tax pricing](https://stripe.com/tax/pricing).
