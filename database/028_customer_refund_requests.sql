-- Customer-submitted refund requests have a server-recorded timestamp.
-- No provider refund or account restriction is initiated by submission.
CREATE TABLE IF NOT EXISTS customer_refund_requests (
 review_id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 account_id TEXT NOT NULL REFERENCES accounts(id),
 payment_id TEXT NOT NULL UNIQUE REFERENCES payment_ledger(provider_payment_id),
 category TEXT NOT NULL CHECK(category IN ('satisfaction','billing_error','legal','other')),
 requested_at INTEGER NOT NULL CHECK(requested_at>=0)
);
CREATE TRIGGER IF NOT EXISTS customer_refund_request_guard
BEFORE INSERT ON customer_refund_requests
BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM memberships m JOIN payment_ledger p ON p.workspace_id=m.workspace_id
 WHERE m.workspace_id=NEW.workspace_id AND m.account_id=NEW.account_id AND m.role='owner'
 AND p.provider_payment_id=NEW.payment_id AND p.status='succeeded'
 ) THEN RAISE(ABORT,'refund request not authorized') END;
 SELECT CASE WHEN NEW.category='satisfaction' AND NOT EXISTS(
 SELECT 1 FROM initial_subscription_activations i JOIN checkout_attempts a ON a.id=i.attempt_id
 JOIN billing_accounts b ON b.workspace_id=a.workspace_id
 JOIN payment_ledger p ON p.provider_payment_id=i.payment_id
 WHERE i.payment_id=NEW.payment_id AND a.workspace_id=NEW.workspace_id AND a.account_id=NEW.account_id
 AND b.provider_subscription_id=i.subscription_id AND b.period_end=i.period_end AND b.status='active'
 AND p.refunded_minor=0 AND NEW.requested_at BETWEEN i.paid_at AND i.paid_at+1209600
 ) THEN RAISE(ABORT,'satisfaction request needs individual review') END;
END;
CREATE TRIGGER IF NOT EXISTS customer_refund_request_apply
AFTER INSERT ON customer_refund_requests
BEGIN
 INSERT INTO refund_reviews(id,workspace_id,provider_payment_id,reason_category)
 VALUES(NEW.review_id,NEW.workspace_id,NEW.payment_id,NEW.category);
END;
CREATE TRIGGER IF NOT EXISTS customer_refund_request_immutable
BEFORE UPDATE ON customer_refund_requests
BEGIN SELECT RAISE(ABORT,'refund request is immutable'); END;
CREATE TRIGGER IF NOT EXISTS customer_refund_request_no_delete
BEFORE DELETE ON customer_refund_requests
BEGIN SELECT RAISE(ABORT,'refund request is immutable'); END;
CREATE TRIGGER IF NOT EXISTS recorded_refund_approval_guard
BEFORE INSERT ON satisfaction_refund_approvals
WHEN EXISTS(SELECT 1 FROM customer_refund_requests WHERE review_id=NEW.review_id)
BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM customer_refund_requests c
 WHERE c.review_id=NEW.review_id AND c.requested_at=NEW.requested_at AND c.account_id<>NEW.approved_by
 ) THEN RAISE(ABORT,'invalid recorded refund approval') END;
END;
