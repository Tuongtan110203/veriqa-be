> **Cập nhật 2026-12-19 (đã chốt, thay bảng giá bên dưới):** giá cố định cho cả workspace, không tính theo editor —
> Team **29.000 ₫/tháng**, Business **59.000 ₫/tháng**, trả năm = 10 tháng; Team/Business không giới hạn editor; lượt AI
> cho cả workspace: Free 10, Team 300, Business 1.000 mỗi tháng. Nguồn thật: `src/modules/workspaces/plans.ts`.

# Veriqa — đề xuất gói và giá (bản nháp 14/12/2026)

Tên 4 gói lấy theo cột `workspaces.plan` đã có trong database: `free`, `team`, `business`, `enterprise`.
**Chưa code phần thu tiền hay giới hạn theo gói.** Số liệu dưới đây là đề xuất để bạn duyệt.

## Nguyên tắc

- Tính theo **người chỉnh sửa** (member trở lên) mỗi tháng. **Viewer miễn phí**: PM, khách hàng vào xem không tốn thêm.
- AI là chi phí thật duy nhất tăng theo mức dùng, nên mỗi gói có hạn mức AI, gộp chung cho cả workspace.
- Giá bằng VND, trả theo năm được tặng 2 tháng.

## Bảng gói

| | Free | Team | Business | Enterprise |
|---|---|---|---|---|
| Giá mỗi người chỉnh sửa / tháng | 0 ₫ | 199.000 ₫ | 399.000 ₫ | liên hệ |
| Người chỉnh sửa | tối đa 3 | không giới hạn | tối thiểu 5 | thoả thuận |
| Project | 1 | 10 | không giới hạn | không giới hạn |
| Test case | 300 | 5.000 | không giới hạn | không giới hạn |
| Lượt AI / tháng | 10 cả workspace | 30 mỗi người | 80 mỗi người | thoả thuận |
| Lưu kết quả và file | 14 ngày, 1 GB | 90 ngày, 20 GB | 1 năm, 100 GB | thoả thuận |
| Test case, chạy tay, bug, reporter CI | ✓ | ✓ | ✓ | ✓ |
| AI sinh test, phân tích lỗi, trợ lý | ✓ | ✓ | ✓ | ✓ |
| GitHub, Slack, Notion, MCP | — | ✓ | ✓ | ✓ |
| Automation Scripts, PR Impact | — | ✓ | ✓ | ✓ |
| Self-Healing, Visual Regression, AI Explorer | — | — | ✓ | ✓ |
| Phân quyền theo project | — | — | ✓ | ✓ |
| SSO, hợp đồng, hỗ trợ riêng | — | — | — | ✓ |

**1 lượt AI** = một lần sinh test, phân tích requirement, phân tích lỗi hoặc PR. Một câu hỏi trợ lý = 0,2 lượt. Một lần
AI Explorer = 10 lượt.

## Chi phí và biên lợi nhuận

Đo thật ngày 28/11 với Gemini 3 Flash (giá trả phí): một lần phân tích + sinh test khoảng **1.900 ₫**.

| Gói | Chi phí AI tối đa mỗi người / tháng | So với giá |
|---|---|---|
| Team | 30 × 1.900 = 57.000 ₫ | ~29% |
| Business | 80 × 1.900 = 152.000 ₫ | ~38% |
| Free | 19.000 ₫ cho cả workspace | lỗ có chủ đích |

Các con số này **chỉ đúng với model giá rẻ**. Model lớn hơn (Claude, GPT) đắt hơn nhiều lần, và AI Explorer chưa được đo
chi phí. Nên giữ `AI_MONTHLY_BUDGET_USD` làm chặn trên. Máy chủ, lưu trữ và cổng thanh toán chưa tính.

## So với thị trường

- Qase Teams: 35 USD/người/tháng khi trả theo năm ([qase.io/pricing](https://qase.io/pricing)).
- Testomat.io Professional: khoảng 27–30 USD/người/tháng theo
  [Capterra](https://www.capterra.com/p/250120/testomatio/pricing/).

Đề xuất Team ≈ 8 USD, Business ≈ 16 USD: rẻ hơn rõ rệt vì sản phẩm còn mới và nhắm thị trường Việt Nam. Giá đối thủ
lấy từ tra cứu web, nên xem lại trước khi công bố.

## Cần bạn quyết

1. Giá và hạn mức trên có ổn không?
2. Cổng thanh toán nào trước: **VNPay/MoMo** (khách Việt) hay **Stripe** (khách quốc tế; cần pháp nhân ở nước Stripe hỗ trợ)?
3. Có dùng thử Business 14 ngày cho workspace mới không?

## Việc code sau khi duyệt

1. Hạn mức theo gói (người, project, test case, lượt AI) và màn Billing hiển thị mức đã dùng. Không cần tài khoản merchant.
2. Thanh toán qua cổng đã chọn, hoá đơn, hết hạn thì hạ về Free. Cần tài khoản merchant (xin được tài khoản sandbox trước).
