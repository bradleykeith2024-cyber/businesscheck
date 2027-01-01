# Initial Kentucky monitor coverage envelope — candidate, not launch approval

The hourly scheduler uses a 20-GET Stripe limit, 8 total scanner pages, and
page limits of 10 checkout holds and 50 per release/observation category.
A completed hold can need account verification plus two exact Stripe reads.
A nine-hold ceiling leaves one read of margin (1 + 2×9 = 19). A ten-hold
ceiling cannot guarantee completion. Historical completed attempts remain
in the hold query, even when their subscriptions have been canceled.

The candidate guard checks capacity before the provider customer-preparation
path and again in the same conditional INSERT that reserves an actual
released Kentucky checkout. The SQL is server-owned; the browser cannot
override it. The ninth monitored hold can reserve; a tenth cannot. The
existing atomic D1 reservation batch, tax receipt, signed payment guards and
ambiguous outcomes remain intact. Missing tables and malformed results deny.
Other checkout modes, approved sandbox/rehearsal paths and existing customer
renewals/refunds do not inherit this new-admission restriction.

Additionally, new admission stops when any release/observation category
exceeds 100 historical rows. At nine holds plus 100 in each of three
categories, the scanner needs at most seven pages; even when a refund
observation already has an associated release, the guard conservatively
counts it. This is not an indefinite solution: renewals and refund history
can continue growing after new admissions stop. Actual monitoring must
escalate incomplete scans, and an approved bounded historical-coverage
redesign is required before raising the limit or exceeding the envelope.
Do not prune durable history, increase provider budgets without measured
headroom, block customer recovery to preserve monitoring, or claim readiness
from the cap alone.

Before authorization: measure actual D1 row reads, CPU, subrequests and
provider results, including worst representative data, prove protected
monitor runtime, independent clock/scheduler escalation and durable human
receipt. Verify atomic D1 behavior at the capacity boundary and obtain
owner review of the intentionally small starting admission ceiling.
No deployment, credentials, provider mutations, checkout activation, paid
services or real customer admission are included in this candidate.
