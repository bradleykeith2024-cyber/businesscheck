-- Temporary authorization transactions; never store provider tokens here.
CREATE TABLE IF NOT EXISTS oidc_login_state (
 state_hash TEXT PRIMARY KEY CHECK(length(state_hash)=64),
 browser_hash TEXT NOT NULL CHECK(length(browser_hash)=64),
 nonce TEXT NOT NULL CHECK(length(nonce)=64),
 verifier TEXT NOT NULL CHECK(length(verifier)=64),
 expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS oidc_login_expiry ON oidc_login_state(expires_at);
