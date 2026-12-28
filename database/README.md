# Database preparation

Proposed Cloudflare D1 schema; not deployed. Do not store passwords here. Choose a verified identity provider before creating sessions or enabling customer registration. Every server request must derive account identity from verified authentication and check membership and role for the requested workspace. Never trust client-supplied account IDs. Document writes must enforce revision checks, size limits, key allowlists and authorization. Local browser records must not be uploaded without explicit user consent and conflict review. Do not enable production registration until cross-tenant access tests, session security, deletion/export, backups, and rate limits pass. D1 binding and identity provider configuration require authorized Cloudflare access. SQL execution has not been verified in D1.

## Isolated staging deployment

Repository CI passes against SQLite; actual D1 compatibility and deployment are not yet verified. Never run the staging procedure against production or replay migrations manually on a populated database.

1. In Cloudflare, create a fresh dedicated staging D1 database (suggested name: businesscheck-staging-db). Record its UUID privately and compare it with the production database ID, if any. Bind the staging database as DB only on the separate staging Pages project.
2. From a clean checkout of the reviewed commit, run npm test and npm run build. Keep customer authentication, email, AI and payment enable flags disabled during migration.
3. Use the official Cloudflare CLI (cf), authenticated to the intended Cloudflare account. These commands use cf, not Wrangler. Follow the official installation instructions: https://developers.cloudflare.com/cf/. Review https://developers.cloudflare.com/d1/reference/migrations/ before proceeding. The database UUID is mandatory; cf targets the remote database by default.

```sh
cf d1 list
cf d1 migrations list STAGING_DATABASE_UUID --dir database
```

Replace STAGING_DATABASE_UUID only after comparing it with the new staging database in the dashboard. Expect 31 pending numbered migrations (001–031) at the time this guide was written, or any later reviewed additions. Stop if the database is not fresh, the UUID is uncertain, or the migration history is unexpected.

4. Verify the same migrations in a disposable local D1 emulator before remotely applying anything. The local test uses pinned Wrangler, a fake database ID, and explicit `--local` for every command; it verifies migration history, foreign keys, empty initial tables and a repeat apply. The Cloudflare `cf` migration commands shown in step 3 are remote; do not use an undocumented `--local` flag with them. Run:

```sh
node tests/d1-local-smoke.mjs
```

This test also runs in the Database regression tests GitHub workflow. A green local test does not prove remote execution. Once this test passes, use authenticated `cf` in an interactive terminal to apply the migrations to the explicitly verified staging database. The CLI records applied migrations. Do not concatenate files or replay already applied SQL.

```sh
cf d1 migrations apply STAGING_DATABASE_UUID --dir database
cf d1 migrations list STAGING_DATABASE_UUID --dir database
```

Review each command result. Do not proceed if any migration fails. Do not run remote apply in unattended CI.

5. In the staging D1 console, use read-only checks:

```sql
SELECT name FROM d1_migrations ORDER BY id;
PRAGMA foreign_key_check;
SELECT COUNT(*) AS accounts FROM accounts;
SELECT COUNT(*) AS workspaces FROM workspaces;
SELECT COUNT(*) AS sandbox_markers FROM payment_sandbox_environment;
SELECT COUNT(*) AS feedback_rows FROM pilot_feedback;
```

Expect an ordered migration history, no foreign key violations, and zero accounts, workspaces, markers and feedback on a fresh database. These checks do not prove physical isolation; compare database identifiers in Cloudflare. Only after checking the isolated staging DB may an administrator provision the marker using PAYMENT-STAGING-RUNBOOK.md. Never seed it in production.

6. Verify backup and restore procedures in a disposable staging environment before inviting testers. Record deployment commit, migration history, target database UUID privately, backup evidence and test results. Keep secrets and customer records out of Git.

No live database operation is performed by this document. Cloudflare access and authorized human verification are still required.

## Subsequent migration 032

The separately reviewed workspace deletion-request migration is not part of the original 31-migration fresh-staging initialization. Do not rerun the original initialization workflow on the already migrated staging database. Apply only pending migrations after a separate protected preflight, recovery point and owner approval; follow server-preparation/WORKSPACE-PRIVACY.md. WORKSPACE_PRIVACY_ENABLED defaults off.

## Subsequent migrations 033–034 (populated isolated staging)
The separate main-only manual workflow `staging-upgrade-034.yml` runs the reviewed populated local D1 rehearsal before requesting the existing protected `staging-d1` environment. It requires exact target UUID/name, a distinct production UUID, exact 032 ordered history and schema, isolated marker, preflight record counts and a verified recovery point. For actual apply, type the exact workflow confirmation and obtain owner/environment authorization. It applies only pending 033–034 via pinned Wrangler and verifies ordered history, unchanged existing counts, empty new ledgers, required triggers and foreign keys. Any mismatch stops; never re-run an ambiguous apply or automatically restore. Do not add credentials to the repository or broaden environment permissions. Production migration requires its own protected verification and authorization.
