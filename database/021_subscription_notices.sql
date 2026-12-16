-- A failed renewal or scheduled cancellation does not erase an already-paid period.
-- Record observations separately so the renewal guard continues to require active billing.
CREATE TABLE IF NOT EXISTS subscription_notices (
 event_id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 customer_id TEXT NOT NULL,
 subscription_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('payment_failed','cancel_scheduled','cancel_reversed','ended')),
 observed_at INTEGER NOT NULL,
 recorded_at INTEGER NOT NULL,
 paid_period_end INTEGER NOT NULL,
 CHECK(observed_at>=0 AND observed_at<=recorded_at),
 CHECK(kind<>'ended' OR paid_period_end<=observed_at)
);
CREATE INDEX IF NOT EXISTS subscription_notices_workspace ON subscription_notices(workspace_id,subscription_id,observed_at DESC);
CREATE TRIGGER IF NOT EXISTS subscription_notice_guard
BEFORE INSERT ON subscription_notices
BEGIN
 SELECT CASE WHEN NOT EXISTS(
 SELECT 1 FROM billing_accounts b WHERE b.workspace_id=NEW.workspace_id
 AND b.provider_customer_id=NEW.customer_id AND b.provider_subscription_id=NEW.subscription_id
 AND b.status='active' AND b.period_end=NEW.paid_period_end
 ) THEN RAISE(ABORT,'subscription notice requires reconciliation') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM subscription_notices n WHERE n.subscription_id=NEW.subscription_id AND n.observed_at>=NEW.observed_at)
 OR EXISTS(SELECT 1 FROM billing_events WHERE provider_event_id=NEW.event_id)
 THEN RAISE(ABORT,'stale or repeated subscription notice') END;
END;
CREATE TRIGGER IF NOT EXISTS subscription_notice_apply
AFTER INSERT ON subscription_notices
BEGIN
 INSERT INTO billing_events(provider_event_id,event_type) VALUES(NEW.event_id,'subscription_'||NEW.kind);
 UPDATE billing_accounts SET status='cancelled',updated_at=CURRENT_TIMESTAMP
 WHERE workspace_id=NEW.workspace_id AND NEW.kind='ended';
END;
