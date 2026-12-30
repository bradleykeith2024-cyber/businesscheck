-- Disposable, production-shaped proposal only; follows KY admission, renewal
-- reservation and live refund completion proposals. No network side effects.
-- The legacy no-tax refund execution guard remains unchanged.
CREATE VIEW live_ky_refund_release_eligible AS
 SELECT t.*,a.account_id,a.workspace_id,a.provider_session_id,k.provider_account_id,
 q.review_id,q.requested_at,ap.approved_at,ap.approved_by
 FROM subscription_tax_payments t JOIN checkout_attempts a ON a.id=t.attempt_id
 JOIN checkout_tax_modes m ON m.attempt_id=a.id
 JOIN live_ky_checkout_admissions k ON k.attempt_id=a.id AND k.account_id=a.account_id AND k.workspace_id=a.workspace_id
 JOIN live_ky_customer_provisions p ON p.workspace_id=a.workspace_id AND p.account_id=a.account_id AND p.customer_id=k.customer_id AND p.provider_account_id=k.provider_account_id AND p.state='ready'
 JOIN initial_subscription_activations i ON i.payment_id=t.payment_id AND i.attempt_id=a.id AND i.customer_id=t.customer_id AND i.subscription_id=t.subscription_id AND i.paid_at=t.paid_at AND i.period_end=t.period_end
 JOIN payment_ledger l ON l.provider_payment_id=t.payment_id AND l.workspace_id=a.workspace_id
 JOIN billing_accounts b ON b.workspace_id=a.workspace_id AND b.provider_subscription_id=t.subscription_id AND b.provider_customer_id=t.customer_id AND b.period_end=t.period_end AND b.plan_key=a.plan_key
 JOIN customer_refund_requests q ON q.payment_id=t.payment_id AND q.workspace_id=a.workspace_id AND q.account_id=a.account_id
 JOIN refund_reviews r ON r.id=q.review_id AND r.workspace_id=q.workspace_id AND r.provider_payment_id=q.payment_id
 JOIN satisfaction_refund_approvals ap ON ap.review_id=q.review_id AND ap.requested_at=q.requested_at
 WHERE t.kind='initial' AND t.currency='USD' AND t.country='US' AND t.region='KY' AND t.tax_minor>0
 AND a.state='completed' AND substr(a.provider_session_id,1,8)='cs_live_' AND a.amount_minor=t.base_minor
 AND m.environment='live' AND m.mode='stripe_automatic_exclusive' AND k.region='KY' AND k.customer_id=t.customer_id
 AND l.purpose='subscription' AND l.currency='USD' AND l.status='succeeded' AND l.gross_minor=t.gross_minor AND l.refunded_minor=0
 AND b.status IN ('active','cancelled') AND q.category='satisfaction' AND r.reason_category='satisfaction' AND r.status='approved'
 AND q.requested_at BETWEEN t.paid_at AND t.paid_at+1209600 AND ap.approved_by<>q.account_id
 AND NOT EXISTS(SELECT 1 FROM payment_sandbox_environment)
 AND NOT EXISTS(SELECT 1 FROM subscription_renewals n WHERE n.subscription_id=t.subscription_id)
 AND NOT EXISTS(SELECT 1 FROM live_ky_renewal_releases n WHERE n.subscription_id=t.subscription_id)
 AND NOT EXISTS(SELECT 1 FROM satisfaction_refund_completions c WHERE c.payment_id=t.payment_id)
 AND NOT EXISTS(SELECT 1 FROM live_tax_refund_observations o WHERE o.payment_id=t.payment_id)
 AND NOT EXISTS(SELECT 1 FROM live_refund_execution_attempts x WHERE x.payment_id=t.payment_id)
 AND NOT EXISTS(SELECT 1 FROM live_payment_risk_observations x WHERE x.payment_id=t.payment_id)
 AND NOT EXISTS(SELECT 1 FROM billing_accounts x WHERE x.provider_customer_id=t.customer_id AND x.workspace_id<>a.workspace_id);

CREATE TABLE live_ky_refund_releases(
 review_id TEXT PRIMARY KEY REFERENCES satisfaction_refund_approvals(review_id),
 payment_id TEXT NOT NULL UNIQUE REFERENCES subscription_tax_payments(payment_id),
 invoice_id TEXT NOT NULL UNIQUE CHECK(substr(invoice_id,1,3)='in_'),
 subscription_id TEXT NOT NULL UNIQUE CHECK(substr(subscription_id,1,4)='sub_'),
 charge_id TEXT NOT NULL UNIQUE CHECK(substr(charge_id,1,3)='ch_'),
 provider_account_id TEXT NOT NULL CHECK(substr(provider_account_id,1,5)='acct_'),
 base_minor INTEGER NOT NULL CHECK(base_minor IN (1900,4900)),
 tax_minor INTEGER NOT NULL CHECK(tax_minor>0),
 gross_minor INTEGER NOT NULL CHECK(gross_minor=base_minor+tax_minor),
 actor_id TEXT NOT NULL REFERENCES accounts(id),
 state TEXT NOT NULL CHECK(state IN ('canceling','canceled','refunding','submitted','uncertain')),
 canceled_at INTEGER,
 refund_id TEXT UNIQUE CHECK(refund_id IS NULL OR substr(refund_id,1,3)='re_'),
 reserved_at INTEGER NOT NULL CHECK(reserved_at>=0),
 updated_at INTEGER NOT NULL CHECK(updated_at>=reserved_at),
 CHECK(canceled_at IS NULL OR (canceled_at>=0 AND canceled_at<=updated_at)),
 CHECK((state='canceling' AND canceled_at IS NULL AND refund_id IS NULL) OR
       (state IN ('canceled','refunding') AND canceled_at IS NOT NULL AND refund_id IS NULL) OR
       (state='submitted' AND canceled_at IS NOT NULL AND refund_id IS NOT NULL) OR
       (state='uncertain' AND refund_id IS NULL))
);
CREATE TRIGGER live_ky_refund_release_insert_guard BEFORE INSERT ON live_ky_refund_releases BEGIN
 SELECT CASE WHEN NEW.state<>'canceling' OR NEW.updated_at<>NEW.reserved_at OR NOT EXISTS(
  SELECT 1 FROM live_ky_refund_release_eligible e WHERE e.review_id=NEW.review_id AND e.payment_id=NEW.payment_id
  AND e.invoice_id=NEW.invoice_id AND e.subscription_id=NEW.subscription_id AND e.provider_account_id=NEW.provider_account_id
  AND e.base_minor=NEW.base_minor AND e.tax_minor=NEW.tax_minor AND e.gross_minor=NEW.gross_minor
  AND e.account_id<>NEW.actor_id AND e.approved_at<=NEW.reserved_at AND NEW.reserved_at<e.period_end
 ) THEN RAISE(ABORT,'refund release requires exact approved initial payment') END;
END;
CREATE TRIGGER live_ky_refund_release_update_guard BEFORE UPDATE ON live_ky_refund_releases BEGIN
 SELECT CASE WHEN NEW.review_id<>OLD.review_id OR NEW.payment_id<>OLD.payment_id OR NEW.invoice_id<>OLD.invoice_id OR
 NEW.subscription_id<>OLD.subscription_id OR NEW.charge_id<>OLD.charge_id OR NEW.provider_account_id<>OLD.provider_account_id OR
 NEW.base_minor<>OLD.base_minor OR NEW.tax_minor<>OLD.tax_minor OR NEW.gross_minor<>OLD.gross_minor OR NEW.reserved_at<>OLD.reserved_at OR NEW.updated_at<OLD.updated_at
 OR (OLD.canceled_at IS NOT NULL AND NEW.canceled_at IS NOT OLD.canceled_at)
 OR (NEW.state<>'refunding' AND NEW.actor_id<>OLD.actor_id)
 OR NOT ((OLD.state='canceling' AND NEW.state IN ('canceled','uncertain')) OR
         (OLD.state='canceled' AND NEW.state='refunding') OR (OLD.state='refunding' AND NEW.state IN ('submitted','uncertain')))
 THEN RAISE(ABORT,'refund release transition refused') END;
 SELECT CASE WHEN NEW.state='refunding' AND NOT EXISTS(
  SELECT 1 FROM live_ky_refund_release_eligible e WHERE e.review_id=NEW.review_id AND e.payment_id=NEW.payment_id
  AND e.invoice_id=NEW.invoice_id AND e.subscription_id=NEW.subscription_id AND e.provider_account_id=NEW.provider_account_id
  AND e.base_minor=NEW.base_minor AND e.tax_minor=NEW.tax_minor AND e.gross_minor=NEW.gross_minor
  AND e.account_id<>NEW.actor_id AND e.approved_at<=NEW.updated_at AND NEW.updated_at<e.period_end
  AND NEW.canceled_at>=e.approved_at
 ) THEN RAISE(ABORT,'refund release eligibility changed') END;
END;
CREATE TRIGGER live_ky_refund_release_no_delete BEFORE DELETE ON live_ky_refund_releases BEGIN SELECT RAISE(ABORT,'refund release history immutable'); END;
CREATE TRIGGER live_ky_refund_release_insert_audit AFTER INSERT ON live_ky_refund_releases BEGIN
 INSERT INTO admin_audit(id,actor_id,action,target_type,target_id,reason_code)
 VALUES('ky-tax-refund:cancel:'||NEW.review_id,NEW.actor_id,'reserve_ky_tax_refund','refund_review',NEW.review_id,'cancel');
END;
CREATE TRIGGER live_ky_refund_release_update_audit AFTER UPDATE ON live_ky_refund_releases WHEN NEW.state='refunding' BEGIN
 INSERT INTO admin_audit(id,actor_id,action,target_type,target_id,reason_code)
 VALUES('ky-tax-refund:refund:'||NEW.review_id,NEW.actor_id,'reserve_ky_tax_refund','refund_review',NEW.review_id,'refund');
END;
