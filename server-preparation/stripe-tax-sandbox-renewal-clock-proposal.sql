-- STAGING ONLY: review and install separately on the exact isolated marker.
-- Never apply to production or a copied real-customer database.
CREATE TABLE sandbox_tax_renewal_clock_evidence (
 attempt_id TEXT PRIMARY KEY REFERENCES checkout_attempts(id),
 event_id TEXT NOT NULL UNIQUE,
 payment_id TEXT NOT NULL UNIQUE REFERENCES subscription_tax_payments(payment_id),
 invoice_id TEXT NOT NULL UNIQUE,
 clock_id TEXT NOT NULL UNIQUE,
 previous_end INTEGER NOT NULL,
 frozen_time INTEGER NOT NULL,
 wall_verified_at INTEGER NOT NULL,
 event_created INTEGER NOT NULL,
 CHECK(previous_end>wall_verified_at AND previous_end<=wall_verified_at+2764800),
 CHECK(frozen_time>=previous_end AND frozen_time<=previous_end+259200),
 CHECK(event_created>=0 AND event_created<=frozen_time+300)
);
CREATE TRIGGER sandbox_tax_renewal_clock_guard BEFORE INSERT ON sandbox_tax_renewal_clock_evidence BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM payment_sandbox_environment WHERE id=1 AND origin='https://businesscheck-staging.pages.dev' AND purpose='isolated_test_only')
 OR NOT EXISTS(SELECT 1 FROM subscription_tax_payments t JOIN checkout_tax_modes m ON m.attempt_id=t.attempt_id
 JOIN checkout_attempts a ON a.id=t.attempt_id
 WHERE t.attempt_id=NEW.attempt_id AND t.event_id=NEW.event_id AND t.invoice_id=NEW.invoice_id AND t.payment_id=NEW.payment_id
 AND t.kind='renewal' AND m.environment='sandbox' AND m.mode='stripe_automatic_exclusive'
 AND a.state='completed' AND substr(a.provider_session_id,1,8)='cs_test_' AND t.previous_end=NEW.previous_end
 AND t.recorded_at=NEW.frozen_time AND t.paid_at<=NEW.frozen_time AND t.period_end>NEW.frozen_time)
 THEN RAISE(ABORT,'isolated renewal simulation evidence mismatch') END;
END;
CREATE TRIGGER sandbox_tax_renewal_clock_no_update BEFORE UPDATE ON sandbox_tax_renewal_clock_evidence BEGIN SELECT RAISE(ABORT,'immutable renewal simulation evidence'); END;
CREATE TRIGGER sandbox_tax_renewal_clock_no_delete BEFORE DELETE ON sandbox_tax_renewal_clock_evidence BEGIN SELECT RAISE(ABORT,'immutable renewal simulation evidence'); END;
