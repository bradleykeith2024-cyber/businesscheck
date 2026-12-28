-- One immutable, durable execution reservation per approved live refund.
-- A timeout never releases a reservation; only verified provider evidence
-- and an individually reviewed recovery process may resolve uncertainty.
CREATE TABLE IF NOT EXISTS live_refund_execution_attempts (
 review_id TEXT PRIMARY KEY REFERENCES satisfaction_refund_approvals(review_id),
 payment_id TEXT NOT NULL UNIQUE REFERENCES payment_ledger(provider_payment_id),
 charge_id TEXT NOT NULL UNIQUE,
 amount_minor INTEGER NOT NULL CHECK(amount_minor>0),
 executed_by TEXT NOT NULL REFERENCES accounts(id),
 reserved_at INTEGER NOT NULL CHECK(reserved_at>=0),
 state TEXT NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','submitted','uncertain')),
 provider_refund_id TEXT UNIQUE,
 updated_at INTEGER NOT NULL CHECK(updated_at>=reserved_at),
 CHECK((state='submitted' AND provider_refund_id IS NOT NULL) OR (state IN ('reserved','uncertain') AND provider_refund_id IS NULL))
);
CREATE TRIGGER IF NOT EXISTS live_refund_execution_guard
BEFORE INSERT ON live_refund_execution_attempts
BEGIN
 SELECT CASE WHEN NEW.state<>'reserved' OR NEW.updated_at<>NEW.reserved_at OR NOT EXISTS(
 SELECT 1 FROM customer_refund_requests q JOIN refund_reviews r ON r.id=q.review_id
 JOIN satisfaction_refund_approvals ap ON ap.review_id=r.id
 JOIN initial_subscription_activations i ON i.payment_id=q.payment_id
 JOIN checkout_attempts a ON a.id=i.attempt_id AND a.workspace_id=q.workspace_id
 JOIN payment_ledger p ON p.provider_payment_id=q.payment_id AND p.workspace_id=q.workspace_id
 JOIN billing_accounts b ON b.workspace_id=q.workspace_id
 WHERE q.review_id=NEW.review_id AND q.payment_id=NEW.payment_id AND r.provider_payment_id=q.payment_id
 AND r.workspace_id=q.workspace_id AND q.category='satisfaction' AND r.reason_category='satisfaction' AND r.status='approved'
 AND q.account_id=a.account_id AND q.account_id<>NEW.executed_by AND ap.requested_at=q.requested_at AND ap.approved_at<=NEW.reserved_at
 AND a.state='completed' AND substr(a.provider_session_id,1,8)='cs_live_' AND p.purpose='subscription' AND p.currency='USD'
 AND p.status='succeeded' AND p.refunded_minor=0 AND p.gross_minor=NEW.amount_minor AND a.amount_minor=p.gross_minor
 AND b.provider_subscription_id=i.subscription_id AND b.provider_customer_id=i.customer_id AND b.period_end=i.period_end
 AND b.plan_key=a.plan_key AND b.status IN ('active','cancelled')
 AND NOT EXISTS(SELECT 1 FROM subscription_renewals n WHERE n.subscription_id=i.subscription_id)
 AND NOT EXISTS(SELECT 1 FROM live_payment_risk_observations o WHERE o.payment_id=q.payment_id)
 AND NOT EXISTS(SELECT 1 FROM satisfaction_refund_completions c WHERE c.payment_id=q.payment_id)
 AND NOT EXISTS(SELECT 1 FROM payment_sandbox_environment)
 ) THEN RAISE(ABORT,'refund execution requires individual reconciliation') END;
END;
CREATE TRIGGER IF NOT EXISTS live_refund_execution_audit
AFTER INSERT ON live_refund_execution_attempts
BEGIN
 INSERT INTO admin_audit(id,actor_id,action,target_type,target_id,reason_code)
 VALUES('live-refund-execution:'||NEW.review_id,NEW.executed_by,'reserve_live_refund','refund_review',NEW.review_id,'satisfaction');
END;
CREATE TRIGGER IF NOT EXISTS live_refund_execution_update_guard
BEFORE UPDATE ON live_refund_execution_attempts
BEGIN
 SELECT CASE WHEN OLD.state<>'reserved' OR NEW.state NOT IN ('submitted','uncertain')
 OR NEW.review_id<>OLD.review_id OR NEW.payment_id<>OLD.payment_id OR NEW.charge_id<>OLD.charge_id
 OR NEW.amount_minor<>OLD.amount_minor OR NEW.executed_by<>OLD.executed_by OR NEW.reserved_at<>OLD.reserved_at
 OR NEW.updated_at<OLD.updated_at THEN RAISE(ABORT,'refund execution record is immutable') END;
END;
CREATE TRIGGER IF NOT EXISTS live_refund_execution_no_delete
BEFORE DELETE ON live_refund_execution_attempts BEGIN SELECT RAISE(ABORT,'refund execution history is immutable'); END;
