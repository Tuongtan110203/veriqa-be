# Veriqa — Backend

API cho Veriqa. Frontend (Next.js) nằm riêng ở `D:\Veriqa-FE`.

**Stack:** NestJS 11 · PostgreSQL 18+ · Drizzle ORM (database-first) · TypeScript · Swagger

## Chạy local

```powershell
npm install
Copy-Item .env.example .env      # điền mật khẩu Postgres + AUTH_SECRET
npm run db:migrate -- --phase 0  # tạo bảng của phase đang làm
npm run db:seed                  # (tuỳ chọn) nạp dữ liệu mẫu giống prototype FE
npm run start:dev                # API http://localhost:4000 · Swagger http://localhost:4000/swagger
```

- **Swagger UI:** http://localhost:4000/swagger. Gọi `POST /auth/login` xong, trình duyệt tự giữ cookie `veriqa_session` cho các lệnh sau.
- **Dữ liệu mẫu** (`npm run db:seed`): 6 user (vd. `linh.nguyen@auroralabs.io`), 3 workspace (Aurora Labs, VinaTech QA Guild, Personal), 6 project. Mọi user dùng chung mật khẩu trong `SEED_PASSWORD` (mặc định ghi trong `db/seed/phase0.ts`). Lệnh seed **xoá sạch** các bảng phase 0 rồi nạp lại.
- **Email (mã OTP, link reset, link mời):** có `SMTP_HOST` trong `.env` thì gửi thật qua SMTP (dev dùng Gmail + App Password); để trống `SMTP_HOST` thì mail được **in ra log** của terminal đang chạy API. Khi test, luôn để trống để không gửi mail thật.
- FE dùng port 3000 nên BE dùng **4000**; CORS chỉ cho `CORS_ORIGIN`.

## Test

```powershell
npm run test:e2e   # 52 test: auth, profile (kể cả avatar), workspaces/members/invitations (kể cả đăng ký từ lời mời), projects, test management (phase 1)
```

Test chạy trên **DB riêng `veriqa_test`** (`.env.test`), xoá dữ liệu trước mỗi test, không đụng DB dev. Lần đầu tạo DB test:

```powershell
psql -U postgres -c "CREATE DATABASE veriqa_test"
$env:DATABASE_URL="postgres://postgres:<pass>@localhost:5432/veriqa_test"; npm run db:migrate -- --phase 1
```

## API Phase 0

Mọi route cần đăng nhập (cookie) trừ những route ghi **public**. Mọi response đều theo một chuẩn:

```jsonc
{ "success": true,  "data": { … }, "meta": { … } }   // meta chỉ có ở API phân trang; 204 không có body
{ "success": false, "error": { "code": "EMAIL_TAKEN", "message": "…", "details": { … }, "path": "/auth/register", "timestamp": "…" } }
```

FE rẽ nhánh theo `error.code`. Lỗi validate là `VALIDATION_FAILED` với `error.details = { field: ["…"] }`. Thời gian trả về dạng ISO 8601 UTC.
`POST /auth/register` có thêm `invitationToken` (từ link mời): không cần tên workspace, tài khoản được xác thực ngay, vào thẳng workspace được mời và đăng nhập luôn.

### Auth — `/auth`

| Method | Route | Mô tả | Lỗi (`code`) |
|---|---|---|---|
| POST | `/auth/register` (public) | Tạo tài khoản, gửi mã 6 số. Đăng ký lại email **chưa xác thực** → cập nhật tên/mật khẩu, gửi mã mới (không lỗi). `workspace` tuỳ chọn: app hỏi tên workspace sau khi xác thực email (`POST /workspaces`, màn `/onboarding`) | `EMAIL_TAKEN` |
| POST | `/auth/verify-email` (public) | Nhập mã → xác minh email + đăng nhập | `INVALID_CODE` |
| POST | `/auth/verify-email/resend` (public) | Gửi mã mới | `RESEND_COOLDOWN` (429) |
| POST | `/auth/login` (public) | Email + mật khẩu (+ `remember` = 30 ngày) | `INVALID_CREDENTIALS`, `EMAIL_NOT_VERIFIED` |
| POST | `/auth/logout` (public) | Đăng xuất thiết bị này | — |
| POST | `/auth/forgot-password` (public) | Gửi link đặt lại mật khẩu | — |
| POST | `/auth/reset-password/check` (public) | Link còn hiệu lực? | `RESET_TOKEN_INVALID` |
| POST | `/auth/reset-password` (public) | Đặt mật khẩu mới, đăng xuất mọi phiên | `RESET_TOKEN_INVALID` |

### Profile — `/me`

| Method | Route | Mô tả | Lỗi |
|---|---|---|---|
| GET | `/me` | User đang đăng nhập + các workspace của họ (kèm role) | `UNAUTHENTICATED` |
| PATCH | `/me` | Sửa tên, avatar, màu, ngôn ngữ (`en`/`vi`), theme (`system`/`light`/`dark`) | — |
| PUT | `/me/password` | Đổi mật khẩu; giữ thiết bị này, đăng xuất thiết bị khác | `CURRENT_PASSWORD_INVALID`, `SAME_PASSWORD` |

### Workspaces, thành viên, lời mời

Vai trò: **owner > admin > member > viewer**. Chỉ được đổi vai trò / xoá người **có vai trò thấp hơn mình**, và chỉ gán vai trò **thấp hơn mình** (owner gán được admin; admin chỉ gán member/viewer). Không phải thành viên → `404` (không lộ workspace có tồn tại hay không).

| Method | Route | Quyền tối thiểu | Mô tả |
|---|---|---|---|
| GET | `/workspaces` | — | Workspace của tôi (workspace switcher) |
| POST | `/workspaces` | — | Tạo workspace, tôi là owner |
| GET | `/workspaces/:workspaceId` | viewer | Chi tiết + role của tôi |
| PATCH | `/workspaces/:workspaceId` | admin | Đổi tên, màu |
| DELETE | `/workspaces/:workspaceId` | owner | Xoá workspace và mọi project bên trong |
| GET | `/workspaces/:workspaceId/members` | viewer | Danh sách thành viên |
| PATCH | `/workspaces/:workspaceId/members/:userId` | admin | Đổi role (`CANNOT_MANAGE_MEMBER`) |
| DELETE | `/workspaces/:workspaceId/members/:userId` | viewer | Xoá thành viên, hoặc truyền id của mình để **rời** (`OWNER_CANNOT_LEAVE`) |
| GET | `/workspaces/:workspaceId/invitations` | admin | Lời mời đang chờ |
| POST | `/workspaces/:workspaceId/invitations` | admin | Mời qua email (mời lại = gửi lại) (`ALREADY_MEMBER`) |
| DELETE | `/workspaces/:workspaceId/invitations/:invitationId` | admin | Thu hồi lời mời |
| POST | `/invitations/check` | public | Xem trước link mời: workspace, người mời, role |
| POST | `/invitations/accept` | đã đăng nhập | Chấp nhận — email phải trùng email được mời (`INVITATION_EMAIL_MISMATCH`) |

Link mời hết hạn sau 7 ngày, dùng 1 lần, có dạng `APP_URL/invite?token=…`.

### Projects

| Method | Route | Quyền tối thiểu | Mô tả |
|---|---|---|---|
| GET | `/workspaces/:workspaceId/projects?q=&archived=` | viewer | Danh sách (dự án có sao lên đầu); `archived=true` = kho lưu trữ |
| POST | `/workspaces/:workspaceId/projects` | member | Tạo (`PROJECT_KEY_TAKEN`) |
| GET | `/projects/:projectId` | viewer | Chi tiết (`PROJECT_NOT_FOUND`, cả khi không phải thành viên) |
| PATCH | `/projects/:projectId` | member | Sửa (`OWNER_NOT_MEMBER`) |
| POST | `/projects/:projectId/archive` | member | Lưu trữ |
| POST | `/projects/:projectId/restore` | member | Khôi phục (nút "Undo") |
| DELETE | `/projects/:projectId` | admin | Xoá vĩnh viễn |
| PUT / DELETE | `/projects/:projectId/star` | viewer | Đánh sao / bỏ sao (riêng từng người) |

Project trả về có `owner { id, name, color }`, `starred` (của người đang gọi), `testCaseCount` và `automatedCount`. Key: 2–10 ký tự chữ/số, bắt đầu bằng chữ, tự viết hoa, không trùng trong workspace.

## API Phase 1 — Quản lý test case

Mọi route dưới `/projects/:projectId` (viewer đọc, member ghi; không phải thành viên → `PROJECT_NOT_FOUND`).

| Method | Route | Quyền tối thiểu | Mô tả |
|---|---|---|---|
| GET | `/suites` | viewer | Toàn bộ suite, danh sách phẳng (`parentId`, `position`, `caseCount`) — FE tự dựng cây |
| POST | `/suites` | member | Tạo suite, có thể nằm trong suite khác (`SUITE_NOT_FOUND`) |
| PATCH | `/suites/:suiteId` | member | Đổi tên/mô tả, chuyển chỗ, đổi thứ tự (`SUITE_CYCLE`) |
| DELETE | `/suites/:suiteId` | member | Xoá suite và suite con; test case được giữ lại, không còn suite |
| GET | `/test-cases?q=&suiteId=&status=&priority=&type=&lastResult=&tags=&automated=&ownerId=&sort=&order=&page=&pageSize=` | viewer | Tìm, lọc, sort, phân trang ở server. Bộ lọc nhiều giá trị cách nhau bằng dấu phẩy; `suiteId` gồm cả suite con, `suiteId=none` = chưa có suite; `meta = { page, pageSize, total }`, `pageSize` ≤ 200 |
| POST | `/test-cases` | member | Tạo, đánh số `<KEY>-<n>` (`OWNER_NOT_MEMBER`, `SUITE_NOT_FOUND`) |
| GET | `/test-cases/:caseId` | viewer | Chi tiết kèm `steps` (`TEST_CASE_NOT_FOUND`) |
| PATCH | `/test-cases/:caseId` | member | Sửa; gửi `steps` / `tags` là thay cả danh sách. Mỗi lần có thay đổi thật thì thêm 1 phiên bản lịch sử |
| DELETE | `/test-cases/:caseId` | member | Xoá mềm |
| POST | `/test-cases/:caseId/restore` | member | Khôi phục (nút "Undo") |
| GET | `/test-cases/:caseId/revisions` | viewer | Lịch sử: version, trường đã đổi, ai đổi, khi nào, snapshot |
| POST | `/test-cases/bulk` | member | `{ ids, patch: { status, priority, type, suiteId, ownerId, automated, addTags, removeTags } }` → `{ updated }` |
| POST | `/test-cases/bulk-delete` | member | `{ ids }` → `{ deleted }`; id ngoài project bị bỏ qua |
| POST | `/test-cases/import` | member | `{ suiteId?, cases: [...] }` (≤ 1000 dòng FE đã đọc từ CSV/Excel), tất cả hoặc không gì cả → `{ created, ids }` |
| GET | `/test-cases/stats` | viewer | Đếm case: `total`, `automated`, `byResult`, `byStatus` (1 query) |
| GET | `/tags` | viewer | Tag của project kèm `caseCount` |

Giá trị enum: priority `critical·high·medium·low`, type `functional·regression·smoke·api·ui·e2e·performance·security`,
status `draft·in_review·active·deprecated`, format `steps·markdown·gherkin` (Markdown/Gherkin nằm trong `body`),
lastResult `passed·failed·flaky·skipped·not_run` (phase 3 mới cập nhật). Tag không phân biệt hoa thường, tối đa 20 tag/case.

### Health
`GET /health` (public, luôn trả 200 — đọc `status`): `operational | degraded | down` tổng và từng phần `api`, `database`
(`latencyMs`), `email` (`delivery: smtp | log`). Không lộ host, key hay config. FE trang `/status` gọi mỗi 30 giây.

### Bảo mật
- Mật khẩu hash bằng scrypt.
- Cookie phiên là `httpOnly`, `SameSite=Lax`, và `Secure` khi chạy production.
- DB chỉ lưu **HMAC** của token phiên, mã OTP, link reset và link mời.
- Mã OTP hết hạn sau 10 phút, sai 5 lần thì mã bị huỷ. Link reset hết hạn sau 30 phút và chỉ dùng được 1 lần.
- Giới hạn 10 request/phút/IP cho mỗi route đăng nhập, đăng ký, quên mật khẩu.
- Login trả lỗi giống nhau và mất thời gian như nhau dù sai email hay sai mật khẩu.
- Mật khẩu cần 8+ ký tự và ít nhất 2 trong 3: chữ hoa và thường, số, ký hiệu (khớp thanh độ mạnh trên FE).

## Kiến trúc

Phụ thuộc đi một chiều: **Controller → Service → Repository → DB**.

| Tầng / pattern | Ở đâu | Quy tắc |
|---|---|---|
| **Module** theo tính năng | `src/modules/<feature>/` | Tự chứa controller, service, repository; chỉ `export` thứ module khác cần |
| **Controller** | `*/http/*.controller.ts`, `*.controller.ts` | Chỉ HTTP: nhận DTO, gọi **1** hàm service. Không có logic |
| **DTO + validation** | `*/dto/`, `*.dto.ts` | class-validator; field lạ bị từ chối |
| **Service** (use case) | `*/services/`, `*.service.ts` | Mỗi service 1 trách nhiệm; `AuthService` là **Facade** |
| **Repository** | `*/repositories/`, `*.repository.ts` | Nơi **duy nhất** viết query Drizzle; mọi hàm nhận `db?: Executor` để chạy trong transaction |
| **Unit of Work** | `db/database.module.ts` | `uow.run(async (tx) => { … })` gộp nhiều repository vào 1 transaction |
| **Policy + Guard** (phân quyền) | `workspaces/roles.ts`, `WorkspaceAccessService`, `WorkspaceRoleGuard`, `ProjectAccessGuard` | Khai báo quyền bằng `@RequireRole('admin')`; guard kiểm tra và gắn `@CurrentMembership()` |
| **Port & Adapter** (DI) | `Mailer` ← `SmtpMailer` (có `SMTP_HOST`) / `ConsoleMailer`; `PasswordHasher` ← `ScryptPasswordHasher` | Service phụ thuộc lớp trừu tượng; test thay `Mailer` bằng `CapturingMailer` |
| **Factory** lỗi | `*.errors.ts` | Mã lỗi tập trung, trả `AppException { code, message }` |
| **Typed config** | `config/*.config.ts` (`registerAs`, nạp global) | Không đọc `process.env` rải rác |
| **Decorator** | `common/auth.decorators.ts` | `@Public()`, `@CurrentUser()`; `SessionGuard` global: mặc định mọi route cần đăng nhập |

```
src/
  main.ts · app.module.ts · app.setup.ts      khởi động, module gốc, cấu hình chung (pipe, cookie, CORS, Swagger)
  common/        app.exception.ts · auth.decorators.ts
  config/        auth.config.ts
  db/            database.module.ts (Pool, Drizzle, UnitOfWork) · schema.ts + relations.ts (SINH TỰ ĐỘNG) · types.ts
  modules/
    security/    token.service (random + HMAC) · password-hasher (port + scrypt) · password-policy
    mail/        mailer (port + ConsoleMailer) · smtp-mailer · mail-templates
    users/       users.repository
    auth/        http/ (controller, session.guard, session-cookie) · dto/ · services/ (auth facade, session,
                 email-verification, password-reset) · repositories/ (sessions, verification-tokens) · auth.errors
    profile/     profile.controller · profile.service · profile.dto · profile.errors
    workspaces/  http/ (workspaces, members, invitations controllers + workspace-role.guard) · dto/ ·
                 services/ (workspaces, members, invitations, workspace-access) ·
                 repositories/ (workspaces, members, invitations) · roles.ts · workspaces.errors
    projects/    http/ (projects controllers + project-access.guard) · dto/ · projects.service · projects.repository · projects.errors
db/migrations/   SQL theo phase (nguồn sự thật của schema)
db/seed/         phase0.ts — dữ liệu mẫu
scripts/         migrate.ts · pull.ts · seed.ts
test/            *.e2e-spec.ts · test-app.ts (app + CapturingMailer + signUp + reset DB)
```

**Thêm tính năng mới:** tạo `modules/<feature>/` gồm repository (query) → service (nghiệp vụ) → `http/` controller + `dto/` → `<feature>.module.ts`; khai báo quyền bằng `@RequireRole`; import vào `AppModule`; viết e2e trong `test/`.

## Database-first, thêm bảng theo từng phase

Nguồn sự thật là các file SQL trong `db/migrations`, mỗi phase của ROADMAP một file:

| File | Phase | Nội dung |
|---|---|---|
| `0000_foundation.sql` | 0 | users, accounts, sessions, verification_tokens, workspaces, members, invitations, projects, stars, counters |
| `0001_test_management.sql` | 1 | suites, test_cases, test_steps, tags, revisions |
| `0002_requirements_ai.sql` | 2 | requirements, acceptance criteria, traceability, AI settings, ai_jobs, AI test generator |
| `0003_executions.sql` | 3 | api_tokens, test_runs, test_results, attachments, view `project_stats` |
| `0004_failure_analysis.sql` | 4 | failure clusters, flaky/quarantine, AI assistant |
| `0005_integrations.sql` | 5 | integrations, Notion/Testomat fields, MCP, notifications, audit_log |
| `0006_automation.sql` | 6 | repositories, pull_requests, scripts |
| `0007_pr_impact.sql` | 7 | PR impact analysis |
| `0008_self_healing.sql` | 8 | healing policies, heal events, candidates |
| `0009_visual_regression.sql` | 9 | baselines, snapshots, diff regions, masks |
| `0010_explorer_billing.sql` | 10 | AI Explorer, subscriptions |

```powershell
npm run db:migrate -- --phase 1   # áp các file còn thiếu tới phase 1
npm run db:pull                   # sinh lại src/db/schema.ts + relations.ts từ DB
npm run db:status                 # file nào đã áp / chưa áp
```

- **Không sửa file đã áp.** Đổi schema thì thêm file mới (vd. `0001a_add_case_estimate.sql`).
- Mỗi file chạy trong 1 transaction và được ghi vào `schema_migrations`; lỗi thì rollback cả file.
- `src/db/schema.ts`, `relations.ts` là file **sinh tự động**, không sửa tay.
