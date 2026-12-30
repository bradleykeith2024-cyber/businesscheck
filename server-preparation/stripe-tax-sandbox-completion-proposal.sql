-- PROPOSAL ONLY: disposable database rehearsal, not a numbered migration.
-- Never install on a remote database. No provider API or route calls this.
-- The trusted reviewer must independently retrieve the exact Stripe sandbox
-- Tax refund transaction and re-read the current succeeded Refund, charge,
-- invoice and cancelled subscription in the expected account. The row below
-- records that review, not a tax report API claim or a customer-supplied form.
-- Keep live tax-mode and zero-tax completion blocked.
CREATE TABLE sandbox_tax_refund_completion_evidence (
 payment_id TEXT PRIMARY KEY REFERENCES sandbox_tax_refund_observations(payment_id),
 review_id TEXT NOT NULL UNIQUE REFERENCES satisfaction_refund_approvals(review_id),
 invoice_id TEXT NOT NULL UNIQUE,
 refund_id TEXT NOT NULL UNIQUE,
 report_reference TEXT NOT NULL UNIQUE CHECK(length(report_reference) BETWEEN 1 AND 200 AND report_reference NOT GLOB '*[^A-Za-z0-9_-]*'),
 report_kind TEXT NOT NULL CHECK(report_kind='refund'),
 environment TEXT NOT NULL CHECK(environment='sandbox'),
 currency TEXT NOT NULL CHECK(currency='USD'),
 country TEXT NOT NULL CHECK(country='US'),
 region TEXT NOT NULL CHECK(region='KY'),
 reversed_base_minor INTEGER NOT NULL CHECK(reversed_base_minor IN (-1900,-4900)),
 reversed_tax_minor INTEGER NOT NULL CHECK(typeof(reversed_tax_minor)='integer' AND reversed_tax_minor<0),
 reversed_gross_minor INTEGER NOT NULL CHECK(reversed_gross_minor=reversed_base_minor+reversed_tax_minor),
 refund_created_at INTEGER NOT NULL CHECK(typeof(refund_created_at)='integer' AND refund_created_at>=0),
 reviewed_by TEXT NOT NULL REFERENCES accounts(id),
 reviewed_at INTEGER NOT NULL CHECK(typeof(reviewed_at)='integer' AND reviewed_at>=refund_created_at),
 CHECK(substr(invoice_id,1,3)='in_' AND substr(refund_id,1,3)='re_')
);
CREATE TRIGGER sandbox_tax_completion_evidence_guard
BEFORE INSERT ON sandbox_tax_refund_completion_evidence BEGIN
 -- D1 has a smaller expression-depth limit than desktop SQLite. Keep
 -- independent, conjunctive checks in separate statements; all run within
 -- this same BEFORE trigger, and failure of any aborts the entire insert.
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM sandbox_tax_refund_observations o
 JOIN subscription_tax_payments t ON t.payment_id=o.payment_id
 JOIN checkout_tax_modes m ON m.attempt_id=t.attempt_id
 JOIN initial_subscription_activations i ON i.payment_id=t.payment_id AND i.attempt_id=t.attempt_id
 JOIN checkout_attempts a ON a.id=t.attempt_id
 WHERE o.payment_id=NEW.payment_id AND o.review_id=NEW.review_id AND o.refund_id=NEW.refund_id AND o.invoice_id=NEW.invoice_id
 AND t.invoice_id=o.invoice_id AND t.kind='initial' AND t.country=NEW.country AND t.region=NEW.region AND t.currency=NEW.currency
 AND t.base_minor=o.base_minor AND t.tax_minor=o.tax_minor AND t.gross_minor=o.gross_minor
 AND NEW.reversed_base_minor=-t.base_minor AND NEW.reversed_tax_minor=-t.tax_minor AND NEW.reversed_gross_minor=-t.gross_minor
 AND m.mode='stripe_automatic_exclusive' AND m.environment='sandbox'
 AND a.state='completed' AND substr(a.provider_session_id,1,8)='cs_test_' AND a.amount_minor=t.base_minor
 AND i.customer_id=t.customer_id AND i.subscription_id=t.subscription_id AND i.paid_at=t.paid_at AND i.period_end=t.period_end
 ) THEN RAISE(ABORT,'sandbox tax completion requires matched monetary evidence') END;
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM sandbox_tax_refund_observations o
 JOIN subscription_tax_payments t ON t.payment_id=o.payment_id
 JOIN checkout_attempts a ON a.id=t.attempt_id
 JOIN customer_refund_requests q ON q.review_id=o.review_id AND q.payment_id=t.payment_id
 JOIN refund_reviews r ON r.id=q.review_id AND r.provider_payment_id=q.payment_id AND r.workspace_id=q.workspace_id
 JOIN satisfaction_refund_approvals ap ON ap.review_id=q.review_id AND ap.requested_at=q.requested_at
 WHERE o.payment_id=NEW.payment_id AND o.review_id=NEW.review_id
 AND a.account_id=q.account_id AND a.workspace_id=q.workspace_id
 AND q.category='satisfaction' AND r.reason_category='satisfaction' AND r.status='approved'
 AND ap.approved_by<>q.account_id AND NEW.reviewed_by<>q.account_id
 AND q.requested_at BETWEEN t.paid_at AND t.paid_at+1209600
 AND ap.approved_at<=NEW.refund_created_at AND NEW.refund_created_at<=o.observed_at AND NEW.reviewed_at>=o.observed_at
 ) THEN RAISE(ABORT,'sandbox tax completion requires individual review') END;
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM subscription_tax_payments t
 JOIN checkout_attempts a ON a.id=t.attempt_id
 JOIN payment_ledger p ON p.provider_payment_id=t.payment_id AND p.workspace_id=a.workspace_id
 JOIN billing_accounts b ON b.workspace_id=a.workspace_id
 WHERE t.payment_id=NEW.payment_id
 AND p.purpose='subscription' AND p.currency='USD' AND p.status='succeeded' AND p.gross_minor=t.gross_minor AND p.refunded_minor=0
 AND b.provider_subscription_id=t.subscription_id AND b.provider_customer_id=t.customer_id AND b.period_end=t.period_end
 AND b.plan_key=a.plan_key AND b.status IN ('active','cancelled')
 AND NOT EXISTS(SELECT 1 FROM subscription_renewals n WHERE n.subscription_id=t.subscription_id)
 ) THEN RAISE(ABORT,'sandbox tax completion requires unchanged billing') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM live_payment_risk_observations x WHERE x.payment_id=NEW.payment_id)
 OR EXISTS(SELECT 1 FROM live_refund_execution_attempts x WHERE x.payment_id=NEW.payment_id)
 OR EXISTS(SELECT 1 FROM satisfaction_refund_completions c WHERE c.payment_id=NEW.payment_id)
 OR NOT EXISTS(SELECT 1 FROM payment_sandbox_environment WHERE id=1 AND origin='https://businesscheck-staging.pages.dev' AND purpose='isolated_test_only')
 THEN RAISE(ABORT,'sandbox tax completion requires isolated reconciliation') END;
END;
CREATE TRIGGER sandbox_tax_completion_evidence_no_update BEFORE UPDATE ON sandbox_tax_refund_completion_evidence BEGIN
 SELECT RAISE(ABORT,'sandbox tax completion evidence immutable');
END;
CREATE TRIGGER sandbox_tax_completion_evidence_no_delete BEFORE DELETE ON sandbox_tax_refund_completion_evidence BEGIN
 SELECT RAISE(ABORT,'sandbox tax completion evidence immutable');
END;

-- Preserve the original legacy completion guard and policy application.
-- Permit only the exact staging observation and reviewed receipt. The
-- completion must occur in the SAME statement as evidence insertion.
DROP TRIGGER tax_refund_completion_requires_review;
CREATE TRIGGER tax_refund_completion_requires_review
BEFORE INSERT ON satisfaction_refund_completions
WHEN EXISTS(SELECT 1 FROM subscription_tax_payments WHERE payment_id=NEW.payment_id)
BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM sandbox_tax_refund_completion_evidence e
 JOIN sandbox_tax_refund_observations o ON o.payment_id=e.payment_id
 JOIN subscription_tax_payments t ON t.payment_id=e.payment_id
 JOIN checkout_tax_modes m ON m.attempt_id=t.attempt_id
 JOIN checkout_attempts a ON a.id=t.attempt_id
 WHERE e.payment_id=NEW.payment_id AND e.review_id=NEW.review_id AND o.event_id=NEW.event_id
 AND e.refund_id=NEW.provider_refund_id AND NEW.account_id=a.account_id
 AND -e.reversed_gross_minor=NEW.amount_minor AND e.refund_created_at=NEW.completed_at AND e.reviewed_at=NEW.recorded_at
 AND m.environment='sandbox'
 AND EXISTS(SELECT 1 FROM payment_sandbox_environment WHERE id=1 AND origin='https://businesscheck-staging.pages.dev' AND purpose='isolated_test_only')
 ) THEN RAISE(ABORT,'tax refund completion requires dedicated reconciliation') END;
END;
CREATE TRIGGER sandbox_tax_completion_evidence_apply
AFTER INSERT ON sandbox_tax_refund_completion_evidence BEGIN
 INSERT INTO satisfaction_refund_completions(review_id,event_id,provider_refund_id,payment_id,account_id,amount_minor,completed_at,recorded_at)
 SELECT NEW.review_id,o.event_id,NEW.refund_id,NEW.payment_id,a.account_id,-NEW.reversed_gross_minor,NEW.refund_created_at,NEW.reviewed_at
 FROM sandbox_tax_refund_observations o JOIN subscription_tax_payments t ON t.payment_id=o.payment_id
 JOIN checkout_attempts a ON a.id=t.attempt_id WHERE o.payment_id=NEW.payment_id;
 INSERT INTO admin_audit(id,actor_id,action,target_type,target_id,reason_code)
 VALUES('sandbox-tax-report-review:'||NEW.review_id,NEW.reviewed_by,'verify_sandbox_tax_refund_receipt','refund_review',NEW.review_id,'tax_refund_reconciled');
END;
