/**
 * npm run db:pull — regenerate src/db/schema.ts + relations.ts from the live DB.
 *
 * Wraps `drizzle-kit pull`, then:
 *   - deletes the SQL/meta files drizzle-kit writes (db/migrations is our source of truth)
 *   - maps Postgres `citext` columns (which drizzle-kit can't parse) to ./types#citext
 *   - fixes drizzle-kit's broken output for empty-string / empty-array defaults
 */
import { execSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = join(__dirname, '..', 'src', 'db');

execSync('npx drizzle-kit pull', {
  stdio: 'inherit',
  cwd: join(__dirname, '..'),
});

rmSync(join(out, 'meta'), { recursive: true, force: true });
for (const f of readdirSync(out)) if (f.endsWith('.sql')) rmSync(join(out, f));

const schemaPath = join(out, 'schema.ts');
const raw = readFileSync(schemaPath, 'utf8');
// Only citext is mapped. Any other type drizzle-kit can't parse must not be guessed (bytea once became citext).
const unknownTypes = [
  ...raw.matchAll(/TODO: failed to parse database type '([^']+)'/g),
]
  .map((m) => m[1])
  .filter((t) => t !== 'citext');
if (unknownTypes.length) {
  console.error(
    `✖ drizzle-kit cannot map: ${[...new Set(unknownTypes)].join(', ')} — use a supported column type in the migration.`,
  );
  process.exit(1);
}
let schema = raw
  .replace(/^\s*\/\/ TODO: failed to parse database type 'citext'\r?\n/gm, '')
  .replace(/\bunknown\(/g, 'citext(')
  // drizzle-kit 0.31 bugs: DEFAULT '' is emitted as default('), DEFAULT '{}' (empty array) as default([""])
  .replace(/\.default\('\)/g, ".default('')")
  .replace(/\.default\(\[""\]\)/g, '.default([])');
if (schema.includes('citext(') && !schema.includes('from "./types"')) {
  schema = schema.replace(
    /^(import .*\r?\n)/,
    `$1import { citext } from "./types"\n`,
  );
}
if (/\bunknown\(/.test(schema))
  console.warn('⚠ schema.ts still has columns of unknown type — check it.');
writeFileSync(schemaPath, schema);
console.log('✓ src/db/schema.ts patched');
