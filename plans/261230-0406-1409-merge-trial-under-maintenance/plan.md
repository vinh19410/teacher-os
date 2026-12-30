# Gộp thử giáo viên rồi hoàn tác dưới bảo trì

Issue #1409. Trạng thái: diễn tập trên staging đã đạt; PR phát hành #1374 chờ chủ repo.

## Kết quả cần có
Buổi thử trên production chạy theo kịch bản trong `docs/production-release-runbook.md`, tối đa 90 phút, luôn hoàn tác trong cùng buổi. Việc này chỉ chuẩn bị và diễn tập trên staging; không merge vào `main`, không chạm production.

## Các phần
| # | Phần | Phụ thuộc |
|---|---|---|
| 1 | Tài khoản thử vào được khi bảo trì, chỉ đọc | — |
| 2 | Chụp và so toàn bộ cơ sở dữ liệu, dùng được cho production | — |
| 3 | Kịch bản và xử lý sự cố trong runbook | 1, 2 |
| 4 | Diễn tập trọn kịch bản trên staging | 1–3 đã vào `develop` |
| 5 | PR phát hành vào `main`, chưa merge | 4 |

## Quyết định
- Danh sách email thử là secret `MAINTENANCE_TESTER_EMAILS`, không phải variable: log của repo công khai in giá trị variable. Rỗng thì chặn tất cả.
- Chỉ request đọc của người đã đăng nhập, email đã xác minh, đúng danh sách mới được qua. Request ghi và MCP vẫn trả `503 MAINTENANCE`; phản hồi cho tài khoản thử có thêm `readOnly: true` để app không phủ trang bảo trì lên.
- Không cần migration.
- Bản chụp production được mã hóa trước khi thành artifact, vì artifact của repo công khai ai cũng tải được. Khóa suy ra từ `BETTER_AUTH_SECRET` bằng HKDF, nên không phải tạo secret mới. Log chỉ có tổng số.
- Trên staging dùng `staging-test-accounts.yml` có sẵn; production có workflow riêng, chỉ chạy được sau khi file đó vào `main`.
- PR phát hành chỉ lấy thêm #1408 và #1410, không kéo cả `develop`, theo cách phát hành đang dùng của repo.

## Nghiệm thu
Theo "Done means" của #1409.
