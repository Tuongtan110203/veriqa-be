import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

// AI keys are fixed for tests (the real .env may hold live keys): Anthropic is "configured",
// OpenAI and Gemini are not. Calls never leave the process — tests swap LlmClient for ScriptedLlm.
Object.assign(process.env, {
  ANTHROPIC_API_KEY: 'test-anthropic-key',
  OPENAI_API_KEY: '',
  OPENAI_BASE_URL: '',
  GEMINI_API_KEY: '',
  // model, budget and batch size from the real .env must not leak into tests either
  AI_MODEL: '',
  AI_LIGHT_MODEL: '',
  AI_MONTHLY_BUDGET_USD: '',
  AI_CASES_PER_CALL: '',
  // Uploads never go to the real R2 bucket: files land in a throw-away local folder.
  R2_ACCOUNT_ID: '',
  R2_ACCESS_KEY_ID: '',
  R2_SECRET_ACCESS_KEY: '',
  R2_BUCKET: '',
  STORAGE_LOCAL_DIR: join(tmpdir(), 'veriqa-e2e-storage'),
  // the visual check tests use a fake browser and a made-up host
  VISUAL_ALLOW_PRIVATE_HOSTS: 'false',
  // a webhook analyzes at once in tests
  PR_WEBHOOK_DELAY_MS: '0',
});

// Runs before every e2e file. Earlier files win and real env vars are never overwritten,
// so .env.test (test database) takes precedence over .env (dev database).
// (Jest's sandboxed `process` has no loadEnvFile, hence the manual parse.)
for (const file of ['.env.test', '.env']) {
  const path = join(__dirname, '..', file);
  if (!existsSync(path)) continue;
  const text = readFileSync(path, 'utf8');
  // strip a UTF-8 BOM (Windows PowerShell 5 writes one)
  const vars = parseEnv(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  for (const [key, value] of Object.entries(vars)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
