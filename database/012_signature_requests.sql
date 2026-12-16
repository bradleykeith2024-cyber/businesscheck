-- Foundation for authenticated electronic signing. No public bearer links.
CREATE TABLE IF NOT EXISTS signature_requests (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 created_by TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
 source_document_id TEXT NOT NULL CHECK(length(source_document_id) BETWEEN 1 AND 128),
 document_name TEXT NOT NULL CHECK(length(document_name) BETWEEN 1 AND 160),
 document_body TEXT NOT NULL CHECK(length(document_body) BETWEEN 1 AND 16000),
 document_sha256 TEXT NOT NULL CHECK(length(document_sha256)=64 AND document_sha256 NOT GLOB '*[^0-9a-f]*'),
 recipient_email TEXT NOT NULL COLLATE NOCASE CHECK(length(recipient_email) BETWEEN 3 AND 254),
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
 revoked_at INTEGER,
 signed_at INTEGER,
 signed_by TEXT REFERENCES accounts(id) ON DELETE RESTRICT,
 signer_name TEXT CHECK(signer_name IS NULL OR length(trim(signer_name)) BETWEEN 1 AND 160),
 consent_version TEXT CHECK(consent_version IS NULL OR consent_version='bc-sign-v1'),
 CHECK(revoked_at IS NULL OR revoked_at>=created_at),
 CHECK((signed_at IS NULL)=(signed_by IS NULL)),
 CHECK((signed_at IS NULL)=(signer_name IS NULL)),
 CHECK((signed_at IS NULL)=(consent_version IS NULL)),
 CHECK(signed_at IS NULL OR (signed_at>=created_at AND signed_at<expires_at AND revoked_at IS NULL))
);
CREATE INDEX IF NOT EXISTS signature_requests_workspace ON signature_requests(workspace_id,created_at);
CREATE INDEX IF NOT EXISTS signature_requests_recipient ON signature_requests(recipient_email,expires_at);
CREATE TRIGGER IF NOT EXISTS signature_snapshot_immutable
BEFORE UPDATE ON signature_requests
WHEN NEW.id IS NOT OLD.id OR NEW.workspace_id IS NOT OLD.workspace_id
 OR NEW.created_by IS NOT OLD.created_by OR NEW.source_document_id IS NOT OLD.source_document_id
 OR NEW.document_name IS NOT OLD.document_name OR NEW.document_body IS NOT OLD.document_body
 OR NEW.document_sha256 IS NOT OLD.document_sha256 OR NEW.recipient_email IS NOT OLD.recipient_email
 OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
 OR OLD.signed_at IS NOT NULL OR OLD.revoked_at IS NOT NULL
BEGIN
 SELECT RAISE(ABORT,'Immutable signing request');
END;
CREATE TRIGGER IF NOT EXISTS signature_verified_recipient
BEFORE UPDATE OF signed_at ON signature_requests
WHEN OLD.signed_at IS NULL AND NEW.signed_at IS NOT NULL
BEGIN
 SELECT CASE WHEN NOT EXISTS (
  SELECT 1 FROM accounts a WHERE a.id=NEW.signed_by AND a.email=OLD.recipient_email COLLATE NOCASE
  AND EXISTS (SELECT 1 FROM account_identities ai WHERE ai.account_id=a.id)
 ) THEN RAISE(ABORT,'Signer identity unavailable') END;
END;
