# Technical Journal — Pacing `sendIntervalMs` Bulk Resend & Index `due_at`/`due` Trên `class_assignment` (#906)

- **Ngày:** 2026-12-03
- **Issue:** [#906](https://github.com/vinh19410/teacher-os/issues/906)
- **Nhánh:** `vinh19410/chore-notifications-p-d-ng-gi-n-nh-p-sendinterva`

## Bối cảnh & Phát hiện trùng lặp với #1110

1. **Hạng mục 1 (`sendIntervalMs` cho `triggerResendDelivery`):** Khi kiểm tra source trên `develop`, cơ chế giãn nhịp `sendIntervalMs` (`550ms` mặc định qua `resolveNotificationSendIntervalMs` khi có `runInBackground`, `0ms` khi sync, tôn trọng override `notificationSendIntervalMs`) đã được triển khai và merge qua `#1110` / PR `#1112` (commit `dcd902a4`). Ngoài ra `deliverNotifications` (`apps/server/src/lib/notifications/deliver.ts`) chỉ gọi `sleep(sendIntervalMs)` khi `attemptedInPass > 0`, nên lô 1 bản ghi không ngủ kể cả khi retry.
   - **Quyết định:** Giữ nguyên production code của `#1110` để tránh churn thừa, chỉ bổ sung 2 test hồi quy trong `apps/server/src/routes/notification-logs.test.ts` khoá trường hợp `POST /resend-failed` chỉ khớp 1 bản ghi không sleep và trường hợp `buildApp` truyền thông suốt `AppDeps.notificationSendIntervalMs` qua `kernelRoutes`.
2. **Hạng mục 2 (`class_assignment(due_at)` & `class_assignment(due)`):** Bảng `class_assignment` mới chỉ có 5 index theo `org_id`/`class_id`/`class_study_pack_id`/`session_date`, chưa có index cho cột `due_at` và `due` dùng trong `runDailyDeadlineReminderCron`.

## Thiết kế & Kiểm chứng

- Thêm 2 non-unique index riêng biệt trong `packages/db/src/schema/class-assignment.ts`: `class_assignment_due_at_idx(due_at)` và `class_assignment_due_idx(due)`.
- Sinh migration thuần cộng thêm `packages/db/src/migrations/0112_class_assignment_due_indexes.sql` (chỉ 2 câu `CREATE INDEX`, không đổi bảng/cột/dữ liệu cũ; đã nâng số từ `0111` lên `0112` sau khi PR `#1138` merge `0111_vocab_review_log_student_deck_reviewed_idx.sql` lên `develop`).
- Diễn tập upgrade `pre-0112 -> 0112` và `EXPLAIN QUERY PLAN` trong `packages/db/src/schema/class-assignment.test.ts` cùng `apps/server/src/lib/notifications/daily-deadline-reminder.test.ts` trên SQLite/libsql `:memory:` (không chạy `ANALYZE` trên fixture nhỏ 3 dòng, và kiểm chứng riêng bộ dữ liệu 60 dòng trải 30 ngày sau `ANALYZE`): planner chọn `MULTI-INDEX OR` dùng cả `class_assignment_due_at_idx` lẫn `class_assignment_due_idx` với 0 full scan. (Lưu ý: đây là đo đạc trên libsql `:memory:`, không thay cho telemetry trên D1 production.)
- `apps/server/src/readiness.test.ts` xác nhận 2 index mới tự động tham gia `PROBE_QUERY` (`json_each(?)`, `<= 100` bind params) và `/readyz` trả `503 {"ok":false}` nếu thiếu từng index.
- Bổ sung mục rollback & kiểm chứng migration `0112` trong `docs/production-release-runbook.md` và ghi chú phát hành trong `CHANGELOG.md`.
