-- DRAFT ONLY. Apply solely to disposable SQLite/D1 after migrations 001-034
-- and stripe-tax-ledger-proposal.sql. Not a production migration.
-- No addresses, emails, tax IDs, payment instruments, or raw provider payloads.
CREATE TABLE live_ky_customer_provisions(
 workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 provision_id TEXT NOT NULL UNIQUE CHECK(length(provision_id) BETWEEN 1 AND 128),
 provider_account_id TEXT NOT NULL CHECK(substr(provider_account_id,1,5)='acct_'),
 customer_id TEXT UNIQUE CHECK(customer_id IS NULL OR substr(customer_id,1,4)='cus_'),
 state TEXT NOT NULL CHECK(state IN ('creating','ready','uncertain')),
 created_at INTEGER NOT NULL CHECK(created_at>=0),
 updated_at INTEGER NOT NULL CHECK(updated_at>=created_at),
 CHECK((state='ready')=(customer_id IS NOT NULL))
);
CREATE TRIGGER live_ky_customer_provision_guard BEFORE INSERT ON live_ky_customer_provisions BEGIN
 SELECT CASE WHEN NEW.state<>'creating' OR NEW.customer_id IS NOT NULL
 OR EXISTS(SELECT 1 FROM payment_sandbox_environment)
 OR NOT EXISTS(SELECT 1 FROM memberships WHERE workspace_id=NEW.workspace_id AND account_id=NEW.account_id AND role='owner')
 OR EXISTS(SELECT 1 FROM account_restrictions WHERE account_id=NEW.account_id AND kind IN ('permanent','paid_cooldown') AND revoked_at IS NULL AND starts_at<=NEW.created_at AND (ends_at IS NULL OR ends_at>NEW.created_at))
 OR EXISTS(SELECT 1 FROM billing_accounts WHERE workspace_id=NEW.workspace_id AND (provider_customer_id IS NOT NULL OR provider_subscription_id IS NOT NULL OR plan_key<>'free' OR status<>'free'))
 OR EXISTS(SELECT 1 FROM checkout_attempts WHERE workspace_id=NEW.workspace_id AND state IN ('creating','open','uncertain'))
 THEN RAISE(ABORT,'customer provisioning unavailable') END;
END;
CREATE TRIGGER live_ky_customer_provision_transition BEFORE UPDATE ON live_ky_customer_provisions BEGIN
 SELECT CASE WHEN OLD.state<>'creating' OR NEW.state NOT IN ('ready','uncertain')
 OR NEW.workspace_id<>OLD.workspace_id OR NEW.account_id<>OLD.account_id OR NEW.provision_id<>OLD.provision_id
 OR NEW.provider_account_id<>OLD.provider_account_id OR NEW.created_at<>OLD.created_at OR NEW.updated_at<OLD.updated_at
 OR EXISTS(SELECT 1 FROM payment_sandbox_environment)
 OR (NEW.state='ready' AND (
   NOT EXISTS(SELECT 1 FROM memberships WHERE workspace_id=NEW.workspace_id AND account_id=NEW.account_id AND role='owner')
   OR EXISTS(SELECT 1 FROM account_restrictions WHERE account_id=NEW.account_id AND kind IN ('permanent','paid_cooldown') AND revoked_at IS NULL AND starts_at<=NEW.updated_at AND (ends_at IS NULL OR ends_at>NEW.updated_at))
   OR EXISTS(SELECT 1 FROM billing_accounts WHERE provider_customer_id=NEW.customer_id OR (workspace_id=NEW.workspace_id AND (provider_customer_id IS NOT NULL OR provider_subscription_id IS NOT NULL OR plan_key<>'free' OR status<>'free')))
   OR EXISTS(SELECT 1 FROM initial_subscription_activations WHERE customer_id=NEW.customer_id)))
 THEN RAISE(ABORT,'customer provisioning requires reconciliation') END;
END;
CREATE TRIGGER live_ky_customer_provision_no_delete BEFORE DELETE ON live_ky_customer_provisions
WHEN EXISTS(SELECT 1 FROM workspaces WHERE id=OLD.workspace_id) AND EXISTS(SELECT 1 FROM accounts WHERE id=OLD.account_id)
BEGIN SELECT RAISE(ABORT,'customer provisioning requires reviewed removal'); END;

-- One durable receipt per tax-mode attempt; never accepts a browser-submitted
-- digest. Workspace and provider-customer exclusivity are enforced by the
-- provision's unique binding and checkout_attempts' unresolved-workspace index.
CREATE TABLE live_ky_checkout_admissions(
 attempt_id TEXT PRIMARY KEY REFERENCES checkout_attempts(id) ON DELETE CASCADE,
 workspace_id TEXT NOT NULL REFERENCES live_ky_customer_provisions(workspace_id) ON DELETE CASCADE,
 account_id TEXT NOT NULL,
 customer_id TEXT NOT NULL CHECK(substr(customer_id,1,4)='cus_'),
 provider_account_id TEXT NOT NULL CHECK(substr(provider_account_id,1,5)='acct_'),
 policy_version TEXT NOT NULL CHECK(length(policy_version) BETWEEN 1 AND 128),
 address_digest TEXT NOT NULL CHECK(length(address_digest)=64 AND address_digest NOT GLOB '*[^a-f0-9]*'),
 region TEXT NOT NULL CHECK(region='KY'),
 observed_at INTEGER NOT NULL CHECK(observed_at>=0),
 expires_at INTEGER NOT NULL CHECK(expires_at>observed_at AND expires_at-observed_at<=300)
);
CREATE TRIGGER live_ky_checkout_admission_guard BEFORE INSERT ON live_ky_checkout_admissions BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM payment_sandbox_environment)
 OR NOT EXISTS(SELECT 1 FROM checkout_attempts a JOIN checkout_tax_modes m ON m.attempt_id=a.id
 JOIN live_ky_customer_provisions p ON p.workspace_id=a.workspace_id
 JOIN memberships o ON o.workspace_id=a.workspace_id AND o.account_id=a.account_id AND o.role='owner'
 WHERE a.id=NEW.attempt_id AND a.workspace_id=NEW.workspace_id AND a.account_id=NEW.account_id
 AND a.state='creating' AND a.provider_session_id IS NULL AND m.environment='live' AND m.mode='stripe_automatic_exclusive'
 AND ((a.plan_key='business' AND a.amount_minor=1900) OR(a.plan_key='business_plus' AND a.amount_minor=4900))
 AND p.account_id=a.account_id AND p.state='ready' AND p.customer_id=NEW.customer_id AND p.provider_account_id=NEW.provider_account_id
 AND a.created_at BETWEEN NEW.observed_at AND NEW.expires_at-1
 AND NOT EXISTS(SELECT 1 FROM account_restrictions r WHERE r.account_id=a.account_id AND r.kind IN ('permanent','paid_cooldown') AND r.revoked_at IS NULL AND r.starts_at<=a.created_at AND (r.ends_at IS NULL OR r.ends_at>a.created_at))
 AND NOT EXISTS(SELECT 1 FROM billing_accounts b WHERE (b.workspace_id=a.workspace_id AND (b.provider_customer_id IS NOT NULL OR b.provider_subscription_id IS NOT NULL OR b.plan_key<>'free' OR b.status<>'free')) OR b.provider_customer_id=NEW.customer_id))
 THEN RAISE(ABORT,'Kentucky checkout admission unavailable') END;
END;
CREATE TRIGGER live_ky_checkout_admission_immutable BEFORE UPDATE ON live_ky_checkout_admissions
BEGIN SELECT RAISE(ABORT,'Kentucky checkout admission immutable'); END;
CREATE TRIGGER live_ky_checkout_admission_no_delete BEFORE DELETE ON live_ky_checkout_admissions
WHEN EXISTS(SELECT 1 FROM checkout_attempts WHERE id=OLD.attempt_id) AND EXISTS(SELECT 1 FROM live_ky_customer_provisions WHERE workspace_id=OLD.workspace_id)
BEGIN SELECT RAISE(ABORT,'Kentucky checkout admission immutable'); END;

-- Once this proposal is installed, initial live-tax activation additionally
-- requires the exact receipt and a session recorded before receipt expiry.
-- Renewals retain the original receipt and customer; provider address/renewal
-- enforcement must also be implemented in application code before launch.
CREATE TRIGGER live_ky_tax_payment_requires_admission BEFORE INSERT ON subscription_tax_payments
WHEN EXISTS(SELECT 1 FROM checkout_tax_modes WHERE attempt_id=NEW.attempt_id AND environment='live')
BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM live_ky_checkout_admissions r
 JOIN checkout_attempts a ON a.id=r.attempt_id
 JOIN live_ky_customer_provisions p ON p.workspace_id=r.workspace_id
 WHERE r.attempt_id=NEW.attempt_id AND r.customer_id=NEW.customer_id AND r.region=NEW.region
 AND r.workspace_id=a.workspace_id AND r.account_id=a.account_id AND p.state='ready' AND p.customer_id=r.customer_id
 AND p.provider_account_id=r.provider_account_id AND NEW.country='US' AND NEW.region='KY' AND NEW.tax_minor>0
 AND (NEW.kind='renewal' OR (a.state='open' AND a.updated_at>=r.observed_at AND a.updated_at<r.expires_at)))
 THEN RAISE(ABORT,'live tax payment requires Kentucky admission') END;
END;
