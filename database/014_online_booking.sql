-- Appointment slots are explicit UTC instants, not inferred from visitor time zones.
CREATE TABLE IF NOT EXISTS booking_settings (
 workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 timezone TEXT NOT NULL DEFAULT 'UTC' CHECK(length(timezone) BETWEEN 1 AND 80),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1)
);
CREATE TABLE IF NOT EXISTS booking_slots (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 starts_at INTEGER NOT NULL,
 ends_at INTEGER NOT NULL,
 service TEXT NOT NULL CHECK(length(trim(service)) BETWEEN 1 AND 120),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
 CHECK(ends_at>starts_at AND ends_at-starts_at BETWEEN 900 AND 28800),
 UNIQUE(id,workspace_id)
);
CREATE INDEX IF NOT EXISTS booking_slots_workspace_time ON booking_slots(workspace_id,starts_at,ends_at);
CREATE TABLE IF NOT EXISTS booking_requests (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 slot_id TEXT NOT NULL,
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
 phone TEXT NOT NULL DEFAULT '' CHECK(length(phone)<=40),
 email TEXT NOT NULL DEFAULT '' CHECK(length(email)<=254),
 preferred_contact TEXT NOT NULL CHECK(preferred_contact IN ('phone','email')),
 details TEXT NOT NULL DEFAULT '' CHECK(length(details)<=1000),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed','declined','cancelled','completed')),
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),
 FOREIGN KEY(slot_id,workspace_id) REFERENCES booking_slots(id,workspace_id) ON DELETE CASCADE,
 CHECK((preferred_contact='phone' AND length(phone)>0) OR (preferred_contact='email' AND length(email)>0))
);
-- Pending requests hold a slot until a manager accepts or declines. Only one live booking per slot.
CREATE UNIQUE INDEX IF NOT EXISTS booking_one_live_request ON booking_requests(slot_id) WHERE status IN ('pending','confirmed','completed');
CREATE INDEX IF NOT EXISTS booking_requests_workspace_status ON booking_requests(workspace_id,status,created_at);
