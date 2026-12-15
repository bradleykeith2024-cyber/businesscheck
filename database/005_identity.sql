-- Apply after 001_workspace.sql. Identity must be verified by the authentication provider.
CREATE TABLE IF NOT EXISTS account_identities (
 issuer TEXT NOT NULL CHECK(length(issuer)>0),
 subject TEXT NOT NULL CHECK(length(subject)>0),
 account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 PRIMARY KEY(issuer,subject)
);
CREATE INDEX IF NOT EXISTS account_identities_account ON account_identities(account_id);
-- Never automatically link accounts based solely on matching email addresses.
