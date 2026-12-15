-- Proposed administrative review records; no automatic enforcement.
CREATE TABLE IF NOT EXISTS account_restrictions (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES accounts(id),
 kind TEXT NOT NULL CHECK(kind IN ('paid_cooldown','permanent')),
 reason TEXT NOT NULL CHECK(reason IN ('satisfaction_refund','confirmed_fraud')),
 review_id TEXT REFERENCES refund_reviews(id),
 approved_by TEXT NOT NULL,
 starts_at INTEGER NOT NULL,
 ends_at INTEGER,
 revoked_at INTEGER,
 CHECK((kind='permanent' AND ends_at IS NULL) OR (kind='paid_cooldown' AND ends_at IS NOT NULL AND ends_at>starts_at))
);
CREATE INDEX IF NOT EXISTS restrictions_account ON account_restrictions(account_id,starts_at);
CREATE TABLE IF NOT EXISTS admin_audit (
 id TEXT PRIMARY KEY,
 actor_id TEXT NOT NULL,
 action TEXT NOT NULL,
 target_type TEXT NOT NULL,
 target_id TEXT NOT NULL,
 reason_code TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- Restriction changes and audit entries must be written in one transaction.
-- Audit records must not contain payment credentials, tokens or customer message bodies.
