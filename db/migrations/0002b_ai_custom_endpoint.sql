-- Phase 2: BYOK through an Anthropic-compatible gateway (e.g. a reseller or proxy) instead of api.anthropic.com.
-- NULL = the official Anthropic API. With a custom endpoint any model name is allowed and cost is not tracked.
ALTER TABLE workspace_ai_settings ADD COLUMN base_url text;
