# Veriqa BE — project memory

Durable context that is not obvious from the code. Newest first inside each section. Keep entries short;
put the date (YYYY-MM-DD) on decisions. Update this file when a decision is made or an open item closes.

## Current state (2026-12-14)

- **Google & Microsoft OAuth Sign-In done, 2026-12-14** (`SsoAuthService`, `FetchSsoClient`):
  - `GET /auth/providers`, `GET /auth/:provider/start`, `GET /auth/:provider/callback` (`google`, `microsoft`). Uses HMAC-signed state + `httpOnly` cookie nonce (`veriqa_sso_state`) for CSRF protection; auto-links existing accounts on verified provider email match (`emailVerified === true`); accepts `?invite=` on sign-up inside `UnitOfWork`. Tested in `test/sso.e2e-spec.ts` with fake `SsoClient`; live login awaits `GOOGLE_CLIENT_ID`/`SECRET` & `MICROSOFT_CLIENT_ID`/`SECRET` in `.env`.
- **Remaining features, enhancements & UI polish done, 2026-12-14** (`0013_project_hidden.sql` applied dev + test):
  - **Hide projects per member/viewer**: `project_members.hidden` (`role: 'none'` in `PUT /projects/:id/members/:userId`) hides the project from that member/viewer (404 on project routes, excluded from `projects.list`, `analytics/overview`, AI assistant context, and project notifications/sidebar badges). Workspace owners/admins keep full visibility.
  - **Real Project health stats**: `ProjectsRepository.view` computes `passRate`, `passTrend` (last 10 executed runs), and `lastRun`; `ProjectsView` renders real pass rates, sparklines, and last run status/time.
  - **Test case traceability & code links**: `TestCasesRepository.findDetail` returns `linkedRequirements` (from `requirement_test_cases` + `criterion_test_cases`) and `linkedScripts` (from `script_test_cases`); `CaseDrawer` Traceability tab and `SuitesWorkspace` Code tab render real links and syntax-highlighted script previews, with `?generateFor=<caseId>` deep-linking into Automation.
  - **Plan & Billing usage overview**: `GET /workspaces/:workspaceId/billing` (`BillingController`/`BillingService`) returns the 4-tier catalog from `BILLING.md` and live monthly usage (editors, viewers, projects, test cases, AI turns/budget, storage); `BillingPanel` renders live usage meters + monthly/annual plan comparison.
  - **UI/UX polish**: clickable `StatTile` links + i18n-wrapped Dashboard insights, custom project avatars on Dashboard, interactive Self-Healing filter cards, persistent sidebar collapse + skip-to-content link, and updated Vietnamese translations.
- **Items 1–6 done, 2026-12-14** (branch `feature/remaining`, both repos, not committed; 213 e2e). `0012`, `0012a`,
  `0012b` applied dev + test.
  - `TRUST_PROXY` (hops) makes rate limits see real client IPs; unset = X-Forwarded-For ignored.
  - **Per-project roles** (`project_members`): workspace owner/admin unchanged, member/viewer may differ per project.
    `ProjectAccessGuard` puts the **effective** role in `membership.role` (`workspaceRole` keeps the other); projects
    carry `myRole`; MCP write tools and background jobs (`effective-role.ts`) use it too. FE screens use
    `useProjectRole(projectId)`, never `workspace.role`, for project actions. No hiding of projects.
  - Admins see rated assistant answers (Settings → Workspace); AI failure in chat is now 502 `AI_FAILED`, not 500.
  - PR Impact: tests attach `veriqa-coverage.json` → `case_source_files` → matched as measured, not guessed.
    "Mark on GitHub" writes commit status `veriqa/impact` (pending while proposals undecided, never failure; check runs
    need a GitHub App). The webhook also writes it. Not tried on real GitHub.
  - Self-Healing: page snapshot with matching lines; verify on a chosen browser (workflow input `project`).
  - **MCP OAuth** (`src/modules/oauth/`): registration + PKCE + consent page `/oauth/authorize`; access token is an
    `api_tokens` row (1 h), refresh 30 days rotating; admins only. `API_URL` must be the public address. Not tried
    with a real MCP client.
  - `BILLING.md`: plan proposal, waiting for the user's decision; no billing code.
  - Contact/legal mailbox is the user's Gmail (their call).
- Do not run prettier on `src/**` as a whole: it rewrites the generated `src/db/*.ts` (re-run `db:pull`).

- **Deploy stack verified locally, 2026-12-13** (`docker compose -p veriqa-test`, `*.veriqa.localhost`): all images build,
  migrations apply, cookie sign-in works across app./api., Chromium check works, data survives restart. The API image
  now runs as `node` (it opens strangers' websites). Not tried: public domains/certificates, SMTP, R2, AI keys.
- **Small leftovers, 2026-12-13** (branch `feature/remaining`): invented landing metrics and testimonials removed;
  `lib/mock-data.ts`, brand-demo and mock visual page deleted; `/health` signs in to the mail server (cached 5 min,
  email `down` if it cannot); viewers can no longer chat with the assistant or rate answers (member+); remaining FE
  strings translated (`t()` now wraps templates as `t("{0} …", {0: …})` — never compare against a translated label
  without `t()`); `test/` is now tracked in git (the user asked, reversing the earlier "do not push").
- **Four pretend buttons made real, 2026-12-12** (`0011b`, dev + test; branch `feature/remaining`): assistant
  helpful/not helpful stored (`assistant_messages.feedback`, no screen reads it yet), failure-analysis "Yes" records the
  class as confirmed by a person, investigation ticks are saved (cleared on re-analyze), and Documentation has 6 real
  guides (`FE lib/docs/articles.ts`, EN+VI — update them when behaviour changes). The assistant context now has test-case counts per
  project. Landing page metrics and testimonials are still invented (user not asked to remove them yet).
- **"Everything left" pass, 2026-12-12** (branch `feature/remaining`, both repos; the explorer + bell + permissions are
  already in `main`). Migrations `0011` (healing `auto_scan`, `visual_schedules`) and `0011a` (`pr_webhooks`)
  applied dev + test. Added: real ⌘K runs/scripts and the RUN-xxxx mock deleted; notification preferences incl. email
  (`/workspaces/:id/inbox/preferences`, off by default); Billing panel says payment is not available; auto scan when a
  CI run fails (acts as whoever switched it on, while still admin) and the verify result on the heal event; scheduled
  visual checks (in-process, hourly/daily/weekly); GitHub webhook `POST /webhooks/github/:projectId` (HMAC, needs a
  public URL, never tried with real GitHub; needs `rawBody`); `GET /me/export`, `DELETE /me` (refused while owning a
  workspace with others) and project/workspace deletion now removes storage files; Vietnamese for the main screens
  (strings built from variables are partly still English); `Dockerfile` + `deploy/` + `DEPLOY.md` — **never built**
  (Docker was off).
  Still needs the user: billing (merchant account, prices), SSO/Google login (client ids), hosted runners and a real
  server, legal entity for Terms/Privacy, trying PR/Slack with real services, pushing `test/` (they chose earlier not to).
- **Bell + sidebar counts, and a permission pass, 2026-12-12** (same uncommitted branch as the explorer).
  `src/modules/notifications/` (global; table from 0005): `GET/POST /workspaces/:id/inbox[/read]` — unread, items, and
  `badges {runningRuns, newFailures}`. Sent on: failed run (manual/CI), tests/bug assigned, comment, bug resolved, AI
  generation/script/analysis ended, explorer ended, member joined, role changed. Titles are fixed English phrases
  (FE `t()`), `send()` never throws, only current members receive. FE: `lib/inbox.tsx` polls 30 s.
  Permissions: `test/permissions.e2e-spec.ts` walks every Swagger route (viewer → 403 on writes, outsider → 404);
  a new write route without `@RequireRole` fails it. Viewers may still chat with the AI assistant (spends budget).
  FE write controls are hidden for viewers. Not built: per-project roles; Settings → Notifications is still a mock.
- **Phase 10 (part) — AI Explorer, BE + FE done 2026-12-12** on branch `feature/phase-10-explorer` (both repos, not
  committed). `0010_explorer.sql` (renamed from `0010_explorer_billing`; billing needs a later file) applied dev + test.
  `src/modules/explorer/`, `/projects/:projectId/explorer`: an `ExplorerBrowser` port (Playwright adapter) + a loop —
  one AI call per screen (`explorer` job), ≤ 4 actions per call, step/time limits, stop button, 1 run per project and 2
  per server, in-process. Guardrails in code (`guardrails.ts`, `permitted()`): same origin only, blocked words EN/VI,
  unnamed controls never clicked, DELETE answered 403, confirm dialogs dismissed, popups not followed; the test
  password is never stored or sent to the AI. Findings (AI + measured by the browser) → bug in one click; walked flows →
  draft test case tagged `ai-explorer`. Real run with Gemini against a made-up shop found the planted bug. Free Gemini
  = 20 calls/day, one run uses ~5–15. Hosted runners, billing, SSO not built. Shared browser code now in
  `visual/browser.ts`. Lesson: inside `context.route` never let an error escape and never call `request.frame()`
  unguarded — a `target=_blank` navigation throws and takes the whole server down.
- **Phase 8 — Self-Healing locators, BE + FE done 2026-12-12** (`0008` + `0008a`, applied alone with `--only`; 0008a drops the
  circular FK `heal_events.chosen_candidate_id` because it made the generated Drizzle types `any`). `src/modules/healing/`,
  `/projects/:projectId/healing`: **Scan** reads the project's failed CI results (14 days) whose error names a missing locator
  (`locator.ts`, pure: `brokenLocator`, `failingLine`, `safeLocator`, `checkAgainst`, `swapLocator`), the AI
  (`locator_healing` job) gets the error, the lines around the failure (read from the connected repo) and the page snapshot
  Playwright attaches on failure (`error-context.md` — no reporter change needed, Playwright 1.51+). Candidates are cleaned: only
  single `getBy…/locator(…)` calls are kept (nothing else is ever written to a repo), checked against the snapshot (role/text
  missing → confidence ×0.4), capped at 0.7 without a snapshot. Approve = new branch + one-locator commit + PR
  (never merges), file path must match `SPEC_PATH`. Policy per project (`off|suggest|auto_apply`, min confidence, rerun,
  open PR); auto_apply only opens the PR (and dispatches the workflow for that file when `require_rerun`). `verify` dispatches the
  workflow with `spec` on the PR branch. Not built: scan on CI finish (manual "Scan CI failures" button), DOM snapshot box
  highlight, linking the verification run's result back to the event, other-browser reruns.

- **Phase 9 — Visual Regression, BE + FE done 2026-12-11** (built before 7 and 8 on the user's call; `0009` applied
  alone with the new `db:migrate -- --only 0009`, 0007/0008 still pending). `src/modules/visual/`: a CI attachment named
  `<name>.visual.png` is compared (pixelmatch, > 50 changed pixels) with the approved baseline per name + browser +
  width; review approve/reject, ignored areas, AI region classification on demand (`LlmRequest.images`, all three
  adapters; real Gemini run worked). Works with the published reporter via `testInfo.attach`. Verified 2026-12-11 with a real Playwright run (published reporter) from `veriqa-pw-demo/tests/visual.spec.ts`.

- **Phase 7 — PR Impact Analysis v1, BE + FE done 2026-12-12** (`0007`, `0007a`, applied alone with `--only`). No webhook
  (dev has no public URL): "Sync pull requests" lists open PRs through the project's GitHub CI connection, "Analyze" reads the
  changed files and matches them to test cases **by names** (area folder ↔ module/suite/tag, title words, scripts that
  changed) — `pr-impact/impact.ts`, pure and unit-tested; risk 0–100 with listed factors. Optional "Refine with AI" (drops
  name-only matches), "Run N tests" (workflow_dispatch with `spec` = escaped paths joined by `|`, PR branch), "Comment on
  PR" (one comment, edited on repeat, `@` neutralised). `GITHUB_API_URL` points the repo client elsewhere (Enterprise / a
  fake). **Analyze = the AI reads the diff** (`pr-change-analysis.service.ts`, user's call 2026-12-12: only what changed matters, and
  tests missing for it must be defined): it lists the behaviours the PR changes, the existing tests that really check each
  (`covered`) and **proposes new test cases** for what no test covers (`pr_proposed_tests`, `0007b`). "Add" creates a
  real **draft** test case tagged `new` + `pr-<n>`. Without AI (not set up / over budget / error) the rough word match
  (`impact.ts`: diff words ↔ test title only, never module/folder names) stays and the UI says so (`ai_status`). Verified with a fake GitHub and real AI. Not built: webhook, GitHub check run, coverage-based mapping (bản 2).
- **Visual site checks, BE + FE done 2026-12-12** (`0009a`): Veriqa opens the customer's website itself — pages to watch
  (`visual_targets`), a test-account login (password encrypted, admin only), "Check now" → capture → compare → review in
  the same screen (tab "Monitored website"). `PageCapturer` port; the adapter uses `playwright-core` 1.65.2 (Chromium must
  be installed on the server: `npx playwright-core install chromium`, or `VISUAL_BROWSER_CHANNEL`). SSRF guard
  (`url-guard.ts`, checks every request incl. redirects; DNS rebinding not handled): private addresses refused in
  production, allowed in dev (`VISUAL_ALLOW_PRIVATE_HOSTS`). Verified with a real browser against a made-up login site
  and through the UI. A page can be captured signed out (`0009b`, e.g. the login page itself). Lesson: fill login forms only after the
  page settled and re-read the value — a field filled before hydration is wiped (looked like a wrong password). Not built:
  scheduled checks, several browsers.
- **Phase 6 slice 1 — Automation Scripts, BE + FE done 2026-12-11.** `0006_automation.sql` rewritten before it was
  applied (no `repositories` table: repo + token come from the project's GitHub CI connection), applied dev + test.
  `src/modules/automation/`: `/projects/:projectId/scripts` — AI generates one spec from ≤ 10 cases (titles tagged
  `@KEY-N`, "check this" notes), edit → approve → open/update a GitHub pull request (`GithubRepoClient` port). Paths are
  limited to `*.spec|test.ts|js` outside dot folders so a PR can't touch workflows or source. FE `/automation` on the
  real API. Real Gemini generation worked 2026-12-11; **no real PR opened yet**. Repo-aware
  (`0006a`, `repo-context.ts`): when connected it reads config, example specs, what they import (page objects,
  fixtures; ≤ 24 files / 90k chars, secrets masked, no .env/.auth/app source), follows that structure, and may add or
  extend page objects/fixtures in the same PR. A PR never overwrites a file changed since generation
  (`SCRIPT_REPO_CHANGED`). Free-tier Gemini may train on sent code — warn before real use. Monaco editor (self-hosted in FE `public/monaco`, copied by `postinstall`). "Run" (`0006b`) dispatches the
  project's GitHub workflow with input `spec` (PR branch while open, else main) — Veriqa never executes code itself;
  the workflow needs that input, and `VERIQA_API_URL` must be public or results never arrive. Merge is detected via
  `/sync` and marks linked cases `automated`. Not built: ⌘K Scripts group and test-case Code tab (still mock).
- **Bug reports made Jira-like, BE + FE done 2026-12-11** (`0005b_bug_details.sql`, applied dev + test). New fields:
  steps to reproduce, expected / actual result, priority (besides severity), QA assignee (verifies; `assignee_id` = the
  developer who fixes; defaults to the reporter), found / fixed in version, resolution (only on resolved/closed/rejected,
  cleared on reopen). Evidence = `bug_attachments`, the bug keeps **its own copies** of the failed test's files (a
  deleted run must not take them). `GET /projects/:id/bugs/draft?resultId|clusterId|testCaseId` pre-fills the form
  (steps stop at the failed step). `?assignee=me` now matches developer **or** QA. File rules shared in `storage/file-types.ts`.
- **Phase 5 slice 2 — built-in bug tracking + Slack alerts, BE + FE done 2026-12-11.** **User's call: no Jira**;
  bugs live in Veriqa. `0005a_bugs.sql` (applied dev + test): `bugs` (BUG-n per project), `bug_comments`.
  `src/modules/bugs/`: `/projects/:projectId/bugs` CRUD + comments; create from `resultId`/`clusterId` fills title and
  description. `src/modules/integrations/`: `/workspaces/:id/slack` (webhook encrypted in `integrations`, only
  hooks.slack.com accepted); a failed run (manual complete or CI finish) posts a message, errors never fail the run.
  FE: `/bugs` page, "Report bug" on failed tests (manual + CI) and failure clusters, Slack card in Settings; Jira
  entries removed. Not tried against a real Slack workspace yet.
- **Phase 5 slice 1 — Veriqa MCP Server, BE + FE done 2026-12-11** (not clicked through in a browser yet).
  `src/modules/mcp/`: `POST /mcp` (official `@modelcontextprotocol/sdk`, stateless Streamable HTTP, JSON), 8 tools,
  `GET/PATCH /workspaces/:id/mcp` + `/activity`; API-token scopes `mcp:read|run|write`; calls logged in `audit_log`.
  Off until an admin enables it. Effective permission = min(workspace setting, token scope, token creator's current
  role). (Tool names below are pre-2026-12-20; see Decisions.) `analyze_failure` only calls the AI (spends budget) with run permission. OAuth for MCP clients not built
  (API key header only). FE: Settings → MCP Server on the real API.
  `0005_integrations.sql` applied to dev + test (`credentials_encrypted` changed bytea → text before apply).
  Phase 5 is complete (Testomat import dropped, Notion import done).
- **Phase 4 (AI failure analysis, flaky detection & quarantine, AI assistant ⌘J) BE + FE done 2026-12-11.**
  - Migration `0004_failure_analysis.sql` applied (added `assignee_id` on `failure_clusters` before apply); `0005`–`0010` pending.
  - BE `src/modules/failure-analysis/`: `FailureClusteringService` (normalized error + top-stack-frame SHA-256 fingerprint), `FailureAnalysisService` (`POST /projects/:projectId/runs/:runId/analyze-failures`, `POST .../failures/:clusterId/analyze`, `GET/PATCH .../failures`), `FlakyService` (`POST .../flaky-tests/recompute`, `GET .../flaky-tests`, `POST .../test-cases/:caseId/quarantine`), and `AssistantService` (`GET /workspaces/:workspaceId/assistant/conversations`, `POST .../chat` using live workspace context).
  - FE (`D:\Veriqa-FE`): `lib/api/failure-analysis.api.ts`, `components/failure-analysis/failure-analysis-view.tsx` (Failure Clusters + Flaky & Quarantine tabs), `components/layout/ai-assistant.tsx` (⌘J wired to real workspace chat), and "Analyze failures" button on `automated-run-detail.tsx`.
- **Notion doc import & sync (`0003d_notion_import.sql`) BE + FE done 2026-12-11.**
  - `src/config/notion.config.ts`, `src/modules/requirements/notion-client.ts` (`NotionClient` port + `FetchNotionClient`), `repositories/workspace-notion.repository.ts`, `services/notion-connection.service.ts`, `controllers/notion-connection.controller.ts`: workspace-level Notion connection (Internal Integration Token or OAuth when `NOTION_CLIENT_ID`/`NOTION_CLIENT_SECRET` set), search shared pages, Markdown block extraction & preview, `POST /projects/:projectId/requirements/import-notion`, and `POST /projects/:projectId/requirements/:requirementId/sync-notion`.
  - FE (`D:\Veriqa-FE`): `lib/api/requirements.api.ts` (`notionApi` + `importNotion`/`syncNotion`), `components/requirements/notion-import-dialog.tsx`, `requirements-view.tsx` (enabled Import from Notion + Sync Notion button), and `settings-view.tsx` (Notion integration card).
- **Phase 3b (Playwright CI ingest, API tokens, GitHub CI trigger, analytics) BE + FE done 2026-12-10.**
  - `src/modules/api-tokens/`: workspace/project API tokens (`GET/POST/DELETE /workspaces/:workspaceId/api-tokens`, paginated, `vq_live_...` HMAC-hashed via `TokenService`, `ApiTokenGuard` + `@RequireScope`).
  - `src/modules/executions/controllers/ingest.controller.ts` & `services/ingest.service.ts`: CI endpoints (`POST /ingest/projects/:projectId/runs`, `POST .../results` with `@KEY-N` case linking, `last_result` sync, and `result_steps` persistence, `POST .../attachments` to R2/local, `PATCH .../finish`).
  - `src/modules/executions/controllers/ci-connections.controller.ts` (`0003b_github_ci.sql` → `project_ci_connections`) & `controllers/github-connection.controller.ts` (`0003c_workspace_github.sql` → `workspace_github_connections`): workspace-level direct GitHub connect (OAuth `/workspaces/:workspaceId/github/oauth/start` + `@Public() /github/oauth/callback` when `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET` set, or verified PAT `POST .../token`), auto-discovery (`repos`, `workflows`, `branches`), and project CI token inheritance (nullable `project_ci_connections.token_encrypted`), recent runs status, and `POST .../trigger` (`workflow_dispatch`).
  - `src/modules/analytics/`: `GET /workspaces/:workspaceId/analytics/overview` (real summary, distribution, liveRuns, recentRuns, daily trends, per-project breakdown).
  - `@veriqa-digiex/playwright-reporter`: moved to standalone `D:\veriqa-playwright-reporter` (`0.1.1` published on npm with `result.steps`, ANSI strip, and image attachment fix; `0.1.2`-ready run title update).
  - FE (`D:\Veriqa-FE`): added `lib/api/api-tokens.api.ts`, `lib/api/analytics.api.ts`, `ciConnectionApi`, and reusable `components/shared/pagination.tsx`; wired Settings → API keys, Dashboard, Reports & Analytics, Executions (`All / Manual / CI` switcher + `Connect CI` + `Run on GitHub CI` trigger), and Automated Execution Detail (server-side pagination, steps, clean ANSI logs, inline screenshots + lightbox).
- **Phase 3a (manual test runs) BE + FE done 2026-11-28.** BE: `src/modules/executions/` (runs, results,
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
- DB: local Postgres, dev DB `veriqa`, test DB `veriqa_test`. Applied: `0000`–`0002e`, `0003`, `0003a`, `0003b`, `0003c`, `0003d`–`0003g`, `0004`, `0004a`, `0005`, `0005a`, `0005b`, `0006`, `0006a`, `0006b`, `0007`, `0007a`, `0007b`, `0008`, `0008a`, `0009`, `0009a`, `0009b`, `0010`
  `0012`–`0012b` too (2026-12-14). Nothing pending. `test/` is tracked since 2026-12-13.
- e2e: 170 tests across 28 suites (account added) (bugs-slack, mcp, failure-analysis, auth, profile, workspaces/members/invitations incl. invited sign-up, projects, test management,
  requirements/AI with the `ScriptedLlm` fake, notion-import with `FakeNotionClient`, executions, api-tokens, ingest, analytics, ci-connection + workspace github). `npm run test:e2e` runs Jest with `--experimental-vm-modules` (pdfjs).
- FE (`D:\Veriqa-FE`) phase-0 screens call this API through `lib/api/client.ts` + one `lib/api/<module>.api.ts` per BE module;
  other screens still use `lib/mock-data.ts` by design.

## Decisions

- 2026-12-31 — **Run groups after the test suites** (user's call; `0055`, dev + test: `run_groups.suite_id`). `POST …/run-groups/from-suites {kind, suiteIds, sortRuns}` makes a group for exactly the given suites/folders; one left out is skipped and what is in it moves up.
  Repeatable; a group made by hand with that name in that place is taken over. A CI run goes to the group nearest above all its tests (`executions/run-grouping.ts`, pure), none → Ungrouped; a run a person placed is never moved. A run cannot go into a group of the other kind (400 `RUN_GROUP_KIND`).
  FE "…" → Create groups from test suites (`executions/groups-from-suites-dialog.tsx`). Known: a group's numbers count the runs of the shown page only. Deploy BE before or with FE.
- 2026-12-31 — **MCP does what the screens do** (user's call: "every feature on the UI must be in the MCP"). 24 tools besides `help`, 198 commands; new: `run_groups`, `test_plans`, `shared_steps`, `environments`, `schedules`, `test_report`, `analytics`, `notifications`, `visual_site`, `repositories`, and the missing commands of the old ones.
  **A new screen feature gets its MCP command too**: `mcp.catalog.ts` (a missing handler is a type error), a line in `mcp.help.ts`, arguments in `test/mcp-parity.e2e-spec.ts` (it walks every command as viewer, as a token of another project, and with ids that do not exist), and the Vietnamese text of its description in FE `vi.ts`.
  Left out on purpose: connecting GitHub/Slack/Notion/Jira/Testomat.io and any secret, website and explorer sign-in, members and roles, billing, account, MCP settings, permanent deletion, the AI assistant chat. MCP answers use ISO times now, as the API does. Suites and groups may be named by path ("client/auth").
- 2026-12-31 — **The Slack bot reads pictures and numbers steps on them** (user's call; `veriqa-slack-bot/src/pictures.ts`, no new Slack scope). Newest 3 pictures of a thread, also one sent without words; the marked copy is drawn with Chromium.
  Where elements are and small details are asked apart from the talk (inside the answer the model was off by a third of the screen). `qwen3.8-flash` sees pictures, `qwen4-max` does not. Figures from long tables can be a row off. Pictures go to vcodex unmasked.
- 2026-12-30 — **MCP `results attachments_upload`: evidence on a manual run** (user's call; no migration). A file does not fit in a tool call (JSON ≤ 2 MB), so it returns one link per file, `POST /uploads/evidence/:token` (multipart `file`, public: the link is the credential).
  Once, 10 minutes, kept in memory as hashes (a restart ends them; the API must stay one process), given back when the upload fails; role read again at upload. Turning MCP off or revoking the token does not end links already made. Needs a client that can run curl. The upload with a plain API token (`/ingest`) stays CI only.
- 2026-12-30 — **A run lists its tests as they were written** (suite, then creation time). It was by case number, which is random since `0020`. The MCP text of `suites delete` said the cases are kept; they go to the bin.
- 2026-12-30 — **The Slack bot answers when it is mentioned (@)**; in a thread where it has answered, questions go on without the mention, in doubt it answers only somebody who talks with it alone (user's call: answering every message was spam). Thanks get a heart, "ok" a +1
  (no +1 while a run waits for its Yes). **Keys, passwords, test accounts: never answered, whoever asks**, it says to contact the QA team (user's call; an approval by the owner was dropped the same day). `veriqa-slack-bot/src/sensitive.ts`. It calls itself the own AI assistant of Tuong QA.
- 2026-12-29 — **Slack hears when a schedule starts its tests, or cannot** (user approved both texts; no migration: `integrations.config.notifyStarted`, **on** by default). `PATCH /workspaces/:id/slack` takes `notifyAll` and/or `notifyStarted`. Only at the scheduled time,
  never for "Run now"; "could not start" is always posted. Texts in `test-schedules/schedule-text.ts`; the number of tests is shown for suites only (not known otherwise). A cancelled run still gets no second message.
- 2026-12-29 — **The Slack bot names "QA Team Savoy Automation" as its source** instead of files (user's call; `veriqa-slack-bot/src/sources.ts`). The AI still lists the files, they are checked and go to the log only; web links stay.
- 2026-12-29 — **Deploys wait for each other and build aside** (user's call): two pushes two minutes apart had the VPS build over a starting API (`Cannot find module`, 502s for minutes). `deploy.yml` has a concurrency group, builds into
  `.dist-next` and swaps it for `dist` before `pm2 restart`. The Slack bot runs on the same VPS since that day (pm2 `veriqa-slack-bot`, `/var/www/veriqa-slack-bot`, no database).
- 2026-12-29 — **Run on GitHub CI: single tests can be ticked** (user's call; Schedules keep suites, folders and tags, so that new tests join the nightly run). Uses `testCaseIds` (≤ 200; above that the dialog says to tick suites). FE `shared/suite-checklist.tsx` with a `projectId`;
  taking a test out of a ticked folder chooses the rest piece by piece (`takeOut` in `suite-tree.ts`). Also in the "…" menu of an automated test. `suites[].automatedCount` leaves out deprecated cases now. The CI client ignores `GITHUB_API_URL` (always api.github.com).
- 2026-12-29 — **Setup steps of CI are not tests** (user's call; `0054` = one index, dev + test). A result without a test case whose file is `*.setup.ts` / `*.teardown.ts` is left out of every pass rate, chart, suite and ranking
  (`common/setup-results.ts`; analytics + Projects card). The run keeps it and still fails by it, so the counters in `test_runs` include it: use `testsOnly()` when summing them. `GET …/quality` returns `setup`; `GET …/quality/loose-tests?kind=setup|no_test_case` lists the tests.
- 2026-12-29 — **Earlier CI results are linked when their test case comes later** (user's call). `ResultLinkingService` runs after a Testomat import and at the end of every CI run: 90 days back, same rules as a new result (code, `@T` tag, imported title).
- 2026-12-29 — **Visual Regression: search and filters** (user's call; no migration). `GET …/visual` takes `q` (name, test title, `#run`), `source` ci|website, `runId`, `browser`, `viewport`, `sort` newest|name|difference; `meta.counts` = matches per status,
  `meta.pending` stays the whole project. `GET …/visual/filters` = runs (latest 50), browsers, widths. FE `visual-regression/snapshot-filters.tsx`; the list is grouped by run only when sorted by newest.
- 2026-12-29 — **Run on GitHub CI: "By tag"**, picked from a list, also in Schedules (user's call; no migration). `codeTag` on `POST …/ci-connection/trigger` = tests with the tag in the code **or** on their test case (Savoy: `automated` exists only
  in Veriqa, `@visual` only in the code). Whole tag, never a title (a title filter once ran real e2e tests on Savoy staging); with suites or `tags` → 400 `CI_SELECTION_MIXED`. A schedule whose `grep` is one `@tag` goes the same way, any other text stays a pattern.
  `GET …/ci-connection/tags` = tags of automated cases + tags runs were started for in 90 days (read from the run description, `TAG_NOTE`). FE `shared/tag-picker.tsx`. Not in the MCP tool.
- 2026-12-29 — **Slack bot that answers and runs tests: a service of its own** (user's plan). Built 2026-12-29 in `D:\Veriqa\veriqa-slack-bot` (Node 24, no build step, own README; live in the user's Slack since the same day, on the VPS). It starts nothing the deployed `trigger_ci` does not know. Rules: it answers in the channel that gets the pass/fail messages; runs go through
  the Veriqa MCP only; the user confirms with yes/no, anyone else's run waits for the user's approval; AI = vcodex with a key other than the BE's; first on the user's machine, later on the VPS. It reads a clean clone of the tests repository.
- 2026-12-29 — **Single test cases in CI** (user's call; no migration): `testCaseIds` (≤ 200) on `POST …/ci-connection/trigger`, `tests` (codes) on MCP `runs trigger_ci`. One that is deleted, deprecated or of another project → `TEST_CASE_NOT_FOUND`,
  nothing starts. Used by the Slack bot ("chạy 1 case") and, since the same day, the Run on GitHub CI dialog. The workflow's sign-in setup tests still run before the one test.
- 2026-12-29 — **MCP `runs trigger_ci` takes `suites` and `tags`** (names or ids; no migration) and returns the run number. It goes through `CiSelectionService` like Run on GitHub CI. Anything it cannot use (unknown or ambiguous
  suite, empty list, `all`) is an error, never the workflow's default tests. Clients must reconnect to see the new arguments. Not tried against real GitHub.
- 2026-12-29 — **CI attachments without a file extension are accepted** (`testInfo.attach('Failure Screenshot', {body})` got 400): `nameWithExtension` (`storage/file-types.ts`) tells the type from the first bytes and adds the extension;
  text goes by the claimed type and is served as text. HTML, SVG and unknown content are still refused. CI uploads only.
- 2026-12-29 — **Slack run message names every kind of result** (user's call): failed, blocked, passed, flaky, skipped, retest, quarantined, untested; zeros are left out and the rest adds up to the total.
- 2026-12-29 — **One title for every CI run: `Admin login #86 - 2026-12-29, 10:08`** (user's call; #86 = the CI's run number). Only shown that way (FE `formatRunTitle`, viewer's time zone); the stored name stays bare, so emails and Slack do not have it.
- 2026-12-29 — **Schedules run suites and folders** (user's call; `0052`, dev + test: `test_schedules.suite_ids`). One choice per schedule: workflow default, suites (sub-suites included) or `grep`; both → 400 `TEST_SCHEDULE_ONE_SELECTION`.
  Tests are picked when the run starts (`CiSelectionService.trigger`, as Run on GitHub CI). No foreign key on purpose: suites deleted since → `CI_SELECTION_EMPTY` on the schedule, never "run everything". Not tried against real GitHub.
- 2026-12-29 — **Test report: "Send it" = passed or failed | only when something fails** (user's call; `0053`, dev + test: `test_reports.only_failures`, off by default, as it always was). A report left out sets `skipped_at`, where the next one starts.
  A scheduled run that did not work counts as a failure. Deploy BE (with both migrations) before FE. FE choice buttons: `shared/choice-pills.tsx`.
- 2026-12-29 — **Slack: "Also send passed runs"** (user's call; no migration, kept in `integrations.config.notifyAll`, off by default = failed runs only). `PATCH /workspaces/:id/slack {notifyAll}` (admin, Team), per workspace.
  Cancelled runs and JUnit files uploaded by hand are never posted. Disconnecting forgets the choice. Deploy BE before FE.
- 2026-12-28 — **Allure report as a link on the run** (user's call; `0051`, dev + test: `test_runs.report_url`). `PUT /ingest/projects/:id/runs/report {ciUrl, reportUrl}` (API token): a workflow step sends it after the
  tests, runs are found by `ciUrl`. Only the address is kept, and it is not on the public share page. Savoy's workflow no longer posts to Slack: Veriqa does (failed runs, scheduled report).
- 2026-12-28 — **A run started from Veriqa has the same name on GitHub** (user's call): `CiConnectionsService.trigger` sends the input `run_name` for chosen suites, tags and schedules; a workflow without it
  refuses (422) and is started again without the name. Savoy: Playwright 1.59 needs Ubuntu 24.04 and Node ≤ 24.15 (its browser install hangs on Node 24.16+ and 26). Savoy's own E2E dashboard was removed the same day (code, Vercel project, token, OAuth App): Veriqa is the only place that starts and shows its CI runs.
- 2026-12-28 — **Run on GitHub CI: the branch is picked from a list** (user's call). `GET /projects/:id/ci-connection/branches` (any member, default first, ≤ 500) reads with the project's own token,
  which the workspace route `…/github/repos/:owner/:repo/branches` cannot. FE `shared/branch-picker.tsx`, also in Schedules & report; when GitHub does not answer the name is typed.
- 2026-12-28 — **Test Cases = one tree** (user's call, after Testomat.io; replaces "opens the first test by itself"). Folders and suites open on click, a test opens beside the tree. Search and tag filter work on the
  whole project: `GET …/test-cases/per-suite` (counts per suite, same filters as the list), `direct=true` = only the suite itself. FE `test-cases/test-tree.tsx`, `suites-workspace.tsx`, `tags-panel.tsx` (replaced the
  Manage tags dialog). A menu item that opens an inline form needs `onCloseAutoFocus`, or the menu takes the focus back.
- 2026-12-28 — **Run by tag** (user's call; Testomat's "Launch"): `tags` on `POST …/runs` and `POST …/ci-connection/trigger` (automated cases only, same `grep` input). Never tried against real GitHub.
- 2026-12-28 — **The chat has two sides: Ask AI | Veriqa experts** (user's call; `0050`, dev + test). `assistant_conversations.channel` ai|expert. The AI never answers on the experts' side and it costs no AI turns; a conversation
  moves from AI to experts and never back (this replaces "handed back" of 2026-12-23); writing in a closed one makes it wait again and emails the admins. FE `layout/expert-chat.tsx`. Deploy BE before FE.
- 2026-12-28 — **One size on every screen** (user's call; the 110 % for windows from 1680 px was tried the same day and dropped). FE sizes stay in rem, also in brackets (`text-[0.8125rem]`, not `text-[13px]`);
  inline sizes use `rem()` / `rootScale()` of `lib/root-scale.ts`. Automated ↔ Manual is changed from the label in the test's header, or in bulk in Table ("Automation").
- 2026-12-28 — **Run on GitHub CI for chosen suites** (user's call; no migration). `POST …/ci-connection/trigger` takes `suiteIds` (sub-suites included, automated cases only) and sends one `grep` input;
  without suites nothing is sent, so the workflow runs its default (Savoy: smoke). `executions/ci-selection.ts` (pure): a test is found by `@CODE`, by its Testomat.io tag `@T<id>`, or by its whole imported title
  (Savoy: 838 tests have the tag, 228 only the title; titles in Testomat.io differ from the code, so a title alone is not enough). Above 60,000 characters titles keep both ends (80–30 characters) and their length (GitHub takes 65,535).
  Cases imported before 0049 learn their test id at the first run of their suite (`TestomatImportService.identifyTests`). CI results are linked to cases by the same tag or title. A workflow without the input → 409
  `WORKFLOW_INPUT_MISSING`. FE `executions/ci-run-dialog.tsx`, also in the "…" menu of a suite. Both offer only suites with automated cases (`suites[].automatedCount`). Not tried against real GitHub or Testomat.io. No automatic sync from Testomat.io.
- 2026-12-28 — **Testomat import knows what is already here** (`0049`, dev + test). `suites.testomat_id`, `test_cases.testomat_suite_id` + `external_source/key` (`testomatio` + test id).
  `POST …/testomat/suites` returns `importedCount` per suite; an import skips known tests (`casesSkipped`) and reuses their suites. Imports made before are recognised when the suites are
  listed: suite by place/name/file, cases by the creation time they share with it, the test by title at the next import. Not recognised: old imports without folder hierarchy.
  A suite counts as imported by number, so a test swapped for another in Testomat shows only when its parent is imported. App pages are up to 2080 px wide (was 1680).
- 2026-12-28 — **"Setup workflow PR" never changes an existing workflow** (it replaced a customer's 600-line file). The file is there → 409 `WORKFLOW_EXISTS` with
  `details.missing` = the lines to add by hand (`executions/workflow-setup.ts` reads the YAML as text); FE `workflow-lines-dialog.tsx` shows them. Executions has a Cancelled filter.
- 2026-12-28 — **CI runs that GitHub ended without the reporter are closed** (cancelled in the queue or midway, broken install). `CiRunSyncService` runs inside
  `GET …/ci-connection/runs`, which the Executions page asks every 5 s while a run is open; nothing happens while nobody looks (queued ones still end after 3 h).
  GitHub does not say which run a dispatch started: a queued run is paired by branch and time (`ci-run-match.ts`), a running one by `ciUrl`. Green without any result = cancelled.
- 2026-12-26 — **UI redesigned** (user's brief: enterprise look like Linear/Vercel/GitHub; FE only, no API change). Inter, white page, neutral sidebar, one blue, no purple or gradients;
  rules in FE `CLAUDE.md`. Settings = one page per section in the same frame (`settings/sections.ts`). Project pages in a workspace without a project show `NoProject` (Executions and the
  AI Test Generator used to load for ever). Locked features show a lock in the sidebar, the plan on their page. The admin site only took over the colours. `public/docs/*.jpg` still show the old look.
- 2026-12-26 — **Sign-in panel = a bright 3D stage** (user: three dark versions — app picture, wall of squares, neon lights — were ugly; also "add every tool Veriqa works with"). `auth/tool-stage.tsx` (React) +
  `tool-stage-gl.ts` (three.js, 147 KB gzipped, loaded only on computers): the Veriqa mark, 19 tools around it (name on hover, drag to turn), their results flying in. Reduced motion, no graphics
  card and browsers driven by a test (`navigator.webdriver`) get `public/auth/stage-{light,dark}.webp` — take new pictures when the scene changes. Real logos (CC0) are in
  `shared/brand-logos.ts`, shown through `BRANDS` (landing, Settings, sign-in). A new integration goes into both `brand-marks.tsx` and the lists in `tool-stage-gl.ts`.
- 2026-12-26 — **Test plans**: the status badge is a menu; completing a plan that is not Go asks first (`test-plans/plan-status.tsx`).
- 2026-12-26 — **Retries of one CI test count once**: when several attempts of a test come in one upload, `IngestService` keeps the last attempt (failed then passed = flaky, first error kept). Runs stored before keep their old numbers.
- 2026-12-25 — **Emails redesigned** (user's call: the test report looked bad). `mail/mail-layout.ts` holds the parts (layout, verdict, bar, numbers, rows, facts, quote, code); `mail-templates.ts`
  only puts them together. The logo travels inside the email as a CID PNG (`mail-logo.ts`): veriqa.xyz is behind Cloudflare and mail programs do not show SVG. The raw link is only in reset and
  invitation. Report: path from the repository on, one run number (Veriqa's), no colour codes, the first line of an error + Expected/Received. Tests read codes and links from the plain text.
- 2026-12-25 — **UI pass over every client page** (user's call, free hand; FE only). Shared pieces to reuse: `executions/run-summary` (RunHeader, RunSummary: also the public
  `/share/run/<token>` page, now `shared-run-report.tsx`), `shared/brand-marks` (logos of GitHub, Slack, …), `landing/product-window` (the product drawn in code: landing hero and the
  sign-in panel). Sidebar: project switcher on top, no user block (account menu in the top bar), starts as an icon rail below 1280 px. PageHeader: text left, buttons right, below when
  they do not fit. Settings: sections grouped by account / workspace / project. Public pages: no eyebrow pills, gradients or glow. Connections are one list, not cards side by side.
  "Acceptance criteria" is "tiêu chí nghiệm thu" everywhere. `public/docs/*.jpg` still show the old look (run `scripts/docs-screenshots.mjs` again).
- 2026-12-25 — **JUnit XML import** (user's call; every plan). `executions/junit.ts` (pure, streaming `saxes`) reads what Mocha/Cypress, Jest, pytest, Surefire, Playwright, PHPUnit,
  googletest and node write; `POST /ingest/projects/:id/junit` (API token, `results:write`) and `POST /projects/:id/runs/import-junit` (member; quiet: no Slack, no notification).
  ≤ 20 MB, 300 files, 5,000 tests; every file is read before anything is saved. One upload = one finished run; retries are not merged by title. FE `import-results-dialog.tsx`,
  commands per tool and CI in `lib/executions/junit-snippets.ts` (values go through env + `--form-string`: a branch name must not run as a command or read a file).
- 2026-12-25 — **Scheduled runs + test report** (user's call; Team, feature `integrations`; `0048`, dev + test). `src/modules/test-schedules/`: a timer in the process (30 s) starts the
  project's GitHub workflow at local times (`when.ts`, DST-safe; `grep` is sent only when set) and sends the report. Due rows are claimed with `for update skip locked` and moved on in the
  same transaction. Later than 2 h (runs) / 12 h (report) = skipped. Queued CI runs nobody answered in 3 h → `cancelled`. Report = everything since the last one (≤ 7 days), a test counts by its
  newest result; new = did not fail the last time before the period (14 days back); nothing ran and nothing went wrong → no message. Texts EN/VI in `report-text.ts`.
- 2026-12-25 — **Self-Healing: one suggestion per broken test** (it made one per failed result, so retries, browsers and two weeks of old runs filled the queue).
  Key = file + suite + title + broken locator. A scan reads the newest result per test, browser and branch (`failingTests`), leaves out tests that passed since on their
  or the default branch and tests whose file is no longer on the default branch (GitHub down = kept), and first deletes pending suggestions that are repeated or
  outdated (`removed` in the answer). Rejected stays rejected for 14 days and until the test has passed; approved until it has passed, or its PR was closed unmerged.
  Suggestions left without AI by the 5-per-scan limit are explained by the next scans. One scan at a time per project, in memory. The list shows and sorts by
  `failedAt` (when the test failed), not by when the suggestion was made. Known: a green CI run does not clean the list, only a scan does.
- 2026-12-25 — **Self-Healing works with real CI results** (it never did: the reporter sends `/home/runner/work/<repo>/<repo>/…`, which `SPEC_PATH` refused without a
  word). `healing/locator.ts`: `repoPath` cuts the checkout folder of GitHub's machines (laptop paths are still skipped); "element(s) not found" and a whole-test timeout
  (locator read from the failed step) count as a broken locator, "locator resolved to" (found, but disabled or covered) no longer does; `swapLocator` finds the locator
  with any quotes/spacing and keeps the file's quotes. Not supported: locators in page objects (only the spec file is edited → `HEAL_LOCATOR_NOT_IN_FILE`).
  FE `self-healing/healing-policy.tsx`: the policy is three visible choices with one line of explanation. Demo: `veriqa-ci-demo/tests/e2e/auth/show-password.spec.ts`.
- 2026-12-25 — **AI Explorer with Qwen (vcodex)**: it sometimes answers with the next action alone (`{"type":"click",…}`), and the same prompt gets the same answer.
  `explorer-agent.ts` wraps such a reply, drops items that do not fit, and asks again (3 times at most) with a note about the shape. After an action the explorer
  waits for the calls that action started (≤ 5 s): it used to see "Signing in…", press again and report a hanging button. `aria-hidden` controls are not reported
  as unnamed. Cloudflare Turnstile on Veriqa's own forgot-password form did not load in the explorer's browser and is reported as a finding (likely the bot check).
- 2026-12-25 — **AI Explorer is shown live** (user's call, instead of a spinner). `GET …/explorer/:id/live?after=<seq>` waits ≤ 10 s for something newer: JPEG frame
  (base64), address, what the AI does, where it presses (`explorer/live-screens.ts`, newest picture only, in memory). Frames come from the CDP screencast
  (`ExplorerPage.cast`), ≤ 4–5 a second and only while someone watches; the sign-in is never shown; 409 `EXPLORER_NOT_RUNNING` = it ended. FE
  `components/ai-explorer/live-screen.tsx`. `MAX_BROWSERS` (`visual/browser.ts`) now limits the explorer too: 1 on a server under 3 GB.
- 2026-12-25 — **Production had no Chromium**: the VPS (2 GB RAM) runs the API with pm2, not Docker, and the deploy only did `npm ci`. `deploy.yml` now runs
  `scripts/check-browser.mjs` after the restart and installs the headless shell + system libraries when it fails (warnings only). Under 3 GB RAM one browser
  captures at a time, else two.
- 2026-12-25 — **Full page = everything on one sheet** (user's call). `visual/whole-page.ts` gives tall scrolling panels (≥ 40 % of the screen; not dialogs, small
  boxes, textareas) the height of their content before the screenshot; panels out of the flow get a taller window, undone when it does not help. Images are cut at
  16,000 px (Chromium fails above 16,384). Pages of this kind approved before show as changed once. Real-browser test: `test/page-capturer.e2e-spec.ts`.
- 2026-12-25 — **Monitored website: up to 200 pages, captured 20 at a time** (user's call; was 20 pages in one 5-minute job; no migration). `visual-check.service.ts`: each
  batch has its own browser and sign-in; `Places` hands out 2 browsers for the whole server, first come first served, so projects take turns and a check waits
  instead of 429 (`VISUAL_BUSY` is only for two sign-in tests at once). Time per batch = 2 min + 20 s a page + its extra wait. A batch that times out or
  crashes loses only its pages; a refused sign-in is tried once, two batches in a row without a screenshot end the check. Hourly schedule ≤ 50 pages (409
  `VISUAL_HOURLY_TOO_MANY_PAGES`). `GET …/visual/site` returns `limits` and the FE needs it: deploy BE before FE. The Add page dialog has Full page / Screen only under Screen width.
- 2026-12-25 — **Quarantine and flaky tests are real** (user's call; `0047`, dev + test). A CI result remembers `quarantined`; such results are in none of
  passed/failed/flaky/blocked (runs have their own `quarantined` counter), never fail the run, make no failure group, no alert. The GitHub job still
  turns red: Playwright decides that on the CI machine (docs show a `@quarantine` step with `continue-on-error`; the reporter was not changed).
  Score = last 20 runs, one outcome per run (`failure-analysis/flaky.ts`); 10 clean passes in a row → 0 and off the list, or "Ready to release" when
  quarantined. `POST …/flaky-tests/:caseId/analyze` (1 AI turn) names one cause of a fixed list + fixes; `PATCH` sets the owner; `QuarantineRemindersService`
  tells the owner (else who quarantined it, else owners/admins) when it is stable again or out for 14 days, once each. Real AI tried, 8 s.
- 2026-12-25 — **Lists of the four AI agents show 10 per page** (user's call): `compact` PaginationBar in `MasterList`'s footer. `/explorer` is an array + meta,
  `/healing` `{items, counts}`. Visual Regression steps across pages and stays at the same place after a decision.
- 2026-12-25 — **Docs and landing list every feature** (user's call). FE `lib/docs/blocks.ts` (block types incl. `table`, `features`), guides in
  `portal-articles.ts` + `portal-articles-more.ts`; article `all-features` is the full list → **add new features there** and to the landing. The landing shows
  the four agents as looping scenes (`components/landing/agent-scenes.tsx`, CSS only, still under prefers-reduced-motion). The old docs were wrong on:
  who manages projects (admin), deleting a suite (archives its cases), shared steps (copied into a case, not linked).

- 2026-12-25 — **Automation popup of AI Failure Analysis: groups per run is the project's choice** (user's call), 1–50, default 10
  (`projects.failure_auto_limit`, `0046`, dev + test; `maxGroupsPerRun` on `…/failures/settings`, PATCH is partial). The buttons a person
  presses still explain 5 per press (the request waits for the AI).

- 2026-12-25 — **Reports & Analytics is about the project chosen in the sidebar** (user's call): no project picker, no "Coverage by project" /
  "Project comparison". Instead `GET /projects/:projectId/quality?days=1..90` (`analytics/…/project-quality.*`, any member): quality per
  suite (`kind` suite|no_suite|no_test_case, so the rows add up to the page's results) and the 5 most failing tests (CI tests without a
  test case told apart by title + file; the path is cut to the repository, so a laptop run and a GitHub run are one test). Default window 30 days. Windows go by the run's start. CSV = one line per suite. The page needs this route: deploy BE before FE.
  PR Impact: the Run / "…" buttons sit beside the title and drop below it only when both do not fit.

- 2026-12-24 — **Look of every project tab unified** (user's call; FE only, same features). Shared: `shared/stat-strip` (numbers in one
  card), `shared/master-list` (`MasterList`/`MasterRow`/`FilterChips` beside a detail pane), `bugs/badges`. Rules: primary action in the
  PageHeader; page tabs underlined; toolbar inside the card it filters; 16 px between cards, `quietDivider` between card panes; a section is
  full width and splits inside; tables are `table-fixed` and fit their card at 1440 (check Vietnamese, its words are longer).
  `ResizableSplit` without gap = one-pixel line. Test Cases opens the first test by itself from 1280 px; its Classic/BDD switch sits on
  the Description tab, tags are a menu. AI Test Generator opens a case under its row (beside the list from 1536 px). Automation: Download and
  Delete are in the "…" menu. The user said no to rewording the Automation dialog of Failure Analysis and to changing its regression rule.

- 2026-12-24 — **Visual Regression tells "moved" from "changed"** (user's call; `0045`, dev + test). `visual/moves.ts` (pure) looks for each
  changed 16 px cell elsewhere (≤ 600 px up/down, ≤ 200 sideways, ≤ 48 aside of a vertical push) in a place that changed too; in doubt a
  pixel is "content", never "moved". Regions carry `change` (moved|content, null = compared before) + `move {x,y}`; the diff paints content red,
  moved amber; at most 8 content + 4 moved areas. A moved screenshot still has to be reviewed. The AI gets the measurements; its "noise" on
  a moved area is dropped (kind stays null). "Explain with AI" on an old screenshot measures it first. Known: rows below a table row
  that also re-flowed its columns by half pixels stay partly red.
  AI labels: "intentional" needs evidence in the screenshot (several elements changed alike, a complete new element); one thing changed
  alone or in doubt = regression. Real AI, 5 runs each: lone red button intentional 4/5 → 0/5, whole-page theme still 5/5. Known: rows of
  look-alike buttons can be measured as a wrong move.
  **Report bug** sits next to Approve for new/changed/rejected screenshots (also website checks): bug source `snapshotId`
  (`bugs.visual_snapshot_id`), three pictures attached, bug + reject in one transaction; approved/passed → 409. Bugs raised before
  this from the test result are not shown on the screenshot.

- 2026-12-24 — **Sidebar numbers = what still waits for someone** (the user confirmed every rule). `GET /workspaces/:id/inbox` →
  `badges`, one query (`NotificationsRepository.sidebarCounts`) for the chosen project: requirements pending|failed; test cases
  draft|in_review (hand-made cases start as draft, on purpose); generated cases `new` of the **last** generation of an analyzed
  requirement only (the screen opens no other, so older ones could never be cleared); scripts not approved; runs queued|running;
  bugs open|in_progress; open PRs whose latest analysis has undecided proposals (counts PRs, not tests); heals pending_review;
  explorer findings neither reported nor dismissed; failure groups new; screenshots new|changed. One red look for all (user's
  call), none on sections the plan locks. FE `lib/inbox.tsx` drops late answers (they used to blank the sidebar and the bell when a
  link opened another project) and reloads after any own write (`veriqa:changed` from `lib/api/client.ts`) and on `data.changed`.
  A CI run cancelled midway is closed when someone opens Executions (2026-12-28).

- 2026-12-24 — **Visual Regression screen redesigned** (user left the layout to us): queue with thumbnails grouped by run, status
  chips, Side by side / Overlay / Diff, a Changes panel whose rows highlight their area. The AI label `regression` is shown as
  **"Bug"** (the API value is unchanged); areas nobody classified yet are amber, not red. The diff file is a mask (changed pixels on
  transparent), laid over a faded screenshot; diffs stored before that keep the old look.

- 2026-12-24 — **AI Failure Analysis screen redesigned** (FE only, same data and actions). `components/failure-analysis/` is split into
  `failure-analysis-view` (state), `cluster-list`, `cluster-detail`, `flaky-tests`, `labels`. Order: AI root cause → evidence → steps →
  fixes → runs. Every section spans the detail pane and splits **inside** (container queries on the pane, not the window): two columns of
  cards left holes beside shorter cards and the user found it ugly — do not go back to it. The trace preview shows only the frames. The legend strip became the
  subtitles of the AI and Evidence panels; the lead hypothesis is shown once. Flag "Regression" is now `t("Regressed")` because the key
  `Regression` is already "Lỗi giao diện" in vi.ts. List loads ignore answers of older filters.
  Same day, more of the user's calls: Unassign in the assign menu (`assigneeId: null`), the assignee's avatar in each row, the branch in
  Related test executions; tab and type counts are read again after every change. On **every page**: no "AI workspace" / "AI agent" label
  above the title (`PageHeader` has no `eyebrow` any more) and the content starts 20 px (phones 16) below the top bar —
  `PageContainer` and the own container of `automation-view.tsx` hold the same numbers, change both.

- 2026-12-24 — **API opened to the Vercel domain** (user's call, so the CI demo can sign in on veriqa-fe.vercel.app;
  veriqa.xyz is behind a Cloudflare challenge that CI browsers cannot pass). `CORS_ORIGIN` takes a comma list; on the VPS
  it needs `https://veriqa.xyz,https://veriqa-fe.vercel.app` + `COOKIE_SAME_SITE=none`. Instead of a CSRF token,
  `crossSiteWriteGuard` (`common/http/origins.ts`) refuses POST/PUT/PATCH/DELETE that carry a Veriqa cookie from an Origin
  outside CORS_ORIGIN/APP_URL/ADMIN_URL/API_URL (403 `CROSS_SITE_REQUEST`) — so ADMIN_URL must be set where the admin site runs.

- 2026-12-24 — **AI Failure Analysis made closer to ReportPortal-style tools** (user's call "làm hết"; `0044`, `0044a` dev + test).
  A finished CI run with failures is grouped by itself (`FailureAutoService.afterRun`, called by ingest, not awaited); the AI
  explanation is automatic only when an admin turns on `GET/PATCH /projects/:id/failures/settings` (`projects.failure_auto_ai`
  + `_by`; acts as that admin while still admin, like Self-Healing). Only the last attempt of a retried test is clustered
  (`retries`); passed-on-retry = flaky, not clustered. Grouping: exact fingerprint, else Jaccard of error words ≥ 0.8 with the
  same first stack frame (`failureSimilarity`), also against the 300 latest clusters. Resolved cluster failing again →
  status new, `regressed_at`, `regressions`+1, notice to assignee/resolver; ignored stays ignored. Grouping is serialized per
  project + insert ON CONFLICT (unique project+fingerprint). AI input now has test history (branch/commit), steps,
  error-context.md and the PNG screenshot; a class set by a person is kept on re-analysis. analyzeRun returns `pending`
  (5 per call). List items carry `bugs` (open, = known issue) and `passedSince` (≥3 = likely fixed). FE: flags, regression
  banner, Automation dialog, run button "Explain N with AI", run chip "N root causes".

- 2026-12-24 — **Import bugs from Jira** (user's calls: pick from a list, a "Sync from Jira" button, comments + files
  come along). `src/modules/bugs/`: `JiraClient` port (`FetchJiraClient`, Jira Cloud REST v3 `/search/jql`, issue, comment,
  attachment content; URL guard as visual checks) + pure `jira-mapping.ts` (ADF → text, Steps/Expected/Actual headings → bug
  fields, status category + resolution → status, priority → priority and initial severity). Routes (member, Team feature
  integrations): `GET /projects/:id/jira/issues`, `POST …/jira/import` (≤ 25 keys, only the connected Jira project, each issue
  on its own), `POST …/bugs/:bugId/jira-sync`. A bug is found again by `external_provider/external_issue_key`; comments and files
  by `external_id` (`0043`, dev + test); Jira comments have no Veriqa author (`external_author`). Assignee matched by email
  only. Bugs now return `externalProvider/Key/Url/Status`. FE: Bugs → Import from Jira dialog, Jira chip in the list, External
  issue card with link + Sync. Checked with a local fake Jira server; never against real Jira Cloud.
  Same day: Jira/Linear API tokens are encrypted at rest (`enc:` + TokenService AES-GCM, `projects/issue-token.ts`); tokens
  saved before are encrypted at boot by `IssueTokensAtRestService` (plain ones still read). A bug linked to an issue refuses
  another push (409 `BUG_ALREADY_LINKED`; one link per bug) and the FE hides both Push buttons then.

- 2026-12-24 — **Notification gaps closed** (user asked to find and add missing ones): new events `test_activity`
  (comment on a manual test → its tester + run creator) and `billing` (owners/admins only; FE hides the row for others):
  plan/trial ends in ≤ 3 days, has ended (≤ 7 days ago), AI turns ≥ 80 % / used up (per month). Also: failure cluster
  assigned (`assigned`), bug resolved → reporter when not the QA, bug reopened → developer (`bug_activity`), CI run with
  changed `*.visual.png` → "Visual changes need review" (`run_failed`), manual background PR analysis → whoever clicked.
  Once-only notices use `NotificationsService.sendOnce(key)` + table `notification_once` (`0042`, dev + test);
  `PlanRemindersService` checks hourly (first 1 min after boot, off under Jest → tests call `runChecks(now)`).
  Settings → API & integrations: GitLab CI "coming soon" card replaced by Jira and Linear cards (per-project state, button → tab issues).

- 2026-12-24 — **Test plan blocker bugs are the plan's own** (user's call): open critical/high bugs whose `run_id` is one of
  the plan's runs, or whose `test_case_id` was tested in one of them (`ProjectQaRepository.listPlans`). Readiness rule
  unchanged (blocked: > 2 failed or a blocker; at risk: any failure or no runs). FE shows the reason under the badge
  (`components/test-plans/readiness.ts`). Same day, FE: mobile cards for Bugs / Executions table / Test Plans, collapsible
  sidebar groups (localStorage), one-line announcement bar, PageHeader order title → description → actions on phones,
  landing page redesign (centered hero + tilting product window, logo marquee, "How it works", scroll reveal, card
  spotlight; all off under prefers-reduced-motion).

- 2026-12-24 — **Overview "what needs attention" panels** (user's call, Quick actions kept): `GET /projects/:projectId/attention`
  (`analytics/…/project-attention.*`, any member, read-only) = open bugs by severity + newest 5, my work (results assigned to me
  `not_run|retest` in queued/running runs; bugs I fix open/in progress; bugs I verify = qa_assignee + resolved), most failing live
  cases in 30 days (failed ÷ executed), requirement coverage (criteria with a live linked case, as on Requirements). FE
  `components/dashboard/attention-panels.tsx` also reads active test plans (readiness) and, on Team+, open PRs with medium/high risk.

- 2026-12-23 — **Business features enforced** (user's call, option a): `@RequireFeature('selfHealing'|'visualRegression'|'aiExplorer')`
  on the healing, visual, visual/site and explorer controllers; ProjectAccessGuard checks it after membership (outsiders 404,
  members 403 `PLAN_FEATURE_REQUIRED`, details {feature, requiredPlan}). MCP `healing`/`visual`/`explorations` refuse the same way;
  CI `*.visual.png` is kept as a plain attachment, auto scan on CI failure and scheduled visual checks skip (settings kept).
  Expired plan = Free. Off under NODE_ENV=test unless `PlanLimitsService.enabled` (plan-limits e2e). FE: `PlanGate` in app-shell
  shows "Requires … plan" for any nav `minPlan` route in both layouts (it was only in the hub layout before).
  2026-12-24, user's call "API blocks every plan and role without access": Team features too — scripts → automation;
  pull-requests + services → prImpact; integrations = CI connection (save, workflows, runs, trigger, setup), workspace GitHub
  (token, oauth, repos), Slack (save, test, failed-run alerts), Notion (token, oauth, pages, import/sync), Testomat, Jira/Linear
  (save, push), MCP settings PATCH + `POST /mcp`; `PUT /projects/:id/members/:userId` → projectRoles (Business). Status GETs and
  disconnects stay open on every plan (clean-up after a downgrade); the PR webhook answers `ignored: plan`. API tokens + ingest
  (CI reporter) stay on Free (FE plan texts say so). FE: `components/shared/plan-lock.tsx` (`usePlanAllows`,
  `PlanLockedButton` = same button + plan pill, click opens Plan & billing) on Connect CI / Run on GitHub CI, Import + Sync
  Notion, Testomat source, Push to Jira/Linear, Settings GitHub/Notion/Slack Connect (Disconnect stays). WorkspaceRoleGuard reads @RequireFeature too.
  permissions e2e also checks member → 403 on every admin route and admin → 403 on owner routes (roles read from @RequireRole
  metadata), and lets a viewer POST test-cases/export (a read). One pass rate everywhere = passed ÷ (passed+failed+flaky+blocked);
  Projects card pass rate = last 30 days. Analytics summary has `failingCases`/`flakyCases` (last result).

- 2026-12-23 — **Public contact email is veriqa1102@gmail.com** (user's call; FE lib/legal.ts, BE CONTACT_EMAIL default). The website contact form posts to `POST /contact` (public, 5/hour/IP, honeypot `website`): mail to CONTACT_EMAIL with Reply-To the sender + a copy to the sender (EN/VI), a line in admin "Recently sent" (kind contact); 503 CONTACT_UNAVAILABLE when the mail server is down. Terms/Privacy v3.0 (2026-12-23) describe the paid plans (VietQR, no auto-renew, codes, 14-day trial), AI processing without BYOK, expert support, activity log ≤ 12 months, error log 30 days; data export/deletion is by request (no self-service screen). Docs: AI turns Team 500 / Business 2,000.

- 2026-12-23 — **Running Veriqa alone** (user's call: 1 daily digest, 2 alerts, 3 system errors, 5 own limits + discount codes,
  6 announcements; `0041_admin_ops.sql`, dev + test). `src/modules/ops/` (global): `reportSystemEvent()` in
  `common/system-events.ts` is the sink — the exception filter (5xx, and any refused `/webhooks/*`), SmtpMailer failures and
  failed AI jobs write `system_events` (kept 30 days, pruned by ActivityRetentionService). AdminAlertsService emails every
  admin (deduped in `admin_alerts` by kind+key+quiet hours): payment, SePay money matching no order, errors ≥ N/10 min,
  failed sign-ins ≥ N/IP/15 min, AI cost/day; checks every 5 min. AdminDigestService: daily at `digest.hour` in
  OPS_TIME_ZONE (default Asia/Ho_Chi_Minh), `platform_settings.digest_state` stops a second send. Settings in
  `platform_settings` key `ops`. Timers off under NODE_ENV=test (tests call runChecks/send). `workspaces.limit_overrides`
  (missing key = plan, null = unlimited) is read by PlanLimitsService and billing overview (`limits`). `coupons` (percent or
  amount, plans, cycles, max uses, expiry): checkout `coupon`, `POST …/billing/coupon` preview, 100 % → order paid at once
  (provider `coupon`), redemption counted when paid. `announcements`: `GET /announcements` (product bar, dismiss per device).
  Admin overview now returns `attention` + `totals.mrrVnd/workspacesPaying`; the activity log counts to 10,000 ("10,000+").
  Landing page: pricing, integrations, trust sections, no implementation talk, no gradients, no invented numbers.

- 2026-12-23 — **Admins count as active too**: signing in to the admin site sets users.last_sign_in_at, using it sets
  last_seen_at (Online), and admin_actions records `admin.sign_in` / `admin.sign_out`. `GET /admin/actions?adminId=`
  lists one admin's lines (user page "On the admin site"). Payments: default filter Paid; mark paid / cancel / refund only
  change Veriqa's records and the plan — no money moves (SePay has no refund API; refunds are bank transfers by hand).

- 2026-12-23 — **Admin gaps closed** (user's call "làm hết mục 4"): admins change a member's role / remove a member
  (PATCH|DELETE /admin/workspaces/:id/members/:userId; never the last owner → 409 LAST_OWNER; removal also clears
  project_members); orders: mark paid (BillingService.markPaidByAdmin → same activation as SePay), cancel (pending), refund
  (paid → refunded, optional back to Free) → 409 ORDER_STATE otherwise. Admin sessions: 8 h max, 30 min idle
  (`0040` sessions.last_used_at, SessionService.resolveAdmin). Activity retention: ActivityRetentionService deletes audit_log
  older than ACTIVITY_RETENTION_DAYS (default 365, 0 = keep) + expired sessions, daily (first run 1 min after boot);
  /admin/health returns `retention`, POST /admin/health/prune runs it. /me workspaces carry suspendedAt/suspendedReason;
  the product shows SuspendedWorkspace instead of the page (a 423 refreshes /me).

- 2026-12-23 — **Assistant hands over to Veriqa admins** (`0039_assistant_support.sql`, dev + test): the reply schema has
  `unanswered` (prompt: never guess; say the team was asked). Escalates on unanswered, on "Ask a Veriqa expert"
  (`POST …/assistant/conversations/:id/human`), and on AI failure (also when AI is not set up / over budget; the error then
  carries `details.conversationId` + `support: waiting` so the chat keeps the conversation). Conversation `support_status`
  waiting → active (an admin replied: the AI stays quiet, messages role `agent` with author_id) → resolved (handed back).
  Admins are emailed once per escalation (`MailTemplates.supportRequest`, link `ADMIN_URL`/admin/support/:id — set
  ADMIN_URL=https://admin.veriqa.xyz on the VPS); the customer gets an inbox notification (href /dashboard?assistant=id).
  Admin: `/admin/support` (+counts, detail, reply {teach}, resolve), `/admin/knowledge` (list/add/delete). Taught answers live in
  `assistant_learned_answers` (NOT assistant_doc_chunks: the deploy reindex prunes it) and AssistantRagService.search merges
  them (×1.15) with the docs, by embedding or by words. FE: chat shows expert bubbles, waiting/active banners, polls 8 s;
  admin Support inbox, conversation page, Knowledge base, sidebar badge + top-bar bell + Ctrl K quick find.

- 2026-12-23 — **Online = seen in the last 5 minutes** (`0038`, users.last_seen_at): SessionGuard calls
  SessionService.markSeen on every signed-in product request (app sessions only, at most one write a minute per person,
  in-memory throttle, fire-and-forget). Admin users list shows ● Online or "Active … ago" + "Signed in … ago"; overview
  "online now" counts last_seen_at within 5 min (a live session is not "online": sessions last 1–30 days).

- 2026-12-23 — **users.last_sign_in_at** (`0037`, dev + test; backfilled from audit_log auth.login/register): set by
  SessionService.issue for `app` sessions (password, SSO, sign-up; not impersonation). Admin "Last sign-in" reads it; sessions
  could not (deleted on sign-out/next sign-in, created_at only since 0034). Overview "active users" per day = distinct people
  with any logged action. The FE activity feed tolerates old lines (MCP rows have no entity_type; odd metadata) — a null
  entity_type crashed the page on production.

- 2026-12-23 — **Activity log covers every write** (user's call): `src/modules/activity/` registers an APP_INTERCEPTOR that logs
  every POST/PUT/PATCH/DELETE of the product into `audit_log` (action from the route: `test-cases.update`, `projects.create`,
  `auth.login`; `activity-describe.ts`), plus failed sign-ins (`auth.login.failed`, actor_type `anonymous`). Metadata: method,
  path, route, status, label (from the answer, or the last line of that entity for deletes), actor email/name, workspace name,
  IP, user agent, sanitized body (secrets → •••), impersonatedBy, API token name. Skipped: /admin, /mcp (own log), /ingest,
  /webhooks, /public, manual runs (own detailed log), inbox/read. Written after the answer, never fails the request.
  `0036_activity_log.sql`: workspace_id nullable + ON DELETE SET NULL (history outlives the workspace), entity_id text,
  actor_type `anonymous`, indexes. `GET /admin/activity` filters: q (action/email/label/IP), workspaceId, actorUserId, types,
  failed, days. FE `components/admin/activity-feed.tsx` (readable sentences, groups, details) on Activity, user and workspace pages.
  Known failing e2e unrelated (also on the old code): mcp "manages suites, tags and test cases", ai-unconfigured status.

- 2026-12-23 — **Admin 2FA (TOTP) is required** (`0035_admin_mfa.sql`, dev + test): `POST /admin/auth/login` returns
  `{mfa: setup, ticket, secret, otpauthUrl}` (first time) or `{mfa: verify, ticket}`; `POST /admin/auth/mfa {ticket, code}`
  sets the cookie (setup also returns 10 recovery codes once). Own RFC 6238 code (`security/totp.ts`, checked against the RFC
  vectors), key AES-GCM in `users.mfa_secret_encrypted`, `mfa_last_step` blocks reuse, recovery codes stored as HMACs,
  tickets in memory (5 min, 5 tries). Reset: `POST /admin/users/:id/reset-mfa` or `ADMIN_RESET_2FA=1 npm run admin:create`.
  Admin UI redesigned (grouped indigo sidebar, glass top bar, KPI cards with sparklines, `components/admin/charts.tsx`);
  `/admin/overview` also returns daily series (runs manual/CI, pass/fail, revenue, AI cost…) and `breakdowns`.

- 2026-12-23 — **Admin site (admin-veriqa.xyz)**, user's calls: DB flag, own UI, full control, code inside Veriqa-FE.
  `0034_platform_admin.sql` (dev + test): `users.is_platform_admin/locked_at/locked_reason`, `workspaces.suspended_at/_reason`,
  `sessions.kind` (app|admin|impersonation) + `impersonated_by` + `created_at`, `admin_actions` log. First admins from
  `PLATFORM_ADMIN_EMAILS` at boot (only adds). BE `src/modules/admin/`: `/admin/auth/login|logout|me` with its own cookie
  `veriqa_admin_session` (a product session never opens /admin/*), `/admin/overview|health|users|workspaces|projects|ai/jobs|
  ai/stats|billing/orders|activity|actions`; lock (all sessions end, login → 403 ACCOUNT_LOCKED), sign out, grant/revoke admin
  (never the last one, never yourself), delete user (AccountService.deleteByAdmin), plan by hand, suspend (members get 423
  WORKSPACE_SUSPENDED via WorkspaceAccessService) / restore, delete workspace/project. "View as user": 1 h impersonation session
  next to the user's own (one-session rule is per kind), handed over by a 60 s one-time code in memory → product
  `/impersonate?code=` → `POST /auth/impersonation`; `/me` returns `impersonation`, FE shows an amber banner with Stop.
  FE: `app/admin/*` + `components/admin/*`, `proxy.ts` rewrites every path to /admin on `ADMIN_HOST` and 404s /admin elsewhere
  (no ADMIN_HOST = dev, /admin anywhere). The admin site calls the API through `/admin-api` (next.config rewrite to
  `API_INTERNAL_URL`, baked at build) so its cookie is first-party on another domain. Deploy: `ADMIN_DOMAIN` in Caddy/compose.
  Admin account: `npm run admin:create` (ADMIN_EMAIL/ADMIN_PASSWORD/ADMIN_NAME; creates or resets, verified + admin + unlocked;
  on the server `docker compose run --rm -e … migrate npm run admin:create`). The user chose admin@veriqa.xyz. admin-veriqa.xyz is
  NOT registered (2026-12-23); veriqa.xyz DNS is on Cloudflare (api = 221.121.1.229, DNS only) → admin.veriqa.xyz suggested.
  Checked in a browser on the test DB (login, overview, lock/unlock, impersonation, suspend/restore, every page). Not done: the
  product does not explain a suspended workspace beyond the API error.

- 2026-12-23 — PR Impact reads tests **live**: `impacted()` skips deleted cases, list `selectedTests` is counted now
  (`directCounts`), and each `change.covered` carries `testCaseId` + `title` (deleted ones dropped). Links to a case go to
  `/test-cases?project=&open=<id>&q=<code>` — the Test Cases page switches to Table and searches the code. The stored
  `services` of an analysis are not recomputed when the graph changes (re-analyze). veriqa.xyz project declared
  veriqa-be → veriqa-fe as well as fe → be; a backend rarely depends on its frontend.

- 2026-12-23 — **vcodex (Qwen) thinking is off below high effort** (`gatewayThinking` in `openai.provider.ts`): prod and dev
  use `OPENAI_BASE_URL=https://api.vcodex.ai/v1` + `openai:qwen/qwen3.8-flash`. Measured with PR #5: 93 s / 9,500 output
  tokens (~8,700 unseen thinking, still billed) → 7–10 s / ~900 with `thinking: {type:"disabled"}`. `enable_thinking`,
  `chat_template_kwargs`, `reasoning_effort` did nothing; `json_schema` strict is ignored by vcodex (keys renamed),
  so `json_object` + schema in the prompt stays. vcodex caches identical requests (same messages → 1 s replay) —
  add a nonce when measuring. Only test generation asks for `high` and keeps thinking. Every AI call now logs
  `provider:model s · in/out` (`ProviderLlmClient`).

- 2026-12-23 — **PR Impact analysis runs in the background** (`0033_pr_analyzing.sql`, dev + test): the AI took ~3 min
  on veriqa.xyz, longer than the proxy waits, so the page hung. `POST …/:id/analyze?background=true` (what the FE uses)
  answers at once; `pull_requests.analyzing_since` (stale after 15 min) / `analyze_error` are shown on list + detail,
  the webhook marks it too, the FE polls every 4 s while one runs. Without the query the route still waits (tests, API).
  The AI reply check is tolerant: text is cut, bad items dropped, absent lists = [] (zod 4: `unknown().optional()`
  before `.transform`, else "expected nonoptional"); a wrong-shape reply (`LlmShapeError`, also bad JSON) is asked once
  more, PR Impact only; the error names the field. When the AI fails the FE says so (no "nothing missing").
  Known failing e2e unrelated to this: requirements "AI status" + "PDF" (also on the old code).

- 2026-12-23 — **PR Impact closer to real teams** (user's call after a review; `0032_pr_draft_and_settings.sql`, dev + test):
  `veriqa/impact` is **success by default** and its description names what is left (proposed tests, cross-repo warnings);
  `pending` only when the project turns on `blockMerge` (`GET/PATCH /projects/:id/pull-requests/settings`, admin writes;
  FE: Auto-analyze dialog). Draft PRs (`pull_requests.draft`) are saved but not analyzed by the webhook until
  `ready_for_review`; `converted_to_draft`/`closed` cancel a waiting analysis; manual Analyze still works on drafts.
  Risk: lock files (npm/yarn/pnpm/bun/Cargo/poetry/uv/composer/Gemfile/go.sum…) are `config` and not counted in lines;
  `.github/**` is config (the old regex never matched it); "+8 Source changed without any test change" only when the PR
  is in the tests repository (or none is connected). Not clicked through in a browser.

- 2026-12-20 — **MCP tools rebuilt like Testomat's connector** (user's call): one tool per kind of data — `help`, `projects`,
  `suites`, `tests`, `tags`, `runs`, `results`, `requirements`, `bugs`, `failures`, `scripts`, `healing`, `visual`,
  `pull_requests`, `explorations` — each with a `command` (`list|get|create|update|delete|…`); `mcp.catalog.ts` gives every
  command its own access level, so lower levels see the same tools with fewer commands. Admins switch off `tool` or
  `tool.command` (`0026_mcp_tool_commands.sql` mapped saved old names; unknown names are ignored on read). Old names
  (`search_test_cases` …) are gone — clients must reconnect. Things are named as people do (`PAY`, `PAY-12`, run `12`,
  `BUG-4`, suite name, email/"me"), resolved in `McpLookupService`. New: full manual run flow (`runs` create/complete/rerun,
  `results` update/update_step/comment), suites/tags CRUD, test delete/restore/history/bulk, requirements create from text +
  link, bug update/delete/comment, failures update/quarantine; `count` + `group_by` on tests/runs/bugs lists. `failures get`
  never calls the AI; `analyze`/`analyze_run`/`requirements analyze` are run-level. `bugs update` refuses a resolution on an
  open bug (the REST API silently drops it). Settings → MCP lists tools with expandable commands and a "Claude (web &
  desktop)" custom-connector tab. Not tried with claude.ai for real (needs a public `API_URL`).

- 2026-12-19 — **PR Impact phase B**: change sets (`0025`: `pr_change_sets`, `pull_requests.change_set_id/_manual`,
  `pr_impact_analyses.change_set`, `project_services.contract_paths`). Grouped on sync by the same branch name or a ticket
  key (title: `ABC-123` in capitals; branch: 2–5 letter key, common words excluded) across ≥ 2 repositories; generic branches
  (develop, release/…, dependabot…) and `#123` never group. Membership sticks; a person's join/leave sets `manual` and
  automatic grouping leaves it alone. The AI gets the other open members' diffs (`<related_pull_requests>`) and answers
  `changeSet.verdict` consistent|mismatch|unrelated. Warnings (computed on read): a direct dependent of a changed contract with
  no PR alongside, one side merged alone, AI mismatch/unrelated; they make `veriqa/impact` pending and appear in the comment.
  Contract = OpenAPI/proto/GraphQL names **or** the repository's `contractPaths` globs (relative to its folder; presets
  NestJS/Next.js/Express/Spring/.NET). FE PR Impact page redesigned (list with search/Open-All, header with primary action +
  overflow menu, overview tiles, warnings, change-set card, tabs What changed/Tests/Why this risk/Repositories/Files).
  Phase C (preview-URL runs, `veriqa/tests`) not built.
- 2026-12-19 — **PR Impact phase A** (user approved the 3-phase plan: A now; B change sets + per-repo contract paths;
  C preview-URL runs + `veriqa/tests` status). Risk factors come from the final test list (`riskOf`), never from a rough
  match the AI dropped. Accepting a proposal updates the analysis at once without AI (`applyAccepted`: change.covered,
  direct impacted test, file coverage, rescore). Webhook: syncs only the named PR (`syncPull`), ignores forks and authors
  that are not OWNER/MEMBER/COLLABORATOR, waits `PR_WEBHOOK_DELAY_MS` (default 90 s; 0 in tests) for pushes to stop,
  reuses the analysis when the diff fingerprint (`0024`, `diff_hash`) is unchanged, and **always notifies** — success
  (risk, tests to run, proposals) or failure — with a link `?pr=`. Repositories are edited in place (keeps dependencies).
- 2026-12-19 — **PR Impact reads many repositories: project services + a declared dependency graph** (user's call, "bước 1 +
  graph khai báo tay"). `0023_project_services.sql` (dev + test): `project_services` (name, repo, monorepo `path_prefix`,
  own token or CI/workspace token) and `service_dependencies` (from depends on to; `calls|library|contract|event`). It moved the
  0022 `source_*` columns into a first service and **dropped them** (`PUT …/ci-connection` no longer takes `source`; the CI
  connection is the tests repo only). Routes `/projects/:id/services` (+ `/dependencies`, `/suggestions` from package.json;
  admin writes). No service = the tests repo is read, as before. A file belongs to the service with the longest matching folder;
  tests are linked by tag `service:<name>` (or a tag equal to the name). Graph walk ≤ 3 steps: changed/dependent services'
  tests are **indirect** (not run, "related"), except depth-1 dependents over `contract|event` when the PR changes a contract
  file (OpenAPI/proto/GraphQL…) → **direct**. `selectedTests`/smart duration now count direct tests only. Coverage file may
  say `repo` or `repos: {slug|service: [...]}`; `case_source_files.repo` ('' = any). Webhook matches the PR by
  `repository.full_name`. Sync goes on when one repo fails (`failed[]`). Not built: tracing (OpenTelemetry) to discover the
  graph, grouping one feature's PRs across repos, editing a service in the FE (API has PATCH).
  Update 2026-12-19: the FE says "Repositories" (not services); tests are tagged `repo:<name>` (`service:` still read).
  The FE no longer asks for a dependency kind (API default `calls`): a changed contract file makes **any** depth-1
  dependent's tests direct. The AI prompt now also asks for scope (only flows the diff shows), tests for data/users made
  under an older, looser rule, and exact expected messages.
- 2026-12-19 — **Documentation (/docs) rewritten**: 24 guides in FE `lib/docs/portal-articles.ts`, each text written once as [EN, VI]; real
  screenshots in FE `public/docs/*.jpg` with highlight boxes in `lib/docs/shots.ts`. Regenerate after UI changes: copy FE
  `scripts/docs-screenshots.mjs` into Veriqa-BE (it has playwright-core) and run with `FE_ROOT=<FE path>` against a seeded stack.
  The script creates demo data (a run, activity, an edited case) in whatever DB the BE uses — run it on the test DB.
- 2026-12-19 — **Flat price per workspace** (user's call): Team 29.000 ₫, Business 59.000 ₫ a month (year = 10 months), unlimited editors;
  AI turns per workspace (Free 10, Team 300, Business 1.000). `billing_orders.editors_billed` is kept for the record only.
  Supersedes the per-editor prices in BILLING.md.
- 2026-12-19 — **Session cookie is now a JWT** (user's call): HS256, claims sub+sid, `TokenService.signJwt/verifyJwt`; `SessionService` still checks `sid` in `sessions`
  (revocation + one session per account). Old opaque cookies stopped working (everyone signs in again). No FE change.
- 2026-12-19 — **One account = one live session** (user's call): `SessionService.issue` deletes the user's other sessions, so a new sign-in
  logs the old device out (401 on its next call). **Run activity log**: every change on a manual run (create, edit details, complete,
  reopen, result status/assignee/actual result, step result, bulk) writes `audit_log` rows (`entity_type = test_run`) with old → new values;
  `GET /projects/:id/runs/:runId/activity`, FE "Activity" button on the run page. The test case History tab now shows old → new text for
  preconditions/description and a per-step diff. Roles, plan features and why cookie sessions (not JWT) are in `docs/RBAC.md`.
  Plan feature flags: see 2026-12-23 "Business features enforced" (Team features too since 2026-12-24).
- 2026-12-18 — **Application code repo may differ from the tests repo** (user's call, "option a"). `project_ci_connections.source_*`
  (`0022`, applied to the **test DB only**; dev and prod still lack 0018–0022). `repoAccess(projectId, 'source')` is what PR Impact
  reads, comments on and sets statuses with; Automation, workflow runs and Self-Healing keep the tests repo (`'tests'`, default).
  Source empty = same repo as before. "Run tests" on a PR: separate repos → workflow on the tests repo's **default branch**
  (`onPullBranch: false`, so it tests what is already deployed, not the unmerged PR); same repo → the PR branch as before.
  Per-PR preview URLs (option b) not built. `PUT …/ci-connection` takes `source` (omit = keep, `null` = clear).
- 2026-12-18 — Analytics ranges now include 1D/3D/5D (FE: Analytics page and the Dashboard trend chart; the API already allowed 1–90).
  `trends` and `dailyByKind` list **every** day of the window (empty days zero, `passRate` null) — filter `runs > 0` for sparklines.
- 2026-12-18 — **Settings "Your data" removed from the FE** (user's call: no export/delete-account screen). The API
  routes `GET /me/export` and `DELETE /me` still exist; the Privacy text still says "email us" for both — revisit before launch.
  Environment presets can be edited in the FE (`PATCH …/environments/:envId`, already in the API). Toasts moved to top-right.
- 2026-12-11 — **No Testomat import** (user's call). Phase 5 is complete; next is phase 6 (Automation Scripts).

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

- `npm run db:pull` orders tables by the DB it reads, so a pull from either DB reorders all of `src/db/schema.ts` (a 2,000-line
  diff). After a migration, splice in only the changed tables' blocks (done again 2026-12-19 for 0023); never pull from a DB
  that lacks migrations the code already has. Dev and test both have 0000–0055 (2026-12-31).
- **No e2e test is known to fail since 2026-12-30** (546 tests on 2026-12-31; a red one is a real finding). Test case codes are random (`PAY483920`): read them from the answer, never write `PAY-1`, and never expect an order by number.
  Suites can run side by side when each jest process has its own copy of the test DB (`create database veriqa_test_x template veriqa_test`, `DATABASE_URL`); jest prints only the failing suites.
- nodemailer resolves the SMTP host with its own DNS queries, which time out on this machine’s network (`resolve4`
  ETIMEOUT while `dns.lookup` works): no code, invite or notification mail left. `SmtpMailer` now looks the address up
  itself and passes `tls.servername` (2026-12-12).
- The FE can read a download's file name only because CORS exposes `Content-Disposition` (`app.setup.ts`).
- FE `html, body` are locked to the viewport (`overflow: hidden`); a printable page must override it or prints only page 1.
- react-pdf: FE `package.json` overrides `@react-pdf/font` to 4.1.2 — 4.2.0 pulls a second pdfkit (0.21) and every PDF fails
  with "Standard font Helvetica is not registered". Fonts need absolute URLs. `<Text render>` (page numbers) draws nothing.
- `PNG.sync.write` with pngjs' default filter search is 50–200× slower inside Jest (18 s for 800×600) — write with `{ filterType: 0 }` (`visual/image.ts`, test helpers).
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
