-- Renewal of the original monthly plan only; plan changes, discounts and taxes
-- require a separate reconciled workflow. Trusted provider adapters only.
CREATE TABLE IF NOT EXISTS subscription_renewals (
 event_id TEXT PRIMARY KEY,
 payment_id TEXT NOT NULL UNIQUE,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 customer_id TEXT NOT NULL,
 subscription_id TEXT NOT NULL,
 plan_key TEXT NOT NULL CHECK(plan_key IN ('professional','business','business_plus')),
 price_id TEXT NOT NULL,
 amount_minor INTEGER NOT NULL CHECK(amount_minor>0),
 previous_end INTEGER NOT NULL,
 period_end INTEGER NOT NULL,
 paid_at INTEGER NOT NULL,
 recorded_at INTEGER NOT NULL,
 UNIQUE(subscription_id,period_end),
 CHECK(previous_end>=0 AND period_end>previous_end AND period_end-previous_end BETWEEN 2419200 AND 2764800),
 CHECK(paid_at>=0 AND paid_at<=recorded_at AND period_end>recorded_at)
);
CREATE TRIGGER IF NOT EXISTS subscription_renewal_guard
BEFORE INSERT ON subscription_renewals
BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM billing_accounts b
 JOIN initial_subscription_activations i ON i.subscription_id=b.provider_subscription_id
 JOIN checkout_attempts a ON a.id=i.attempt_id AND a.workspace_id=b.workspace_id
 WHERE b.workspace_id=NEW.workspace_id AND b.provider_customer_id=NEW.customer_id
 AND b.provider_subscription_id=NEW.subscription_id AND b.plan_key=NEW.plan_key
 AND b.status='active' AND b.period_end=NEW.previous_end
 AND a.plan_key=NEW.plan_key AND a.provider_price_id=NEW.price_id AND a.amount_minor=NEW.amount_minor
 AND a.state='completed' AND i.customer_id=NEW.customer_id
 AND EXISTS(SELECT 1 FROM memberships m WHERE m.workspace_id=a.workspace_id AND m.account_id=a.account_id AND m.role='owner')
 AND NOT EXISTS(SELECT 1 FROM account_restrictions r WHERE r.account_id=a.account_id AND r.kind IN ('permanent','paid_cooldown') AND r.revoked_at IS NULL AND r.starts_at<=NEW.recorded_at AND (r.ends_at IS NULL OR r.ends_at>NEW.recorded_at))
 ) THEN RAISE(ABORT,'renewal requires reconciliation') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM billing_events WHERE provider_event_id=NEW.event_id)
 OR EXISTS(SELECT 1 FROM payment_ledger WHERE provider_payment_id=NEW.payment_id)
 THEN RAISE(ABORT,'payment or event already recorded') END;
END;
CREATE TRIGGER IF NOT EXISTS subscription_renewal_apply
AFTER INSERT ON subscription_renewals
BEGIN
 INSERT INTO billing_events(provider_event_id,event_type) VALUES(NEW.event_id,'subscription_renewal_paid');
 INSERT INTO payment_ledger(provider_payment_id,workspace_id,purpose,currency,gross_minor,status,received_at)
 VALUES(NEW.payment_id,NEW.workspace_id,'subscription','USD',NEW.amount_minor,'succeeded',strftime('%Y-%m-%dT%H:%M:%SZ',NEW.paid_at,'unixepoch'));
 UPDATE billing_accounts SET period_end=NEW.period_end,updated_at=CURRENT_TIMESTAMP WHERE workspace_id=NEW.workspace_id;
END;
