-- Normal cancellation after the verified paid period permits a new checkout.
-- Keep customer identity, original activation, renewal ledger and notice history.
-- Unresolved refund reviews retain the cancelled subscription for reconciliation.
-- Do not reset previously cancelled rows without a separate verified reconciliation.
DROP TRIGGER IF EXISTS subscription_notice_apply;
CREATE TRIGGER subscription_notice_apply
AFTER INSERT ON subscription_notices
BEGIN
 INSERT INTO billing_events(provider_event_id,event_type) VALUES(NEW.event_id,'subscription_'||NEW.kind);
 UPDATE billing_accounts SET status='cancelled',updated_at=CURRENT_TIMESTAMP
 WHERE workspace_id=NEW.workspace_id AND NEW.kind='ended';
 UPDATE billing_accounts SET status='free',plan_key='free',provider_subscription_id=NULL,period_end=NULL,updated_at=CURRENT_TIMESTAMP
 WHERE workspace_id=NEW.workspace_id AND NEW.kind='ended'
 AND provider_customer_id=NEW.customer_id AND provider_subscription_id=NEW.subscription_id
 AND status='cancelled' AND period_end=NEW.paid_period_end
 AND NOT EXISTS(
 SELECT 1 FROM refund_reviews r
 WHERE r.workspace_id=NEW.workspace_id AND r.status IN ('pending','approved')
 );
END;
