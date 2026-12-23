/**
 * Phase-by-phase migration runner (database-first).
 *
 *   npm run db:migrate -- --phase 0     apply every pending migration up to phase 0
 *   npm run db:migrate -- --phase 1     …then add phase 1 when you start it
 *   npm run db:migrate -- --only 0009   apply just that file (a later phase built before an earlier one)
 *   npm run db:status                   show applied / pending migrations
 *
 * Files live in db/migrations as NNNN_name.sql, where NNNN is the roadmap phase; a later change in
 * the same phase is NNNNa_name.sql, NNNNb_name.sql, … (applied in name order).
 * Each file runs in its own transaction and is recorded in schema_migrations,
 * so a failed file leaves nothing half-applied. Applied files must never be edited:
 * change the schema with a new file instead.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

try {
  process.loadEnvFile();
} catch {
  // no .env file: rely on the real environment
}

const dir = join(__dirname, '..', 'db', 'migrations');
const args = process.argv.slice(2);
const statusOnly = args.includes('--status');
const phaseArg = args[args.indexOf('--phase') + 1];
const only = args.includes('--only')
  ? args[args.indexOf('--only') + 1]
  : undefined;

if (
  !statusOnly &&
  !only &&
  (!args.includes('--phase') || !/^\d+$/.test(phaseArg ?? ''))
) {
  console.error(
    'Usage: npm run db:migrate -- --phase <number>   (e.g. --phase 0)',
  );
  process.exit(1);
}
const maxPhase = Number(phaseArg);

// NNNN_name.sql, or NNNNx_name.sql for a later change in the same phase (0001a_…, 0001b_…).
// version = the prefix before "_" (unique; matches the existing '0000'-style rows), phase = its 4 digits.
const MIGRATION = /^(\d{4}[a-z]?)_.+\.sql$/;
const files = readdirSync(dir)
  .filter((f) => MIGRATION.test(f))
  .sort()
  .map((f) => {
    const version = MIGRATION.exec(f)![1];
    return { file: f, version, phase: Number(version.slice(0, 4)) };
  });
const dup = files.find(
  (m, i) => files.findIndex((x) => x.version === m.version) !== i,
);
if (dup) {
  console.error(
    `Two migration files share the version ${dup.version} — rename one (e.g. ${dup.version}a_…).`,
  );
  process.exit(1);
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set (see .env.example)');

  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version    text PRIMARY KEY,
      name       text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const { rows } = await db.query<{ version: string }>(
      'SELECT version FROM schema_migrations',
    );
    const applied = new Set(rows.map((r) => r.version));

    if (statusOnly) {
      for (const m of files)
        console.log(
          `${applied.has(m.version) ? '✔ applied' : '· pending'}  ${m.file}`,
        );
      return;
    }

    const pending = files.filter(
      (m) =>
        !applied.has(m.version) &&
        (only ? m.version === only : m.phase <= maxPhase),
    );
    if (pending.length === 0) {
      console.log(
        only
          ? `Nothing to apply: ${only} is applied or does not exist.`
          : `Nothing to apply: phases 0–${maxPhase} are up to date.`,
      );
      return;
    }

    for (const m of pending) {
      const sql = readFileSync(join(dir, m.file), 'utf8');
      process.stdout.write(`→ ${m.file} … `);
      try {
        await db.query('BEGIN');
        await db.query(sql);
        await db.query(
          'INSERT INTO schema_migrations (version, name) VALUES ($1, $2)',
          [m.version, m.file],
        );
        await db.query('COMMIT');
        console.log('ok');
      } catch (err) {
        await db.query('ROLLBACK');
        console.log('FAILED (rolled back)');
        throw err;
      }
    }
  } finally {
    await db.end();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
