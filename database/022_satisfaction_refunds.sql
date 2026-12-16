-- Qualified satisfaction refunds only. Billing errors, legal refunds and
-- fraud reviews use separate workflows and do not count toward this policy.
-- Insert approvals only from an authenticated platform-admin workflow.
CREATE TABLE IF NOT EXISTS satisfaction_refund_approvals (
 review_id TEXT PRIMARY KEY REFERENCES refund_reviews(id),
 approved_by TEXT NOT NULL CHECK(length(trim(approved_by)) BETWEEN 1 AND 200),
 requested_at INTEGER NOT NULL,
 approved_at INTEGER NOT NULL,
 CHECK(requested_at>=0 AND approved_at>=requested_at)
);
CREATE TRIGGER IF NOT EXISTS satisfaction_approval_guard
BEFORE INSERT ON satisfaction_refund_approvals
BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM refund_reviews r JOIN initial_subscription_activations i ON i.payment_id=r.provider_payment_id
 JOIN checkout_attempts a ON a.id=i.attempt_id AND a.workspace_id=r.workspace_id
 JOIN payment_ledger p ON p.provider_payment_id=i.payment_id AND p.workspace_id=a.workspace_id
 WHERE r.id=NEW.review_id AND r.reason_category='satisfaction' AND r.status='pending'
 AND NEW.requested_at BETWEEN i.paid_at AND i.paid_at+1209600
 AND p.purpose='subscription' AND p.status='succeeded' AND p.refunded_minor=0
 ) THEN RAISE(ABORT,'refund requires individual review') END;
END;
CREATE TRIGGER IF NOT EXISTS satisfaction_approval_apply
AFTER INSERT ON satisfaction_refund_approvals
BEGIN
 UPDATE refund_reviews SET status='approved' WHERE id=NEW.review_id;
 INSERT INTO admin_audit(id,actor_id,action,target_type,target_id,reason_code)
 VALUES('refund-approval:'||NEW.review_id,NEW.approved_by,'approve_refund','refund_review',NEW.review_id,'satisfaction');
END;
-- A completion represents a provider-confirmed FULL refund and cancelled
-- subscription. This transaction records the result; it does not send money.
CREATE TABLE IF NOT EXISTS satisfaction_refund_completions (
 review_id TEXT PRIMARY KEY REFERENCES satisfaction_refund_approvals(review_id),
 event_id TEXT NOT NULL UNIQUE,
 provider_refund_id TEXT NOT NULL UNIQUE,
 payment_id TEXT NOT NULL UNIQUE,
 account_id TEXT NOT NULL REFERENCES accounts(id),
 amount_minor INTEGER NOT NULL CHECK(amount_minor>0),
 completed_at INTEGER NOT NULL CHECK(completed_at>=0),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>=completed_at)
);
CREATE TRIGGER IF NOT EXISTS satisfaction_completion_guard
BEFORE INSERT ON satisfaction_refund_completions
BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM refund_reviews r
 JOIN satisfaction_refund_approvals ap ON ap.review_id=r.id
 JOIN initial_subscription_activations i ON i.payment_id=r.provider_payment_id
 JOIN checkout_attempts a ON a.id=i.attempt_id AND a.workspace_id=r.workspace_id
 JOIN payment_ledger p ON p.provider_payment_id=i.payment_id AND p.workspace_id=a.workspace_id
 JOIN billing_accounts b ON b.workspace_id=a.workspace_id
 WHERE r.id=NEW.review_id AND r.reason_category='satisfaction' AND r.status='approved'
 AND r.provider_payment_id=NEW.payment_id AND a.account_id=NEW.account_id
 AND ap.approved_at<=NEW.completed_at
 AND p.purpose='subscription' AND p.currency='USD' AND p.status='succeeded'
 AND p.refunded_minor=0 AND p.gross_minor=NEW.amount_minor
 AND b.provider_subscription_id=i.subscription_id AND b.provider_customer_id=i.customer_id
 AND b.period_end=i.period_end AND b.plan_key=a.plan_key AND b.status IN ('active','cancelled')
 ) THEN RAISE(ABORT,'refund requires reconciliation') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM billing_events WHERE provider_event_id=NEW.event_id)
 THEN RAISE(ABORT,'refund event already recorded') END;
END;
CREATE TRIGGER IF NOT EXISTS satisfaction_completion_apply
AFTER INSERT ON satisfaction_refund_completions
BEGIN
 INSERT INTO billing_events(provider_event_id,event_type) VALUES(NEW.event_id,'satisfaction_refund_completed');
 UPDATE payment_ledger SET refunded_minor=NEW.amount_minor,updated_at=CURRENT_TIMESTAMP WHERE provider_payment_id=NEW.payment_id;
 UPDATE refund_reviews SET status='completed' WHERE id=NEW.review_id;
 UPDATE billing_accounts SET plan_key='free',status='free',provider_subscription_id=NULL,period_end=NULL,updated_at=CURRENT_TIMESTAMP
 WHERE workspace_id=(SELECT workspace_id FROM refund_reviews WHERE id=NEW.review_id);
 -- Count across workspaces for the verified purchaser account.
 -- Two UTC calendar months, clamping the day to the last day of the target month.
 INSERT INTO account_restrictions(id,account_id,kind,reason,review_id,approved_by,starts_at,ends_at)
 SELECT 'refund:'||NEW.review_id,NEW.account_id,
 CASE WHEN (SELECT COUNT(*) FROM satisfaction_refund_completions WHERE account_id=NEW.account_id)>=2 THEN 'permanent' ELSE 'paid_cooldown' END,
 'satisfaction_refund',NEW.review_id,ap.approved_by,NEW.recorded_at,
 CASE WHEN (SELECT COUNT(*) FROM satisfaction_refund_completions WHERE account_id=NEW.account_id)>=2 THEN NULL
 ELSE CAST(strftime('%s',date(NEW.recorded_at,'unixepoch','start of month','+2 months')) AS INTEGER)
 + (MIN(CAST(strftime('%d',NEW.recorded_at,'unixepoch') AS INTEGER),CAST(strftime('%d',date(NEW.recorded_at,'unixepoch','start of month','+3 months','-1 day')) AS INTEGER))-1)*86400
 + NEW.recorded_at%86400 END
 FROM satisfaction_refund_approvals ap WHERE ap.review_id=NEW.review_id;
 INSERT INTO admin_audit(id,actor_id,action,target_type,target_id,reason_code)
 SELECT 'refund-completion:'||NEW.review_id,approved_by,'apply_refund_restriction','account',NEW.account_id,'satisfaction_refund' FROM satisfaction_refund_approvals WHERE review_id=NEW.review_id;
END;
