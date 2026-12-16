-- Apply after workspace and identity migrations.
CREATE TABLE IF NOT EXISTS team_invitations (
 id TEXT PRIMARY KEY,
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 email TEXT NOT NULL COLLATE NOCASE CHECK(length(email) BETWEEN 3 AND 254),
 invited_by TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
 accepted_at INTEGER,
 accepted_by TEXT REFERENCES accounts(id) ON DELETE CASCADE,
 revoked_at INTEGER,
 CHECK((accepted_at IS NULL)=(accepted_by IS NULL)),
 CHECK(accepted_at IS NULL OR (accepted_at>=created_at AND accepted_at<expires_at AND revoked_at IS NULL))
);
CREATE INDEX IF NOT EXISTS team_invites_email ON team_invitations(email,expires_at);
CREATE INDEX IF NOT EXISTS team_invites_workspace ON team_invitations(workspace_id,expires_at);
-- A successful acceptance grants membership in the same SQL statement.
CREATE TRIGGER IF NOT EXISTS team_invitation_accept
AFTER UPDATE OF accepted_at ON team_invitations
WHEN OLD.accepted_at IS NULL AND NEW.accepted_at IS NOT NULL
BEGIN
 SELECT CASE WHEN OLD.revoked_at IS NOT NULL OR NOT EXISTS (
  SELECT 1 FROM accounts a WHERE a.id=NEW.accepted_by AND a.email=OLD.email COLLATE NOCASE
  AND EXISTS (SELECT 1 FROM account_identities i WHERE i.account_id=a.id)
 ) OR NOT EXISTS (
  SELECT 1 FROM memberships m WHERE m.workspace_id=OLD.workspace_id AND m.account_id=OLD.invited_by AND m.role='owner'
 ) THEN RAISE(ABORT,'Invitation unavailable') END;
 INSERT INTO memberships(workspace_id,account_id,role) VALUES(OLD.workspace_id,NEW.accepted_by,'member');
END;
