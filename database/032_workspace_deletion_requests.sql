-- Owner-submitted workspace deletion requests. Requests never delete data or cancel billing.
CREATE TABLE IF NOT EXISTS workspace_deletion_requests (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 requested_by TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
 requested_at INTEGER NOT NULL CHECK(requested_at>=0),
 cancelled_at INTEGER CHECK(cancelled_at IS NULL OR cancelled_at>=requested_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS workspace_deletion_one_pending
 ON workspace_deletion_requests(workspace_id) WHERE cancelled_at IS NULL;
CREATE INDEX IF NOT EXISTS workspace_deletion_history
 ON workspace_deletion_requests(workspace_id,requested_at DESC,id);
