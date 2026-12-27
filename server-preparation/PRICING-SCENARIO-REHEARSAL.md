# Pricing stress-test rehearsal (draft only)

The prepared monthly plan schedule remains Free $0, Professional $15, Business $39,
Business Plus $79 and Enterprise custom quote. No price, purchase, usage allowance,
entitlement or checkout setting has been changed. The offline
`comparePlanScenarios` helper in `pricing-scenarios.js` evaluates the existing
schedule, not a new plan recommendation.

## Fictional assumptions, not vendor quotes

One monthly workspace; all included AI and search usage is consumed. Assumed
model cost $0.002 per AI request (search requests count as AI requests), plus
$0.01 per search; hypothetical payment processing 3% + $0.30 per paid receipt;
$2 operating allocation and $0.50 dispute/emergency buffer per workspace.
Tax provision is $0 solely for this numerical rehearsal, not an assertion of
actual obligations. No tips, overages, purchased AI credits or other income.
All subscription principal in the following scenario is still protected under
the refund hold.

| Prepared tier | Monthly price | Modeled total cost | Illustrative contribution before reserve restriction | Independently funded operating cash needed while held |
|---|---:|---:|---:|---:|
| Free | $0.00 | $2.57 | -$2.57 | $2.57 |
| Professional | $15.00 | $3.95 | $11.05 | $3.95 |
| Business | $39.00 | $5.97 | $33.03 | $5.97 |
| Business Plus | $79.00 | $9.17 | $69.83 | $9.17 |
| Enterprise | Custom | Requires separate cost inputs | Not modeled | Not modeled |

These are deliberately synthetic unit economics, not a business forecast.
Even a positive projected contribution does not mean funds are available while
receipts are held. The free plan must be funded from independently verified
available business resources; its costs cannot be financed with held receipts.
No AI capacity may be increased based on this scenario. The separate
revenue-backed capacity planner requires independently verified actual
settlement, reserve release, obligations, unrestricted bank balance and owner
approval. A model's scenario release percentage is never evidence of any of
those facts.

Before approving final prices or live AI use, measure actual provider costs and
upper bounds by task complexity; expected token/search volume and failure or
fallback rates; recurring hosting/support/storage/compliance expenses; tax and
payment fee treatment; refund and dispute costs; and sufficient independent
cash for the first 14 days. Confirm costs with current official provider terms
and settlement records. Retain fail-closed caps and local manual alternatives.
The model must not trigger billing, transfers or provider calls.
