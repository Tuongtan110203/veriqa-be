-- Phase 2 follow-up: workspaces no longer choose AI models or a budget. The platform sets them on the server
-- (AI_MODEL, AI_LIGHT_MODEL, AI_MONTHLY_BUDGET_USD), so the per-workspace settings table goes away.
DROP TABLE IF EXISTS workspace_ai_settings;
