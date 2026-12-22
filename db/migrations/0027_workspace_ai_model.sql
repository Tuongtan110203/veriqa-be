-- Allow each workspace to choose an AI model gated by its billing plan (Enterprise = all models, unlimited).
ALTER TABLE workspaces
  ADD COLUMN IF NOT EXISTS ai_model text;
