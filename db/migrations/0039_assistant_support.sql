-- Human help in the assistant chat: when the AI cannot answer (or the person asks for a human), the conversation
-- waits for a Veriqa platform admin, who joins it from the admin site and answers in person; the AI stays quiet
-- while they are there, and takes over again when the admin hands it back.
ALTER TYPE chat_role ADD VALUE IF NOT EXISTS 'agent';  -- a Veriqa admin answering in person

ALTER TABLE assistant_messages ADD COLUMN IF NOT EXISTS author_id uuid REFERENCES users(id) ON DELETE SET NULL;

-- support_status: null = AI only; waiting = needs an admin; active = an admin joined; resolved = back to the AI
ALTER TABLE assistant_conversations ADD COLUMN IF NOT EXISTS support_status text;
ALTER TABLE assistant_conversations ADD COLUMN IF NOT EXISTS support_reason text;      -- ai_unanswered | asked_for_human | ai_failed
ALTER TABLE assistant_conversations ADD COLUMN IF NOT EXISTS support_question text;    -- what the person asked
ALTER TABLE assistant_conversations ADD COLUMN IF NOT EXISTS support_requested_at timestamptz;
ALTER TABLE assistant_conversations ADD COLUMN IF NOT EXISTS support_admin_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE assistant_conversations ADD COLUMN IF NOT EXISTS support_updated_at timestamptz;
DO $$ BEGIN
  ALTER TABLE assistant_conversations ADD CONSTRAINT assistant_conversations_support_status_check
    CHECK (support_status IN ('waiting', 'active', 'resolved'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS assistant_conversations_support_idx
  ON assistant_conversations (support_status, support_updated_at DESC) WHERE support_status IS NOT NULL;

-- What admins taught the assistant: searched with the docs (kept apart from assistant_doc_chunks, which the docs
-- index rebuilds and prunes on every deploy).
CREATE TABLE IF NOT EXISTS assistant_learned_answers (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  question        text NOT NULL,
  answer          text NOT NULL,
  embedding       jsonb,                                   -- null until the embedding API answers
  conversation_id uuid REFERENCES assistant_conversations(id) ON DELETE SET NULL,
  created_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
