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

4. Apply migrations first to local development state, then to the explicitly verified remote staging database. The CLI records applied migrations. Do not concatenate files or replay already applied SQL.

```sh
cf d1 migrations apply STAGING_DATABASE_UUID --dir database --local
cf d1 migrations list STAGING_DATABASE_UUID --dir database --local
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
