-- REVIEW PROPOSAL ONLY. Not a numbered migration. Never apply without exact
-- approved privacy/retention, policy text, integration, backup and release scope.
-- Temporary login intent contains hashes only, no identity or provider token.
CREATE TABLE commercial_registration_intents(
 intent_id TEXT PRIMARY KEY,
 state_hash TEXT UNIQUE NOT NULL CHECK(length(state_hash)=64),
 browser_hash TEXT NOT NULL CHECK(length(browser_hash)=64),
 manifest_digest TEXT NOT NULL CHECK(length(manifest_digest)=64),
 accepted_at INTEGER NOT NULL CHECK(accepted_at>=0),
 expires_at INTEGER NOT NULL CHECK(expires_at>accepted_at AND expires_at<=accepted_at+600)
);
CREATE INDEX commercial_registration_intent_expiry ON commercial_registration_intents(expires_at);
CREATE TRIGGER commercial_registration_intent_no_update BEFORE UPDATE ON commercial_registration_intents BEGIN
 SELECT RAISE(ABORT,'immutable registration intent'); END;
CREATE TABLE commercial_acceptances(
 intent_id TEXT PRIMARY KEY,
 purpose TEXT NOT NULL CHECK(purpose IN ('registration','checkout')),
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
 manifest_digest TEXT NOT NULL CHECK(length(manifest_digest)=64 AND manifest_digest NOT GLOB '*[^0-9a-f]*'),
 manifest_json TEXT NOT NULL CHECK(json_valid(manifest_json) AND length(manifest_json)<=4096),
 accepted_at INTEGER NOT NULL CHECK(accepted_at>=0),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>=accepted_at AND recorded_at<=accepted_at+600),
 plan_key TEXT,
 amount_minor INTEGER,
 currency TEXT,
 cadence TEXT,
 CHECK((purpose='registration' AND plan_key IS NULL AND amount_minor IS NULL AND currency IS NULL AND cadence IS NULL) OR
  (purpose='checkout' AND plan_key IS NOT NULL AND amount_minor IS NOT NULL AND currency IS NOT NULL AND cadence IS NOT NULL AND currency='USD' AND cadence='month' AND ((plan_key='business' AND amount_minor=1900) OR (plan_key='business_plus' AND amount_minor=4900))))
);
CREATE UNIQUE INDEX commercial_registration_acceptance_once ON commercial_acceptances(account_id,manifest_digest) WHERE purpose='registration';
CREATE TRIGGER commercial_acceptance_guard BEFORE INSERT ON commercial_acceptances BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM payment_sandbox_environment)
 OR NOT EXISTS(SELECT 1 FROM memberships WHERE workspace_id=NEW.workspace_id AND account_id=NEW.account_id AND role='owner')
 THEN RAISE(ABORT,'consent scope invalid') END;
 SELECT CASE WHEN NEW.purpose='registration' AND NOT EXISTS(
   SELECT 1 FROM commercial_registration_intents p WHERE p.intent_id=NEW.intent_id
   AND p.manifest_digest=NEW.manifest_digest AND p.accepted_at=NEW.accepted_at AND p.expires_at>NEW.recorded_at
   AND NOT EXISTS(SELECT 1 FROM oidc_login_state s WHERE s.state_hash=p.state_hash)
 ) THEN RAISE(ABORT,'registration intent invalid') END;
 SELECT CASE WHEN NEW.purpose='checkout' AND EXISTS(
   SELECT 1 FROM account_restrictions r WHERE r.account_id=NEW.account_id AND r.kind IN ('permanent','paid_cooldown')
   AND r.revoked_at IS NULL AND r.starts_at<=NEW.recorded_at AND (r.ends_at IS NULL OR r.ends_at>NEW.recorded_at)
 ) THEN RAISE(ABORT,'paid acceptance blocked') END;
END;
CREATE TRIGGER commercial_acceptance_immutable BEFORE UPDATE ON commercial_acceptances BEGIN
 SELECT RAISE(ABORT,'immutable acceptance'); END;
CREATE TRIGGER commercial_acceptance_no_delete BEFORE DELETE ON commercial_acceptances BEGIN
 SELECT RAISE(ABORT,'retention review required'); END;
-- An approved data-retention/deletion process MUST address these restrictive
-- references and evidentiary records before any real customer data is used.
