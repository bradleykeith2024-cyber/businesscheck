-- ISOLATED STAGING ONLY. Never use on the production application or D1.
-- Execute one atomic batch after reading the physical database identity,
-- verifying the staging deployment and disabled billing, and capturing recovery
-- bookmark. Do not execute individual statements. This non-numbered staging
-- experiment installer cannot pass on an unmarked or partly installed database.
CREATE TABLE sandbox_tax_install_guard_20261230 (
 ok INTEGER NOT NULL CHECK(ok=1),
 accounts_n INTEGER NOT NULL,
 workspaces_n INTEGER NOT NULL,
 memberships_n INTEGER NOT NULL,
 billing_accounts_n INTEGER NOT NULL,
 billing_events_n INTEGER NOT NULL,
 payment_ledger_n INTEGER NOT NULL,
 checkout_attempts_n INTEGER NOT NULL,
 initial_subscription_activations_n INTEGER NOT NULL,
 subscription_renewals_n INTEGER NOT NULL,
 refund_reviews_n INTEGER NOT NULL,
 satisfaction_refund_approvals_n INTEGER NOT NULL,
 satisfaction_refund_completions_n INTEGER NOT NULL,
 account_restrictions_n INTEGER NOT NULL
);
INSERT INTO sandbox_tax_install_guard_20261230
SELECT CASE WHEN
 (SELECT count(*) FROM d1_migrations)=34
 AND (SELECT count(*) FROM d1_migrations WHERE name='034_live_refund_execution.sql')=1
 AND (SELECT count(*) FROM payment_sandbox_environment)=1
 AND EXISTS(SELECT 1 FROM payment_sandbox_environment WHERE id=1 AND origin='https://businesscheck-staging.pages.dev' AND purpose='isolated_test_only')
 AND NOT EXISTS(SELECT 1 FROM checkout_attempts WHERE state IN ('creating','open','uncertain'))
 AND NOT EXISTS(SELECT 1 FROM sqlite_master WHERE name IN ('checkout_tax_modes','subscription_tax_payments','sandbox_tax_refund_observations','checkout_tax_mode_guard','checkout_tax_mode_no_update','checkout_tax_mode_no_delete','subscription_tax_payment_guard','subscription_tax_payment_no_update','subscription_tax_payment_no_delete','tax_initial_requires_evidence','tax_renewal_requires_evidence','subscription_tax_payment_apply','tax_refund_execution_requires_review','tax_refund_completion_requires_review','sandbox_tax_refund_observation_guard','sandbox_tax_refund_observation_immutable','sandbox_tax_refund_observation_no_delete'))
 AND (SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name IN ('initial_subscription_apply','subscription_renewal_apply') AND instr(sql,'subscription_tax_payments')=0)=2
 THEN 1 ELSE 0 END,
 (SELECT count(*) FROM accounts),
 (SELECT count(*) FROM workspaces),
 (SELECT count(*) FROM memberships),
 (SELECT count(*) FROM billing_accounts),
 (SELECT count(*) FROM billing_events),
 (SELECT count(*) FROM payment_ledger),
 (SELECT count(*) FROM checkout_attempts),
 (SELECT count(*) FROM initial_subscription_activations),
 (SELECT count(*) FROM subscription_renewals),
 (SELECT count(*) FROM refund_reviews),
 (SELECT count(*) FROM satisfaction_refund_approvals),
 (SELECT count(*) FROM satisfaction_refund_completions),
 (SELECT count(*) FROM account_restrictions);
-- Tax mode is reserved before creating a provider Checkout session.
CREATE TABLE checkout_tax_modes (
 attempt_id TEXT PRIMARY KEY REFERENCES checkout_attempts(id) ON DELETE CASCADE,
 environment TEXT NOT NULL CHECK(environment IN ('sandbox','live')),
 mode TEXT NOT NULL CHECK(mode='stripe_automatic_exclusive')
);
CREATE TRIGGER checkout_tax_mode_guard BEFORE INSERT ON checkout_tax_modes BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM checkout_attempts a
  WHERE a.id=NEW.attempt_id AND a.state='creating' AND a.provider_session_id IS NULL
  AND ((a.plan_key='business' AND a.amount_minor=1900) OR (a.plan_key='business_plus' AND a.amount_minor=4900)))
 OR (NEW.environment='sandbox')<>EXISTS(SELECT 1 FROM payment_sandbox_environment)
 THEN RAISE(ABORT,'tax mode reservation invalid') END;
END;
CREATE TRIGGER checkout_tax_mode_no_update BEFORE UPDATE ON checkout_tax_modes
BEGIN SELECT RAISE(ABORT,'tax mode immutable'); END;
CREATE TRIGGER checkout_tax_mode_no_delete BEFORE DELETE ON checkout_tax_modes
WHEN EXISTS(SELECT 1 FROM checkout_attempts WHERE id=OLD.attempt_id)
BEGIN SELECT RAISE(ABORT,'tax mode immutable'); END;

-- Append-only monetary evidence, without customer address, postal code or tax ID.
-- Original checkout/renewal records retain the catalog amount, and payment_ledger
-- records actual captured gross. The deferred FK is satisfied by the activation
-- trigger in the same statement; a failed activation rolls everything back.
CREATE TABLE subscription_tax_payments (
 payment_id TEXT PRIMARY KEY REFERENCES payment_ledger(provider_payment_id) DEFERRABLE INITIALLY DEFERRED,
 event_id TEXT NOT NULL UNIQUE,
 invoice_id TEXT NOT NULL UNIQUE,
 attempt_id TEXT NOT NULL,
 customer_id TEXT NOT NULL,
 subscription_id TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('initial','renewal')),
 base_minor INTEGER NOT NULL CHECK(base_minor IN (1900,4900)),
 tax_minor INTEGER NOT NULL CHECK(typeof(tax_minor)='integer' AND tax_minor>=0),
 gross_minor INTEGER NOT NULL CHECK(typeof(gross_minor)='integer' AND gross_minor=base_minor+tax_minor AND gross_minor>=base_minor),
 currency TEXT NOT NULL CHECK(currency='USD'),
 country TEXT NOT NULL CHECK(country='US'),
 region TEXT NOT NULL CHECK(region IN ('AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','DC')),
 reason_codes TEXT NOT NULL CHECK(json_valid(reason_codes) AND json_type(reason_codes)='array' AND json_array_length(reason_codes) BETWEEN 1 AND 20),
 previous_end INTEGER,
 period_end INTEGER NOT NULL,
 paid_at INTEGER NOT NULL,
 recorded_at INTEGER NOT NULL,
 CHECK((kind='initial' AND previous_end IS NULL) OR (kind='renewal' AND previous_end IS NOT NULL AND previous_end>=0)),
 CHECK(paid_at>=0 AND recorded_at>=paid_at AND period_end>recorded_at),
 CHECK(substr(payment_id,1,3)='pi_' AND substr(event_id,1,4)='evt_' AND substr(invoice_id,1,3)='in_' AND substr(customer_id,1,4)='cus_' AND substr(subscription_id,1,4)='sub_')
);
CREATE TRIGGER subscription_tax_payment_guard BEFORE INSERT ON subscription_tax_payments BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM checkout_attempts a JOIN checkout_tax_modes m ON m.attempt_id=a.id
  WHERE a.id=NEW.attempt_id AND a.amount_minor=NEW.base_minor AND
   ((a.plan_key='business' AND NEW.base_minor=1900) OR (a.plan_key='business_plus' AND NEW.base_minor=4900))
   AND ((m.environment='sandbox' AND substr(a.provider_session_id,1,8)='cs_test_' AND EXISTS(SELECT 1 FROM payment_sandbox_environment))
    OR (m.environment='live' AND substr(a.provider_session_id,1,8)='cs_live_' AND NOT EXISTS(SELECT 1 FROM payment_sandbox_environment)))
   AND ((NEW.kind='initial' AND a.state='open') OR (NEW.kind='renewal' AND a.state='completed'
    AND EXISTS(SELECT 1 FROM initial_subscription_activations i WHERE i.attempt_id=a.id AND i.subscription_id=NEW.subscription_id AND i.customer_id=NEW.customer_id)
    AND EXISTS(SELECT 1 FROM subscription_tax_payments t WHERE t.attempt_id=a.id AND t.kind='initial' AND t.subscription_id=NEW.subscription_id AND t.customer_id=NEW.customer_id)))
 ) OR EXISTS(SELECT 1 FROM json_each(NEW.reason_codes) r WHERE r.type<>'text' OR r.value NOT IN ('standard_rated','reduced_rated','portion_standard_rated','portion_reduced_rated','proportionally_rated','taxable_basis_reduced','not_collecting','not_subject_to_tax','product_exempt','zero_rated','product_exempt_holiday','portion_product_exempt'))
 OR (NEW.tax_minor>0 AND NOT EXISTS(SELECT 1 FROM json_each(NEW.reason_codes) r WHERE r.value IN ('standard_rated','reduced_rated','portion_standard_rated','portion_reduced_rated','proportionally_rated','taxable_basis_reduced')))
 OR (NEW.tax_minor=0 AND EXISTS(SELECT 1 FROM json_each(NEW.reason_codes) r WHERE r.value IN ('standard_rated','reduced_rated','portion_standard_rated','portion_reduced_rated','proportionally_rated','taxable_basis_reduced')))
 OR EXISTS(SELECT 1 FROM payment_ledger WHERE provider_payment_id=NEW.payment_id)
 OR EXISTS(SELECT 1 FROM billing_events WHERE provider_event_id=NEW.event_id)
 THEN RAISE(ABORT,'tax payment requires reconciliation') END;
END;
CREATE TRIGGER subscription_tax_payment_no_update BEFORE UPDATE ON subscription_tax_payments
BEGIN SELECT RAISE(ABORT,'tax payment immutable'); END;
CREATE TRIGGER subscription_tax_payment_no_delete BEFORE DELETE ON subscription_tax_payments
BEGIN SELECT RAISE(ABORT,'tax payment immutable'); END;

-- Once tax mode is reserved, the original no-tax insert cannot bypass the
-- evidence row. The existing tenant, role, restriction and replay guards
-- still apply without replacement.
CREATE TRIGGER tax_initial_requires_evidence BEFORE INSERT ON initial_subscription_activations
WHEN EXISTS(SELECT 1 FROM checkout_tax_modes WHERE attempt_id=NEW.attempt_id)
BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM subscription_tax_payments t
 WHERE t.kind='initial' AND t.attempt_id=NEW.attempt_id AND t.event_id=NEW.event_id AND t.payment_id=NEW.payment_id
 AND t.customer_id=NEW.customer_id AND t.subscription_id=NEW.subscription_id AND t.paid_at=NEW.paid_at
 AND t.period_end=NEW.period_end AND t.recorded_at=NEW.activated_at)
 THEN RAISE(ABORT,'tax evidence required') END;
END;
CREATE TRIGGER tax_renewal_requires_evidence BEFORE INSERT ON subscription_renewals
WHEN EXISTS(SELECT 1 FROM checkout_tax_modes m JOIN initial_subscription_activations i ON i.attempt_id=m.attempt_id WHERE i.subscription_id=NEW.subscription_id)
BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM subscription_tax_payments t
 JOIN initial_subscription_activations i ON i.attempt_id=t.attempt_id
 WHERE t.kind='renewal' AND i.subscription_id=NEW.subscription_id
 AND t.event_id=NEW.event_id AND t.payment_id=NEW.payment_id AND t.customer_id=NEW.customer_id
 AND t.subscription_id=NEW.subscription_id AND t.base_minor=NEW.amount_minor AND t.paid_at=NEW.paid_at
 AND t.previous_end=NEW.previous_end AND t.period_end=NEW.period_end AND t.recorded_at=NEW.recorded_at)
 THEN RAISE(ABORT,'tax evidence required') END;
END;

-- Replace just the two application triggers so the durable ledger uses gross.
-- Existing row contracts stay unchanged; old unmarked transactions use base.
DROP TRIGGER initial_subscription_apply;
CREATE TRIGGER initial_subscription_apply AFTER INSERT ON initial_subscription_activations BEGIN
 INSERT INTO billing_events(provider_event_id,event_type) VALUES(NEW.event_id,'initial_subscription_paid');
 INSERT INTO payment_ledger(provider_payment_id,workspace_id,purpose,currency,gross_minor,status,received_at)
 SELECT NEW.payment_id,a.workspace_id,'subscription','USD',COALESCE((SELECT t.gross_minor FROM subscription_tax_payments t WHERE t.kind='initial' AND t.payment_id=NEW.payment_id AND t.attempt_id=a.id),a.amount_minor),'succeeded',strftime('%Y-%m-%dT%H:%M:%SZ',NEW.paid_at,'unixepoch') FROM checkout_attempts a WHERE a.id=NEW.attempt_id;
 INSERT INTO billing_accounts(workspace_id,provider_customer_id,provider_subscription_id,plan_key,status,period_end)
 SELECT a.workspace_id,NEW.customer_id,NEW.subscription_id,a.plan_key,'active',NEW.period_end FROM checkout_attempts a WHERE a.id=NEW.attempt_id
 ON CONFLICT(workspace_id) DO UPDATE SET provider_customer_id=excluded.provider_customer_id,provider_subscription_id=excluded.provider_subscription_id,plan_key=excluded.plan_key,status=excluded.status,period_end=excluded.period_end,updated_at=CURRENT_TIMESTAMP;
 UPDATE checkout_attempts SET state='completed',updated_at=NEW.activated_at WHERE id=NEW.attempt_id;
END;
DROP TRIGGER subscription_renewal_apply;
CREATE TRIGGER subscription_renewal_apply AFTER INSERT ON subscription_renewals BEGIN
 INSERT INTO billing_events(provider_event_id,event_type) VALUES(NEW.event_id,'subscription_renewal_paid');
 INSERT INTO payment_ledger(provider_payment_id,workspace_id,purpose,currency,gross_minor,status,received_at)
 VALUES(NEW.payment_id,NEW.workspace_id,'subscription','USD',COALESCE((SELECT t.gross_minor FROM subscription_tax_payments t WHERE t.kind='renewal' AND t.payment_id=NEW.payment_id AND t.subscription_id=NEW.subscription_id),NEW.amount_minor),'succeeded',strftime('%Y-%m-%dT%H:%M:%SZ',NEW.paid_at,'unixepoch'));
 UPDATE billing_accounts SET period_end=NEW.period_end,updated_at=CURRENT_TIMESTAMP WHERE workspace_id=NEW.workspace_id;
END;

-- Sole proposed entry point for a trusted, signature-verified, fully captured
-- tax snapshot. A single INSERT invokes the existing activation/renewal guard.
CREATE TRIGGER subscription_tax_payment_apply AFTER INSERT ON subscription_tax_payments BEGIN
 INSERT INTO initial_subscription_activations(attempt_id,event_id,payment_id,customer_id,subscription_id,paid_at,period_end,activated_at)
 SELECT NEW.attempt_id,NEW.event_id,NEW.payment_id,NEW.customer_id,NEW.subscription_id,NEW.paid_at,NEW.period_end,NEW.recorded_at
 WHERE NEW.kind='initial';
 INSERT INTO subscription_renewals(event_id,payment_id,workspace_id,customer_id,subscription_id,plan_key,price_id,amount_minor,previous_end,period_end,paid_at,recorded_at)
 SELECT NEW.event_id,NEW.payment_id,a.workspace_id,NEW.customer_id,NEW.subscription_id,a.plan_key,a.provider_price_id,NEW.base_minor,NEW.previous_end,NEW.period_end,NEW.paid_at,NEW.recorded_at
 FROM checkout_attempts a WHERE NEW.kind='renewal' AND a.id=NEW.attempt_id;
END;

-- A zero-tax automatic-tax transaction is STILL tax-mode. Neither the
-- legacy approval executor nor the no-tax completion path may bypass the
-- required gross refund and tax reversal evidence. Customer requests and
-- individual review remain available; a later reviewed tax refund path is
-- required before any tax-mode checkout is enabled.
CREATE TRIGGER tax_refund_execution_requires_review
BEFORE INSERT ON live_refund_execution_attempts
WHEN EXISTS(SELECT 1 FROM subscription_tax_payments WHERE payment_id=NEW.payment_id)
BEGIN SELECT RAISE(ABORT,'tax refund execution requires dedicated reconciliation'); END;
CREATE TRIGGER tax_refund_completion_requires_review
BEFORE INSERT ON satisfaction_refund_completions
WHEN EXISTS(SELECT 1 FROM subscription_tax_payments WHERE payment_id=NEW.payment_id)
BEGIN SELECT RAISE(ABORT,'tax refund completion requires dedicated reconciliation'); END;

-- Sandbox-only monetary observation. This is NOT refund completion, tax report
-- verification or authorization to refund; no ledger or entitlement changes.
CREATE TABLE sandbox_tax_refund_observations (
 payment_id TEXT PRIMARY KEY REFERENCES subscription_tax_payments(payment_id),
 review_id TEXT NOT NULL UNIQUE REFERENCES satisfaction_refund_approvals(review_id),
 invoice_id TEXT NOT NULL UNIQUE,
 refund_id TEXT NOT NULL UNIQUE,
 event_id TEXT NOT NULL UNIQUE,
 base_minor INTEGER NOT NULL CHECK(base_minor IN (1900,4900)),
 tax_minor INTEGER NOT NULL CHECK(tax_minor>=0 AND typeof(tax_minor)='integer'),
 gross_minor INTEGER NOT NULL CHECK(gross_minor=base_minor+tax_minor),
 observed_at INTEGER NOT NULL CHECK(observed_at>=0),
 CHECK(substr(refund_id,1,3)='re_' AND substr(event_id,1,4)='evt_')
);
CREATE TRIGGER sandbox_tax_refund_observation_guard BEFORE INSERT ON sandbox_tax_refund_observations BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM subscription_tax_payments t JOIN checkout_tax_modes m ON m.attempt_id=t.attempt_id
  JOIN customer_refund_requests q ON q.payment_id=t.payment_id
  JOIN refund_reviews r ON r.id=q.review_id AND r.provider_payment_id=t.payment_id
  JOIN satisfaction_refund_approvals ap ON ap.review_id=r.id
  JOIN payment_ledger p ON p.provider_payment_id=t.payment_id
  WHERE t.payment_id=NEW.payment_id AND t.kind='initial' AND m.environment='sandbox'
  AND t.invoice_id=NEW.invoice_id AND t.base_minor=NEW.base_minor AND t.tax_minor=NEW.tax_minor AND t.gross_minor=NEW.gross_minor
  AND q.review_id=NEW.review_id AND q.category='satisfaction' AND r.status='approved'
  AND ap.approved_at<=NEW.observed_at AND p.refunded_minor=0 AND p.gross_minor=t.gross_minor
  AND EXISTS(SELECT 1 FROM payment_sandbox_environment WHERE id=1 AND origin='https://businesscheck-staging.pages.dev' AND purpose='isolated_test_only')
 ) THEN RAISE(ABORT,'sandbox refund observation requires reconciliation') END;
END;
CREATE TRIGGER sandbox_tax_refund_observation_immutable BEFORE UPDATE ON sandbox_tax_refund_observations BEGIN
 SELECT RAISE(ABORT,'sandbox observation immutable');
END;
CREATE TRIGGER sandbox_tax_refund_observation_no_delete BEFORE DELETE ON sandbox_tax_refund_observations BEGIN
 SELECT RAISE(ABORT,'sandbox observation immutable');
END;

-- Verify all intended schema changes and preservation of prior row counts
-- inside the same transaction; any constraint failure cancels the entire batch.
INSERT INTO sandbox_tax_install_guard_20261230
SELECT CASE WHEN
 (SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('checkout_tax_modes','subscription_tax_payments','sandbox_tax_refund_observations'))=3
 AND (SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name IN ('checkout_tax_mode_guard','checkout_tax_mode_no_update','checkout_tax_mode_no_delete','subscription_tax_payment_guard','subscription_tax_payment_no_update','subscription_tax_payment_no_delete','tax_initial_requires_evidence','tax_renewal_requires_evidence','subscription_tax_payment_apply','tax_refund_execution_requires_review','tax_refund_completion_requires_review','sandbox_tax_refund_observation_guard','sandbox_tax_refund_observation_immutable','sandbox_tax_refund_observation_no_delete'))=14
 AND (SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name IN ('initial_subscription_apply','subscription_renewal_apply') AND instr(sql,'subscription_tax_payments')>0)=2
 AND (SELECT count(*) FROM checkout_tax_modes)=0
 AND (SELECT count(*) FROM subscription_tax_payments)=0
 AND (SELECT count(*) FROM sandbox_tax_refund_observations)=0
 AND (SELECT count(*) FROM accounts)=accounts_n AND
 (SELECT count(*) FROM workspaces)=workspaces_n AND
 (SELECT count(*) FROM memberships)=memberships_n AND
 (SELECT count(*) FROM billing_accounts)=billing_accounts_n AND
 (SELECT count(*) FROM billing_events)=billing_events_n AND
 (SELECT count(*) FROM payment_ledger)=payment_ledger_n AND
 (SELECT count(*) FROM checkout_attempts)=checkout_attempts_n AND
 (SELECT count(*) FROM initial_subscription_activations)=initial_subscription_activations_n AND
 (SELECT count(*) FROM subscription_renewals)=subscription_renewals_n AND
 (SELECT count(*) FROM refund_reviews)=refund_reviews_n AND
 (SELECT count(*) FROM satisfaction_refund_approvals)=satisfaction_refund_approvals_n AND
 (SELECT count(*) FROM satisfaction_refund_completions)=satisfaction_refund_completions_n AND
 (SELECT count(*) FROM account_restrictions)=account_restrictions_n
 THEN 1 ELSE 0 END,
 (SELECT count(*) FROM accounts),
 (SELECT count(*) FROM workspaces),
 (SELECT count(*) FROM memberships),
 (SELECT count(*) FROM billing_accounts),
 (SELECT count(*) FROM billing_events),
 (SELECT count(*) FROM payment_ledger),
 (SELECT count(*) FROM checkout_attempts),
 (SELECT count(*) FROM initial_subscription_activations),
 (SELECT count(*) FROM subscription_renewals),
 (SELECT count(*) FROM refund_reviews),
 (SELECT count(*) FROM satisfaction_refund_approvals),
 (SELECT count(*) FROM satisfaction_refund_completions),
 (SELECT count(*) FROM account_restrictions)
 FROM sandbox_tax_install_guard_20261230;
DROP TABLE sandbox_tax_install_guard_20261230;
