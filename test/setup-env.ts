import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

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
