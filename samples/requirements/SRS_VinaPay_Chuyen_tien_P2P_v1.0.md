# VinaPay — Đặc tả yêu cầu: Chuyển tiền P2P qua số điện thoại (v1.0)

**Dự án:** VinaPay Wallet · **Module:** Transfers · **Người viết:** Product team · **Ngày:** 28/11/2026

## 1. Mục đích

Cho phép người dùng ví VinaPay chuyển tiền cho người dùng VinaPay khác bằng số điện thoại, nhanh và an toàn,
không cần nhập số tài khoản ngân hàng.

## 2. Phạm vi

- Trong phạm vi: chuyển tiền ví → ví trong nước bằng số điện thoại, danh bạ người nhận đã lưu, lời nhắn, biên nhận.
- Ngoài phạm vi: chuyển tiền ra ngân hàng (NAPAS 247), chuyển tiền quốc tế, chia hoá đơn.

## 3. Đối tượng sử dụng

Người dùng đã xác thực eKYC, có ví ở trạng thái **Active**. Ví bị khoá hoặc chưa eKYC không được chuyển tiền.

## 4. Luồng chính

1. Người dùng mở **Chuyển tiền** từ màn hình chính.
2. Nhập số điện thoại người nhận (định dạng Việt Nam, 10 số, bắt đầu bằng 0) hoặc chọn từ danh bạ đã lưu.
3. Hệ thống tra cứu và hiển thị **tên người nhận đã che bớt** (ví dụ: NGUYEN V*** A) để người dùng xác nhận đúng người.
4. Nhập số tiền và lời nhắn (không bắt buộc).
5. Bấm **Tiếp tục** → màn hình xác nhận hiển thị người nhận, số tiền, phí, lời nhắn.
6. Xác thực bằng mã PIN 6 số (hoặc sinh trắc học nếu đã bật).
7. Hiển thị biên nhận có mã giao dịch; người nhận nhận được thông báo đẩy.

## 5. Quy tắc nghiệp vụ

| Mã | Quy tắc |
|---|---|
| BR-01 | Số tiền tối thiểu mỗi giao dịch là **10.000 ₫**; tối đa **50.000.000 ₫**. |
| BR-02 | Tổng hạn mức chuyển trong ngày là **100.000.000 ₫** (tính theo giờ Việt Nam, reset lúc 00:00). |
| BR-03 | Giao dịch từ **10.000.000 ₫** trở lên phải nhập thêm **OTP gửi qua SMS** sau bước PIN. OTP có hiệu lực 120 giây. |
| BR-04 | Miễn phí chuyển tiền ví → ví. |
| BR-05 | Không cho phép chuyển cho chính số điện thoại của mình. |
| BR-06 | Lời nhắn tối đa 100 ký tự, hỗ trợ tiếng Việt có dấu; không chứa đường link (http/https). |
| BR-07 | Nhập sai PIN 5 lần liên tiếp sẽ khoá chức năng chuyển tiền 30 phút. |
| BR-08 | Một giao dịch chỉ được trừ tiền **đúng một lần**, kể cả khi người dùng bấm xác nhận nhiều lần hoặc mạng bị chập chờn. |

## 6. Xử lý lỗi

| Mã lỗi | Tình huống | Thông báo hiển thị |
|---|---|---|
| P2P-404 | Số điện thoại chưa đăng ký VinaPay | "Số điện thoại này chưa dùng VinaPay. Mời bạn bè tham gia?" + nút Mời |
| P2P-409 | Người nhận bị khoá ví | "Không thể chuyển tiền cho tài khoản này." |
| P2P-402 | Số dư không đủ | "Số dư không đủ" + lối tắt **Nạp tiền** |
| P2P-429 | Vượt hạn mức ngày | "Bạn đã đạt hạn mức chuyển tiền hôm nay (100.000.000 ₫)." |
| P2P-410 | OTP hết hạn | "Mã OTP đã hết hạn. Gửi lại mã?" (cho gửi lại sau 30 giây) |

## 7. Tiêu chí chấp nhận

- **AC1:** Nhập số điện thoại hợp lệ của người dùng VinaPay sẽ hiển thị tên người nhận đã che bớt trước khi nhập số tiền.
- **AC2:** Số tiền dưới 10.000 ₫ hoặc trên 50.000.000 ₫ bị chặn ngay trên form với thông báo nêu rõ giới hạn.
- **AC3:** Giao dịch từ 10.000.000 ₫ trở lên yêu cầu OTP sau PIN; giao dịch 9.999.999 ₫ không yêu cầu OTP.
- **AC4:** Khi số dư không đủ, hiển thị lỗi P2P-402 kèm lối tắt Nạp tiền và **không** trừ tiền.
- **AC5:** Tổng tiền chuyển trong ngày vượt 100.000.000 ₫ bị từ chối với lỗi P2P-429.
- **AC6:** Không thể chuyển cho chính số điện thoại của mình.
- **AC7:** Bấm xác nhận nhiều lần liên tiếp chỉ tạo đúng một giao dịch và trừ tiền một lần.
- **AC8:** Giao dịch thành công hiển thị biên nhận có mã giao dịch trong vòng 3 giây và người nhận nhận được thông báo đẩy.
- **AC9:** Sai PIN 5 lần liên tiếp khoá chức năng chuyển tiền trong 30 phút.

## 8. Yêu cầu phi chức năng

- Thời gian phản hồi API tra cứu người nhận ≤ 1 giây (p95).
- Mọi giao dịch được ghi log kiểm toán (audit log) với mã giao dịch, thời gian, thiết bị.
- Số điện thoại người nhận không được lộ đầy đủ tên thật trước khi người gửi xác nhận.

## 9. Câu hỏi còn mở

- Hạn mức ngày có tính cả các giao dịch bị hoàn tiền không?
- Khi người nhận đổi số điện thoại, danh bạ đã lưu của người gửi xử lý thế nào?
