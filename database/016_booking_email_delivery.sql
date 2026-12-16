-- Disabled until a manager opts in and the platform configures a verified email sender.
CREATE TABLE IF NOT EXISTS booking_email_settings (
 workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1)
);
-- One attempt per appointment and message kind. Uncertain outcomes require manual review.
CREATE TABLE IF NOT EXISTS booking_email_attempts (
 request_id TEXT NOT NULL REFERENCES booking_requests(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('confirmation','reminder')),
 state TEXT NOT NULL CHECK(state IN ('sending','accepted','failed','uncertain','skipped')),
 attempted_at INTEGER NOT NULL,
 finished_at INTEGER,
 provider_id TEXT,
 PRIMARY KEY(request_id,kind)
);
CREATE INDEX IF NOT EXISTS booking_email_attempts_time ON booking_email_attempts(attempted_at);
