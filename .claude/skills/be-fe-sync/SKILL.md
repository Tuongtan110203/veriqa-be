---
name: be-fe-sync
description: "Keep the Veriqa FE (D:\\Veriqa-FE, Next.js) in step with this API: after adding or changing a route, request/response field or error code in Veriqa-BE, update the FE API client types and endpoint functions, the screens that call them, error handling by error.code, then typecheck and click through the flow. Use when an API change is finished, or when the user asks to wire a screen to the API ('nối API', 'call api', 'FE gọi BE')."
---

# Sync an API change to the Veriqa FE

FE: `D:\Veriqa\Veriqa-FE` (Next.js 16 App Router, React 19). Its `AGENTS.md` warns this Next.js differs from older versions —
read the relevant guide in `D:\Veriqa\Veriqa-FE\node_modules\next\dist\docs\` before using an unfamiliar Next API.

## Where things live in the FE

| File | Role |
|---|---|
| `lib/api/client.ts` | `api<T>(path, { method, body, query })` — sends the cookie, unwraps `data`, throws `ApiError { status, code, message, details, fields }` |
| `lib/api/<module>.api.ts` | **One file per BE module** — its types + call groups, one group per BE controller: `auth.api` (`authApi`), `profile.api` (`profileApi`), `workspaces.api` (`workspacesApi`, `membersApi`, `invitationsApi`), `projects.api` (`projectsApi`), `test-management.api` (`suitesApi`, `testCasesApi`, `tagsApi`), `requirements.api` (`requirementsApi`, `generationsApi`), `ai.api` (`aiSettingsApi`), `health.api` (`healthApi`). New BE module → new `<module>.api.ts` |
| `lib/api/types.ts` | Types shared by several modules only (`Role`, `Plan`, `UserIdentity`, `UserRef`, `PageMeta`) |
| `lib/<feature>/` | Feature helpers/hooks that are not HTTP (e.g. `lib/test-cases/labels.ts`, `suite-tree.ts`, `use-test-project.ts`; `lib/projects/use-workspace-projects.ts`) |
| `lib/session.tsx` | `useSession()` / `useAuthed()` — current user, workspaces, selected workspace, `refresh()`; role helpers `atLeast`, `ROLE_LABEL` |
| `components/auth/*`, `components/projects/*`, `components/settings/settings-view.tsx`, `components/layout/{sidebar,topbar}.tsx` | Screens already on the real API |
| `lib/mock-data.ts` | Screens of later phases — replace one screen at a time when its API exists |

## Steps

1. **Types** — mirror the response `data` exactly in that module's `lib/api/<module>.api.ts` (nullable where the DB is nullable; timestamps are ISO strings).
   Get the real shape from Swagger (`http://localhost:4000/swagger-json`) or a curl call, not from memory.
2. **Calls** — add/adjust the function in the `xxxApi` group of the matching BE controller; keep paths and verbs identical to the controller.
3. **Screens** — call through the group; show loading / empty / error states; disable actions the caller's role can't do
   (`atLeast(workspace.role, 'member')`) — the BE still enforces it.
4. **Errors** — branch on `isApiError(e, 'CODE')`, never on message text. `VALIDATION_FAILED` → `e.fields` onto form fields
   (field names = DTO property names). Fallback: `toast.error(errorMessage(e))`.
5. **Session effects** — after changes to the user or workspaces call `refresh()`; after joining/creating a workspace call `setWorkspaceId(id)`.
6. **Verify** — `cd D:\Veriqa\Veriqa-FE; npx tsc --noEmit`; with both servers running, click the flow in a browser
   (Playwright headless is available at `D:\Personal\Automation\DemoCICD\node_modules\playwright`); check the console for errors.
   Use a QA BE instance without SMTP if the flow sends email (see **be-run-local**).
7. Report which FE files changed. Don't leave a renamed/removed field silently unused on the FE.

## Contract rules

- Breaking change to an existing route (rename/remove a field, change a code or status) → update every FE caller in the
  same task, and mention it explicitly to the user.
- New error code → add a branch where the user can act on it (field error, redirect, toast with guidance).
