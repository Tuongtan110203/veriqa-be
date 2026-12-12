# Bàn giao Veriqa — việc còn lại (12/12/2026)

Đọc file này trước, rồi `MEMORY.md` (quyết định và các bẫy đã gặp). Lộ trình: `../Veriqa-FE/ROADMAP.md`.
Lần sau chỉ cần nói: **"đọc HANDOVER.md rồi làm tiếp mục …"**.

## Trạng thái hiện tại

- `main` trên GitHub của `veriqa-be` và `veriqa-fe` đã có toàn bộ code (trừ chính file này, nếu chưa push).
- Giai đoạn 0–9 và AI Explorer (một phần giai đoạn 10) đã code xong.
- 170/170 e2e pass, `tsc` và `eslint` (BE) sạch. FE chưa cấu hình eslint.
- Migration đã áp dụng cho DB dev và test đến `0011b`.

Chạy lại trên máy:

```bash
cd Veriqa-BE && npm run start:dev   # http://localhost:4000, Swagger /swagger
cd Veriqa-FE && npm run dev         # http://localhost:3000
cd Veriqa-BE && npm run test:e2e    # dùng DB veriqa_test, KHÔNG đụng DB dev
```

## 1. Việc gấp

- [ ] **Thư mục `test/` của BE chỉ nằm trên máy này** (bị `.gitignore`, do bạn chọn trước đó). Hỏng máy là mất toàn bộ
      test. Muốn đưa lên git: xoá dòng `/test/` trong `.gitignore` rồi commit.
- [ ] **Trang giới thiệu có nội dung bịa** (`Veriqa-FE/components/landing/landing-copy.ts`): số "10×", "94%", "4x",
      "99.9%" và 3 lời khen khách hàng ký tên tài khoản dữ liệu mẫu. Gỡ trước khi công khai.
- [ ] **Email liên hệ là `@veriqa.example`** (`Veriqa-FE/lib/legal.ts`): form Contact gửi vào đó không ai nhận được.

## 2. Đã code nhưng chưa thử với dịch vụ thật

- [ ] **Email**: máy chủ Gmail đã đăng nhập được (sau khi sửa lỗi DNS ngày 12/12), nhưng **chưa gửi thử một thư thật
      nào**. Cách thử: Settings → Thông báo → bật Email, rồi nhờ người khác giao bug cho bạn; hoặc đăng ký một tài khoản
      mới để nhận mã.
- [ ] Mở pull request thật từ Automation Scripts và Self-Healing.
- [ ] Webhook GitHub tự phân tích PR (cần server có địa chỉ công khai).
- [ ] Thông báo Slack.
- [ ] AI của Anthropic và OpenAI (mới chạy thật với Gemini; bản miễn phí chỉ 20 lượt/ngày).
- [ ] AI Explorer trên website thật (dùng site test, AI bấm nút và gửi form thật).
- [ ] `Dockerfile`, `deploy/`, `DEPLOY.md`: **chưa build lần nào** (Docker Desktop đang tắt).

## 3. Chưa làm — cần bạn cung cấp trước

| Việc | Cần gì |
|---|---|
| Deploy lên server | server Linux (RAM ≥ 4 GB), 2 tên miền con cùng gốc |
| Billing VNPay / MoMo / Stripe | tài khoản merchant, bảng giá, điều kiện từng gói |
| Đăng nhập Google / Microsoft | OAuth client ID và secret |
| SSO doanh nghiệp | nhà cung cấp SSO của khách |
| Chạy test hộ khách (hosted runners) | server riêng để cách ly code của khách |
| Terms / Privacy chính thức | tên pháp nhân, email liên hệ, luật sư xem lại |

## 4. Chưa làm — tự làm được khi bạn yêu cầu

- [ ] Phân quyền theo từng project (hiện vai trò áp dụng cho cả workspace).
- [ ] Màn xem góp ý Hữu ích / Không hữu ích của trợ lý AI (đang chỉ lưu trong DB).
- [ ] Dịch nốt tiếng Việt: vài chuỗi ghép từ số liệu hoặc nhãn khai báo trong code vẫn tiếng Anh.
- [ ] GitHub check run trên PR; map test theo code coverage (PR Impact bản 2).
- [ ] Quyết định viewer có được chat với trợ lý AI không (hiện được, và tốn ngân sách AI).
- [ ] Trang `/status` và `/health` chỉ báo email "operational" theo cấu hình, không kiểm tra kết nối thật.
- [ ] Dọn code thừa: `lib/mock-data.ts` (chỉ còn dùng cho màu avatar), `components/auth/brand-demo.tsx`,
      `components/visual-regression/mock-page.tsx` và `visual-data.ts`.
- [ ] README của BE còn vài chỗ mô tả cũ.

## 5. Giới hạn cần biết

- **Thông báo không gửi cho chính người làm.** Dùng một mình thì chuông thường trống; chỉ CI fail, AI chạy nền xong và
  AI Explorer báo cho chính bạn.
- Email thông báo mặc định **tắt**, mỗi người tự bật theo loại sự kiện.
- Link trong email theo `APP_URL` (đang là `http://localhost:3000`): chỉ mở được trên máy này cho tới khi deploy.
- Job AI chạy nền và lịch kiểm tra giao diện nằm trong tiến trình API: chỉ chạy **một** instance.
- AI Explorer không bấm nút không có tên, nút xoá, thanh toán, đăng xuất.
