# Veriqa — Phân quyền (RBAC), gói billing và cách đăng nhập

Tài liệu này được lập từ code ngày 2026-12-19 (`src/modules/**/controllers`, `workspaces/roles.ts`, `workspaces/plans.ts`).
Khi đổi quyền của một route, sửa cả file này. Test `test/permissions.e2e-spec.ts` đi qua mọi route trong Swagger
nên route ghi thiếu `@RequireRole` sẽ làm test đỏ.

## 1. Vai trò

Thứ bậc: **owner > admin > member > viewer**. Không phải thành viên → luôn trả **404** (không phải 403), để không dò được id.

| Vai trò | Ý nghĩa |
|---|---|
| owner | Người tạo workspace. Duy nhất được xoá workspace. Không thể được gán qua API mời/đổi role. |
| admin | Quản trị: thành viên, tích hợp, API token, billing, cấu hình CI/GitHub/Slack/MCP/Notion. |
| member | Người chỉnh sửa: tạo/sửa test case, chạy test, báo bug, dùng AI. Tính tiền theo "editor". |
| viewer | Chỉ xem (không chat với trợ lý AI vì tốn ngân sách). Miễn phí, không tính vào số editor. |

### Quyền theo project (gói Business, `project_members`)

- owner/admin của workspace luôn thấy và làm được mọi thứ ở mọi project; không đổi được.
- Với member/viewer, admin có thể đặt role **khác** ở từng project: `owner|admin|member|viewer` hoặc `none`
  (`PUT /projects/:projectId/members/:userId`). `none` = ẩn project: các route của project trả 404, không hiện trong
  danh sách, analytics, notifications, ngữ cảnh trợ lý AI.
- Trong project, role **hiệu lực** (`ProjectAccessGuard`) thay cho role workspace. MCP và job nền dùng cùng role hiệu lực.

## 2. Ma trận quyền theo chức năng

`✓` làm được, `—` không. Cột là role tối thiểu (viewer ⊂ member ⊂ admin ⊂ owner, role cao hơn làm được mọi thứ role thấp làm).

| Chức năng | viewer | member | admin | owner |
|---|:-:|:-:|:-:|:-:|
| **Workspace** | | | | |
| Xem workspace, danh sách thành viên, lời mời đang mở | ✓ | ✓ | ✓ | ✓ |
| Đổi tên/màu, logo workspace | — | — | ✓ | ✓ |
| Xoá workspace | — | — | — | ✓ |
| Mời thành viên | — | — | ✓ (mời member/viewer) | ✓ (mời cả admin) |
| Đổi role / xoá thành viên | — | — | ✓ chỉ với người **cấp thấp hơn** mình, sang role **thấp hơn** mình | ✓ |
| Tự rời workspace | ✓ | ✓ | ✓ | (phải chuyển/xoá workspace) |
| **Billing** | | | | |
| Xem gói hiện tại, bảng gói, mức dùng | ✓ | ✓ | ✓ | ✓ |
| Dùng thử Business 14 ngày, tạo đơn nâng cấp (SePay), đồng bộ/huỷ đơn | — | — | ✓ | ✓ |
| **Project** | | | | |
| Xem project, test plan, môi trường, trạng thái tuỳ chỉnh | ✓ | ✓ | ✓ | ✓ |
| Tạo/sửa/lưu trữ/khôi phục project | — | — | ✓ | ✓ |
| Cấu hình project (trạng thái tuỳ chỉnh), shared steps, test plans, môi trường | — | ✓ | ✓ | ✓ |
| Xoá vĩnh viễn project | — | — | ✓ | ✓ |
| Đặt role theo project, cấu hình Jira/Linear | — | — | ✓ | ✓ |
| **Test management** | | | | |
| Xem/tìm/xuất test case, suite, tag, lịch sử sửa (History) | ✓ | ✓ | ✓ | ✓ |
| Tạo/sửa/xoá/khôi phục test case, suite, tag, import, bulk, restore revision | — | ✓ | ✓ | ✓ |
| **Requirements & AI sinh test** | | | | |
| Xem requirement, kết quả sinh test | ✓ | ✓ | ✓ | ✓ |
| Upload/sửa requirement, phân tích, sinh test, duyệt case, import Notion | — | ✓ | ✓ | ✓ |
| Kết nối/ngắt Notion của workspace | — | — | ✓ | ✓ |
| **Test execution** | | | | |
| Xem run, kết quả, bình luận, log hoạt động (Activity), báo cáo, file evidence | ✓ | ✓ | ✓ | ✓ |
| Tạo run, đánh dấu pass/fail, upload evidence, bình luận, complete/reopen, rerun, chia sẻ báo cáo | — | ✓ | ✓ | ✓ |
| Xoá run | — | chỉ run **mình tạo** | ✓ mọi run | ✓ |
| Kết nối CI (GitHub Actions) của project, tạo workflow PR | — | — | ✓ | ✓ |
| Chạy workflow trên GitHub từ Veriqa, đặt/sửa/xoá lịch chạy, cài báo cáo test | — | ✓ | ✓ | ✓ |
| Nhập kết quả từ file JUnit XML | — | ✓ | ✓ | ✓ |
| Kết nối GitHub của workspace (token/OAuth) | — | — | ✓ | ✓ |
| **Bug** | | | | |
| Xem bug | ✓ | ✓ | ✓ | ✓ |
| Tạo/sửa bug, bình luận, đính kèm | — | ✓ | ✓ | ✓ |
| **AI** | | | | |
| Xem phân tích lỗi (failure cluster), flaky | ✓ | ✓ | ✓ | ✓ |
| Chạy phân tích lỗi, quarantine test | — | ✓ | ✓ | ✓ |
| Chat với trợ lý AI, đánh giá câu trả lời | — | ✓ | ✓ | ✓ |
| Xem các câu trả lời đã đánh giá của cả workspace | — | — | ✓ | ✓ |
| **Tự động hoá** | | | | |
| Xem script, đề xuất healing, ảnh visual, kết quả Explorer, PR | ✓ | ✓ | ✓ | ✓ |
| Sinh/sửa/duyệt script, mở PR, chạy script | — | ✓ | ✓ | ✓ |
| PR Impact: đồng bộ, phân tích, comment, đặt status | — | ✓ | ✓ | ✓ |
| PR Impact: webhook GitHub | — | — | ✓ | ✓ |
| Self-Healing: scan, duyệt/từ chối, verify | — | ✓ | ✓ | ✓ |
| Self-Healing: đổi policy (off / suggest / auto_apply) | — | — | ✓ | ✓ |
| Visual: chụp, duyệt baseline, vùng bỏ qua, kiểm tra site | — | ✓ | ✓ | ✓ |
| Visual: tài khoản đăng nhập của site theo dõi | — | — | ✓ | ✓ |
| AI Explorer: chạy, dừng, tạo bug/test từ finding | — | ✓ | ✓ | ✓ |
| **Tích hợp** | | | | |
| Xem trạng thái Slack, MCP, GitHub, Notion | ✓ | ✓ | ✓ | ✓ |
| Kết nối/ngắt Slack, chọn gửi mọi run hay chỉ run lỗi, bật/tắt MCP, xem log MCP | — | — | ✓ | ✓ |
| Xem danh sách API token | — | ✓ | ✓ | ✓ |
| Tạo/thu hồi API token | — | — | ✓ | ✓ |
| Xem Dashboard, Analytics, thông báo, tuỳ chọn thông báo | ✓ | ✓ | ✓ | ✓ |
| **Cá nhân** (mọi người dùng đã đăng nhập) | | | | |
| Sửa hồ sơ, đổi mật khẩu, xuất dữ liệu, xoá tài khoản | ✓ | ✓ | ✓ | ✓ (không xoá được khi còn sở hữu workspace có người khác) |

### Không dùng session: token cho máy

| Đường vào | Xác thực | Quyền |
|---|---|---|
| CI reporter (`/ingest/...`) | API token `vq_live_…` + scope | Chỉ ghi kết quả test của project đó |
| MCP (`POST /mcp`) | API token hoặc OAuth (MCP OAuth chỉ admin) | `min(cài đặt MCP của workspace, scope token, role hiện tại của người tạo token)`; scope `mcp:read` / `mcp:run` / `mcp:write` |
| Webhook GitHub / SePay | HMAC / header Apikey | Không có role |
| Link chia sẻ báo cáo run | Token ký HMAC trong URL | Chỉ đọc đúng một run |

Token chỉ lưu dạng HMAC, không lưu bản gốc.

## 3. Gói billing và chức năng của từng gói

Nguồn: `src/modules/workspaces/plans.ts`. Từ 2026-12-19 giá **cố định cho cả workspace**, không nhân theo số editor (đơn hàng vẫn ghi số editor lúc mua, chỉ để tham khảo). Gói Free vẫn giới hạn 3 editor; viewer luôn miễn phí.

| | Free | Team | Business | Enterprise |
|---|---|---|---|---|
| Giá / tháng, **cố định cho cả workspace** | 0 ₫ | 29.000 ₫ | 59.000 ₫ | liên hệ |
| Giá trả theo năm (= 10 tháng) | — | 290.000 ₫ | 590.000 ₫ | liên hệ |
| Số editor | tối đa 3 | không giới hạn | không giới hạn | không giới hạn |
| Project | 1 | 10 | không giới hạn | không giới hạn |
| Test case | 300 | 5.000 | không giới hạn | không giới hạn |
| Lượt AI / tháng (cả workspace) | 10 | 300 | 1.000 | không giới hạn |
| Lưu kết quả | 14 ngày | 90 ngày | 365 ngày | thoả thuận |
| Dung lượng file | 1 GB | 20 GB | 100 GB | không giới hạn |
| Test case, chạy tay, bug, reporter CI, nhập JUnit XML, import/export | ✓ | ✓ | ✓ | ✓ |
| AI sinh test, phân tích lỗi, trợ lý AI | ✓ | ✓ | ✓ | ✓ |
| GitHub, Slack, Notion, MCP, API token | — | ✓ | ✓ | ✓ |
| Hẹn giờ chạy test, báo cáo test | — | ✓ | ✓ | ✓ |
| Automation Scripts, PR Impact | — | ✓ | ✓ | ✓ |
| Self-Healing, Visual Regression, AI Explorer | — | — | ✓ | ✓ |
| Phân quyền theo project (kể cả ẩn project) | — | — | ✓ | ✓ |
| SSO | — | — | — | ✓ |

Một lượt AI = 1 lần sinh test/phân tích; 1 câu hỏi trợ lý = 0,2 lượt; 1 lần AI Explorer = 10 lượt.
Gói trả phí hết hạn (`plan_expires_at`) tự coi như **Free**. Mỗi workspace dùng thử Business 14 ngày **một lần**.

### Hiện trạng thực thi (đọc kỹ trước khi mở bán)

- **Đang chặn thật** (trả lỗi `PLAN_LIMIT_REACHED`): số editor (khi mời / đổi role), số project, số test case, lượt AI, dung lượng upload.
  Test e2e tắt chặn mặc định (`ENFORCE_PLAN_LIMITS=true` để bật).
- **Chưa chặn**: các cờ tính năng (`integrations`, `automation`, `prImpact`, `selfHealing`, `visualRegression`,
  `aiExplorer`, `projectRoles`, `sso`) mới chỉ nằm trong bảng gói; không route nào kiểm tra. Workspace Free vẫn dùng được
  Self-Healing, Slack, v.v. Cần thêm một guard `@RequireFeature(...)` trước khi bán theo bảng trên.
- `retentionDays` đã khai báo nhưng chưa có job xoá dữ liệu cũ.

## 4. Đăng nhập: JWT trong cookie httpOnly + kiểm tra phiên trong DB

Từ 2026-12-19 cookie `veriqa_session` chứa một **JWT HS256** (claims: `sub` = user id, `sid` = id phiên ngẫu nhiên, `iat`, `exp`),
ký bằng khoá dẫn xuất từ `AUTH_SECRET`. Mỗi request server làm hai bước: (1) kiểm chữ ký, `alg = HS256`, `exp`; (2) tra `sid`
trong bảng `sessions` (chỉ lưu HMAC của `sid`) và `sub` phải khớp chủ phiên.

Vì sao không dùng JWT "thuần" (không tra DB): token tự hợp lệ đến khi hết hạn nên không đăng xuất tức thì, không đá được máy cũ
khi đăng nhập máy mới (yêu cầu 1 tài khoản 1 phiên), và role/membership cũ còn hiệu lực. Bước 2 giữ các tính chất đó; chữ ký JWT
cho phép loại ngay token giả hoặc bị sửa mà không đụng DB.

Vì sao cookie `httpOnly` chứ không để JWT trong `localStorage`/header: JavaScript không đọc được cookie nên XSS không lấy được token,
và FE không phải đổi.

Bảo mật:
- Cookie `httpOnly`, `Secure` ở production, `SameSite=Lax`; CORS chỉ cho origin của FE.
- Chỉ nhận `alg: HS256` (token `alg: none` bị từ chối), so chữ ký bằng `timingSafeEqual`, kiểm `exp`.
- `sid` là 32 byte ngẫu nhiên, DB chỉ lưu HMAC; hết hạn 1 ngày hoặc 30 ngày khi "giữ đăng nhập".
- Đổi mật khẩu đăng xuất mọi thiết bị khác; đăng nhập mới xoá phiên cũ.
- Rate limit riêng cho route auth, OTP tối đa 5 lần, mật khẩu băm scrypt.

Lưu ý: đổi `AUTH_SECRET` làm mọi JWT mất hiệu lực (mọi người phải đăng nhập lại). Các phiên cũ dạng chuỗi ngẫu nhiên (trước ngày đổi) cũng
không còn hợp lệ. Khi FE và API khác site (vd. `veriqa-fe.vercel.app`) thì đặt `COOKIE_SAME_SITE=none` và thêm domain đó vào `CORS_ORIGIN`
(nhiều domain cách nhau dấu phẩy). Thay cho CSRF token: mọi request ghi (POST/PUT/PATCH/DELETE) có cookie Veriqa mà
`Origin` không thuộc `CORS_ORIGIN`, `APP_URL`, `ADMIN_URL`, `API_URL` bị từ chối 403 `CROSS_SITE_REQUEST`
(`src/common/http/origins.ts`). Request không có cookie hoặc không có `Origin` (CI, webhook, MCP) không bị ảnh hưởng.
