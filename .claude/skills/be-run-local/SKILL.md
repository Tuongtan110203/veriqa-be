---
name: be-run-local
description: "Run, restart, stop and troubleshoot the Veriqa stack locally — BE (NestJS, :4000) and FE (Next.js, D:\\Veriqa-FE, :3000), seed data, a throw-away QA instance on :4001 that prints emails instead of sending them, logs and common errors (EADDRINUSE, dist/src build output, TypeScript 6 editor errors, SMTP). Use for 'run localhost', 'chạy fe be', 'restart server', 'không nhận được mail', port or startup errors."
---

# Run Veriqa locally

| Piece | Where | Start | URL |
|---|---|---|---|
| BE | `d:\Veriqa-BE` | `npm run start:dev` | http://localhost:4000 · `/swagger` |
| FE | `D:\Veriqa\Veriqa-FE` | `npm run dev` | http://localhost:3000 (`NEXT_PUBLIC_API_URL` in `.env.local`) |
| DB | local Postgres | — | dev `veriqa`, test `veriqa_test` |

Seed accounts (`npm run db:seed`, password `Veriqa@2026`): `linh.nguyen@auroralabs.io` (owner/admin of all 3 workspaces),
`sarah.chen@` (admin), `bao.tran@` (member), `david.miller@` (viewer) — all `@auroralabs.io`.

## Start / stop (from Claude)

- Start each server with the Bash tool in the **background** and redirect output to a log in the scratchpad; then wait
  with `curl --retry 60 --retry-connrefused --retry-delay 1 http://localhost:4000/swagger-json` (and `:3000/login`).
- Background servers belong to the Claude session — tell the user they stop when the session ends.
- Before starting, check the port: `Get-NetTCPConnection -LocalPort 4000,3000 -State Listen` (or `netstat -ano | grep LISTENING`).
  Stop the owner with `taskkill /PID <pid> /T /F` — only processes started for this project; ask if unsure whose it is.

## QA instance without real email

The dev `.env` sends real mail through Gmail. For tests that trigger OTP / reset / invite emails, run a second
instance on the **test DB** (the dev DB holds the user's own accounts — `db:seed` would wipe them):
```bash
cd d:/Veriqa-BE && npx tsc -p tsconfig.build.json --outDir dist-qa --incremental false && \
  PORT=4001 SMTP_HOST= DATABASE_URL="$(grep '^DATABASE_URL=' .env.test | cut -d= -f2-)" node dist-qa/main.js > <scratchpad>/be4001.log 2>&1
```
(background). Codes/links appear in that log (strip ANSI colours before parsing). The FE still calls :4000, so in
Playwright reroute API calls: `ctx.route("http://localhost:4000/**", r => r.fetch({ url: r.request().url().replace(":4000", ":4001") }).then(res => r.fulfill({ response: res })))`.
Afterwards: kill :4001 and delete `dist-qa/`. **Don't** `npm run db:seed` the dev DB unless the user agrees
(check `select email from users` for non-seed accounts first).
Don't use `npm run build` for this while `start:dev` runs — it wipes `dist/` under the watcher.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `EADDRINUSE :4000` | An old instance holds the port — find the PID, confirm it's ours, kill it. |
| `Cannot find module …\dist\main` | Build emitted `dist/src/main.js`: a file outside `src/` got into the build. `tsconfig.build.json` sets `rootDir: ./src`, so tsc now errors with the offending file — exclude it there. |
| No email arrives | Server started before `.env` changed (watch mode doesn't reload `.env`) → restart. Log shows `[Mail] sent → …` when SMTP works, or the “SMTP_HOST not set” warning. `resend` only sends for an existing **unverified** user and not within 30 s. |
| Red `describe`/`expect` or `baseUrl` errors in VS Code | VS Code runs TypeScript 6; tsconfig already has `types: ["node","jest"]` and no `baseUrl`. Run “TypeScript: Restart TS Server”. |
| FE shows “Can't reach the Veriqa server” | BE down, wrong `NEXT_PUBLIC_API_URL` (restart `next dev` after changing it), or `CORS_ORIGIN` ≠ FE origin. |
| 401 everywhere in the browser | Cookie missing: FE must call with `credentials: 'include'` (the shared `api()` does); FE and BE both on `localhost`. |
| Seed fails | A migration is missing in that DB — `npm run db:status`, then `npm run db:migrate -- --phase 0`. |
