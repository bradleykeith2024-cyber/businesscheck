-- Unnumbered PRODUCTION-SHAPED rehearsal proposal only. Install on a separate
-- disposable database after the tax-ledger and Kentucky admission proposals.
-- Do not combine with the isolated sandbox completion proposal. No money
-- movement or remote schema changes; the existing legacy execution block stays.
CREATE TABLE live_tax_refund_observations(
 payment_id TEXT PRIMARY KEY REFERENCES subscription_tax_payments(payment_id),
 review_id TEXT NOT NULL UNIQUE REFERENCES satisfaction_refund_approvals(review_id),
 invoice_id TEXT NOT NULL UNIQUE CHECK(substr(invoice_id,1,3)='in_'),
 refund_id TEXT NOT NULL UNIQUE CHECK(substr(refund_id,1,3)='re_'),
 charge_id TEXT NOT NULL UNIQUE CHECK(substr(charge_id,1,3)='ch_'),
 event_id TEXT NOT NULL UNIQUE CHECK(substr(event_id,1,4)='evt_'),
 provider_account_id TEXT NOT NULL CHECK(substr(provider_account_id,1,5)='acct_'),
 base_minor INTEGER NOT NULL CHECK(base_minor IN (1900,4900)),
 tax_minor INTEGER NOT NULL CHECK(tax_minor>0),
 gross_minor INTEGER NOT NULL CHECK(gross_minor=base_minor+tax_minor),
 refund_created_at INTEGER NOT NULL CHECK(refund_created_at>=0),
 event_created_at INTEGER NOT NULL CHECK(event_created_at>=refund_created_at),
 observed_at INTEGER NOT NULL CHECK(observed_at>=event_created_at)
);
CREATE TRIGGER live_tax_refund_observation_guard BEFORE INSERT ON live_tax_refund_observations BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM subscription_tax_payments t JOIN checkout_tax_modes m ON m.attempt_id=t.attempt_id
  JOIN checkout_attempts a ON a.id=t.attempt_id JOIN live_ky_checkout_admissions k ON k.attempt_id=a.id
  JOIN initial_subscription_activations i ON i.payment_id=t.payment_id AND i.attempt_id=a.id
  JOIN customer_refund_requests q ON q.payment_id=t.payment_id AND q.workspace_id=a.workspace_id AND q.account_id=a.account_id
  JOIN refund_reviews r ON r.id=q.review_id AND r.provider_payment_id=q.payment_id AND r.workspace_id=q.workspace_id
  JOIN satisfaction_refund_approvals ap ON ap.review_id=q.review_id AND ap.requested_at=q.requested_at
  WHERE t.payment_id=NEW.payment_id AND t.invoice_id=NEW.invoice_id AND t.kind='initial' AND t.currency='USD' AND t.country='US' AND t.region='KY'
  AND t.base_minor=NEW.base_minor AND t.tax_minor=NEW.tax_minor AND t.gross_minor=NEW.gross_minor
  AND m.environment='live' AND m.mode='stripe_automatic_exclusive' AND a.state='completed' AND substr(a.provider_session_id,1,8)='cs_live_'
  AND i.customer_id=t.customer_id AND i.subscription_id=t.subscription_id AND i.paid_at=t.paid_at AND i.period_end=t.period_end
  AND k.customer_id=t.customer_id AND k.workspace_id=a.workspace_id AND k.account_id=a.account_id AND k.provider_account_id=NEW.provider_account_id AND k.region='KY'
  AND q.review_id=NEW.review_id AND q.category='satisfaction' AND r.reason_category='satisfaction' AND r.status='approved'
  AND ap.approved_by<>q.account_id AND q.requested_at BETWEEN t.paid_at AND t.paid_at+1209600 AND ap.approved_at<=NEW.refund_created_at
 ) THEN RAISE(ABORT,'live tax refund requires signed matched approval') END;
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM subscription_tax_payments t JOIN checkout_attempts a ON a.id=t.attempt_id
  JOIN payment_ledger p ON p.provider_payment_id=t.payment_id AND p.workspace_id=a.workspace_id JOIN billing_accounts b ON b.workspace_id=a.workspace_id
  WHERE t.payment_id=NEW.payment_id AND p.status='succeeded' AND p.currency='USD' AND p.purpose='subscription' AND p.gross_minor=t.gross_minor AND p.refunded_minor=0
  AND b.provider_customer_id=t.customer_id AND b.provider_subscription_id=t.subscription_id AND b.plan_key=a.plan_key AND b.period_end=t.period_end AND b.status IN ('active','cancelled')
  AND NOT EXISTS(SELECT 1 FROM subscription_renewals n WHERE n.subscription_id=t.subscription_id)
  AND NOT EXISTS(SELECT 1 FROM satisfaction_refund_completions c WHERE c.payment_id=t.payment_id)
  AND NOT EXISTS(SELECT 1 FROM live_payment_risk_observations x WHERE x.payment_id=t.payment_id AND x.kind IN ('dispute','fraud_warning'))
 ) OR EXISTS(SELECT 1 FROM billing_events WHERE provider_event_id=NEW.event_id) OR EXISTS(SELECT 1 FROM payment_sandbox_environment)
 THEN RAISE(ABORT,'live tax refund requires unchanged billing and production-shaped isolation') END;
END;
CREATE TRIGGER live_tax_refund_observation_no_update BEFORE UPDATE ON live_tax_refund_observations BEGIN SELECT RAISE(ABORT,'live tax observation immutable'); END;
CREATE TRIGGER live_tax_refund_observation_no_delete BEFORE DELETE ON live_tax_refund_observations BEGIN SELECT RAISE(ABORT,'live tax observation immutable'); END;

-- Operator must independently review the actual provider Tax reversal. A
-- signed monetary refund alone cannot populate this table or apply policy.
CREATE TABLE live_tax_refund_receipts(
 payment_id TEXT PRIMARY KEY REFERENCES live_tax_refund_observations(payment_id),
 review_id TEXT NOT NULL UNIQUE REFERENCES satisfaction_refund_approvals(review_id),
 invoice_id TEXT NOT NULL UNIQUE,
 refund_id TEXT NOT NULL UNIQUE,
 provider_account_id TEXT NOT NULL,
 report_reference TEXT NOT NULL UNIQUE CHECK(length(report_reference) BETWEEN 1 AND 200 AND report_reference NOT GLOB '*[^A-Za-z0-9_-]*'),
 reversed_base_minor INTEGER NOT NULL CHECK(reversed_base_minor IN (-1900,-4900)),
 reversed_tax_minor INTEGER NOT NULL CHECK(reversed_tax_minor<0),
 reversed_gross_minor INTEGER NOT NULL CHECK(reversed_gross_minor=reversed_base_minor+reversed_tax_minor),
 reviewed_by TEXT NOT NULL REFERENCES accounts(id),
 verified_at INTEGER NOT NULL CHECK(verified_at>=0),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>=verified_at AND recorded_at-verified_at<=86400)
);
CREATE TRIGGER live_tax_refund_receipt_guard BEFORE INSERT ON live_tax_refund_receipts BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM live_tax_refund_observations o JOIN subscription_tax_payments t ON t.payment_id=o.payment_id
  JOIN checkout_attempts a ON a.id=t.attempt_id JOIN checkout_tax_modes m ON m.attempt_id=a.id
  JOIN customer_refund_requests q ON q.review_id=o.review_id AND q.payment_id=o.payment_id AND q.account_id=a.account_id AND q.workspace_id=a.workspace_id
  JOIN refund_reviews r ON r.id=q.review_id AND r.provider_payment_id=q.payment_id AND r.workspace_id=q.workspace_id
  WHERE o.payment_id=NEW.payment_id AND o.review_id=NEW.review_id AND o.invoice_id=NEW.invoice_id AND o.refund_id=NEW.refund_id AND o.provider_account_id=NEW.provider_account_id
  AND -o.base_minor=NEW.reversed_base_minor AND -o.tax_minor=NEW.reversed_tax_minor AND -o.gross_minor=NEW.reversed_gross_minor
  AND a.account_id<>NEW.reviewed_by AND NEW.verified_at>=o.observed_at AND r.status='approved' AND q.category='satisfaction' AND r.reason_category='satisfaction'
  AND m.environment='live' AND m.mode='stripe_automatic_exclusive' AND t.country='US' AND t.region='KY' AND t.currency='USD'
 ) THEN RAISE(ABORT,'live tax receipt mismatch') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM payment_sandbox_environment)
 OR EXISTS(SELECT 1 FROM live_payment_risk_observations x WHERE x.payment_id=NEW.payment_id AND x.kind IN ('dispute','fraud_warning'))
 OR EXISTS(SELECT 1 FROM subscription_renewals n JOIN subscription_tax_payments t ON t.subscription_id=n.subscription_id WHERE t.payment_id=NEW.payment_id)
 THEN RAISE(ABORT,'live tax receipt requires individual reconciliation') END;
END;
CREATE TRIGGER live_tax_refund_receipt_no_update BEFORE UPDATE ON live_tax_refund_receipts BEGIN SELECT RAISE(ABORT,'live tax receipt immutable'); END;
CREATE TRIGGER live_tax_refund_receipt_no_delete BEFORE DELETE ON live_tax_refund_receipts BEGIN SELECT RAISE(ABORT,'live tax receipt immutable'); END;

-- This production-shaped replacement leaves all sandbox/zero-tax completion
-- blocked. Keep the original policy trigger and legacy execution guard intact.
DROP TRIGGER tax_refund_completion_requires_review;
CREATE TRIGGER tax_refund_completion_requires_review BEFORE INSERT ON satisfaction_refund_completions
WHEN EXISTS(SELECT 1 FROM subscription_tax_payments WHERE payment_id=NEW.payment_id)
BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM live_tax_refund_receipts e JOIN live_tax_refund_observations o ON o.payment_id=e.payment_id
  JOIN subscription_tax_payments t ON t.payment_id=e.payment_id JOIN checkout_tax_modes m ON m.attempt_id=t.attempt_id JOIN checkout_attempts a ON a.id=t.attempt_id
  WHERE e.payment_id=NEW.payment_id AND e.review_id=NEW.review_id AND o.event_id=NEW.event_id AND e.refund_id=NEW.provider_refund_id
  AND a.account_id=NEW.account_id AND -e.reversed_gross_minor=NEW.amount_minor AND o.refund_created_at=NEW.completed_at AND e.recorded_at=NEW.recorded_at
  AND m.environment='live' AND m.mode='stripe_automatic_exclusive' AND NOT EXISTS(SELECT 1 FROM payment_sandbox_environment)
 ) THEN RAISE(ABORT,'tax refund completion requires dedicated reconciliation') END;
END;
CREATE TRIGGER live_tax_refund_receipt_apply AFTER INSERT ON live_tax_refund_receipts BEGIN
 INSERT INTO satisfaction_refund_completions(review_id,event_id,provider_refund_id,payment_id,account_id,amount_minor,completed_at,recorded_at)
 SELECT NEW.review_id,o.event_id,NEW.refund_id,NEW.payment_id,a.account_id,-NEW.reversed_gross_minor,o.refund_created_at,NEW.recorded_at
 FROM live_tax_refund_observations o JOIN subscription_tax_payments t ON t.payment_id=o.payment_id JOIN checkout_attempts a ON a.id=t.attempt_id WHERE o.payment_id=NEW.payment_id;
 INSERT INTO admin_audit(id,actor_id,action,target_type,target_id,reason_code)
 VALUES('live-tax-report-review:'||NEW.review_id,NEW.reviewed_by,'verify_live_tax_refund_receipt','refund_review',NEW.review_id,'satisfaction');
END;
