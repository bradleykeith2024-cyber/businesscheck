# Independent monitor preparation — default closed
A one-shot fictional transport test is not remote operational monitoring. Do not replay an ambiguous send; independently reconcile the provider and mailbox, then remove the temporary credential.

This proposal adds a separate durable journal schema (not production migration
036), service-only scan/watch/heartbeat authorization, an operator receipt-only endpoint,
and an independently protected manual invocation workflow. No cron, secrets,
database bindings or live flags are installed by this code. Never apply the
journal proposal to the customer database. Use a new isolated monitoring journal
with its marker and verify absence of customer/payment tables. The proposed
SQL now also includes a baseline and append-only disposition table; do not upgrade or
reinitialize any existing journal implicitly. Keep actual
customer registration, checkout and recovery closed during controlled tests.

## Proposed configuration (private, review independently)
- Pages: a dedicated KY_MONITOR_DB, separate from DB. Verify the physical binding
  and exact marker before any scan. Reject the sandbox marker on live reads.
- Separate flags KY_MONITOR_AUTOMATION_ENABLED, KY_MONITOR_SCHEDULE_ENABLED,
  KY_MONITOR_WATCH_ENABLED, KY_MONITOR_HEARTBEAT_ENABLED, LIVE_KY_SCHEDULED_SCAN_ENABLED,
  LIVE_KY_SCHEDULED_HOLD_READ_ENABLED, KY_MONITOR_ACK_ENABLED,
  KY_MONITOR_REVIEW_ENABLED. Defaults deny.
- Generate three independent unpredictable 32-byte tokens represented as lowercase
  64-character hex, with distinct SHA-256 hex digests in Pages
  KY_MONITOR_SCAN_TOKEN_DIGEST, KY_MONITOR_WATCH_TOKEN_DIGEST and
  KY_MONITOR_HEARTBEAT_TOKEN_DIGEST. All three must be valid and distinct. Store raw
  secrets only in their respective owner-protected main-only Actions environments.
  Do not reuse operator session, webhook or payment keys. Restrict
  STRIPE_LIVE_MONITOR_READ_KEY to account, Checkout session and subscription
  reads only; verify the intended Stripe account and actual permissions.
  The scheduled hold reader verifies account authorization even for zero
  matching checkout attempts.
- Durable one claim per UTC hourly scan interval, strictly before :15.
  A missed deadline is not backfilled by a late scan. Bound work to eight pages
  and twenty Stripe reads; incomplete/limited coverage is a review case.
  This budget is intentionally restrictive: a completed checkout can need two
  provider reads plus account verification per hold page, and historical
  completed attempts also remain in the current query. Before enabling, measure
  representative counts, cap admissions at a reviewed provably covered level
  or implement durable bounded coverage across appropriately designed scan
  intervals. Ten completed holds requiring two provider reads each cannot fit
  even one page plus account verification in this budget. Budget/transport
  failure is incomplete coverage, not a successful completed review, even
  if the redacted alert provider reports delivery. The read-only transport
  accepts only exact account, live Checkout session and subscription GETs.
  Never treat an exhausted budget as clean, silently truncate
  historical coverage or simply raise limits without free-tier capacity proof.
  Transition to sending before the external POST. A crash, timeout, ambiguous
  result or failed journal write is never a reason to rerun the same slot.
- Send only to the previously approved private verified address. The generated
  interval is the non-customer correlation reference. The owner verifies actual
  mailbox receipt, then uses an authenticated independently allowlisted operator
  account at /api/ky-monitor-ack with the exact epoch slot and receipt confirmation.
  Ack does not imply provider log success, incident resolution or payment permission.
- The separate watch action records one durable result per half hour. Proposed
  cadence: scan at :05 UTC, watch at :20 and :50 UTC (15-minute scan grace, 10-minute
  stalled claim and 30-minute receipt deadline). The watch may record only within
  :20–:24:59 or :50–:54:59 UTC, never early or late. No workflow schedule until the
  actual remote tests and independent escalation channel/ownership pass.
  Provision the independently reviewed first UTC hourly slot (epoch seconds)
  exactly once in ky_monitor_baseline via the isolated journal setup, and set
  KY_MONITOR_WATCH_START_SLOT to that exact value. SQL triggers reject update,
  deletion and replacement. The scan, watch and heartbeat refuse operation
  without matching durable and environment baselines; no auto-initialization.
  A gap anywhere since that baseline requires escalation. Watch returns failure for missed, stalled, incomplete, failed or overdue
  unacknowledged records. Its failure must be observed through a separately
  verified owner channel. Do not silently treat missing invocation as healthy.
- A third, independently authorized heartbeat action is strictly read-only.
  It checks every matured half-hour since the same immutable UTC start, for a
  timely stored watchdog observation and any historical escalation. The first
  heartbeat is due at :25 UTC; subsequent checks are due at :55 and :25. Missing,
  early/late and historical escalating observations require escalation even
  if the newest watcher result is healthy. A later clean result alone does not
  clear history. The heartbeat returns only a redacted state, never changes the
  journal or invokes a provider. Put its credential in a distinct protected
  main-only environment (ky-monitor-independent-heartbeat). Its actual scheduler
  and failure/outage notification must be independent of the scan/watch
  scheduler and must be remotely rehearsed; the manual workflow does not prove
  that independence. No shared credentials or retry.
- Historical monitoring exceptions have a separate, default-closed, human
  review path at POST /api/ky-monitor-review. Configure independent
  KY_MONITOR_REVIEW_ACCOUNTS privately; session and same-origin required.
  No bearer credential, payment grant, customer state or receipt mutation.
  The exact JSON fields are kind, slot, evidenceSlot, evidenceWatchSlot,
  confirmation. Kinds: scan_gap, run_failure, unconfirmed_delivery, watch_gap,
  watch_escalation. The target must be a closed historical exception and the
  later complete clean scan must be durable and recent (this or previous UTC
  hour). Watch exceptions additionally need a later timely healthy watcher
  observation; supply its epoch slot, or null for scan/run/transport reviews.
  Independently inspect journal evidence, failure/alternate notification and
  remediation before confirmation. For other kinds the literal confirmation is
  I REVIEWED THE MONITORING EXCEPTION AND NO PAYMENT ACTION IS AUTHORIZED.
  For unconfirmed_delivery require independently checked provider and mailbox
  evidence and confirm I INDEPENDENTLY REVIEWED PROVIDER AND MAILBOX EVIDENCE;
  NO RECEIPT OR PAYMENT ACTION IS AUTHORIZED (the semicolon is literal).
  This is a human assertion, not automated external evidence verification.
  The append-only disposition preserves the missing slot or original result,
  including an absent receipt. Duplicate reviews fail; there is no deletion,
  replacement or backfill path. The watch may report no outstanding exceptions
  after valid dispositions, and the heartbeat explicitly returns
  watch_coverage_reviewed rather than watch_coverage_verified when the history
  includes reviewed exceptions. Neither constitutes payment readiness or
  proof of continuous historical coverage.
  Independently rehearse all dispositions and escalation acknowledgment.

- No customer-facing notifications, provider writes, automatic retry, entitlement
  changes or recovery actions from this system. No raw provider responses, record
  IDs, account identifiers or secret values in alert messages or workflow output.

## Required remote proof before activation
Use isolated fictional data, dedicated test journal, proof that scan/watcher/heartbeat keys
cannot invoke any payment endpoint, failure/ambiguous result, duplicate claim,
actual mailbox receipt, operator ack, missed/stalled scan, early/late watcher and watchdog outage
and a verified independent escalation channel. Verify free-tier workload and
operator coverage. Rehearse the monotonic, separately authorized disposition path remotely before production use. Do not reset a start slot, delete history or treat heartbeat coverage as payment clearance.
This proposal is not evidence of installed or working recurring monitoring.

## Candidate real-clock separation (not installed)

Use two distinct Cloudflare Cron Workers, one built from
`ky-monitor-scan-clock.js` (`5 * * * *` UTC) and one from
`ky-monitor-watch-clock.js` (`20,50 * * * *` UTC). No public URL, route,
customer DB, Stripe key or other role's token on either Worker. Each receives
only its own KY_CLOCK_TOKEN, exact KY_CLOCK_ROLE, and an explicit default-false
KY_CLOCK_ENABLED. Reject a late actual invocation rather than using a provider
timestamp as an application journal slot. The application still claims by its
own clock, never reruns a slot, and returns no payment permission.

Use a separately protected GitHub Actions standard-runner heartbeat after the
strict watch window closes, at :27 and :57 UTC. The example workflow remains
under rehearsals/ and is not executable by Actions. Pin the reviewed main SHA
in the protected environment; no scheduled build, install, write permission or
retry. GitHub scheduling can delay or drop runs, so a heartbeat success is not
proof of punctual scheduler execution. Independently monitor missing expected
GitHub workflow records, including total scheduler outage, and require a
genuine owner notification and receipt separately from the application email.
Do not activate the template merely because tests pass.

Nominal daily call ceiling: 24 scan, 48 watch, 48 read-only heartbeat = 120
application invocations, max 480 Stripe GETs and 24 scan-alert attempts. Verify
account headroom, role isolation, actual invocation timestamps and provider
scope; log only fixed redacted status. Do not configure paid runners, automatic
retries or broad credentials. The historical coverage queries grow with elapsed
intervals; review measured row reads against free capacity, and keep admissions
bounded rather than masking historical gaps. No forced error in a real payment
record and no assumption that a successful clock test proves commercial readiness.
