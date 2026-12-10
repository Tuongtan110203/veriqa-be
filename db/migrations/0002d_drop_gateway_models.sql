-- Phase 2 follow-up: the Anthropic-compatible gateway (vcodex) provider was removed from the app.
-- Workspaces that chose a gateway model go back to the defaults.
UPDATE workspace_ai_settings
   SET default_model = 'anthropic:claude-opus-5-5'
 WHERE default_model LIKE 'gateway:%';

UPDATE workspace_ai_settings
   SET light_model = 'anthropic:claude-haiku-5-5'
 WHERE light_model LIKE 'gateway:%';
