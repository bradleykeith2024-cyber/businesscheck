# Kentucky commercial monitoring and supervised recovery

This is a draft operating procedure, not authorization to enable production,
write to a provider or database, issue refunds, contact customers, or install
a schedule. Rehearse first with isolated fictional data and the controlled
test account. A provider response alone does not grant a paid entitlement.

## Operator coverage

1. Verify exact canonical domain, production deployment revision, physical
   database binding, intended Stripe account and independently authorized
   platform-operator role. Keep new checkout/registration closed during
   rehearsal. Never give a customer or workspace member an operator role.
2. An authorized operator uses the protected monitoring route (the draft
   browser view is /ky-commercial-monitor.html). Run all four categories
   and verify all cursors were exhausted. If the response, session, rate
   limit or scan budget prevents completion, stop: incomplete is not clean.
3. For each review item, open the matching durable record and inspect exact
   provider resources using read-only credentials and authorized access.
   Verify identifier, account, mode, customer and workspace linkage,
   lifecycle state and amounts before making any decision. Do not send
   customer details, payment methods, credentials or tax report
   exports via chat, email, GitHub, or alert payloads.
4. Record the private review status, not raw provider evidence, in the
   approved operator log. Assign a distinct reviewer when required. An
   alert is a request for review, never an instruction to execute payment.

## Review and recovery decision matrix

| Finding | Supervised next step | Until verified |
|---|---|---|
| Monitor unavailable, incomplete, denied or malformed | Check operator access, rate window, environment and revision; repeat an entirely new read-only scan only after addressing the failure | Do not infer coverage or change payment flags |
| Checkout creation uncertain, missing admission, identity mismatch | Read the original attempt, customer and original Checkout session bound to it. Verify exact provider scope. If a resource cannot be attributed unambiguously, preserve the record for individual reconciliation | Never create a replacement checkout or guess an identifier |
| Expired unpaid Checkout | Verify exact session is expired, unpaid and has no subscription; use only the reviewed expiry-reconciliation mechanism after independent eligibility checks | Do not manually mark paid or create another attempt |
| Paid Checkout but missing local settlement or renewal hold | Verify exact invoice, subscription, local admission, paid status and the indefinite hold. Contain further checkout, and seek independently approved remediation with the exact provider resource | Never release held renewal collection, create a second charge, or grant local paid access using only a provider result |
| Renewal finalized; awaiting operator payment | Confirm period, previous entitlement end, exact frozen invoice, customer address evidence, amount, method and no conflicting refund/risk. Follow the independent protected confirmation gates after release authorization | Do not charge from the monitoring view |
| Renewal or refund reserved, stalled, uncertain, missing signed proof, or conflicting | Inspect original immutable claim/audit, exact resource and eventual signed provider event; independently reconcile. Preserve ambiguous state until a reviewed recovery mechanism exists | Never replay finalize, pay, cancel or refund calls |
| Full refund provider observation; missing tax report | Verify the exact signed refund, canceled subscription, charge/invoice, original amount and matching Stripe Tax reversal in the expected account | Do not issue another refund or insert a guessed tax receipt |
| Accounting completion conflict or unapproved/partial/renewal refund | Escalate for individual accounting review and approved correction path; reconcile against the original signed provider evidence and local ledger | No automatic fallback, manual database edits or entitlement changes |

## Alert delivery acceptance (manual rehearsal; automation not deployed)

The operator screen reports review items and generates a separate manual
handoff containing only fixed category labels, severity, review counts
and coverage status. Incomplete or malformed scans produce a generic
review-required alert with no partial data. It never sends the alert:
the authorized operator must transfer it to the approved private channel
and record receipt separately. A December 30, 2026 owner-approved single
fictional self-addressed alert was delivered to the business support
mailbox and independently found in the inbox. This proves manual mailbox
receipt only; no real incident, application-driven delivery, operator
acknowledgement, escalation or recurring alert was demonstrated.
An independently reviewed delivery mechanism must:
- Report a missing or incomplete scan, unresolved renewal hold, uncertain
  provider operation and unmatched signed evidence to a privately approved
  operator channel; use only category, severity, count and review-needed
  status. No provider identifiers, customer records, addresses or secrets.
- Demonstrate successful delivery, receipt acknowledgement, and explicit
  escalation/escalation ownership for delivery failure. It must report
  failed delivery as a failure, not as acknowledged, and must not call
  payment/recovery endpoints.
- Rehearse with fictional alerts for no issues, stale and ambiguous states,
  a missing page, unauthorized scan, failed delivery and acknowledgement.
  Verify redaction, bounded workload, disabled-by-default configuration,
  independent monitoring, and kill-switch ownership before any schedule.
- Keep actual provider actions, recovery writes, registration, checkout,
  and unattended external notifications closed until separately approved.

A complete scan is a sequence of read-only observations, not a transactional
snapshot. Repeat review after changes and never infer that later events are
covered. Stop at an unexpected account, tenant, state, amount or access
change. Record evidence and notify the designated operator privately only
through the approved channel. No automatic remediation; provider-write and
local accounting authorizations remain independent.
