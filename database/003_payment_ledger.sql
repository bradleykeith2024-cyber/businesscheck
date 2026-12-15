-- Proposed payment ledger. No card data is stored.
CREATE TABLE IF NOT EXISTS payment_ledger (
 provider_payment_id TEXT PRIMARY KEY,
 workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
 purpose TEXT NOT NULL CHECK(purpose IN ('subscription','tip')),
 currency TEXT NOT NULL CHECK(length(currency)=3),
 gross_minor INTEGER NOT NULL CHECK(gross_minor>=0),
 refunded_minor INTEGER NOT NULL DEFAULT 0 CHECK(refunded_minor>=0 AND refunded_minor<=gross_minor),
 fee_minor INTEGER CHECK(fee_minor>=0),
 status TEXT NOT NULL CHECK(status IN ('pending','succeeded','failed','disputed')),
 received_at TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS payment_ledger_received ON payment_ledger(received_at);
-- Tips are voluntary and must never affect entitlements or service priority.
