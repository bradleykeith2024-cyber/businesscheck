-- Automatic quote follow-ups are separately opt-in, not a marketing list.
-- Existing leads are not enrolled by this migration.
CREATE TABLE IF NOT EXISTS lead_email_settings (
 workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1)
);
CREATE TABLE IF NOT EXISTS lead_email_permissions (
 lead_id TEXT PRIMARY KEY REFERENCES website_leads(id) ON DELETE CASCADE,
 consent_at INTEGER NOT NULL CHECK(consent_at>=0),
 withdrawn_at INTEGER CHECK(withdrawn_at IS NULL OR withdrawn_at>=consent_at)
);
-- One automatic follow-up per lead, not one per status change.
CREATE TABLE IF NOT EXISTS lead_email_attempts (
 lead_id TEXT PRIMARY KEY REFERENCES website_leads(id) ON DELETE CASCADE,
 lead_revision INTEGER NOT NULL CHECK(lead_revision>=1),
 lead_status TEXT NOT NULL CHECK(lead_status IN ('contacted','quoted')),
 state TEXT NOT NULL CHECK(state IN ('sending','accepted','failed','uncertain','skipped')),
 attempted_at INTEGER NOT NULL,
 finished_at INTEGER,
 provider_id TEXT
);
CREATE INDEX IF NOT EXISTS lead_email_attempts_time ON lead_email_attempts(attempted_at);
