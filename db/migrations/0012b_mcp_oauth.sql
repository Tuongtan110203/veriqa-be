-- OAuth 2.1 sign-in for MCP clients: registered clients, one-time codes and refreshable grants.
-- The access token itself is an ordinary row of api_tokens, so it shows up and is revoked there.
CREATE TABLE oauth_clients (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  name          text NOT NULL,
  redirect_uris text[] NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE oauth_codes (
  code_hash      text PRIMARY KEY,
  client_id      uuid NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
  workspace_id   uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redirect_uri   text NOT NULL,
  scope          text NOT NULL,
  code_challenge text NOT NULL,
  expires_at     timestamptz NOT NULL,
  used_at        timestamptz
);

CREATE TABLE oauth_grants (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  client_id    uuid NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
  api_token_id uuid NOT NULL REFERENCES api_tokens(id) ON DELETE CASCADE,
  refresh_hash text NOT NULL UNIQUE,
  expires_at   timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
