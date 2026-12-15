-- Fixed-window rate limits, keyed by verified account or server-derived test identity.
CREATE TABLE IF NOT EXISTS request_windows (
 scope TEXT NOT NULL,
 window_start INTEGER NOT NULL CHECK(window_start>=0),
 requests INTEGER NOT NULL CHECK(requests>0),
 PRIMARY KEY(scope,window_start)
);
CREATE INDEX IF NOT EXISTS request_windows_expiry ON request_windows(window_start);
CREATE TABLE IF NOT EXISTS account_sessions (
 token_hash TEXT PRIMARY KEY CHECK(length(token_hash)=64),
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 expires_at INTEGER NOT NULL,
 revoked_at INTEGER,
 created_at INTEGER NOT NULL,
 CHECK(expires_at>created_at)
);
CREATE INDEX IF NOT EXISTS account_sessions_expiry ON account_sessions(expires_at);
