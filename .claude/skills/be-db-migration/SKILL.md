---
name: be-db-migration
description: "Change the Veriqa database schema the database-first way — write a new SQL migration in db/migrations, apply it to the dev and test databases by roadmap phase, regenerate the Drizzle schema with db:pull, and keep seed data and test resets in sync. Use for new tables/columns/indexes/enums, starting a roadmap phase (e.g. 'bắt đầu phase 1', 'thêm bảng', 'thêm cột', 'migrate'), or seed changes."
---

# Schema changes in Veriqa BE (database-first)

SQL in `db/migrations/` is the source of truth. `src/db/schema.ts` + `relations.ts` are **generated** from the live DB.

## Rules

- File name `NNNN_name.sql`; `NNNN` = roadmap phase (`0001_test_management.sql` is phase 1).
  A later change in the same phase: `0001a_add_case_estimate.sql` (sorts after, same phase number).
- **Never edit a file that is applied** anywhere (`npm run db:status`). Add a new file instead.
- Files run inside one transaction each and are recorded in `schema_migrations` — no `BEGIN/COMMIT` in the file.
- Apply only up to the phase being built: `npm run db:migrate -- --phase <N>` (phases 1–10 already exist as files; check
  their content before writing a duplicate table).

## Conventions in SQL

- `id uuid PRIMARY KEY DEFAULT uuidv7()` (Postgres 18+); FKs with explicit `ON DELETE CASCADE | SET NULL`.
- `created_at/updated_at timestamptz NOT NULL DEFAULT now()`; soft archive = nullable `archived_at timestamptz`.
- Text defaults `NOT NULL DEFAULT ''`; arrays `text[] NOT NULL DEFAULT '{}'`; enums via `CREATE TYPE … AS ENUM`.
- Case-insensitive unique text (emails) → `citext`. Index every FK and every column used in list filters/sorts
  (e.g. `(project_id, parent_id, position)`).
- Tenant scoping: every new table reaches a `workspace_id` (directly or via `project_id`) so guards can authorise it.
- Secrets/tokens are stored hashed (`token_hash`), never raw.

## Steps

1. `npm run db:status` — see what is applied in **dev** (`.env` → `veriqa`).
2. Write the migration file (or, when starting phase N, review the existing `000N_*.sql`).
3. Apply to dev: `npm run db:migrate -- --phase <N>`.
4. Apply to the **test DB** too (e2e uses `veriqa_test`):
   ```powershell
   $env:DATABASE_URL = (Get-Content .env.test | Select-String '^DATABASE_URL=').Line.Split('=',2)[1]
   npm run db:migrate -- --phase <N>; Remove-Item Env:DATABASE_URL
   ```
5. `npm run db:pull` — regenerates `src/db/schema.ts` / `relations.ts` and patches drizzle-kit quirks (citext, empty defaults).
   Review the diff of `schema.ts`; it must only contain your new objects. Never hand-edit it.
6. Keep resets in sync: add new tables that hold per-test data to the `TRUNCATE` in `test/test-app.ts` (`reset()`),
   and to `scripts/seed.ts` if seed data covers them; extend `db/seed/phase<N>.ts` with sample rows mirroring
   `D:\Veriqa\Veriqa-FE\lib\mock-data.ts` when the FE screen needs realistic data.
7. `npx tsc --noEmit -p tsconfig.json` → `npm run test:e2e` → `npm run db:seed` (must still succeed).
8. Update README's migration table and `MEMORY.md` (“Current state”: which migrations are applied).

## Rollback / mistakes

There are no down-migrations. In dev you may drop and recreate the DB, then re-migrate and re-seed:
`psql -U postgres -c "DROP DATABASE veriqa" -c "CREATE DATABASE veriqa"` — **ask the user first** (it wipes their data).
A wrong migration that is already applied gets fixed by a new corrective file, not by editing.
