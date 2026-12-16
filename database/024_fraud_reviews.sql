-- Fraud reports are allegations until an authorized platform administrator
-- confirms them. Never insert a decision from an automated detector.
CREATE TABLE IF NOT EXISTS fraud_reviews (
 id TEXT PRIMARY KEY,
 account_id TEXT NOT NULL REFERENCES accounts(id),
 evidence_ref TEXT NOT NULL CHECK(length(evidence_ref) BETWEEN 1 AND 200),
 category TEXT NOT NULL CHECK(category IN ('payment_fraud','account_abuse','other')),
 created_at INTEGER NOT NULL CHECK(created_at>=0)
);
CREATE TABLE IF NOT EXISTS fraud_review_decisions (
 review_id TEXT PRIMARY KEY REFERENCES fraud_reviews(id),
 actor_id TEXT NOT NULL CHECK(length(trim(actor_id)) BETWEEN 1 AND 200),
 outcome TEXT NOT NULL CHECK(outcome IN ('confirmed','dismissed')),
 decided_at INTEGER NOT NULL CHECK(decided_at>=0)
);
CREATE TRIGGER IF NOT EXISTS fraud_decision_guard
BEFORE INSERT ON fraud_review_decisions
BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM fraud_reviews r WHERE r.id=NEW.review_id
 AND r.created_at<=NEW.decided_at AND r.account_id<>NEW.actor_id
 ) THEN RAISE(ABORT,'invalid fraud decision') END;
END;
CREATE TRIGGER IF NOT EXISTS fraud_decision_apply
AFTER INSERT ON fraud_review_decisions
BEGIN
 INSERT INTO admin_audit(id,actor_id,action,target_type,target_id,reason_code)
 VALUES('fraud-decision:'||NEW.review_id,NEW.actor_id,'decide_fraud_review','fraud_review',NEW.review_id,NEW.outcome);
 INSERT INTO account_restrictions(id,account_id,kind,reason,approved_by,starts_at)
 SELECT 'fraud:'||r.id,r.account_id,'permanent','confirmed_fraud',NEW.actor_id,NEW.decided_at
 FROM fraud_reviews r WHERE r.id=NEW.review_id AND NEW.outcome='confirmed';
END;
CREATE TRIGGER IF NOT EXISTS fraud_decision_immutable_update
BEFORE UPDATE ON fraud_review_decisions BEGIN SELECT RAISE(ABORT,'decision is immutable'); END;
CREATE TRIGGER IF NOT EXISTS fraud_decision_immutable_delete
BEFORE DELETE ON fraud_review_decisions BEGIN SELECT RAISE(ABORT,'decision is immutable'); END;
