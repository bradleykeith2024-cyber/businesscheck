-- Proposed commercial schema; apply after 001_workspace.sql.
CREATE TABLE IF NOT EXISTS billing_accounts (
 workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
 provider_customer_id TEXT UNIQUE,
 provider_subscription_id TEXT UNIQUE,
 plan_key TEXT NOT NULL DEFAULT 'free',
 status TEXT NOT NULL DEFAULT 'free',
 period_end INTEGER,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS billing_events (
 provider_event_id TEXT PRIMARY KEY,
 event_type TEXT NOT NULL,
 processed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS usage_periods (
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 period_key TEXT NOT NULL,
 ai_requests INTEGER NOT NULL DEFAULT 0 CHECK(ai_requests>=0),
 search_requests INTEGER NOT NULL DEFAULT 0 CHECK(search_requests>=0),
 reserved_cost_micros INTEGER NOT NULL DEFAULT 0 CHECK(reserved_cost_micros>=0),
 PRIMARY KEY(workspace_id,period_key)
);
CREATE TABLE IF NOT EXISTS refund_reviews (
 id TEXT PRIMARY KEY,
 workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
 provider_payment_id TEXT NOT NULL UNIQUE,
 reason_category TEXT NOT NULL CHECK(reason_category IN ('satisfaction','billing_error','legal','suspected_abuse','other')),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','declined','completed')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
