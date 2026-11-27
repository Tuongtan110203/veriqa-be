-- Phase 0 — Foundation: identity, workspaces, projects
-- Screens: Auth, Projects, Settings → Workspace / Profile

CREATE EXTENSION IF NOT EXISTS citext;

CREATE TYPE workspace_plan AS ENUM ('free', 'team', 'business', 'enterprise');
CREATE TYPE member_role    AS ENUM ('owner', 'admin', 'member', 'viewer');
CREATE TYPE token_purpose  AS ENUM ('email_verify', 'password_reset', 'magic_link');
CREATE TYPE environment    AS ENUM ('production', 'staging', 'uat', 'development');

-- Keeps updated_at current; attached to tables with: CREATE TRIGGER … EXECUTE FUNCTION set_updated_at()
CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE TABLE users (
  id                uuid PRIMARY KEY DEFAULT uuidv7(),
  email             citext NOT NULL UNIQUE,
  name              text NOT NULL,
  avatar_url        text,
  color             text,                       -- avatar fallback colour
  password_hash     text,                       -- null for SSO / magic-link only users
  email_verified_at timestamptz,
  locale            text NOT NULL DEFAULT 'en',
  theme             text NOT NULL DEFAULT 'system',
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- Auth.js: OAuth / SSO accounts linked to a user
CREATE TABLE accounts (
  id                  uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type                text NOT NULL,            -- oauth | oidc | email
  provider            text NOT NULL,            -- google | github | microsoft | saml…
  provider_account_id text NOT NULL,
  refresh_token       text,
  access_token        text,
  expires_at          integer,
  token_type          text,
  scope               text,
  id_token            text,
  session_state       text,
  UNIQUE (provider, provider_account_id)
);
CREATE INDEX accounts_user_idx ON accounts(user_id);

-- Auth.js: database sessions
CREATE TABLE sessions (
  session_token text PRIMARY KEY,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires       timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

-- Email OTP (verify-email), password reset links, magic links
CREATE TABLE verification_tokens (
  identifier  text NOT NULL,                    -- usually the email
  token_hash  text NOT NULL,
  purpose     token_purpose NOT NULL,
  attempts    smallint NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (identifier, token_hash)
);

CREATE TABLE workspaces (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  slug        citext NOT NULL UNIQUE,
  name        text NOT NULL,
  plan        workspace_plan NOT NULL DEFAULT 'free',
  color       text,
  sso_domain  citext UNIQUE,                    -- "SSO by domain" on the login screen
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE workspace_members (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role         member_role NOT NULL DEFAULT 'member',
  title        text,                            -- "QA Lead", "SDET"…
  joined_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX workspace_members_user_idx ON workspace_members(user_id);

CREATE TABLE workspace_invitations (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email        citext NOT NULL,
  role         member_role NOT NULL DEFAULT 'member',
  token_hash   text NOT NULL UNIQUE,
  invited_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  expires_at   timestamptz NOT NULL,
  accepted_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX workspace_invitations_open_uq
  ON workspace_invitations(workspace_id, email) WHERE accepted_at IS NULL;

CREATE TABLE projects (
  id                  uuid PRIMARY KEY DEFAULT uuidv7(),
  workspace_id        uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  key                 citext NOT NULL CHECK (key ~ '^[A-Za-z][A-Za-z0-9]{1,9}$'),
  name                text NOT NULL,
  description         text NOT NULL DEFAULT '',
  default_environment environment NOT NULL DEFAULT 'staging',
  app_url             text,
  stack               text[] NOT NULL DEFAULT '{}',
  color               text,
  owner_id            uuid REFERENCES users(id) ON DELETE SET NULL,
  archived_at         timestamptz,              -- archive with undo
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, key)
);

CREATE TABLE project_stars (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, project_id)
);

-- Per-project counters for human-readable numbers (TC-128, REQ-12, run #482)
CREATE TABLE project_counters (
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  entity     text NOT NULL,                     -- 'test_case' | 'requirement' | 'run' | 'failure'
  last_value integer NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, entity)
);

CREATE FUNCTION next_project_number(p_project uuid, p_entity text) RETURNS integer
LANGUAGE sql AS $$
  INSERT INTO project_counters AS c (project_id, entity, last_value)
  VALUES (p_project, p_entity, 1)
  ON CONFLICT (project_id, entity) DO UPDATE SET last_value = c.last_value + 1
  RETURNING last_value;
$$;

CREATE TRIGGER users_set_updated_at      BEFORE UPDATE ON users      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER workspaces_set_updated_at BEFORE UPDATE ON workspaces FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER projects_set_updated_at   BEFORE UPDATE ON projects   FOR EACH ROW EXECUTE FUNCTION set_updated_at();
