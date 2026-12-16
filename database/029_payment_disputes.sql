-- Verified provider dispute observations, separate from fraud decisions.
-- No changes to entitlements, balances, refunds or account restrictions.
CREATE TABLE IF NOT EXISTS payment_dispute_observations (
 event_id TEXT PRIMARY KEY,
 dispute_id TEXT NOT NULL,
 payment_id TEXT NOT NULL REFERENCES payment_ledger(provider_payment_id),
 charge_id TEXT NOT NULL,
 amount_minor INTEGER NOT NULL CHECK(amount_minor>0),
 currency TEXT NOT NULL CHECK(currency='USD'),
 provider_status TEXT NOT NULL CHECK(provider_status IN ('warning_needs_response','warning_under_review','warning_closed','needs_response','under_review','won','lost','prevented')),
 due_at INTEGER CHECK(due_at IS NULL OR due_at>=0),
 event_at INTEGER NOT NULL CHECK(event_at>=0),
 observed_at INTEGER NOT NULL CHECK(observed_at>=0)
);
CREATE INDEX IF NOT EXISTS dispute_observation_history ON payment_dispute_observations(dispute_id,observed_at);
CREATE TRIGGER IF NOT EXISTS dispute_observation_guard
BEFORE INSERT ON payment_dispute_observations
BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM payment_ledger p WHERE p.provider_payment_id=NEW.payment_id AND p.currency=NEW.currency AND p.gross_minor>=NEW.amount_minor AND p.status IN ('succeeded','disputed'))
 THEN RAISE(ABORT,'dispute requires reconciliation') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM payment_dispute_observations d WHERE d.dispute_id=NEW.dispute_id AND (d.payment_id<>NEW.payment_id OR d.charge_id<>NEW.charge_id))
 THEN RAISE(ABORT,'dispute identity mismatch') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM payment_dispute_observations d WHERE d.dispute_id=NEW.dispute_id AND d.observed_at>NEW.observed_at)
 THEN RAISE(ABORT,'stale dispute observation') END;
END;
CREATE TRIGGER IF NOT EXISTS dispute_observation_apply
AFTER INSERT ON payment_dispute_observations
BEGIN
 INSERT INTO billing_events(provider_event_id,event_type) VALUES(NEW.event_id,'payment_dispute_observed');
END;
CREATE TRIGGER IF NOT EXISTS dispute_observation_immutable
BEFORE UPDATE ON payment_dispute_observations BEGIN SELECT RAISE(ABORT,'immutable dispute observation'); END;
CREATE TRIGGER IF NOT EXISTS dispute_observation_no_delete
BEFORE DELETE ON payment_dispute_observations BEGIN SELECT RAISE(ABORT,'immutable dispute observation'); END;
