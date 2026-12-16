-- Durable reservation of checkout creation. No customer card data.
-- An ambiguous provider response stays blocked until explicitly reconciled.
CREATE TABLE IF NOT EXISTS checkout_attempts (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 plan_key TEXT NOT NULL CHECK(plan_key IN ('professional','business','business_plus')),
 provider_price_id TEXT NOT NULL CHECK(length(provider_price_id) BETWEEN 1 AND 128),
 amount_minor INTEGER NOT NULL CHECK(amount_minor>0),
 state TEXT NOT NULL DEFAULT 'creating' CHECK(state IN ('creating','open','uncertain','completed','expired','failed')),
 provider_session_id TEXT UNIQUE,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 CHECK(state NOT IN ('open','completed') OR provider_session_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS checkout_one_unresolved_workspace ON checkout_attempts(workspace_id) WHERE state IN ('creating','open','uncertain');
CREATE INDEX IF NOT EXISTS checkout_workspace_history ON checkout_attempts(workspace_id,created_at);
