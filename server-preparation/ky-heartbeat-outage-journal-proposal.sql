-- Apply only to a newly isolated outage-watch journal after independent review.
-- Never attach to the customer database or reuse the KY monitor journal.
CREATE TABLE IF NOT EXISTS ky_heartbeat_outage_namespace (
 namespace TEXT PRIMARY KEY CHECK(namespace='ky_heartbeat_outage_v1')
);
INSERT INTO ky_heartbeat_outage_namespace SELECT 'ky_heartbeat_outage_v1' WHERE NOT EXISTS(SELECT 1 FROM ky_heartbeat_outage_namespace);
CREATE TABLE IF NOT EXISTS ky_heartbeat_outage_baseline (
 start_slot INTEGER PRIMARY KEY CHECK(start_slot>=0 AND start_slot%3600=0),
 singleton INTEGER NOT NULL UNIQUE CHECK(singleton=1)
);
CREATE TABLE IF NOT EXISTS ky_heartbeat_outage_claims (
 watch_slot INTEGER PRIMARY KEY CHECK(watch_slot>=0 AND watch_slot%1800=1200),
 claimed_at INTEGER NOT NULL CHECK(claimed_at>=watch_slot AND claimed_at<watch_slot+300)
);
CREATE TABLE IF NOT EXISTS ky_heartbeat_outage_observations (
 watch_slot INTEGER PRIMARY KEY REFERENCES ky_heartbeat_outage_claims(watch_slot),
 state TEXT NOT NULL CHECK(state IN ('verified','before_first_expected_heartbeat','configuration_unavailable','watch_window_missed','run_coverage_ambiguous','scheduled_run_missing','scheduled_run_unverified','heartbeat_job_unverified','heartbeat_step_unverified','github_evidence_unavailable')),
 observed_at INTEGER NOT NULL CHECK(observed_at>=watch_slot)
);
CREATE TABLE IF NOT EXISTS ky_heartbeat_outage_deliveries (
 watch_slot INTEGER PRIMARY KEY REFERENCES ky_heartbeat_outage_observations(watch_slot),
 delivery TEXT NOT NULL CHECK(delivery IN ('provider_reported_delivered','queued_unverified','delivery_failed','delivery_unverified')),
 recorded_at INTEGER NOT NULL CHECK(recorded_at>=watch_slot)
);
CREATE TRIGGER IF NOT EXISTS ky_outage_claim_guard BEFORE INSERT ON ky_heartbeat_outage_claims
BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ky_heartbeat_outage_baseline b WHERE NEW.watch_slot>=b.start_slot+1200) THEN RAISE(ABORT,'outage baseline unavailable') END;
END;
CREATE TRIGGER IF NOT EXISTS ky_outage_delivery_guard BEFORE INSERT ON ky_heartbeat_outage_deliveries
BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ky_heartbeat_outage_observations o WHERE o.watch_slot=NEW.watch_slot AND o.state NOT IN ('verified','before_first_expected_heartbeat')) THEN RAISE(ABORT,'no outage observation') END;
END;
CREATE TRIGGER IF NOT EXISTS ky_outage_namespace_update BEFORE UPDATE ON ky_heartbeat_outage_namespace BEGIN SELECT RAISE(ABORT,'immutable outage journal'); END;
CREATE TRIGGER IF NOT EXISTS ky_outage_namespace_delete BEFORE DELETE ON ky_heartbeat_outage_namespace BEGIN SELECT RAISE(ABORT,'immutable outage journal'); END;
CREATE TRIGGER IF NOT EXISTS ky_outage_namespace_replacement BEFORE INSERT ON ky_heartbeat_outage_namespace WHEN EXISTS(SELECT 1 FROM ky_heartbeat_outage_namespace WHERE namespace=NEW.namespace) BEGIN SELECT RAISE(ABORT,'duplicate outage journal record'); END;
CREATE TRIGGER IF NOT EXISTS ky_outage_baseline_update BEFORE UPDATE ON ky_heartbeat_outage_baseline BEGIN SELECT RAISE(ABORT,'immutable outage journal'); END;
CREATE TRIGGER IF NOT EXISTS ky_outage_baseline_delete BEFORE DELETE ON ky_heartbeat_outage_baseline BEGIN SELECT RAISE(ABORT,'immutable outage journal'); END;
CREATE TRIGGER IF NOT EXISTS ky_outage_baseline_replacement BEFORE INSERT ON ky_heartbeat_outage_baseline WHEN EXISTS(SELECT 1 FROM ky_heartbeat_outage_baseline WHERE singleton=NEW.singleton) BEGIN SELECT RAISE(ABORT,'duplicate outage journal record'); END;
CREATE TRIGGER IF NOT EXISTS ky_outage_claims_update BEFORE UPDATE ON ky_heartbeat_outage_claims BEGIN SELECT RAISE(ABORT,'immutable outage journal'); END;
CREATE TRIGGER IF NOT EXISTS ky_outage_claims_delete BEFORE DELETE ON ky_heartbeat_outage_claims BEGIN SELECT RAISE(ABORT,'immutable outage journal'); END;
CREATE TRIGGER IF NOT EXISTS ky_outage_claims_replacement BEFORE INSERT ON ky_heartbeat_outage_claims WHEN EXISTS(SELECT 1 FROM ky_heartbeat_outage_claims WHERE watch_slot=NEW.watch_slot) BEGIN SELECT RAISE(ABORT,'duplicate outage journal record'); END;
CREATE TRIGGER IF NOT EXISTS ky_outage_observations_update BEFORE UPDATE ON ky_heartbeat_outage_observations BEGIN SELECT RAISE(ABORT,'immutable outage journal'); END;
CREATE TRIGGER IF NOT EXISTS ky_outage_observations_delete BEFORE DELETE ON ky_heartbeat_outage_observations BEGIN SELECT RAISE(ABORT,'immutable outage journal'); END;
CREATE TRIGGER IF NOT EXISTS ky_outage_observations_replacement BEFORE INSERT ON ky_heartbeat_outage_observations WHEN EXISTS(SELECT 1 FROM ky_heartbeat_outage_observations WHERE watch_slot=NEW.watch_slot) BEGIN SELECT RAISE(ABORT,'duplicate outage journal record'); END;
CREATE TRIGGER IF NOT EXISTS ky_outage_deliveries_update BEFORE UPDATE ON ky_heartbeat_outage_deliveries BEGIN SELECT RAISE(ABORT,'immutable outage journal'); END;
CREATE TRIGGER IF NOT EXISTS ky_outage_deliveries_delete BEFORE DELETE ON ky_heartbeat_outage_deliveries BEGIN SELECT RAISE(ABORT,'immutable outage journal'); END;
CREATE TRIGGER IF NOT EXISTS ky_outage_deliveries_replacement BEFORE INSERT ON ky_heartbeat_outage_deliveries WHEN EXISTS(SELECT 1 FROM ky_heartbeat_outage_deliveries WHERE watch_slot=NEW.watch_slot) BEGIN SELECT RAISE(ABORT,'duplicate outage journal record'); END;
