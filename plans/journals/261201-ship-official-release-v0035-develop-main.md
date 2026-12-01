# Journal: Chuẩn bị official release v0.0.35 (`develop` → `main`)

- **Date:** 2026-12-01 17:14 (Europe/London)
- **Severity:** Medium
- **Component:** Release `develop` → `main` (attendance, schedule, classes, notifications, vocab, student, ui, db migrations)
- **Review:** `plans/reports/code-reviewer-261201-1648-release-v0035-review.md`
- **Status:** Ongoing. Gate local đã xong và H1 đã sửa (chưa commit). Còn chờ query M1 và backup D1, sau đó mới tạo PR release, merge và deploy.

## Đã gom vào release

`git log 21d88bfd..bde34ee2` có 12 commit: pacing gửi lại thông báo và kẹp lô requeue (#1110/#1112), cách ly cron recording Zoom theo `classId` (#1011/#1113), skeleton khi mở quiz (#984/#1114), che log lỗi resend (#897/#1115), cron phục hồi `queued` cùng cột `queued_at` (#905/#1116), Tabs học viên và tương phản dark-mode (#782/#1118), gỡ metadata card lớp (#1117/#1119), skeleton panel placement, điểm danh 5 trạng thái cùng buổi bù, ca theo buổi trong ngày và nút tab Buổi học (#948/#1121), tab Tiến độ `/teacher/vocab` (#1124), nút quay lại (#1123/#1125), và một commit đồng bộ plan.

Có hai migration D1, cả hai chỉ cộng thêm:
- `0109_notification_record_queued_at`: cột nullable cùng index.
- `0110_attendance_absence_shift`: bảng mới cùng 6 index.

Không có `UPDATE` hay `DELETE` dữ liệu. Dù vậy vẫn phải backup, vì cron mới sẽ chạm vào dòng cũ (xem M1).

## Merge `origin/main` vào `develop`: 26 conflict mà không có nội dung mới

`main` nhận code bằng squash-merge, nên lịch sử của nó không chung tổ tiên với `develop`. Lệnh `git merge origin/main` báo 26 conflict. Đọc từng file sẽ mất cả buổi để xác nhận một điều đã biết, nên tôi kiểm bằng tree:

- `git rev-parse a99b7876^{tree}` và `21d88bfd^{tree}` đều ra `851b31ab…`. Squash commit trên `main` có tree trùng với điểm release trước trên `develop`.
- Hotfix `3047d135` (#1120) trên `main` đã có trong `develop` dưới tên `4896ddd1` (#1119), cùng là #1117.

Vì vậy tôi merge bằng `-s ours`. Merge commit `766be768` có tree `08cebb66…`, bằng đúng tree của parent đầu tiên. Không có dòng code nào đổi. Phương án resolve tay từng file bị loại: tốn thời gian, và dễ chọn nhầm phía trong một conflict giả.

## Gate local trên tree đã merge

`pnpm install --frozen-lockfile`, `pnpm check-types`, `pnpm test`, build và biome đều exit 0. Không chạy full E2E, đúng quy ước. PR release sẽ là gate E2E đầy đủ đầu tiên.

## Sự thật khó chịu: H1

Gate xanh mà vẫn có lỗi mất dữ liệu. Review tìm ra H1. Trong cửa sổ rolling deploy, một tab `/attendance` mở từ trước deploy không gửi `?v=2`, nên server trả `excused_shift` về dạng `excused`. Khi tab đó lưu lại cả ca, `attendance-service.ts` thấy `excused_shift → excused` và đi vào nhánh hoàn tác. Nhánh này xoá dòng `attendance_absence_shift`, xoá lesson buổi bù và hoàn lại hạn mức. Server trả 200 và không có cảnh báo nào. Toàn bộ test #948 đều xanh vì không test nào đóng vai client v1.

Người dùng chọn sửa trước khi ship thay vì "deploy ngoài giờ dạy và nhắn giáo viên tải lại trang". Bản sửa (chưa commit):
- Server: khi PUT không có `?v=2` mà old=`excused_shift`, new=`excused`, coi đó là lưu lại idempotent và giữ nguyên `excused_shift` (`attendance-service.ts`, `kernel.ts`).
- Web: `saveSessionAttendance` gửi `?v=2` (`apps/web/src/lib/repos/daily-attendance.ts`).
- Thêm 2 test vào `attendance-absence-shift.test.ts` và `daily-attendance.test.ts`. Cả hai fail trước khi sửa và pass sau khi sửa. Review lại kết luận H1 đã đóng.

## Quyết định chưa xử lý

- **M1 (điều kiện mở):** lượt cron phục hồi đầu tiên sẽ xử lý tồn đọng `queued` trên prod. Nhóm 15 phút đến 2 giờ sẽ nhận email thật. Nhóm có `sent_at IS NOT NULL` sẽ bị chốt `sent` dù email chưa đi. Phải chạy query chỉ đọc trong review trên D1 prod và backup D1 trước khi merge. Máy này không có credential Cloudflare nên agent không làm được bước này.
- **L1 (không sửa):** khi lưu điểm danh theo ca, `targetCountGuard` nhét mọi lesson id vào một câu SQL. Ca có hơn khoảng 85 học viên active sẽ vượt trần 100 bind param của D1 và trả 500. Lớp thực tế nhỏ nên chấp nhận rủi ro, nhưng đây là regression so với `main`.

Docs đã cập nhật: runbook có mục 0109/0110 và ghi chú deploy, `CHANGELOG.md`, và `docs/system-architecture.md` (5 trạng thái điểm danh).

## Bài học

- Endpoint đổi ngữ nghĩa theo version (`?v=2`) phải có test "client cũ ghi lại dữ liệu mới" ngay trong PR tính năng. Ở đây chỉ có test đọc downgrade, còn đường ghi thì không ai test.
- Downgrade một enum khi đọc mà không chặn khi ghi tức là client cũ có thể xoá dữ liệu. Mọi serializer theo version cần một guard tương ứng ở phía ghi.
- Với `main` squash-merge, conflict khi merge ngược là chuyện bình thường. Hãy so tree (`git rev-parse X^{tree}`) trước khi mở file nào, và ghi cặp SHA hotfix (#1119/#1120) để người sau khỏi phải đoán.

## Bước tiếp theo

1. Người dùng chạy query M1 trên D1 prod, ghi lại số dòng theo nhóm, sau đó backup D1 (Time Travel bookmark hoặc export). Làm trước khi merge.
2. Chạy lại toàn bộ test `server` (2085 passed, 1 expected fail) và `web` (2758 passed) sau bản sửa; commit bản sửa H1, docs và bump version 0.0.34 → 0.0.35; sau đó tạo PR release và chờ CI cùng E2E đầy đủ xanh.
3. Merge, deploy, kiểm `/readyz`, theo dõi log cron phục hồi thông báo trong lượt đầu và thông báo giáo viên tải lại trang.
4. Mở issue forward-fix cho L1 (bỏ `inArray` khỏi guard ở mode `session`). Người làm: maintainer, sau release.
