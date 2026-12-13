-- The company the user chose at sign-in.
-- MCP bearer tokens carry no session cookie, so without this row a token for
-- a user who belongs to several companies could not tell which one it means.
-- Written only by /api/auth/active-org after a membership check; read by
-- resolveAuthContext as the second preference after the session's own choice.

CREATE TABLE IF NOT EXISTS user_active_org (
  userId         TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
  organizationId TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  updatedAt      TEXT NOT NULL DEFAULT (datetime('now'))
);
