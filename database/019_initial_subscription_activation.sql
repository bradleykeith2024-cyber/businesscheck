-- One initial activation per reserved checkout, payment and verified event.
-- Only a trusted server adapter may insert a validated payment snapshot.
CREATE TABLE IF NOT EXISTS initial_subscription_activations (
 attempt_id TEXT PRIMARY KEY REFERENCES checkout_attempts(id) ON DELETE CASCADE,
 event_id TEXT NOT NULL UNIQUE,
 payment_id TEXT NOT NULL UNIQUE,
 customer_id TEXT NOT NULL,
 subscription_id TEXT NOT NULL UNIQUE,
 paid_at INTEGER NOT NULL,
 period_end INTEGER NOT NULL,
 activated_at INTEGER NOT NULL,
 CHECK(paid_at<=activated_at AND period_end>activated_at AND period_end<=paid_at+2764800)
);
CREATE TRIGGER IF NOT EXISTS initial_subscription_guard
BEFORE INSERT ON initial_subscription_activations
BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM checkout_attempts a
  WHERE a.id=NEW.attempt_id AND a.state='open' AND a.provider_session_id IS NOT NULL
   AND a.created_at<=NEW.paid_at
   AND EXISTS(SELECT 1 FROM memberships m WHERE m.workspace_id=a.workspace_id AND m.account_id=a.account_id AND m.role='owner')
   AND NOT EXISTS(SELECT 1 FROM account_restrictions r WHERE r.account_id=a.account_id AND r.kind IN ('permanent','paid_cooldown') AND r.revoked_at IS NULL AND r.starts_at<=NEW.activated_at AND (r.ends_at IS NULL OR r.ends_at>NEW.activated_at))
   AND NOT EXISTS(SELECT 1 FROM billing_accounts b WHERE b.workspace_id=a.workspace_id AND (b.status<>'free' OR b.plan_key<>'free' OR b.provider_subscription_id IS NOT NULL OR (b.provider_customer_id IS NOT NULL AND b.provider_customer_id<>NEW.customer_id)))
 ) THEN RAISE(ABORT,'checkout requires reconciliation') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM billing_events WHERE provider_event_id=NEW.event_id)
 OR EXISTS(SELECT 1 FROM payment_ledger WHERE provider_payment_id=NEW.payment_id)
 THEN RAISE(ABORT,'payment or event already recorded') END;
END;
CREATE TRIGGER IF NOT EXISTS initial_subscription_apply
AFTER INSERT ON initial_subscription_activations
BEGIN
 INSERT INTO billing_events(provider_event_id,event_type) VALUES(NEW.event_id,'initial_subscription_paid');
 INSERT INTO payment_ledger(provider_payment_id,workspace_id,purpose,currency,gross_minor,status,received_at)
 SELECT NEW.payment_id,a.workspace_id,'subscription','USD',a.amount_minor,'succeeded',strftime('%Y-%m-%dT%H:%M:%SZ',NEW.paid_at,'unixepoch') FROM checkout_attempts a WHERE a.id=NEW.attempt_id;
 INSERT INTO billing_accounts(workspace_id,provider_customer_id,provider_subscription_id,plan_key,status,period_end)
 SELECT a.workspace_id,NEW.customer_id,NEW.subscription_id,a.plan_key,'active',NEW.period_end FROM checkout_attempts a WHERE a.id=NEW.attempt_id
 ON CONFLICT(workspace_id) DO UPDATE SET provider_customer_id=excluded.provider_customer_id,provider_subscription_id=excluded.provider_subscription_id,plan_key=excluded.plan_key,status=excluded.status,period_end=excluded.period_end,updated_at=CURRENT_TIMESTAMP;
 UPDATE checkout_attempts SET state='completed',updated_at=NEW.activated_at WHERE id=NEW.attempt_id;
END;
