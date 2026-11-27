---
name: qa-testing-be
description: "Veriqa BE (NestJS) QA pass — run after finishing any change under src/ (new endpoint, service, guard, DTO, migration, bug fix) and before reporting it done, and whenever writing or running tests in this repo. Applies BA analysis, black-box (EP, BVA, decision table, state transition, error guessing), white-box (branch/condition coverage of the diff, error paths, transactions), exploratory API testing and security checks (auth, role matrix, IDOR, envelope/error codes), using this repo's e2e harness (test/test-app.ts, veriqa_test DB, CapturingMailer), then reports a test matrix. Trigger on: code finished in Veriqa-BE, 'chạy test', 'test BE', 'QA', 'verify API'."
---

# Veriqa BE — QA pass

Project-specific companion to the user-level `qa-testing` skill: follow its 8 steps
(BA → risk → black-box → white-box → exploratory → non-functional → execute → report),
using the concrete tools, data and rules of this repo below. Report in the user's language (Vietnamese).

## Repo facts you test against

- NestJS 11 + Drizzle + Postgres. Modules: `auth`, `profile`, `workspaces` (members, invitations), `projects`, `mail`, `security`, `users`.
- **Response envelope** (every endpoint except 204):
  `{ success: true, data, meta? }` / `{ success: false, error: { code, message, details?, path, timestamp } }`.
  Timestamps in `data` are ISO 8601 UTC. DTO failures → `400 VALIDATION_FAILED` with `error.details = { field: [messages] }`.
  Implemented in `src/common/http/` (interceptor, filter, validation pipe).
- **Error codes** (assert on `error.code`, never on message text):
  - auth: `EMAIL_TAKEN` 409, `INVALID_CREDENTIALS` 401, `EMAIL_NOT_VERIFIED` 403, `INVALID_CODE` 400, `RESEND_COOLDOWN` 429 (`details.retryAfter`), `RESET_TOKEN_INVALID` 400, `UNAUTHENTICATED` 401
  - profile: `CURRENT_PASSWORD_INVALID`, `SAME_PASSWORD`
  - workspaces: `WORKSPACE_NOT_FOUND`, `INSUFFICIENT_ROLE`, `CANNOT_MANAGE_MEMBER`, `MEMBER_NOT_FOUND`, `OWNER_CANNOT_LEAVE`, `ALREADY_MEMBER`, `INVITATION_INVALID`, `INVITATION_NOT_FOUND`, `INVITATION_EMAIL_MISMATCH`
  - projects: `PROJECT_NOT_FOUND`, `PROJECT_KEY_TAKEN`, `OWNER_NOT_MEMBER`
  - generic (filter): `NOT_FOUND`, `RATE_LIMITED`, `BAD_REQUEST`, `INTERNAL_ERROR`
  - A new error must be added to the module's `*.errors.ts` factory, never thrown inline.
- **Auth**: httpOnly `veriqa_session` cookie; global `SessionGuard` — every route needs a session unless `@Public()`.
  Credential routes are throttled (10/min/IP; throttling is off when `NODE_ENV=test`).
- **Roles**: `owner > admin > member > viewer`, enforced by `WorkspaceRoleGuard` / `ProjectAccessGuard` via `@RequireRole()`.
  A non-member gets **404** (`WORKSPACE_NOT_FOUND` / `PROJECT_NOT_FOUND`), not 403 — existence is not leaked.
- Business rules worth BVA: password 8–128 chars and ≥2 of {upper+lower, digit, symbol}; OTP 6 digits, 10 min TTL,
  5 wrong attempts burn it; resend cooldown 30 s; reset link 30 min, single use; invitation 7 days; session 1 day / 30 days ("remember");
  project key `^[A-Z][A-Z0-9]{1,9}$` (input upper-cased), name 2–80, description ≤500, stack ≤15 items ≤30 chars;
  workspace name 2–60; emails trimmed + lower-cased.

## Required test matrix for this repo

For every new or changed endpoint, cover at least:

1. **Happy path** — status code + full `data` shape (`toEqual` / `toMatchObject`), and the DB effect (read it back via another endpoint).
2. **Validation (EP + BVA)** — each DTO field: valid class, each invalid class, boundaries; unknown field → 400 (`forbidNonWhitelisted`).
3. **Auth** — no cookie → 401 `UNAUTHENTICATED`; forged cookie → 401.
4. **Role decision table** — owner / admin / member / viewer / non-member × the action → allowed or the exact error code.
   Include "acting on someone ranked equal or higher" for member-management routes.
5. **IDOR / tenant isolation** — use an id from *another* workspace/user (project, member, invitation) → 404, never data.
6. **State transitions** — e.g. unverified → verified, invitation open → accepted / revoked / expired, project active → archived → restored, token used twice.
7. **Error paths (white-box)** — every `throw` / early return in the diff has a test; transactions (`UnitOfWork.run`) roll back fully on failure.
8. **Envelope** — success body has `success: true`; errors have `success: false` + `error.code` + `path`; no password hash / token hash / secret in any response.

## How to run

```powershell
npx tsc --noEmit -p tsconfig.json        # types
npx eslint "{src,test}/**/*.ts"          # lint (use --fix for prettier issues)
npm run test:e2e                         # all e2e suites (must stay green — currently 29+ tests)
npx jest --config ./test/jest-e2e.json test/projects.e2e-spec.ts -t "duplicate"   # one file / one test
npm run build                            # nest build → dist/main.js
```

- e2e tests run against **`veriqa_test`** (from `.env.test`, loaded by `test/setup-env.ts`); `createTestApp()` refuses any other DB.
- Use the helpers in `test/test-app.ts`: `createTestApp()` → `{ app, mailer, http, reset, signUp }`;
  `signUp(name, email)` registers + verifies and returns `{ cookie, userId, workspaceId }`;
  `mailer.lastCode(email)` / `mailer.lastLinkToken(email)` read the captured OTP / reset / invite token;
  `sessionCookie(res)`; `ErrorBody` type (`body.error.code`); `TEST_PASSWORD`. Call `reset()` in `beforeEach`.
- New tests go in `test/<module>.e2e-spec.ts`, one `describe` per resource, test names describe behaviour.

### Manual / exploratory API checks against a running server

- **Never send real email while testing.** The dev `.env` has Gmail SMTP configured. Start a throw-away instance with the console mailer:
  `npm run build; $env:PORT='4001'; $env:SMTP_HOST=''; node dist/main` — OTP codes and links are then printed in its log.
- Drive it with curl + a cookie jar (`curl -b jar -c jar -H 'Content-Type: application/json' …`) or Swagger at `/swagger`.
- The dev DB (`veriqa`) is shared with the user's running app: after manual testing, restore it with `npm run db:seed`
  (truncates users/workspaces/tokens/projects and re-seeds; seed password `Veriqa@2026`). Tell the user you did.
- Migrations: `npm run db:status` / `npm run db:migrate`. A new migration must apply cleanly on the seeded DB and keep `db:seed` working.

## Non-functional checks specific to this API

- **Security**: route missing `@Public()` vs. accidentally public; guard + `@RequireRole` on every workspace/project route;
  DTO whitelisting (no mass-assignment of `role`, `ownerId` to non-members, `workspaceId`); timing-safe flows keep
  "unknown email" indistinguishable (login, resend, forgot-password); tokens stored hashed; cookie `HttpOnly; SameSite=Lax` (+ `Secure` in production).
- **Performance**: list endpoints — no N+1 (one query with joins), filtered by workspace, indexed columns.
- **Data**: email case/whitespace normalised; Vietnamese names round-trip; timestamps ISO UTC; soft-archive vs hard-delete semantics.

## Done means

All of: types + lint + build clean, `npm run test:e2e` green (state the count), new e2e tests for the matrix above,
dev DB restored if touched, and the QA report table from the `qa-testing` skill — including what was **not** tested.
