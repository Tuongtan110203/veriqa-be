# Veriqa BE — project memory

Durable context that is not obvious from the code. Newest first inside each section. Keep entries short;
put the date (YYYY-MM-DD) on decisions. Update this file when a decision is made or an open item closes.

## Current state (2026-11-27)

- **Roadmap phase 0 (foundation) is done** for BE + FE: auth, profile, workspaces/members/invitations, projects.
  Roadmap: `D:\Veriqa-FE\ROADMAP.md`; tracker: `Veriqa-Roadmap.xlsx` in this repo.
- **Phase 1 (test management) BE + FE done 2026-11-27.** BE: `src/modules/test-management/` (suites, test cases,
  steps, tags, bulk, import, revisions, stats) + seed `db/seed/phase1.ts` (31 cases from FE mock). FE: Test Cases page
  works per selected project (`lib/test-cases.ts` → `useTestProject`), Suites tree/editor, Table (server filter/sort/
  pagination/bulk/export), drawer with edit history, create dialog, CSV/XLSX import (`read-excel-file@9.3.14`).
  Drawer "Properties" edits suite/type/module/owner/automation/tags; History shows old → new (`diffRevision`);
  bulk add/remove tags; ⌘K searches real cases across projects (`/test-cases?project=&open=`).
  Still mock by design: Code/Runs tabs (phases 3/6), MCP import sources (phase 5), ⌘K Executions/Scripts groups.
  Phase-1 exit criterion "manage 100+ real cases" is for the user to try.
- DB: local Postgres, dev DB `veriqa`, test DB `veriqa_test`. Applied: `0000_foundation`, `0001_test_management`
  (`0002`–`0010` pending).
- e2e: 52 tests (auth, profile, workspaces/members/invitations incl. invited sign-up, projects, test management).
- FE (`D:\Veriqa-FE`) phase-0 screens call this API through `lib/api/client.ts` + `lib/api/endpoints.ts`;
  other screens still use `lib/mock-data.ts` by design.

## Decisions

- 2026-11-27 — **Signing up again with an unverified email** no longer returns EMAIL_TAKEN: the latest sign-up's name +
  password replace the old ones and a new code is sent (within the 30 s cooldown the earlier code is kept, no second
  email). Same for an invitation link (the link proves the email → verified + joined). Verified accounts still get 409.
  Trade-off: until someone verifies, whoever signed up last sets the password (the code still goes to the real inbox).
- 2026-11-27 — Emails have an HTML part (`mail-templates.ts`: table layout, inline styles, escaped user input, footer
  links to Terms/Privacy/Status via `APP_URL`) plus the plain-text part tests parse.

- 2026-11-27 — **Sign-up asks for the workspace last**: register (name/email/password) → verify OTP → `/onboarding`
  "Name your workspace" (`POST /workspaces`). `RegisterDto.workspace` is optional (still accepted). FE app shell sends any
  signed-in user with no workspace to `/onboarding?next=…`.
- 2026-11-27 — Browser/manual QA runs on the **test DB** through the QA instance on :4001; the dev DB is not reseeded
  without asking (a reseed deleted the user's own account). CLAUDE.md + `be-run-local` updated.

- 2026-11-27 — Global rate limit raised **100 → 300 req/min/IP** (Test Cases issues ~5–8 calls per edit; 100 was hit
  in a browser QA run). Auth routes keep their own strict `@Throttle`. Header counts use one `GET …/test-cases/stats`.
- 2026-11-27 — FE Test Cases is **per project** (picker in the header, remembered per workspace in localStorage).
  Suites editor: Markdown in the shape `toMarkdown()` writes is parsed back into structured steps (`format: steps`);
  anything else is stored as free `body` (`markdown` / `gherkin`). MCP import sources show "Phase 5", only CSV/XLSX imports.

- 2026-11-27 — Phase 1 rules: test cases are **soft-deleted** (`deleted_at`, restorable); deleting a suite deletes its
  sub-suites but keeps their cases (unassigned). History = one full snapshot per real change (no-op saves add none);
  delete/restore also add a version. Import is all-or-nothing, the FE parses CSV/Excel and posts JSON rows (≤ 1000).
  JSON body limit raised to **2 MB** for that. Bulk ops silently skip ids outside the project.
- 2026-11-27 — `ProjectsModule` exports `ProjectsService` + `ProjectAccessGuard`; feature modules under
  `/projects/:projectId/…` import `ProjectsModule` + `WorkspacesModule` and reuse the guard (it no longer uses the repo).

- 2026-11-27 — Gmail app password in `.env` is **not** being rotated (user's call: it was only pasted in chat).
- 2026-11-27 — FE Projects page has an Active/Archived switch; archived cards offer Restore (member+) and
  "Delete permanently" (admin+, type the project key). ⌘K, Run-suite dialog and Dashboard "recent projects" read real
  projects via `lib/use-projects.ts`; their test/run numbers stay 0 until phases 1 and 3.

- 2026-11-27 — **Git uses the personal account, not the company one.** Both repos (`main`) have local
  `user.name Tuongtan110203` / `user.email tuongtan110203@gmail.com` (global config stays the company account).
  Remote `git@github-personal:Tuongtan110203/veriqa-{be,fe}.git`; SSH alias `github-personal` → key `~/.ssh/id_personal`.
  `.gitattributes` forces LF.

- 2026-11-27 — `scripts/migrate.ts` accepts `NNNNa_name.sql` for a later change inside phase NNNN (version = prefix before
  `_`, so existing `'0000'` rows still match; duplicate versions abort). Before this, a second file in a phase was skipped.
- 2026-11-27 — **Invited sign-up skips OTP**: `POST /auth/register` with `invitationToken` creates the account
  verified, joins the inviting workspace with the invited role, signs in; no own workspace. Rationale: the invite link
  was emailed to that address, which proves ownership. (User had not explicitly approved skipping OTP — revisit if asked.)
- 2026-11-27 — **Avatars stored inline** as `data:image/(png|jpeg|webp);base64` in `users.avatar_url` (≤ 200,000 chars;
  FE crops/resizes to 256 px). JSON body limit raised to 300 KB. Move to object storage (R2) in phase 3.
- 2026-11-27 — FE folder renamed `D:\TestPilot-AI` → `D:\Veriqa-FE`.
- 2026-11-27 — tsconfig: no `baseUrl`; explicit `types: ["node","jest"]`; build `rootDir: ./src`
  (VS Code uses TypeScript 6, the project 5.9 — both must stay clean).
- 2026-11-26 — **Response envelope** `{ success, data | error }` for every route; ISO timestamps; `VALIDATION_FAILED`
  with per-field details. Chosen over RFC 9457 because the FE handles one shape.
- 2026-11-26 — **Email**: `SmtpMailer` (nodemailer) when `SMTP_HOST` is set — dev uses Gmail SMTP with an app password;
  otherwise `ConsoleMailer` logs codes/links.
- 2026-11-26 — Auth is our own (email + password, OTP email verification, httpOnly session cookie, server-side sessions)
  instead of Auth.js from the roadmap; Google / magic-link login not built.
- 2026-11-26 — Database-first: SQL files per roadmap phase are the source of truth; Drizzle schema is generated.

## Open items

- Terms / Privacy (`D:\Veriqa-FE\app\terms`, `app\privacy`) are drafts: replace placeholders in `lib/legal.ts`
  (legal entity, `legal@` / `privacy@veriqa.example`, governing law = Vietnam assumed) and get a lawyer's review before launch.
- No account-deletion / data-export endpoint yet — the Privacy Policy says users email us for it.

- Optional: Google / magic-link login (roadmap said Auth.js).
- README.md still describes some pre-envelope behaviour in places — keep it in sync when touching the API.

## Gotchas

- Drizzle drops the table name from `${table.col}` inside `sql\`\`` when the query has a single table, so a correlated
  subquery like `where j.tag_id = ${tags.id}` silently compares the wrong `id`. Write the outer ref as `"tags"."id"`.

- `npm run build` while `start:dev` is running deletes `dist/` under the watcher; for a second instance build to another
  dir: `npx tsc -p tsconfig.build.json --outDir dist-qa` (delete it afterwards).
- Nest log lines contain ANSI colour codes — strip them before regex-parsing codes/tokens from logs.
- PowerShell 5 writes UTF-8 **with BOM** by default — write env/JSON files with Bash or `[IO.File]::WriteAllText` without BOM.
- Root-level folder deletes (e.g. `Remove-Item D:\<folder>`) are blocked by the tool sandbox; ask the user.
