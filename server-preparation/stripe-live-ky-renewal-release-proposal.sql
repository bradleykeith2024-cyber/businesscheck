-- Proposal only. Do not install in production before independently reviewed
-- release orchestration and provider reconciliation are ready.
-- An invoice/period can have exactly one durable release reservation.
CREATE TABLE live_ky_renewal_releases (
 invoice_id TEXT PRIMARY KEY CHECK(substr(invoice_id,1,3)='in_'),
 subscription_id TEXT NOT NULL CHECK(substr(subscription_id,1,4)='sub_'),
 attempt_id TEXT NOT NULL REFERENCES live_ky_checkout_admissions(attempt_id),
 previous_end INTEGER NOT NULL CHECK(previous_end>=0),
 period_end INTEGER NOT NULL CHECK(period_end-previous_end BETWEEN 2419200 AND 2764800),
 base_minor INTEGER NOT NULL CHECK(base_minor IN (1900,4900)),
 tax_minor INTEGER NOT NULL CHECK(tax_minor>0),
 gross_minor INTEGER NOT NULL CHECK(gross_minor=base_minor+tax_minor),
 state TEXT NOT NULL CHECK(state IN ('reserved','finalizing','finalized','charging','submitted','uncertain')),
 reserved_at INTEGER NOT NULL CHECK(reserved_at>=previous_end),
 updated_at INTEGER NOT NULL CHECK(updated_at>=reserved_at),
 invoice_payment_id TEXT UNIQUE CHECK(invoice_payment_id IS NULL OR substr(invoice_payment_id,1,6)='inpay_'),
 payment_id TEXT UNIQUE CHECK(payment_id IS NULL OR substr(payment_id,1,3)='pi_'),
 UNIQUE(subscription_id,previous_end),
 CHECK((invoice_payment_id IS NULL)=(payment_id IS NULL)),
 CHECK((state IN ('reserved','finalizing') AND payment_id IS NULL) OR state='uncertain' OR
       (state IN ('finalized','charging','submitted') AND payment_id IS NOT NULL))
);
CREATE TRIGGER live_ky_renewal_release_insert_guard BEFORE INSERT ON live_ky_renewal_releases BEGIN
 SELECT CASE WHEN NEW.state<>'reserved' OR NEW.updated_at<>NEW.reserved_at
 OR NEW.reserved_at>NEW.previous_end+604800 OR NOT EXISTS(
  SELECT 1 FROM live_ky_checkout_admissions k
  JOIN checkout_attempts a ON a.id=k.attempt_id
  JOIN checkout_tax_modes m ON m.attempt_id=a.id
  JOIN initial_subscription_activations i ON i.attempt_id=a.id
  JOIN billing_accounts b ON b.workspace_id=a.workspace_id
  JOIN live_ky_customer_provisions p ON p.workspace_id=a.workspace_id
  JOIN memberships o ON o.workspace_id=a.workspace_id AND o.account_id=a.account_id AND o.role='owner'
  WHERE k.attempt_id=NEW.attempt_id AND k.region='KY' AND a.state='completed'
  AND k.workspace_id=a.workspace_id AND k.account_id=a.account_id
  AND p.account_id=k.account_id AND p.state='ready' AND p.customer_id=k.customer_id AND p.provider_account_id=k.provider_account_id
  AND m.mode='stripe_automatic_exclusive' AND m.environment='live'
  AND i.subscription_id=NEW.subscription_id AND b.provider_subscription_id=i.subscription_id
  AND b.provider_customer_id=i.customer_id AND i.customer_id=k.customer_id
  AND b.plan_key=a.plan_key AND b.status='active' AND b.period_end=NEW.previous_end
  AND a.amount_minor=NEW.base_minor
  AND NOT EXISTS(SELECT 1 FROM account_restrictions x WHERE x.account_id=a.account_id AND x.kind IN ('permanent','paid_cooldown') AND x.revoked_at IS NULL AND x.starts_at<=NEW.reserved_at AND (x.ends_at IS NULL OR x.ends_at>NEW.reserved_at))
  AND NOT EXISTS(SELECT 1 FROM subscription_tax_payments t WHERE t.invoice_id=NEW.invoice_id OR (t.subscription_id=NEW.subscription_id AND t.previous_end=NEW.previous_end))
  AND NOT EXISTS(SELECT 1 FROM refund_reviews f WHERE f.workspace_id=b.workspace_id AND f.status IN ('pending','approved'))
  AND NOT EXISTS(SELECT 1 FROM payment_sandbox_environment)
 ) THEN RAISE(ABORT,'renewal release requires verified durable ownership') END;
END;
CREATE TRIGGER live_ky_renewal_release_update_guard BEFORE UPDATE ON live_ky_renewal_releases BEGIN
 SELECT CASE WHEN NEW.invoice_id<>OLD.invoice_id OR NEW.subscription_id<>OLD.subscription_id OR NEW.attempt_id<>OLD.attempt_id
 OR NEW.previous_end<>OLD.previous_end OR NEW.period_end<>OLD.period_end OR NEW.base_minor<>OLD.base_minor OR NEW.tax_minor<>OLD.tax_minor
 OR NEW.gross_minor<>OLD.gross_minor OR NEW.reserved_at<>OLD.reserved_at OR NEW.updated_at<OLD.updated_at
 OR (OLD.payment_id IS NOT NULL AND (NEW.payment_id IS NOT OLD.payment_id OR NEW.invoice_payment_id IS NOT OLD.invoice_payment_id))
 OR NOT ((OLD.state='reserved' AND NEW.state IN ('finalizing','uncertain')) OR
         (OLD.state='finalizing' AND NEW.state IN ('finalized','uncertain')) OR
         (OLD.state='finalized' AND NEW.state IN ('charging','uncertain')) OR
         (OLD.state='charging' AND NEW.state IN ('submitted','uncertain')))
 THEN RAISE(ABORT,'renewal release transition refused') END;
 -- The reservation may outlive its eligibility. Recheck current durable
 -- state atomically before either provider-mutating phase; the caller must
 -- separately obtain fresh, exact provider proof and explicit authorization.
 -- Allow submission/uncertainty to be recorded even after eligibility changes:
 -- the provider call may already have happened and its outcome must not be lost.
 SELECT CASE WHEN NEW.state IN ('finalizing','charging') AND (
 NEW.updated_at>NEW.previous_end+604800 OR NOT EXISTS(
  SELECT 1 FROM live_ky_checkout_admissions k
  JOIN checkout_attempts a ON a.id=k.attempt_id
  JOIN checkout_tax_modes m ON m.attempt_id=a.id
  JOIN initial_subscription_activations i ON i.attempt_id=a.id
  JOIN billing_accounts b ON b.workspace_id=a.workspace_id
  JOIN live_ky_customer_provisions p ON p.workspace_id=a.workspace_id
  JOIN memberships o ON o.workspace_id=a.workspace_id AND o.account_id=a.account_id AND o.role='owner'
  WHERE k.attempt_id=NEW.attempt_id AND k.region='KY' AND a.state='completed'
  AND k.workspace_id=a.workspace_id AND k.account_id=a.account_id
  AND p.account_id=k.account_id AND p.state='ready' AND p.customer_id=k.customer_id AND p.provider_account_id=k.provider_account_id
  AND m.mode='stripe_automatic_exclusive' AND m.environment='live'
  AND i.subscription_id=NEW.subscription_id AND b.provider_subscription_id=i.subscription_id
  AND b.provider_customer_id=i.customer_id AND i.customer_id=k.customer_id
  AND b.plan_key=a.plan_key AND b.status='active' AND b.period_end=NEW.previous_end
  AND a.amount_minor=NEW.base_minor
  AND NOT EXISTS(SELECT 1 FROM account_restrictions x WHERE x.account_id=a.account_id AND x.kind IN ('permanent','paid_cooldown') AND x.revoked_at IS NULL AND x.starts_at<=NEW.updated_at AND (x.ends_at IS NULL OR x.ends_at>NEW.updated_at))
  AND NOT EXISTS(SELECT 1 FROM subscription_tax_payments t WHERE t.invoice_id=NEW.invoice_id OR (t.subscription_id=NEW.subscription_id AND t.previous_end=NEW.previous_end))
  AND NOT EXISTS(SELECT 1 FROM refund_reviews f WHERE f.workspace_id=b.workspace_id AND f.status IN ('pending','approved'))
  AND NOT EXISTS(SELECT 1 FROM payment_sandbox_environment)
 )) THEN RAISE(ABORT,'renewal release eligibility changed') END;
END;
CREATE TRIGGER live_ky_renewal_release_no_delete BEFORE DELETE ON live_ky_renewal_releases
BEGIN SELECT RAISE(ABORT,'renewal release history immutable'); END;
