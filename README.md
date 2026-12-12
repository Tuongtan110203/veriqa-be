# Veriqa — Backend

API cho Veriqa. Frontend (Next.js) nằm riêng ở `D:\Veriqa\Veriqa-FE`. Việc còn lại: `HANDOVER.md`; triển khai: `DEPLOY.md`.

**Stack:** NestJS 11 · PostgreSQL 18+ · Drizzle ORM (database-first) · TypeScript · Swagger

## Chạy local

```powershell
npm install
Copy-Item .env.example .env      # điền mật khẩu Postgres + AUTH_SECRET
npm run db:migrate -- --phase 9999  # tạo mọi bảng
npm run db:seed                  # (tuỳ chọn) nạp dữ liệu mẫu giống prototype FE
npm run start:dev                # API http://localhost:4000 · Swagger http://localhost:4000/swagger
```

- **Swagger UI:** http://localhost:4000/swagger. Gọi `POST /auth/login` xong, trình duyệt tự giữ cookie `veriqa_session` cho các lệnh sau.
- **Dữ liệu mẫu** (`npm run db:seed`): 6 user (vd. `linh.nguyen@auroralabs.io`), 3 workspace (Aurora Labs, VinaTech QA Guild, Personal), 6 project. Mọi user dùng chung mật khẩu trong `SEED_PASSWORD` (mặc định ghi trong `db/seed/phase0.ts`). Lệnh seed **xoá sạch** các bảng phase 0 rồi nạp lại.
- **Email (mã OTP, link reset, link mời):** có `SMTP_HOST` trong `.env` thì gửi thật qua SMTP (dev dùng Gmail + App Password); để trống `SMTP_HOST` thì mail được **in ra log** của terminal đang chạy API. Khi test, luôn để trống để không gửi mail thật.
- FE dùng port 3000 nên BE dùng **4000**; CORS chỉ cho `CORS_ORIGIN`.

## Test

```powershell
npm run test:e2e   # toàn bộ e2e: mỗi module một file trong test/, có test quét quyền của mọi route
```

Test chạy trên **DB riêng `veriqa_test`** (`.env.test`), xoá dữ liệu trước mỗi test, không đụng DB dev. Lần đầu tạo DB test:

```powershell
psql -U postgres -c "CREATE DATABASE veriqa_test"
$env:DATABASE_URL="postgres://postgres:<pass>@localhost:5432/veriqa_test"; npm run db:migrate -- --phase 9999
```

## Quy ước chung và API Phase 0

Danh sách đầy đủ, luôn đúng với code: Swagger `/swagger`.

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

## API Phase 2 — Requirement + AI sinh test

Cài đặt AI theo workspace (`/workspaces/:workspaceId/ai-settings`) và requirement dưới `/projects/:projectId`.
Mọi lần gọi AI đi qua bảng `ai_jobs` (model, token, chi phí USD); hạn mức tháng = tổng `cost_usd` của tháng hiện tại.

| Method | Route | Quyền tối thiểu | Mô tả |
|---|---|---|---|
| GET | `/workspaces/:id/ai-status` | viewer | `{ ready }` — AI dùng được chưa. Model, key, ngân sách do platform đặt trong `.env`, workspace không chỉnh |
| GET | `/requirements` | viewer | Danh sách kèm `criteriaCount`, `coveredCount`, `linkedCaseCount` |
| POST | `/requirements` | member | `multipart/form-data`: `file` (PDF/DOCX/TXT/MD ≤ 20 MB), `title?`, `autoAnalyze?` (mặc định true). Trích text (≤ 400K ký tự) rồi phân tích nền (`UNSUPPORTED_FILE`, `UNREADABLE_FILE`, `EMPTY_DOCUMENT`, `DOCUMENT_TOO_LONG`). AI chưa cài → vẫn lưu, `status: pending`, `error` nói lý do |
| GET | `/requirements/:id` | viewer | Chi tiết + `criteria` (`covered`, `testCaseIds`) + `linkedCases` + `contentText` |
| PATCH / DELETE | `/requirements/:id` | member | Đổi tên/module · xoá (test case giữ lại, chỉ mất liên kết) |
| POST | `/requirements/:id/analyze` | member | Phân tích lại ở nền → poll `GET` (`ANALYSIS_RUNNING`, `AI_NOT_CONFIGURED`, `AI_BUDGET_EXCEEDED`) |
| PUT / DELETE | `/requirements/:id/test-cases/:caseId` | member | Liên kết thủ công `{ criteria: ['AC1'] }` / bỏ liên kết (`CRITERION_NOT_FOUND`, `TEST_CASE_NOT_FOUND`) |
| POST | `/requirements/:id/generations` | member | `{ kinds?, maxCases? (1–100, mặc định 12), instructions? }` → sinh scenario + case ở nền (`REQUIREMENT_NOT_ANALYZED`) |
| GET | `/requirements/:id/generations` | viewer | 20 lần sinh gần nhất |
| GET | `/generations/:id` | viewer | Trạng thái + `scenarios` + `cases` (confidence 0–1, criteriaCodes, steps, testData) |
| POST | `/generations/:id/review` | member | `{ accept?, reject?, restore?, suiteId?, status? }` — accept tạo test case thật (tag `ai-generated`) và liên kết requirement + criteria; tất cả hoặc không gì cả (`GENERATED_CASE_ACCEPTED`, `GENERATION_NOT_READY`) |

Key AI **chỉ nằm trên server** (`.env`): `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`; model chạy = `AI_MODEL` /
`AI_LIGHT_MODEL` (trống hoặc hãng chưa có key → model tốt nhất của hãng có key); `AI_MONTHLY_BUDGET_USD` = trần chi phí
mỗi workspace mỗi tháng. Client không chọn gì. Danh mục model + giá ở `src/modules/ai/catalog.ts` (do mình
cập nhật). Sinh test chạy 2 bước: 1 lời gọi lập dàn ý (scenario + tiêu đề từng case), rồi viết case theo lô ≤ 3 tiêu đề, song song tối đa 6 lô; lời gọi OpenAI/Gemini bị 429/5xx tự chờ rồi thử lại (tối đa 4 lần, chờ ≤ 60 s; "limit: 0" báo lỗi ngay).
e2e thay `LlmClient` bằng `ScriptedLlm` nên không gọi mạng. Job đang chạy khi server tắt bị đánh `failed` lúc khởi
động lại. Các route gọi AI giới hạn 10 request/phút/IP.

### Health
`GET /health` (public, luôn trả 200 — đọc `status`): `operational | degraded | down` tổng và từng phần `api`, `database`
(`latencyMs`), `email` (`delivery: smtp | log`; có SMTP thì đăng nhập thử máy chủ, không gửi thư, nhớ kết quả 5 phút — `down` nếu không được). Không lộ host, key hay config. FE trang `/status` gọi mỗi 30 giây.

### Bảo mật
- Mật khẩu hash bằng scrypt.
- Cookie phiên là `httpOnly`, `SameSite=Lax`, và `Secure` khi chạy production.
- DB chỉ lưu **HMAC** của token phiên, mã OTP, link reset và link mời.
- Mã OTP hết hạn sau 10 phút, sai 5 lần thì mã bị huỷ. Link reset hết hạn sau 30 phút và chỉ dùng được 1 lần.
- Giới hạn 10 request/phút/IP cho mỗi route đăng nhập, đăng ký, quên mật khẩu.
- Login trả lỗi giống nhau và mất thời gian như nhau dù sai email hay sai mật khẩu.
- Mật khẩu cần 8+ ký tự và ít nhất 2 trong 3: chữ hoa và thường, số, ký hiệu (khớp thanh độ mạnh trên FE).

## API Phase 5 — MCP Server

| Method | Route | Quyền | Ghi chú |
|---|---|---|---|
| POST | `/mcp` | API token có scope `mcp:read` / `mcp:run` / `mcp:write` | MCP Streamable HTTP (JSON-RPC, không bọc envelope). `GET`/`DELETE` → 405 |
| GET | `/workspaces/:workspaceId/mcp` | member | bật/tắt, mức quyền, tool bị tắt, danh sách tool |
| PATCH | `/workspaces/:workspaceId/mcp` | admin | `{ enabled?, permission?: read\|run\|write, disabledTools? }` |
| GET | `/workspaces/:workspaceId/mcp/activity` | admin | lịch sử gọi tool (phân trang) |

Quyền thực tế = mức thấp nhất của: cài đặt workspace, scope của token, role hiện tại của người tạo token (viewer chỉ đọc).
Mặc định tắt. Kết nối từ Claude Code:

```bash
claude mcp add --transport http veriqa http://localhost:4000/mcp --header "Authorization: Bearer vq_live_..."
```

## API Phase 5 — Bug & Slack

| Method | Route | Quyền | Ghi chú |
|---|---|---|---|
| GET | `/projects/:projectId/bugs` | member của workspace | lọc `q, status, severity, assignee, resultId, clusterId, testCaseId`, phân trang |
| POST | `/projects/:projectId/bugs` | member+ | tạo bug; có `resultId`/`clusterId` thì tự điền tiêu đề, mô tả |
| GET / PATCH / DELETE | `/projects/:projectId/bugs/:bugId` | xem: mọi member · sửa: member+ · xoá: người tạo hoặc admin | |
| POST / DELETE | `/projects/:projectId/bugs/:bugId/comments[/:commentId]` | member+ (xoá: tác giả hoặc admin) | |
| GET / PUT / DELETE | `/workspaces/:workspaceId/slack` | xem: member · đổi: admin | chỉ nhận `https://hooks.slack.com/services/…`, không trả lại URL |
| POST | `/workspaces/:workspaceId/slack/test` | admin | gửi tin thử |

Run kết thúc với trạng thái `failed` (thủ công hoặc CI) sẽ báo vào Slack. Slack lỗi không làm hỏng run.

## Các API còn lại

| Nhóm | Đường dẫn | Ghi chú |
|---|---|---|
| Test run, kết quả, báo cáo | `/projects/:id/runs` | chạy tay và từ CI; file bằng chứng lưu R2 hoặc thư mục local |
| Nhận kết quả CI | `/ingest/projects/:id/runs` | API token, dùng bởi `@veriqa-digiex/playwright-reporter` |
| Kết nối CI / GitHub / Notion | `/projects/:id/ci-connection`, `/workspaces/:id/github`, `/notion` | cấu hình cần admin |
| Phân tích lỗi, flaky, trợ lý AI | `/projects/:id/failures`, `/flaky-tests`, `/workspaces/:id/assistant` | hỏi trợ lý cần member (tốn ngân sách AI) |
| Automation scripts | `/projects/:id/scripts` | sinh script, mở pull request |
| PR impact | `/projects/:id/pull-requests`, `POST /webhooks/github/:projectId` | webhook xác thực bằng chữ ký HMAC |
| Self-healing | `/projects/:id/healing` | |
| Visual regression | `/projects/:id/visual` | có lịch kiểm tra website |
| AI Explorer | `/projects/:id/explorer` | |
| Thông báo | `/workspaces/:id/inbox` | chuông, số ở menu, tuỳ chọn nhận trong app / email |
| Dữ liệu cá nhân | `GET /me/export`, `DELETE /me` | |

## Kiến trúc

Phụ thuộc đi một chiều: **Controller → Service → Repository → DB**.

| Tầng / pattern | Ở đâu | Quy tắc |
|---|---|---|
| **Module** theo tính năng | `src/modules/<feature>/` | Tự chứa controller, service, repository; chỉ `export` thứ module khác cần |
| **Controller** | `<feature>/controllers/*.controller.ts` | Chỉ HTTP: nhận DTO, gọi **1** hàm service. Không có logic |
| **Guard** | `<feature>/guards/*.guard.ts` | Xác thực / phân quyền trước khi vào controller |
| **DTO + validation** | `<feature>/dto/*.dto.ts` | class-validator; field lạ bị từ chối |
| **Service** (use case) | `<feature>/services/*.service.ts` | Mỗi service 1 trách nhiệm; `AuthService` là **Facade** |
| **Repository** | `<feature>/repositories/*.repository.ts` | Nơi **duy nhất** viết query Drizzle; mọi hàm nhận `db?: Executor` để chạy trong transaction |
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
    <feature>/   controllers/ · services/ · repositories/ · dto/ · guards/ · <feature>.errors.ts · <feature>.module.ts
    users/       repositories/ (users)
    auth/        controllers/ (auth) · guards/ (session) · session-cookie.ts · dto/ · services/ (auth facade, session,
                 email-verification, password-reset) · repositories/ (sessions, verification-tokens) · auth.errors
    profile/     controllers/ · services/ · dto/ · profile.errors  (dùng users.repository)
    workspaces/  controllers/ (workspaces, members, invitations) · guards/ (workspace-role) · dto/ ·
                 services/ (workspaces, members, invitations, workspace-access) ·
                 repositories/ (workspaces, members, invitations) · roles.ts · workspaces.errors
    projects/    controllers/ · guards/ (project-access) · dto/ · services/ · repositories/ · projects.errors
    test-management/ controllers/ (suites, test-cases) · dto/ · services/ (suites, test-cases) ·
                 repositories/ (suites, test-cases, tags, revisions) · test-management.errors
    health/      controllers/ · services/ · repositories/
db/migrations/   SQL theo phase (nguồn sự thật của schema)
db/seed/         phase0.ts — dữ liệu mẫu
scripts/         migrate.ts · pull.ts · seed.ts
test/            *.e2e-spec.ts · test-app.ts (app + CapturingMailer + signUp + reset DB)
```

**Thêm tính năng mới:** tạo `modules/<feature>/` gồm `repositories/` (query) → `services/` (nghiệp vụ) → `controllers/` + `dto/` (+ `guards/`) → `<feature>.module.ts`; khai báo quyền bằng `@RequireRole`; import vào `AppModule`; viết e2e trong `test/`.

## Database-first, thêm bảng theo từng phase

Nguồn sự thật là các file SQL trong `db/migrations`, mỗi phase của ROADMAP một file:

| File | Phase | Nội dung |
|---|---|---|
| `0000_foundation.sql` | 0 | users, accounts, sessions, verification_tokens, workspaces, members, invitations, projects, stars, counters |
| `0001_test_management.sql` | 1 | suites, test_cases, test_steps, tags, revisions |
| `0002_requirements_ai.sql` | 2 | requirements, acceptance criteria, traceability, AI settings, ai_jobs, AI test generator |
| `0002b_ai_custom_endpoint.sql` | 2 | `base_url` cho BYOK qua cổng tương thích API Claude (đã bỏ ở 0002c) |
| `0002c_ai_server_keys.sql` | 2 | bỏ BYOK: key chỉ ở server; model lưu dạng `hãng:model` |
| `0002d_drop_gateway_models.sql` | 2 | bỏ provider gateway (vcodex): workspace đang chọn `gateway:*` quay về model mặc định |
| `0002e_drop_workspace_ai_settings.sql` | 2 | bỏ bảng `workspace_ai_settings`: model + ngân sách do platform đặt trong env |
| `0002a_ai_key_as_text.sql` | 2 | key BYOK lưu dạng text đã mã hoá (drizzle-kit không đọc được `bytea`) |
| `0003_executions.sql` | 3 | test_runs (manual + CI), test_results (case snapshot), result_steps, result_attachments (R2), result_comments, api_tokens, `test_result` + blocked/retest, view `project_stats` |
| `0003a_workspace_logo_user_timezone.sql` | 3 | `workspaces.logo_key`, `users.timezone` |
| `0004_failure_analysis.sql` | 4 | failure clusters, flaky/quarantine, AI assistant |
| `0005_integrations.sql` | 5 | integrations, Notion/Testomat fields, MCP, notifications, audit_log |
| `0006_automation.sql` | 6 | repositories, pull_requests, scripts |
| `0007_pr_impact.sql` | 7 | PR impact analysis |
| `0008_self_healing.sql` | 8 | healing policies, heal events, candidates |
| `0009_visual_regression.sql` | 9 | baselines, snapshots, diff regions, masks |
| `0010_explorer.sql` | 10 | AI Explorer sessions, steps, findings, proposed cases |
| `0011_schedules_and_auto_scan.sql`, `0011a` | 11 | scheduled visual checks, healing auto scan, PR webhooks |

```powershell
npm run db:migrate -- --phase 1   # áp các file còn thiếu tới phase 1
npm run db:pull                   # sinh lại src/db/schema.ts + relations.ts từ DB
npm run db:status                 # file nào đã áp / chưa áp
```

- **Không sửa file đã áp.** Đổi schema thì thêm file mới (vd. `0001a_add_case_estimate.sql`).
- Mỗi file chạy trong 1 transaction và được ghi vào `schema_migrations`; lỗi thì rollback cả file.
- `src/db/schema.ts`, `relations.ts` là file **sinh tự động**, không sửa tay.
