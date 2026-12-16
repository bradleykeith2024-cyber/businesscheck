-- Revoke existing sessions when an immediately effective permanent restriction
-- is recorded. A paid-only cooldown does not revoke free-tier sessions.
CREATE TRIGGER IF NOT EXISTS permanent_restriction_revoke_sessions
AFTER INSERT ON account_restrictions
WHEN NEW.kind='permanent' AND NEW.revoked_at IS NULL
 AND NEW.starts_at<=CAST(strftime('%s','now') AS INTEGER)
BEGIN
 UPDATE account_sessions SET revoked_at=CAST(strftime('%s','now') AS INTEGER)
 WHERE account_id=NEW.account_id AND revoked_at IS NULL;
END;
CREATE TRIGGER IF NOT EXISTS permanent_restriction_update_revoke_sessions
AFTER UPDATE ON account_restrictions
WHEN NEW.kind='permanent' AND NEW.revoked_at IS NULL
 AND NEW.starts_at<=CAST(strftime('%s','now') AS INTEGER)
BEGIN
 UPDATE account_sessions SET revoked_at=CAST(strftime('%s','now') AS INTEGER)
 WHERE account_id=NEW.account_id AND revoked_at IS NULL;
END;
CREATE TRIGGER IF NOT EXISTS permanent_restriction_deny_new_session
BEFORE INSERT ON account_sessions
WHEN EXISTS(SELECT 1 FROM account_restrictions r WHERE r.account_id=NEW.account_id
 AND r.kind='permanent' AND r.revoked_at IS NULL AND r.starts_at<=NEW.created_at)
BEGIN
 SELECT RAISE(ABORT,'account access restricted');
END;
-- Cover existing active bans when this migration is first installed.
UPDATE account_sessions SET revoked_at=CAST(strftime('%s','now') AS INTEGER)
WHERE revoked_at IS NULL AND EXISTS(SELECT 1 FROM account_restrictions r
 WHERE r.account_id=account_sessions.account_id AND r.kind='permanent'
 AND r.revoked_at IS NULL AND r.starts_at<=CAST(strftime('%s','now') AS INTEGER));
