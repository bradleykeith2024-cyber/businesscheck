# Nationwide launch geography: owner decision Dec 30, 2026

The authorized target is the 50 US states and District of Columbia, after actual
tax eligibility is reviewed. International and territory sales are not admitted
by this proposal, and no live billing or public registration is enabled.

## Evidence currently available

- Active Kentucky sales tax registration and tax settings verified in live
  Stripe; the $19 and $49 exclusive monthly default products were verified.
- Kentucky DOR's [Winter 2025/2026 Sales Tax Facts](https://revenue.ky.gov/News/Publications/Sales%20Tax%20Newsletters/Sales%20Tax%20Facts%20Winter%202025-2026.pdf#page=6)
  (page 6) treats AI-enabled prewritten software access as taxable SaaS.
- Stripe threshold monitoring returned no location data and a null computation
  date. This does not establish that any other state has no filing or collection
  obligation. Do not equate technical 'not_collecting' with legal exemption.
- [Streamlined Sales Tax state guidance](https://www.streamlinedsalestax.org/for-businesses/remote-seller-faqs/remote-seller-state-guidance)
  is a starting directory; the threshold chart itself is dated January 2023
  and is not adequate evidence of current individual state law. Use current
  state authority materials, not stale thresholds, for the review.
- [Stripe Checkout tax guidance](https://docs.stripe.com/tax/checkout/page)
  describes address collection and automatic tax; do not assume a hosted
  Checkout billing-address restriction is available. A post-payment refusal to
  grant access cannot substitute for eligibility before authorization.

## Outstanding review scope

Verify business physical presence, employees/property and all-channel sales
history, both plans' software classification, nexus/thresholds and local
obligations, registration where required, and documented permissible zero-tax
reason in each jurisdiction. No new registration, filing or fee is authorized
by this document. Review with the appropriate state authorities or qualified
tax advisor when uncertain.

The internal policy validator requires a short-lived private review version,
owner business facts and product review references, and separately reviewed
state and local evidence for all 51 regions. It returns only a completeness
result and pending jurisdiction codes; no legal or payment authorization.
A separate provider-bound location validation and catalog/reconciliation gate
will be necessary; an arbitrary browser address cannot select a tax rule.
Its fictional tests are not a tax matrix, and there is no actual approved
nationwide config. No policy is loaded publicly. Unknown, incomplete, stale,
international or unsupported states and scenarios remain blocked. Current
candidate treatment supports only collection with active registration or a
specifically reviewed no-collection decision; other lawful complex
exemptions, local variations, and registered non-collection cases require a
separate reviewed implementation rather than a default.
