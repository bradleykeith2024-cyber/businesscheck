-- Records owner-confirmed contact, not delivery receipts or outbound messages.
CREATE TABLE IF NOT EXISTS booking_contact_log (
 request_id TEXT NOT NULL REFERENCES booking_requests(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('confirmation','reminder','decline','cancellation')),
 recorded_at INTEGER NOT NULL,
 PRIMARY KEY(request_id,kind)
);
