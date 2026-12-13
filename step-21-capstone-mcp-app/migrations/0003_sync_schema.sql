-- Sync D1 schema with Better Auth (@better-auth/mcp, organization, jwt)

ALTER TABLE invitation ADD COLUMN createdAt TEXT;

ALTER TABLE jwks ADD COLUMN expiresAt TEXT;
ALTER TABLE jwks ADD COLUMN alg TEXT;
ALTER TABLE jwks ADD COLUMN crv TEXT;

ALTER TABLE oauthClient ADD COLUMN clientDiscoveryId TEXT;
ALTER TABLE oauthClient ADD COLUMN subjectType TEXT;
ALTER TABLE oauthClient ADD COLUMN clientCredentialsScopes TEXT;
ALTER TABLE oauthClient ADD COLUMN backchannelLogoutUri TEXT;
ALTER TABLE oauthClient ADD COLUMN backchannelLogoutSessionRequired INTEGER;
ALTER TABLE oauthClient ADD COLUMN applicationType TEXT;
ALTER TABLE oauthClient ADD COLUMN jwks TEXT;
ALTER TABLE oauthClient ADD COLUMN jwksUri TEXT;
ALTER TABLE oauthClient ADD COLUMN dpopBoundAccessTokens INTEGER;

DROP TABLE IF EXISTS oauthClientResource;
DROP TABLE IF EXISTS oauthResource;

CREATE TABLE oauthResource (
  id TEXT PRIMARY KEY,
  identifier TEXT,
  name TEXT,
  description TEXT,
  scopes TEXT,
  accessTokenTtl INTEGER,
  refreshTokenTtl INTEGER,
  signingAlgorithm TEXT,
  signingKeyId TEXT,
  allowedScopes TEXT,
  customClaims TEXT,
  dpopBoundAccessTokensRequired INTEGER,
  disabled INTEGER,
  policyVersion TEXT,
  metadata TEXT,
  createdAt TEXT,
  updatedAt TEXT
);

CREATE TABLE oauthClientResource (
  id TEXT PRIMARY KEY,
  clientId TEXT NOT NULL,
  resourceId TEXT NOT NULL,
  scopes TEXT,
  metadata TEXT,
  createdAt TEXT
);

ALTER TABLE oauthRefreshToken ADD COLUMN authorizationCodeId TEXT;
ALTER TABLE oauthRefreshToken ADD COLUMN resources TEXT;
ALTER TABLE oauthRefreshToken ADD COLUMN requestedUserInfoClaims TEXT;
ALTER TABLE oauthRefreshToken ADD COLUMN rotatedAt TEXT;
ALTER TABLE oauthRefreshToken ADD COLUMN rotationReplayResponse TEXT;
ALTER TABLE oauthRefreshToken ADD COLUMN rotationReplayExpiresAt TEXT;
ALTER TABLE oauthRefreshToken ADD COLUMN confirmation TEXT;

ALTER TABLE oauthAccessToken ADD COLUMN token TEXT;
ALTER TABLE oauthAccessToken ADD COLUMN sessionId TEXT;
ALTER TABLE oauthAccessToken ADD COLUMN referenceId TEXT;
ALTER TABLE oauthAccessToken ADD COLUMN authorizationCodeId TEXT;
ALTER TABLE oauthAccessToken ADD COLUMN resources TEXT;
ALTER TABLE oauthAccessToken ADD COLUMN requestedUserInfoClaims TEXT;
ALTER TABLE oauthAccessToken ADD COLUMN refreshId TEXT;
ALTER TABLE oauthAccessToken ADD COLUMN expiresAt TEXT;
ALTER TABLE oauthAccessToken ADD COLUMN revoked TEXT;
ALTER TABLE oauthAccessToken ADD COLUMN confirmation TEXT;

ALTER TABLE oauthConsent ADD COLUMN referenceId TEXT;
ALTER TABLE oauthConsent ADD COLUMN resources TEXT;
ALTER TABLE oauthConsent ADD COLUMN requestedUserInfoClaims TEXT;

DROP TABLE IF EXISTS oauthClientAssertion;
CREATE TABLE oauthClientAssertion (
  id TEXT PRIMARY KEY,
  jti TEXT,
  clientId TEXT,
  expiresAt TEXT,
  createdAt TEXT
);
