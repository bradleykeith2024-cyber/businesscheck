-- Proposed global spending and idempotency guard. Not deployed.
CREATE TABLE IF NOT EXISTS platform_usage (
 period_key TEXT PRIMARY KEY,
 reserved_cost_micros INTEGER NOT NULL DEFAULT 0 CHECK(reserved_cost_micros>=0)
);
CREATE TABLE IF NOT EXISTS usage_reservations (
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 request_id TEXT NOT NULL,
 period_key TEXT NOT NULL,
 cost_micros INTEGER NOT NULL CHECK(cost_micros>=0),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(workspace_id,request_id)
);
-- Reserve platform and workspace budgets and insert request ID in one transaction.
-- A duplicate request must never invoke a provider again automatically.
