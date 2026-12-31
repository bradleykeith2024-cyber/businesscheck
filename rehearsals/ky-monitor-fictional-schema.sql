-- FIXTURE ONLY: install in a new named fictional lab D1, never staging/customer/production.
-- No provider IDs, amounts, customer data, or real clock history.
CREATE TABLE ky_monitor_namespace (
 id INTEGER PRIMARY KEY CHECK(id=1),
 purpose TEXT NOT NULL CHECK(purpose='ky-commercial-monitor-fictional-journal-v1')
);
INSERT INTO ky_monitor_namespace VALUES(1,'ky-commercial-monitor-fictional-journal-v1');
CREATE TABLE ky_monitor_runs (
 slot INTEGER PRIMARY KEY CHECK(slot>=0 AND slot%3600=0),
 started_at INTEGER NOT NULL CHECK(started_at>=slot AND started_at<slot+3600),
 scan_state TEXT NOT NULL DEFAULT 'pending' CHECK(scan_state IN ('pending','clean','review','incomplete')),
 transport_state TEXT NOT NULL DEFAULT 'claimed' CHECK(transport_state IN ('claimed','no_send','sending','provider_reported_delivered','queued_unverified','delivery_failed','delivery_unverified')),
 updated_at INTEGER NOT NULL CHECK(updated_at>=started_at AND updated_at<slot+3600),
 acknowledged_at INTEGER,
 acknowledged_by TEXT,
 CHECK((acknowledged_at IS NULL AND acknowledged_by IS NULL) OR
 (acknowledged_at IS NOT NULL AND acknowledged_by IS NOT NULL AND acknowledged_at>=updated_at AND length(acknowledged_by) BETWEEN 1 AND 128 AND transport_state IN ('provider_reported_delivered','queued_unverified','delivery_unverified'))),
 CHECK((transport_state='no_send' AND scan_state='clean') OR
 (transport_state='claimed' AND scan_state IN ('pending','review','incomplete')) OR
 (transport_state IN ('sending','provider_reported_delivered','queued_unverified','delivery_failed','delivery_unverified') AND scan_state IN ('review','incomplete')))
);
CREATE TABLE ky_monitor_watch (
 slot INTEGER PRIMARY KEY CHECK(slot>=0 AND slot%1800=0),
 checked_at INTEGER NOT NULL CHECK(checked_at>=slot AND checked_at<slot+1800),
 state TEXT NOT NULL CHECK(state IN ('healthy','escalation_required'))
);
-- Provision exactly once by independently reviewed journal setup, before any
-- operation. Never derive a new baseline from a late or failed invocation.
CREATE TABLE ky_monitor_baseline (
 id INTEGER PRIMARY KEY CHECK(id=1),
 start_slot INTEGER NOT NULL CHECK(start_slot>=3600 AND start_slot%3600=0)
);
CREATE TRIGGER ky_monitor_baseline_no_update BEFORE UPDATE ON ky_monitor_baseline
BEGIN SELECT RAISE(ABORT,'immutable monitoring baseline'); END;
CREATE TRIGGER ky_monitor_baseline_no_delete BEFORE DELETE ON ky_monitor_baseline
BEGIN SELECT RAISE(ABORT,'immutable monitoring baseline'); END;
CREATE TABLE ky_monitor_dispositions (
 kind TEXT NOT NULL CHECK(kind IN ('scan_gap','run_failure','unconfirmed_delivery','watch_gap','watch_escalation')),
 slot INTEGER NOT NULL CHECK(slot>=3600 AND slot%1800=0 AND (kind IN ('watch_gap','watch_escalation') OR slot%3600=0)),
 evidence_slot INTEGER NOT NULL CHECK(evidence_slot>slot AND evidence_slot%3600=0),
 reviewed_at INTEGER NOT NULL CHECK(reviewed_at>=evidence_slot),
 reviewed_by TEXT NOT NULL CHECK(length(reviewed_by) BETWEEN 1 AND 128),
 evidence_watch_slot INTEGER CHECK(evidence_watch_slot IS NULL OR (evidence_watch_slot>slot AND evidence_watch_slot%1800=0)),
 CHECK((kind IN ('watch_gap','watch_escalation'))=(evidence_watch_slot IS NOT NULL)),
 PRIMARY KEY(kind,slot),
 FOREIGN KEY(evidence_slot) REFERENCES ky_monitor_runs(slot),
 FOREIGN KEY(evidence_watch_slot) REFERENCES ky_monitor_watch(slot)
);
CREATE TRIGGER ky_monitor_dispositions_no_update BEFORE UPDATE ON ky_monitor_dispositions
BEGIN SELECT RAISE(ABORT,'immutable monitoring disposition'); END;
CREATE TRIGGER ky_monitor_dispositions_no_delete BEFORE DELETE ON ky_monitor_dispositions
BEGIN SELECT RAISE(ABORT,'immutable monitoring disposition'); END;
-- Also block replacement-style inserts. The app's duplicate disposition
-- predicate returns no row instead of attempting an insert.
CREATE TRIGGER ky_monitor_baseline_no_replace BEFORE INSERT ON ky_monitor_baseline
WHEN EXISTS (SELECT 1 FROM ky_monitor_baseline)
BEGIN SELECT RAISE(ABORT,'immutable monitoring baseline'); END;
CREATE TRIGGER ky_monitor_dispositions_no_replace BEFORE INSERT ON ky_monitor_dispositions
WHEN EXISTS (SELECT 1 FROM ky_monitor_dispositions WHERE kind=NEW.kind AND slot=NEW.slot)
BEGIN SELECT RAISE(ABORT,'immutable monitoring disposition'); END;

INSERT INTO ky_monitor_baseline VALUES(1,1800000000);
CREATE TABLE ky_monitor_fictional_attempt (
 id INTEGER PRIMARY KEY CHECK(id=1), state TEXT NOT NULL CHECK(state IN ('running','passed','failed')),
 started_at INTEGER NOT NULL, completed_at INTEGER,
 CHECK((state='running' AND completed_at IS NULL) OR (state IN ('passed','failed') AND completed_at>=started_at))
);
