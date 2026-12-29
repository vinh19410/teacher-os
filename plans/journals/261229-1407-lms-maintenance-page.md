# Trang thông báo bảo trì toàn LMS (#1407)

Ngày: 2026-12-29. Plan: `plans/261229-1640-lms-maintenance-notice-page/plan.md`.

## Đã làm

Super admin bật và tắt bảo trì tại `/platform/maintenance`. Khi bật, API giáo viên, học viên và MCP trả
`503 MAINTENANCE`, còn ba app giáo viên, chủ trung tâm và học viên phủ trang thông báo kèm giờ từ/đến.

## Điều đáng nhớ

- **Giữ app bên dưới, chỉ phủ lên.** Gỡ app thì mất nội dung đang nhập. Đổi lại, mọi thứ đang chạy ngầm
  phải tự xử lý: tự lưu bài làm, tự lưu bản chấm, thu âm, đọc đề thi nói và các lượt hỏi lại định kỳ.
- **Phủ lên chưa đủ để giữ nội dung.** Hai trình soạn ghi chú coi mọi cú chạm trên `document` là "bấm ra
  ngoài" và tự đóng, kể cả khi chạm vào trang bảo trì. Vì vậy trang này chặn cả phím lẫn `pointerdown`
  ở pha capture của `window`.
- **503 đã có nghĩa khác.** Nhiều màn hình coi mọi 503 là "tính năng chưa cấu hình". Chúng phải xét mã
  `MAINTENANCE` trước.
- **Test nhắm đúng file không đủ.** Test của tính năng qua hết, nhưng cả bộ test server lộ 11 lỗi: test đếm
  số lượt đọc cơ sở dữ liệu, test định dạng `Server-Timing`, và công cụ chụp dữ liệu khi gộp giáo viên
  đòi khai báo mọi bảng mới trong `apps/server/src/lib/merge-rehearsal/snapshot.ts`.

## Quyết định

- Request ghi luôn đọc trạng thái mới; request đọc dùng bản nhớ 5 giây, và đọc lại trước khi từ chối.
- Không chặn `/api/auth`, vì đăng nhập phải mở. Đăng ký trong lúc bảo trì vẫn tạo hồ sơ.
- Không viết spec E2E bật bảo trì thật, vì các spec chạy song song dùng chung một server.
