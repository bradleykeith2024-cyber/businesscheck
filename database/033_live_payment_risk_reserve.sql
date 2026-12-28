-- Live payment risk observations are evidence, not account-abuse decisions or
-- bank transfers. No sandbox payment can enter this evidence ledger.
CREATE TABLE IF NOT EXISTS live_payment_risk_observations (
 event_id TEXT PRIMARY KEY,
 payment_id TEXT NOT NULL REFERENCES payment_ledger(provider_payment_id),
 charge_id TEXT NOT NULL,
 provider_object_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('refund','charge_refund','dispute','fraud_warning')),
 provider_status TEXT NOT NULL,
 amount_minor INTEGER NOT NULL CHECK(amount_minor>0),
 refunded_minor INTEGER NOT NULL CHECK(refunded_minor>=0),
 event_at INTEGER NOT NULL CHECK(event_at>=0),
 observed_at INTEGER NOT NULL CHECK(observed_at>=event_at),
 CHECK((kind='refund' AND provider_status IN ('pending','requires_action','succeeded','failed','canceled'))
 OR (kind='charge_refund' AND provider_status='observed')
 OR (kind='dispute' AND provider_status IN ('warning_needs_response','warning_under_review','warning_closed','needs_response','under_review','won','lost','prevented'))
 OR (kind='fraud_warning' AND provider_status IN ('actionable','not_actionable')))
);
CREATE INDEX IF NOT EXISTS live_risk_payment_history ON live_payment_risk_observations(payment_id,observed_at);
CREATE INDEX IF NOT EXISTS live_risk_object_history ON live_payment_risk_observations(provider_object_id,observed_at);
CREATE TRIGGER IF NOT EXISTS live_risk_guard
BEFORE INSERT ON live_payment_risk_observations
BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM payment_ledger p WHERE p.provider_payment_id=NEW.payment_id
 AND p.purpose='subscription' AND p.currency='USD' AND p.gross_minor>=NEW.amount_minor
 AND p.gross_minor>=NEW.refunded_minor AND p.status IN ('succeeded','disputed')
 AND (EXISTS(SELECT 1 FROM initial_subscription_activations i JOIN checkout_attempts a ON a.id=i.attempt_id
 WHERE i.payment_id=p.provider_payment_id AND a.workspace_id=p.workspace_id AND substr(a.provider_session_id,1,8)='cs_live_')
 OR EXISTS(SELECT 1 FROM subscription_renewals r JOIN initial_subscription_activations i ON i.subscription_id=r.subscription_id
 JOIN checkout_attempts a ON a.id=i.attempt_id
 WHERE r.payment_id=p.provider_payment_id AND r.workspace_id=p.workspace_id AND a.workspace_id=p.workspace_id AND substr(a.provider_session_id,1,8)='cs_live_'))
 ) THEN RAISE(ABORT,'live payment risk requires reconciliation') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM billing_events WHERE provider_event_id=NEW.event_id)
 OR EXISTS(SELECT 1 FROM live_payment_risk_observations o WHERE o.provider_object_id=NEW.provider_object_id
 AND (o.payment_id<>NEW.payment_id OR o.charge_id<>NEW.charge_id OR o.kind<>NEW.kind))
 THEN RAISE(ABORT,'live risk identity mismatch') END;
END;
CREATE TRIGGER IF NOT EXISTS live_risk_apply
AFTER INSERT ON live_payment_risk_observations
BEGIN
 INSERT INTO billing_events(provider_event_id,event_type) VALUES(NEW.event_id,'live_payment_risk_observed');
END;
CREATE TRIGGER IF NOT EXISTS live_risk_immutable_update
BEFORE UPDATE ON live_payment_risk_observations BEGIN SELECT RAISE(ABORT,'immutable live risk observation'); END;
CREATE TRIGGER IF NOT EXISTS live_risk_immutable_delete
BEFORE DELETE ON live_payment_risk_observations BEGIN SELECT RAISE(ABORT,'immutable live risk observation'); END;

-- The actual money must be physically segregated outside this ledger. An
-- observation of a settled Stripe charge is not evidence of segregation.
CREATE TABLE IF NOT EXISTS live_payment_settlement_observations (
 id TEXT PRIMARY KEY,
 payment_id TEXT NOT NULL REFERENCES payment_ledger(provider_payment_id),
 charge_id TEXT NOT NULL,
 balance_transaction_id TEXT NOT NULL,
 gross_minor INTEGER NOT NULL CHECK(gross_minor>0),
 fee_minor INTEGER NOT NULL CHECK(fee_minor>=0 AND fee_minor<=gross_minor),
 net_minor INTEGER NOT NULL CHECK(net_minor=gross_minor-fee_minor),
 provider_status TEXT NOT NULL CHECK(provider_status IN ('pending','available')),
 available_on INTEGER NOT NULL CHECK(available_on>=0),
 observed_at INTEGER NOT NULL CHECK(observed_at>=0)
);
CREATE INDEX IF NOT EXISTS live_settlement_payment_history ON live_payment_settlement_observations(payment_id,observed_at);
CREATE TRIGGER IF NOT EXISTS live_settlement_guard
BEFORE INSERT ON live_payment_settlement_observations
BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM payment_ledger p WHERE p.provider_payment_id=NEW.payment_id AND p.purpose='subscription'
 AND p.currency='USD' AND p.gross_minor=NEW.gross_minor AND p.status IN ('succeeded','disputed')
 AND (EXISTS(SELECT 1 FROM initial_subscription_activations i JOIN checkout_attempts a ON a.id=i.attempt_id
 WHERE i.payment_id=p.provider_payment_id AND a.workspace_id=p.workspace_id AND substr(a.provider_session_id,1,8)='cs_live_')
 OR EXISTS(SELECT 1 FROM subscription_renewals r JOIN initial_subscription_activations i ON i.subscription_id=r.subscription_id
 JOIN checkout_attempts a ON a.id=i.attempt_id
 WHERE r.payment_id=p.provider_payment_id AND r.workspace_id=p.workspace_id AND a.workspace_id=p.workspace_id AND substr(a.provider_session_id,1,8)='cs_live_'))
 ) THEN RAISE(ABORT,'live settlement requires reconciliation') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM live_payment_settlement_observations o WHERE
 (o.payment_id=NEW.payment_id AND (o.charge_id<>NEW.charge_id OR o.balance_transaction_id<>NEW.balance_transaction_id))
 OR (o.balance_transaction_id=NEW.balance_transaction_id AND o.payment_id<>NEW.payment_id))
 THEN RAISE(ABORT,'live settlement identity mismatch') END;
END;
CREATE TRIGGER IF NOT EXISTS live_settlement_immutable_update
BEFORE UPDATE ON live_payment_settlement_observations BEGIN SELECT RAISE(ABORT,'immutable live settlement observation'); END;
CREATE TRIGGER IF NOT EXISTS live_settlement_immutable_delete
BEFORE DELETE ON live_payment_settlement_observations BEGIN SELECT RAISE(ABORT,'immutable live settlement observation'); END;
