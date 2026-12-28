-- The chat has two sides: the AI assistant, and the people of the Veriqa team. A conversation is on one of them;
-- it moves from the AI to the experts when the person asks for one or an expert answers, and never back.
ALTER TABLE assistant_conversations ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'ai';
DO $$ BEGIN
  ALTER TABLE assistant_conversations ADD CONSTRAINT assistant_conversations_channel_check
    CHECK (channel IN ('ai', 'expert'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Conversations where a person was asked for, or already answered.
UPDATE assistant_conversations c SET channel = 'expert'
WHERE c.channel = 'ai' AND (c.support_status = 'active'
  OR (c.support_status = 'waiting' AND c.support_reason = 'asked_for_human')
  OR EXISTS (SELECT 1 FROM assistant_messages m WHERE m.conversation_id = c.id AND m.role = 'agent'));
