-- Phase 2 — Requirements, traceability, AI usage & test generation
-- Screens: Requirements (upload), Test Generator, Settings → AI

CREATE TYPE analysis_status    AS ENUM ('pending', 'analyzing', 'analyzed', 'failed');
CREATE TYPE requirement_source AS ENUM ('upload', 'notion');
CREATE TYPE document_format    AS ENUM ('pdf', 'docx', 'txt', 'md', 'notion');
CREATE TYPE ai_job_kind        AS ENUM ('requirement_analysis', 'test_generation', 'failure_analysis', 'script_generation',
                                        'locator_healing', 'visual_classification', 'pr_impact', 'explorer', 'assistant');
CREATE TYPE job_status         AS ENUM ('queued', 'running', 'succeeded', 'failed', 'cancelled');
CREATE TYPE ai_provider_mode   AS ENUM ('managed', 'byok');
CREATE TYPE scenario_kind      AS ENUM ('positive', 'negative', 'boundary', 'security');
CREATE TYPE gen_status         AS ENUM ('new', 'accepted', 'rejected');

CREATE TABLE requirements (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id      uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number          integer NOT NULL,             -- REQ-<number>
  title           text NOT NULL,
  module          text,
  source          requirement_source NOT NULL DEFAULT 'upload',
  format          document_format NOT NULL,
  file_name       text,
  file_size_bytes bigint,
  storage_key     text,                         -- R2 / Supabase Storage object key
  content_text    text,                         -- extracted text
  status          analysis_status NOT NULL DEFAULT 'pending',
  progress        smallint CHECK (progress BETWEEN 0 AND 100),
  summary         text,
  risks           text[] NOT NULL DEFAULT '{}',
  error           text,
  uploaded_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, number)
);

CREATE TABLE acceptance_criteria (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  requirement_id uuid NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
  code           text NOT NULL,                 -- 'AC1', 'AC2'…
  position       integer NOT NULL,
  text           text NOT NULL,
  UNIQUE (requirement_id, code)
);

-- Traceability: requirement ↔ test case, and criterion ↔ test case (coverage)
CREATE TABLE requirement_test_cases (
  requirement_id uuid NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
  test_case_id   uuid NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  PRIMARY KEY (requirement_id, test_case_id)
);
CREATE INDEX requirement_test_cases_case_idx ON requirement_test_cases(test_case_id);

CREATE TABLE criterion_test_cases (
  criterion_id uuid NOT NULL REFERENCES acceptance_criteria(id) ON DELETE CASCADE,
  test_case_id uuid NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  PRIMARY KEY (criterion_id, test_case_id)
);
CREATE INDEX criterion_test_cases_case_idx ON criterion_test_cases(test_case_id);

-- Settings → AI: managed vs BYOK, budget, model choice
CREATE TABLE workspace_ai_settings (
  workspace_id       uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  mode               ai_provider_mode NOT NULL DEFAULT 'managed',
  provider           text NOT NULL DEFAULT 'anthropic',
  api_key_encrypted  bytea,                     -- BYOK only, encrypted at app level
  api_key_last4      text,
  default_model      text NOT NULL DEFAULT 'claude-sonnet-5-5',
  light_model        text NOT NULL DEFAULT 'claude-haiku-5-5',
  monthly_budget_usd numeric(10,2),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (mode = 'managed' OR api_key_encrypted IS NOT NULL)
);

-- Every LLM call: progress, tokens and cost (monthly budget = SUM(cost_usd))
CREATE TABLE ai_jobs (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id    uuid REFERENCES projects(id) ON DELETE CASCADE,
  kind          ai_job_kind NOT NULL,
  status        job_status NOT NULL DEFAULT 'queued',
  model         text,
  input         jsonb NOT NULL DEFAULT '{}',    -- generation options, entity ids
  output        jsonb,                          -- raw structured output
  input_tokens  integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  cost_usd      numeric(10,4) NOT NULL DEFAULT 0,
  error         text,
  requested_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  started_at    timestamptz,
  finished_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_jobs_workspace_month_idx ON ai_jobs(workspace_id, created_at);
CREATE INDEX ai_jobs_active_idx ON ai_jobs(status) WHERE status IN ('queued', 'running');

-- AI Test Generator: scenarios → candidate cases → accepted into test_cases
CREATE TABLE generated_scenarios (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  ai_job_id      uuid NOT NULL REFERENCES ai_jobs(id) ON DELETE CASCADE,
  requirement_id uuid REFERENCES requirements(id) ON DELETE SET NULL,
  code           text NOT NULL,                 -- 'SC-1'
  title          text NOT NULL,
  description    text NOT NULL DEFAULT '',
  kind           scenario_kind NOT NULL,
  criteria_codes text[] NOT NULL DEFAULT '{}'
);
CREATE INDEX generated_scenarios_job_idx ON generated_scenarios(ai_job_id);

CREATE TABLE generated_cases (
  id                    uuid PRIMARY KEY DEFAULT uuidv7(),
  scenario_id           uuid NOT NULL REFERENCES generated_scenarios(id) ON DELETE CASCADE,
  title                 text NOT NULL,
  priority              priority NOT NULL,
  type                  test_type NOT NULL,
  status                gen_status NOT NULL DEFAULT 'new',
  confidence            real NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  criteria_codes        text[] NOT NULL DEFAULT '{}',
  preconditions         text NOT NULL DEFAULT '',
  steps                 jsonb NOT NULL DEFAULT '[]',   -- [{action, data?, expected}]
  test_data             text,
  accepted_test_case_id uuid REFERENCES test_cases(id) ON DELETE SET NULL,
  reviewed_by           uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at           timestamptz
);
CREATE INDEX generated_cases_scenario_idx ON generated_cases(scenario_id);

CREATE TRIGGER requirements_set_updated_at          BEFORE UPDATE ON requirements          FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER workspace_ai_settings_set_updated_at BEFORE UPDATE ON workspace_ai_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Requirements: acceptance-criteria coverage %
CREATE VIEW requirement_coverage AS
SELECT
  r.id AS requirement_id,
  count(ac.id) AS criteria,
  count(ac.id) FILTER (WHERE EXISTS (
    SELECT 1 FROM criterion_test_cases ctc WHERE ctc.criterion_id = ac.id)) AS covered,
  CASE WHEN count(ac.id) > 0 THEN round(100.0 * count(ac.id) FILTER (WHERE EXISTS (
    SELECT 1 FROM criterion_test_cases ctc WHERE ctc.criterion_id = ac.id)) / count(ac.id)) END AS coverage
FROM requirements r
LEFT JOIN acceptance_criteria ac ON ac.requirement_id = r.id
GROUP BY r.id;

-- Settings → AI: spend per workspace per calendar month
CREATE VIEW ai_monthly_spend AS
SELECT workspace_id,
       date_trunc('month', created_at) AS month,
       sum(cost_usd)                   AS cost_usd,
       sum(input_tokens)               AS input_tokens,
       sum(output_tokens)              AS output_tokens,
       count(*)                        AS jobs
FROM ai_jobs
GROUP BY workspace_id, date_trunc('month', created_at);
