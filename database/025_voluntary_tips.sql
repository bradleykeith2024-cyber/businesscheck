-- Voluntary one-time tips; never change billing_accounts or usage_periods.
CREATE TABLE IF NOT EXISTS tip_attempts (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 account_id TEXT NOT NULL REFERENCES accounts(id),
 amount_minor INTEGER NOT NULL CHECK(amount_minor BETWEEN 100 AND 10000),
 state TEXT NOT NULL DEFAULT 'creating' CHECK(state IN ('creating','open','uncertain','completed','expired','failed')),
 provider_session_id TEXT UNIQUE,
 created_at INTEGER NOT NULL CHECK(created_at>=0),
 updated_at INTEGER NOT NULL CHECK(updated_at>=created_at),
 CHECK(state NOT IN ('open','completed') OR provider_session_id IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS tip_one_pending_account ON tip_attempts(account_id) WHERE state IN ('creating','open','uncertain');
CREATE TABLE IF NOT EXISTS tip_completions (
 attempt_id TEXT PRIMARY KEY REFERENCES tip_attempts(id),
 event_id TEXT NOT NULL UNIQUE,
 payment_id TEXT NOT NULL UNIQUE,
 amount_minor INTEGER NOT NULL CHECK(amount_minor BETWEEN 100 AND 10000),
 paid_at INTEGER NOT NULL CHECK(paid_at>=0),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>=paid_at)
);
CREATE TRIGGER IF NOT EXISTS tip_completion_guard
BEFORE INSERT ON tip_completions
BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM tip_attempts a WHERE a.id=NEW.attempt_id AND a.state='open'
 AND a.provider_session_id IS NOT NULL AND a.amount_minor=NEW.amount_minor AND a.created_at<=NEW.paid_at)
 THEN RAISE(ABORT,'tip requires reconciliation') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM billing_events WHERE provider_event_id=NEW.event_id)
 OR EXISTS(SELECT 1 FROM payment_ledger WHERE provider_payment_id=NEW.payment_id)
 THEN RAISE(ABORT,'tip event or payment already recorded') END;
END;
CREATE TRIGGER IF NOT EXISTS tip_completion_apply
AFTER INSERT ON tip_completions
BEGIN
 INSERT INTO billing_events(provider_event_id,event_type) VALUES(NEW.event_id,'voluntary_tip_paid');
 INSERT INTO payment_ledger(provider_payment_id,workspace_id,purpose,currency,gross_minor,status,received_at)
 SELECT NEW.payment_id,a.workspace_id,'tip','USD',NEW.amount_minor,'succeeded',strftime('%Y-%m-%dT%H:%M:%SZ',NEW.paid_at,'unixepoch') FROM tip_attempts a WHERE a.id=NEW.attempt_id;
 UPDATE tip_attempts SET state='completed',updated_at=NEW.recorded_at WHERE id=NEW.attempt_id;
END;
