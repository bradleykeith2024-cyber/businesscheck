# Database recovery rehearsal and production incident checklist

The CI recovery test `tests/d1-backup-recovery.mjs` uses only two invented D1 identifiers, fictional data, a temporary SQL export, local Wrangler and a second fresh local binding. It compares application schema object names, all application rows and migration history, checks referential integrity and tenant isolation, and invalidates pre-restore sessions and login transactions. It destroys only its own temporary directory. It is not evidence of remote backup, live Time Travel restoration, or a production recovery-time guarantee.

## Before accepting actual customer records

- Confirm the real database identifier, Pages environment, backup retention, and plan in the Cloudflare dashboard. Cloudflare [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) documents automatic point-in-time recovery including a seven-day history on Workers Free and thirty days on Workers Paid for supported databases. Do not assume any particular configured plan/retention without checking.
- Rehearse recovery against a separate disposable remote staging database, with only approved fictional data, separately from the existing staging and production environments. Record scope, source/target IDs privately, evidence, duration and checks. Do not bind test restore databases to production or use customer data in staging.
- Record and securely protect a recovery bookmark/export before each production migration. SQL exports may contain private customer records, hashed sessions and pending login transactions; never commit them to GitHub, upload them publicly, attach them to workflow logs/artifacts, or email them. Use authorized encrypted storage with least access and a retention policy.

## Incident recovery (manual authorization required)

1. Identify the exact impacted environment/database and incident time. Disable customer writes and all processing (login, AI, email dispatch, booking, webhooks and checkout) at the service boundary. Confirm that no separate Worker continues writing.
2. Preserve current evidence and capture a fresh protected recovery point if available. Determine exact backup timestamp, which records were changed subsequently, and potential consequences of rolling them back. Obtain owner approval prior to any destructive restore or database rebinding; Time Travel into an existing database replaces later data.
3. Use the provider's official restore procedure for the verified database. Prefer inspecting a separately restored copy first where supported; never replay a full export into a populated database. Verify full migration history, row counts, referential integrity, cross-workspace access, role constraints and restriction status.
4. While still closed, revoke all prior login sessions and invalidate OIDC login state. Review new and revoked restrictions, permissions, deletion requests and revoked consent since the backup; restore necessary post-backup safety and privacy state before reopening.
5. Reconcile invoices, payments, tips, refunds, disputes, entitlement changes, email delivery claims, booking changes and AI usage/idempotency against authoritative external records and incident evidence. Never automatically repeat an unresolved payment, email, or AI call. Keep external processing disabled until each reconciliation is reviewed. Restoring D1 cannot undo external transactions or messages.
6. Have an approved account owner verify successful re-login, access boundaries and restored customer records with restricted access. Re-enable services individually only after checks pass; monitor for discrepancies. Preserve incident evidence and explicitly document lost/unrecoverable writes, if any.

No remote restore, backup export, credentials, provider records or live customer data are handled by the CI rehearsal. A full application-schema remote recovery drill remains a release gate. See the limited remote evidence below.


## December 18, 2026 — observed recovery evidence

- The separate Cloudflare D1 recovery-drill database has one synthetic application table. The query history shows the original insertion of two fictional records, a later revision change and a later insertion. A read-only check on December 18 returned exactly the two original rows, each at revision 1, with the later insertion absent. This is consistent with the expected checkpoint restoration; the current check did not initiate a restore or independently measure the prior operation's duration.
- The staging and recovery-drill databases are distinct. The Time Travel panels for both advertised a seven-day recovery history; the displayed available windows started at each database's creation time because they were newer than seven days. No rollback was initiated, and no staging data was changed or exported.
- Latest CI (commit 244df02) passed the local full-schema backup/restore rehearsal, migration upgrade and isolation checks, and all 335 application tests. The remote synthetic-table evidence is narrower than the local full-schema rehearsal. A full application-schema remote drill, incident reconciliation and production-specific configuration/backup checks remain outstanding.
- Never infer production recovery readiness from these results. Keep customer access limited and external processing disabled until the corresponding gates are approved.
