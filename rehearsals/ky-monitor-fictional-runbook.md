# Standalone fictional monitoring Worker rehearsal — NOT production

This lab is isolated from both customer applications and production monitoring.
It performs a one-shot synthetic timeline through shared journal, digest authorization
and notification code using a **separate fictional namespace** and a strict fake
transport that cannot access a provider. It returns only fixed non-customer counts.
No production/payment keys, live account, customer/staging DB, actual email, actual
receipt, schedule or external escalation is used. The worker's internal random role
tokens test role separation; they are not actual independent external schedulers.

Before remote operation: verify exact reviewed draft SHA and all CI; verify Cloudflare
free-tier capacity and distinct newly created D1 and standalone Worker identities.
Do not reuse the existing atomicity lab or any application database. Do not deploy
the worker as a Pages function, attach a business domain, create a cron, or use
the live monitoring journal schema. No additional purchases.

1. New fictional D1 only: verify no tables from the customer application. Apply
   `rehearsals/ky-monitor-fictional-schema.sql` exactly once. Read back namespace
   purpose `ky-commercial-monitor-fictional-journal-v1`, immutable baseline
   1800000000, and zero attempts/runs/watch/disposition rows.
2. Build standalone Worker file using
   `node scripts/build-ky-monitor-fictional-worker.mjs worker.mjs` and validate
   `node --check worker.mjs`. Install only in the isolated lab Worker. Bind only
   LAB_DB to the new fixture database, set KY_LAB_ENABLED=true and
   KY_LAB_TRIGGER_DIGEST to SHA-256 of a locally-generated unpredictable 32-byte
   token represented as 64 lowercase hex. Never expose raw token or put in repo.
   Use private dashboard preview if supported; no public URLs or custom domain.
3. Deliberately test denied wrong token with empty POST, no state change. Then one
   exact POST /run-fictional-monitor with empty body and the authorized bearer
   credential. Zero bytes must be verified: either no stream, or an empty stream
   ending at EOF within two reads. Any payload, read error, or non-terminating
   sequence of empty chunks must fail before claim. Expect 200 fixture_passed:
   25 role pairs, five runs, eight watch
   records, five dispositions, two simulated transport attempts, zero actual
   provider requests, no actual human receipt or schedule verified. If ambiguous,
   stop; inspect attempt and durable states read-only. Never rerun a consumed
   attempt or erase the DB to repeat. Confirm original queued/incomplete results,
   missed watch absence, separate receipt and immutable disposition records.
4. Disable lab switch and remove digest; leave URL off, no schedule. Record exact
   deployed source & D1 proof. This step alone does not prove independent clock
   cadence, real webhook/Stripe read permissions, outside alert/escalation delivery,
   actual human acknowledgement, scheduler outage handling or capacity. Those are
   separate required gates, and no checkout is authorized.
