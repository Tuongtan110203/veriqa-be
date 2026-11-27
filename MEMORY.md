# Veriqa BE — project memory

Durable context that is not obvious from the code. Newest first inside each section. Keep entries short;
put the date (YYYY-MM-DD) on decisions. Update this file when a decision is made or an open item closes.

## Current state (2026-11-27)

- **Roadmap phase 0 (foundation) is done** for BE + FE: auth, profile, workspaces/members/invitations, projects.
  Roadmap: `D:\Veriqa-FE\ROADMAP.md`; tracker: `Veriqa-Roadmap.xlsx` in this repo.
- DB: local Postgres, dev DB `veriqa`, test DB `veriqa_test`. Only migration `0000_foundation` is applied
  (`0001`–`0010` pending — apply `--phase 1` when phase 1 starts).
- e2e: 39 tests (auth, profile, workspaces/members/invitations incl. invited sign-up, projects).
- FE (`D:\Veriqa-FE`) phase-0 screens call this API through `lib/api/client.ts` + `lib/api/endpoints.ts`;
  other screens still use `lib/mock-data.ts` by design.

## Decisions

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

- Optional: Google / magic-link login (roadmap said Auth.js).
- README.md still describes some pre-envelope behaviour in places — keep it in sync when touching the API.

## Gotchas

- `npm run build` while `start:dev` is running deletes `dist/` under the watcher; for a second instance build to another
  dir: `npx tsc -p tsconfig.build.json --outDir dist-qa` (delete it afterwards).
- Nest log lines contain ANSI colour codes — strip them before regex-parsing codes/tokens from logs.
- PowerShell 5 writes UTF-8 **with BOM** by default — write env/JSON files with Bash or `[IO.File]::WriteAllText` without BOM.
- Root-level folder deletes (e.g. `Remove-Item D:\<folder>`) are blocked by the tool sandbox; ask the user.
