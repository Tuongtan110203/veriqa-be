# Veriqa BE — project memory

Durable context that is not obvious from the code. Newest first inside each section. Keep entries short;
put the date (YYYY-MM-DD) on decisions. Update this file when a decision is made or an open item closes.

## Current state (2026-11-28)

- **Phase 3a (manual test runs) BE + FE done 2026-11-28, not committed.** BE: `src/modules/executions/` (runs, results,
  steps, evidence upload/download, comments, rerun, case history) + `src/modules/storage/` (`FileStorage` port: R2 via
  S3 API when all `R2_*` are set, else local folder `STORAGE_LOCAL_DIR`, default `./storage`, git-ignored). FE: Executions
  list + runner `/executions/<runId>?project=` (`components/executions/run-view.tsx`, `result-panel.tsx`), Start-run dialog
  (`components/shared/run-dialog.tsx`, also from Test Cases bulk bar and case drawer), drawer "Runs" tab. RUN-xxxx ids still
  show the CI design mock (phase 3b). **R2 is live** (bucket `veriqa`, keys in dev `.env`, verified 2026-11-28); QA
  instances/e2e blank the `R2_*` keys so test files stay local. Run reports: `GET …/runs/:id/report` (JSON → FE builds the PDF in the browser with
  `@react-pdf/renderer` + bundled Be Vietnam Pro TTFs in `public/fonts`, direct download) and `…/report/xlsx?tz=` (exceljs). Tracker
  `Veriqa-Roadmap.xlsx` lists 3a tasks (done) and 3b tasks. Phase 3b (Playwright reporter, API tokens, CI ingest) not started.
- **Phase 2 (requirements + AI test generation) done 2026-11-28, not committed.** BE: `src/modules/ai/` (platform
  config from env, metered `ai_jobs`, `LlmClient` port → Anthropic/OpenAI/Gemini adapters) + `src/modules/requirements/`
  (upload + text extraction, analysis, traceability, generations/review) + seed `db/seed/phase2.ts`. FE: Requirements and
  AI Test Generator on the real API (`lib/api/requirements.api.ts`, `lib/api/ai.api.ts`, `lib/ai/use-ai-status.ts`).
  Real run 2026-11-28 with **Gemini 3 Flash** (free key in dev `.env`): analysis 9 s/$0.006, generation 76 s/$0.066
  → ~1,900 VND at paid prices (exit criterion < 2,000 VND met). **Free Gemini Flash = 20 requests/day** — hence
  `AI_CASES_PER_CALL=10` in dev `.env`. Anthropic/OpenAI never called for real. User still judges case quality.
  Notion import stays disabled (phase 5).
- **Roadmap phase 0 (foundation) is done** for BE + FE: auth, profile, workspaces/members/invitations, projects.
  Roadmap: `D:\Veriqa-FE\ROADMAP.md`; tracker: `Veriqa-Roadmap.xlsx` in this repo.
- **Phase 1 (test management) BE + FE done 2026-11-27.** BE: `src/modules/test-management/` (suites, test cases,
  steps, tags, bulk, import, revisions, stats) + seed `db/seed/phase1.ts` (31 cases from FE mock). FE: Test Cases page
  works per selected project (`lib/test-cases/use-test-project.ts`), Suites tree/editor, Table (server filter/sort/
  pagination/bulk/export), drawer with edit history, create dialog, CSV/XLSX import (`read-excel-file@9.3.14`).
  Drawer "Properties" edits suite/type/module/owner/automation/tags; History shows old → new (`diffRevision`);
  bulk add/remove tags; ⌘K searches real cases across projects (`/test-cases?project=&open=`).
  Still mock by design: Code/Runs tabs (phases 3/6), MCP import sources (phase 5), ⌘K Executions/Scripts groups.
  Phase-1 exit criterion "manage 100+ real cases" is for the user to try.
- DB: local Postgres, dev DB `veriqa`, test DB `veriqa_test`. Applied: `0000`–`0002e`, `0003`, `0003a`
  (`0004`–`0010` pending).
- e2e: 96 tests (auth, profile, workspaces/members/invitations incl. invited sign-up, projects, test management,
  requirements/AI with the `ScriptedLlm` fake). `npm run test:e2e` runs Jest with `--experimental-vm-modules` (pdfjs).
- FE (`D:\Veriqa-FE`) phase-0 screens call this API through `lib/api/client.ts` + one `lib/api/<module>.api.ts` per BE module;
  other screens still use `lib/mock-data.ts` by design.

## Decisions

- 2026-11-28 — **EN/VI interface + per-user time zone + table density** (user's call). FE `lib/i18n`: `t("English source")`
  looks up `lib/i18n/vi.ts` (missing → English), so screens are translated one at a time. Locale and `users.timezone`
  (migration `0003a`, null = browser zone) live on the account; density is per device (localStorage →
  `html[data-density]` CSS). Changing language/zone re-mounts the app. Translated so far: shell (sidebar/topbar), auth
  screens, Settings (general/workspace/members/profile/password), Test Executions + runner + run dialog, status badges.
  **Not yet:** Test Cases, Suites, Requirements, AI Generator, Projects, Dashboard and the mock (later-phase) screens.
  Helper for new strings: wrap in `t()`, add the key to `vi.ts`.
- 2026-11-28 — **Workspace logo** in object storage (`workspaces.logo_key`, `PUT/DELETE/GET /workspaces/:id/logo`, admin
  to change, members to view); API returns `logoUrl` (versioned by file name), never the key. PNG/JPEG/WebP checked by
  magic bytes (no SVG), ≤ 1 MB; FE crops to a 256 px square.
- 2026-11-28 — **Invitations return `inviteUrl` once** to the inviter (FE shows Copy link). Reason: the user's invite to an
  @fpt.edu.vn address was sent by Gmail SMTP (log: `[Mail] sent`) but never arrived — school/company filters quarantine
  new senders. Only the hash is stored; "Resend / new link" issues a fresh link.

- 2026-11-28 — **Phase 3 split: 3a manual test runs first, then 3b Playwright results** (user's call: AI-generated cases
  are executed by hand, so testers need Passed/Failed/Blocked/Skipped/Retest/Untested, evidence and comments). Results
  are marked **per step and per case**: a failed step → case failed, else blocked → blocked, else retest → retest; all steps
  done → passed (skipped if all skipped); the tester can override the case. A run copies a **snapshot** of each case
  (title, preconditions, steps) — later case edits don't change it. Completed runs are read-only until reopened (comments
  stay open); complete = failed if any failed/blocked. Rerun copies failed/blocked/retest tests into a new run. Deleting
  a run (creator or admin) removes its files and recomputes `test_cases.last_result`. `0003_executions.sql` was rewritten
  before it was applied anywhere (manual columns, `result_steps`, `result_comments`, `test_result` + blocked/retest).
- 2026-11-28 — **Evidence files go to Cloudflare R2** (user's call), private bucket, streamed through the API (auth-checked,
  served with our own content type, `nosniff` + CSP sandbox; no HTML/SVG uploads), ≤ 25 MB each, ≤ 20 per test.

- 2026-11-28 — `AI_CASES_PER_CALL` (1–20, default 3) sets how many cases one generation call writes: small batches are
  faster in parallel, big ones save requests on per-day-limited free keys. A 429 for a daily quota (or a wait > 60 s)
  isn't retried and says the key's quota is used up.

- 2026-11-28 — **Workspaces no longer configure AI** (user's call: the platform decides). Settings → AI section removed
  from the FE; `PATCH/GET /ai-settings` replaced by `GET /workspaces/:id/ai-status` → `{ ready }`; table
  `workspace_ai_settings` dropped (`0002e`). Model = env `AI_MODEL` / `AI_LIGHT_MODEL` (unset or provider without key →
  best model of a provider with a key); budget = env `AI_MONTHLY_BUDGET_USD` per workspace per month. Dev `.env` uses
  `gemini:gemini-3-flash-preview` (free key). Supersedes the "admin chooses model + budget" entries below.

- 2026-11-28 — **A generation may ask for up to 100 cases** (was 30; ≤ 20 per scenario). FE depth presets Smoke 5 /
  Standard 12 / Deep 100 and no "Up to N" hint (user's call — the AI decides how many, the number only caps it).
  OpenAI/Gemini calls retry on 429/5xx (wait as the provider asks, ≤ 60 s, 4 retries); "limit: 0" (model with no
  free quota) fails at once with a clear message.

- 2026-11-28 — **vcodex / gateway provider removed** (user's call: not used any more). Providers are Anthropic, OpenAI,
  Gemini only; migration `0002d` resets saved `gateway:*` choices to the defaults; `AI_GATEWAY_*` env keys are gone.
  Providers without a key show "Coming soon" in the FE (friendlier than "not set up"); the AI-off error says
  "AI is coming soon…". The user has a free-tier **Gemini** key in `.env` — Gemini Pro (Argon) likely has no free
  quota, so they should pick Gemini 3 Flash.

- 2026-11-28 — **AI keys are server-side only (BYOK removed, migration `0002c`).** User's call: easier to control.
  `.env` holds one key per provider (`ANTHROPIC_/OPENAI_/GEMINI_API_KEY` + `AI_GATEWAY_*` for vcodex); workspace
  admins only choose models (`provider:model`, from `src/modules/ai/catalog.ts`) and a monthly budget. Models of a
  provider without a key are disabled; a saved choice that becomes unusable falls back to the first usable model of
  the same tier. OpenAI (Chat Completions, strict json_schema) and Gemini (generateContent, JSON mode) adapters are
  REST, **untested against the real APIs** — model ids/prices in the catalog came from a 2026-11-28 web search
  (GPT-6.2 Sol/Astra, Gemini 4 Argon, Gemini 3 Flash preview); verify when keys exist. Generation = 1 plan call (scenarios + one title per case) + batches of ≤3 titles written 6 at a
  time (was one call taking 7+ min on vcodex at ~60 tok/s). Calls time out after 5 min, 1 retry.
- 2026-11-28 — **BYOK via an Anthropic-compatible gateway** (`workspace_ai_settings.base_url`, migration `0002b`): the user's
  key is for vcodex.ai (speaks the Claude Messages API; model `vcodex/auto`), not api.anthropic.com. With a base URL:
  any model name, "compatible mode" call (no structured outputs/thinking/betas; JSON asked in the prompt, still
  zod-validated), both `x-api-key` and Bearer sent, cost not tracked (budget can't limit it). Endpoint must be public
  https (literal private IPs / local names refused — DNS rebinding not handled). The user pasted 2 real gateway keys
  in chat on 2026-11-28 and was told to revoke them. A real OpenAI (api.openai.com) adapter is not built.
- 2026-11-28 — **Phase 2 AI design.** Every LLM call = an `ai_jobs` row (model, tokens, USD cost); monthly budget =
  sum of this month’s `cost_usd`, checked before a job starts. Calls run in-process in the background (no queue);
  results are persisted *before* the job is marked succeeded; jobs still running at boot are marked failed.
  Managed mode uses `ANTHROPIC_API_KEY` from env (empty → BYOK only); BYOK keys are AES-256-GCM encrypted
  (key derived from `AI_KEY_SECRET` or `AUTH_SECRET` — rotating it makes saved keys unreadable), only last 4 shown.
  Default model `claude-opus-5-5` (Anthropic’s current default), light `claude-haiku-5-5`; structured outputs +
  adaptive thinking + server-side refusal fallback. Accepted AI cases become real test cases (status active, tag
  `ai-generated`) linked to the requirement and criteria. Uploaded files are not stored (text only) until object
  storage in phase 3.
- 2026-11-28 — **Code structure made uniform.** BE: every feature module = `controllers/` · `services/` ·
  `repositories/` · `dto/` · `guards/` + `<feature>.errors.ts` + `<feature>.module.ts` (no `http/`, no flat files).
  FE: `lib/api/<module>.api.ts` per BE module (one call group per BE controller: `membersApi`, `invitationsApi`,
  `tagsApi`, `profileApi` …; `meApi`/`endpoints.ts` removed), shared types in `lib/api/types.ts`, feature helpers in
  `lib/test-cases/*`, `lib/projects/*`, `lib/format.ts`. Not committed yet.
- 2026-11-28 — **FE UI redesigned ("Calm" theme)** with the `ui-ux-pro-max` skill because the navy-black + neon look
  strained the eyes: light theme is now the default, soft graphite dark mode, Be Vietnam Pro font, indigo primary,
  rounded cards/pill badges, sentence-case labels. Details in `D:\Veriqa-FE\CLAUDE.md`. Not committed yet.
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
  projects via `lib/projects/use-workspace-projects.ts`; their test/run numbers stay 0 until phases 1 and 3.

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

- The FE can read a download's file name only because CORS exposes `Content-Disposition` (`app.setup.ts`).
- FE `html, body` are locked to the viewport (`overflow: hidden`); a printable page must override it or prints only page 1.
- react-pdf: FE `package.json` overrides `@react-pdf/font` to 4.1.2 — 4.2.0 pulls a second pdfkit (0.21) and every PDF fails
  with "Standard font Helvetica is not registered". Fonts need absolute URLs. `<Text render>` (page numbers) draws nothing.
- Two `nest start --watch` processes fight over `dist/` → "Cannot find module dist/main". Kill every Veriqa-BE node process before restarting.
- Anthropic TS SDK: pass only ONE of `apiKey` / `authToken` (both → TypeError at construction).

- drizzle-kit can’t map `bytea`; `db:pull` used to silently turn unknown types into `citext`. It now fails instead —
  use `text` (that’s why `0002a` exists).
- Postgres checks CHECK constraints on the would-be row of `INSERT … ON CONFLICT DO UPDATE` before detecting the
  conflict: a partial upsert can fail a CHECK that the update alone would pass (see `AiSettingsRepository.upsert`).
- pdf-parse (pdfjs) needs dynamic `import()`, which Jest only allows with `--experimental-vm-modules`.
- multer decodes upload file names as latin1 — convert to UTF-8 (`Buffer.from(name, 'latin1').toString('utf8')`).

- Drizzle drops the table name from `${table.col}` inside `sql\`\`` when the query has a single table, so a correlated
  subquery like `where j.tag_id = ${tags.id}` silently compares the wrong `id`. Write the outer ref as `"tags"."id"`.

- `npm run build` while `start:dev` is running deletes `dist/` under the watcher; for a second instance build to another
  dir: `npx tsc -p tsconfig.build.json --outDir dist-qa --incremental false` (delete it afterwards). `--incremental false`
  matters: the build cache lives in `dist/` (`tsBuildInfoFile`), a QA build must not overwrite the dev one.
- "Cannot find module dist/main" after `start:dev`: a stale incremental cache made tsc emit nothing. Fixed 2026-11-28 by
  `tsBuildInfoFile: ./dist/…` in `tsconfig.build.json` (deleting `dist/` now clears the cache too).
- Nest log lines contain ANSI colour codes — strip them before regex-parsing codes/tokens from logs.
- PowerShell 5 writes UTF-8 **with BOM** by default — write env/JSON files with Bash or `[IO.File]::WriteAllText` without BOM.
- Root-level folder deletes (e.g. `Remove-Item D:\<folder>`) are blocked by the tool sandbox; ask the user.
