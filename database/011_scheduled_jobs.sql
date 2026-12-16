-- Apply after workspace migrations. Job records intentionally exclude financial data.
CREATE TABLE IF NOT EXISTS scheduled_jobs (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 160),
 scheduled_date TEXT NOT NULL CHECK(length(scheduled_date)=10),
 location TEXT NOT NULL DEFAULT '' CHECK(length(location)<=300),
 instructions TEXT NOT NULL DEFAULT '' CHECK(length(instructions)<=2000),
 assigned_account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
 status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','in_progress','completed','cancelled')),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS scheduled_jobs_workspace_date ON scheduled_jobs(workspace_id,scheduled_date,id);
CREATE INDEX IF NOT EXISTS scheduled_jobs_assignee ON scheduled_jobs(workspace_id,assigned_account_id,scheduled_date);
-- Removing a membership clears that employee's assignments within this workspace only.
CREATE TRIGGER IF NOT EXISTS scheduled_jobs_unassign_removed_member
AFTER DELETE ON memberships
BEGIN
 UPDATE scheduled_jobs SET assigned_account_id=NULL,revision=revision+1,updated_at=CAST(strftime('%s','now') AS INTEGER)
 WHERE workspace_id=OLD.workspace_id AND assigned_account_id=OLD.account_id;
END;
