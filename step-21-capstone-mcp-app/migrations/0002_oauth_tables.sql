-- Additional OAuth tables required by @better-auth/mcp

CREATE TABLE IF NOT EXISTS oauthClient (
  id TEXT PRIMARY KEY,
  clientId TEXT NOT NULL UNIQUE,
  clientSecret TEXT,
  disabled INTEGER DEFAULT 0,
  skipConsent INTEGER DEFAULT 0,
  enableEndSession INTEGER DEFAULT 0,
  scopes TEXT,
  userId TEXT REFERENCES user(id) ON DELETE CASCADE,
  createdAt TEXT,
  updatedAt TEXT,
  name TEXT,
  uri TEXT,
  icon TEXT,
  contacts TEXT,
  tos TEXT,
  policy TEXT,
  softwareId TEXT,
  softwareVersion TEXT,
  softwareStatement TEXT,
  redirectUris TEXT NOT NULL,
  postLogoutRedirectUris TEXT,
  tokenEndpointAuthMethod TEXT,
  grantTypes TEXT,
  responseTypes TEXT,
  public INTEGER,
  type TEXT,
  requirePKCE INTEGER,
  referenceId TEXT,
  metadata TEXT
);

CREATE TABLE IF NOT EXISTS oauthResource (
  id TEXT PRIMARY KEY,
  uri TEXT NOT NULL UNIQUE,
  name TEXT,
  description TEXT,
  scopes TEXT,
  createdAt TEXT,
  updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS oauthClientResource (
  id TEXT PRIMARY KEY,
  clientId TEXT NOT NULL REFERENCES oauthClient(clientId) ON DELETE CASCADE,
  resourceId TEXT NOT NULL REFERENCES oauthResource(id) ON DELETE CASCADE,
  scopes TEXT,
  createdAt TEXT
);

CREATE TABLE IF NOT EXISTS oauthRefreshToken (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  clientId TEXT NOT NULL,
  sessionId TEXT REFERENCES session(id) ON DELETE SET NULL,
  userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  referenceId TEXT,
  expiresAt TEXT NOT NULL,
  createdAt TEXT,
  revoked TEXT,
  authTime TEXT,
  scopes TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS oauthClientAssertion (
  id TEXT PRIMARY KEY,
  jti TEXT NOT NULL UNIQUE,
  clientId TEXT NOT NULL,
  expiresAt TEXT NOT NULL,
  createdAt TEXT
);
