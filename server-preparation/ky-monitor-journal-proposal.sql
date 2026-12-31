-- Install only in a new dedicated monitoring journal database; never in the
-- customer/payment database. No provider or customer IDs, amounts, or data.
CREATE TABLE ky_monitor_namespace (
 id INTEGER PRIMARY KEY CHECK(id=1),
 purpose TEXT NOT NULL CHECK(purpose='ky-commercial-monitor-journal-v1')
);
INSERT INTO ky_monitor_namespace VALUES(1,'ky-commercial-monitor-journal-v1');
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
