-- STAGING-ONLY proposal. Never include in production migration/initialization.
-- No session token, card, address or customer details retained here.
CREATE TABLE sandbox_tax_ambiguity_recoveries(
 attempt_id TEXT PRIMARY KEY REFERENCES checkout_attempts(id),
 workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 account_id TEXT NOT NULL REFERENCES accounts(id),
 actor_id TEXT NOT NULL REFERENCES accounts(id),
 provider_account_id TEXT NOT NULL CHECK(substr(provider_account_id,1,5)='acct_'),
 session_id TEXT NOT NULL UNIQUE CHECK(substr(session_id,1,8)='cs_test_'),
 provider_price_id TEXT NOT NULL,
 amount_minor INTEGER NOT NULL CHECK(amount_minor=1900),
 attempt_created_at INTEGER NOT NULL,
 expected_updated_at INTEGER NOT NULL,
 provider_created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 observed_at INTEGER NOT NULL,
 CHECK(actor_id<>account_id),
 CHECK(attempt_created_at<=provider_created_at AND provider_created_at<=attempt_created_at+120),
 CHECK(attempt_created_at<=expected_updated_at AND expected_updated_at<=observed_at),
 CHECK(provider_created_at<=expires_at AND expires_at<=observed_at)
);
CREATE TRIGGER sandbox_tax_ambiguity_recovery_guard
BEFORE INSERT ON sandbox_tax_ambiguity_recoveries BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM payment_sandbox_environment
  WHERE id=1 AND origin='https://businesscheck-staging.pages.dev' AND purpose='isolated_test_only'
 ) OR NOT EXISTS(
  SELECT 1 FROM checkout_attempts a JOIN checkout_tax_modes m ON m.attempt_id=a.id
  WHERE a.id=NEW.attempt_id AND a.workspace_id=NEW.workspace_id AND a.account_id=NEW.account_id
   AND a.state='uncertain' AND a.provider_session_id IS NULL
   AND a.plan_key='business' AND a.amount_minor=NEW.amount_minor AND a.provider_price_id=NEW.provider_price_id
   AND a.created_at=NEW.attempt_created_at AND a.updated_at=NEW.expected_updated_at
   AND m.environment='sandbox' AND m.mode='stripe_automatic_exclusive'
   AND EXISTS(SELECT 1 FROM memberships WHERE workspace_id=a.workspace_id AND account_id=a.account_id AND role='owner')
   AND NOT EXISTS(SELECT 1 FROM checkout_attempts WHERE workspace_id=a.workspace_id AND id<>a.id)
   AND NOT EXISTS(SELECT 1 FROM checkout_attempts WHERE provider_session_id=NEW.session_id)
   AND NOT EXISTS(SELECT 1 FROM initial_subscription_activations WHERE attempt_id=a.id)
   AND NOT EXISTS(SELECT 1 FROM payment_ledger WHERE workspace_id=a.workspace_id)
   AND NOT EXISTS(SELECT 1 FROM tip_attempts WHERE workspace_id=a.workspace_id)
   AND NOT EXISTS(SELECT 1 FROM billing_accounts WHERE workspace_id=a.workspace_id AND
    (plan_key<>'free' OR status<>'free' OR provider_customer_id IS NOT NULL OR provider_subscription_id IS NOT NULL OR period_end IS NOT NULL))
 ) THEN RAISE(ABORT,'uncertain sandbox recovery no longer eligible') END;
END;
-- Evidence and terminal state change commit together; no intermediate open
-- state, no monetary/activation writes, and no removal of the reservation.
CREATE TRIGGER sandbox_tax_ambiguity_recovery_apply
AFTER INSERT ON sandbox_tax_ambiguity_recoveries BEGIN
 UPDATE checkout_attempts SET state='expired',provider_session_id=NEW.session_id,updated_at=NEW.observed_at
 WHERE id=NEW.attempt_id AND state='uncertain' AND provider_session_id IS NULL;
 INSERT INTO admin_audit(id,actor_id,action,target_type,target_id,reason_code)
 VALUES('sandbox-tax-ambiguity:'||NEW.attempt_id,NEW.actor_id,'recover_uncertain_sandbox_checkout','subscription',NEW.attempt_id,'verified_unpaid_expiry');
END;
CREATE TRIGGER sandbox_tax_ambiguity_recovery_immutable BEFORE UPDATE ON sandbox_tax_ambiguity_recoveries
BEGIN SELECT RAISE(ABORT,'immutable sandbox recovery'); END;
CREATE TRIGGER sandbox_tax_ambiguity_recovery_no_delete BEFORE DELETE ON sandbox_tax_ambiguity_recoveries
BEGIN SELECT RAISE(ABORT,'immutable sandbox recovery'); END;
