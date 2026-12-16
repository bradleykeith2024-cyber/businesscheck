-- A manual recovery releases only an exact known, verified expired session.
-- Insertions are restricted to the trusted staging recovery service.
CREATE TABLE IF NOT EXISTS checkout_expiry_recoveries (
 kind TEXT NOT NULL CHECK(kind IN ('subscription','tip')),
 attempt_id TEXT NOT NULL,
 workspace_id TEXT NOT NULL,
 session_id TEXT NOT NULL,
 amount_minor INTEGER NOT NULL CHECK(amount_minor>0),
 expected_updated_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 recovered_at INTEGER NOT NULL CHECK(recovered_at>=expires_at),
 actor_id TEXT NOT NULL REFERENCES accounts(id),
 PRIMARY KEY(kind,attempt_id)
);
CREATE TRIGGER IF NOT EXISTS checkout_expiry_recovery_guard
BEFORE INSERT ON checkout_expiry_recoveries
BEGIN
 SELECT CASE WHEN NEW.kind='subscription' AND NOT EXISTS(
 SELECT 1 FROM checkout_attempts a WHERE a.id=NEW.attempt_id AND a.workspace_id=NEW.workspace_id
 AND a.state='open' AND a.provider_session_id=NEW.session_id AND a.amount_minor=NEW.amount_minor
 AND a.updated_at=NEW.expected_updated_at AND a.updated_at<=NEW.recovered_at AND a.created_at<=NEW.expires_at
 AND NOT EXISTS(SELECT 1 FROM initial_subscription_activations i WHERE i.attempt_id=a.id)
 ) THEN RAISE(ABORT,'subscription checkout changed') END;
 SELECT CASE WHEN NEW.kind='tip' AND NOT EXISTS(
 SELECT 1 FROM tip_attempts a WHERE a.id=NEW.attempt_id AND a.workspace_id=NEW.workspace_id
 AND a.state='open' AND a.provider_session_id=NEW.session_id AND a.amount_minor=NEW.amount_minor
 AND a.updated_at=NEW.expected_updated_at AND a.updated_at<=NEW.recovered_at AND a.created_at<=NEW.expires_at
 AND NOT EXISTS(SELECT 1 FROM tip_completions i WHERE i.attempt_id=a.id)
 ) THEN RAISE(ABORT,'tip checkout changed') END;
END;
CREATE TRIGGER IF NOT EXISTS checkout_expiry_recovery_apply
AFTER INSERT ON checkout_expiry_recoveries
BEGIN
 UPDATE checkout_attempts SET state='expired',updated_at=NEW.recovered_at WHERE NEW.kind='subscription' AND id=NEW.attempt_id;
 UPDATE tip_attempts SET state='expired',updated_at=NEW.recovered_at WHERE NEW.kind='tip' AND id=NEW.attempt_id;
 INSERT INTO admin_audit(id,actor_id,action,target_type,target_id,reason_code)
 VALUES('checkout-expiry:'||NEW.kind||':'||NEW.attempt_id,NEW.actor_id,'recover_expired_checkout',NEW.kind,NEW.attempt_id,'verified_unpaid_expiry');
END;
CREATE TRIGGER IF NOT EXISTS checkout_expiry_recovery_immutable
BEFORE UPDATE ON checkout_expiry_recoveries BEGIN SELECT RAISE(ABORT,'immutable recovery'); END;
CREATE TRIGGER IF NOT EXISTS checkout_expiry_recovery_no_delete
BEFORE DELETE ON checkout_expiry_recoveries BEGIN SELECT RAISE(ABORT,'immutable recovery'); END;
