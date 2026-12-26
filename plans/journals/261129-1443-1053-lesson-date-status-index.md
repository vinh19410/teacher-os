# Journal: Thêm index `lesson(date, status)` tối ưu cron nhắc link buổi học (#1053)

- **Date:** 2026-11-29 14:43 (Europe/London · business TZ `Asia/Ho_Chi_Minh`)
- **Issue:** [#1053](https://github.com/vinh19410/teacher-os/issues/1053) (follow-up sau [#1051](https://github.com/vinh19410/teacher-os/issues/1051))
- **Branch:** `vinh19410/perf-db-th-m-index-lesson-date-status-t-i-u-truy`
- **Plan:** `plans/261129-1336-1053-lesson-date-status-index/plan.md`
- **Component:** `packages/db`, `apps/server`, `docs/production-release-runbook.md`, `CHANGELOG.md`
- **Status:** Shipped to Beta (`develop`)

## Bối cảnh & Thay đổi đã giao

Từ `#1051`, hàm `runSessionLinkReminderCron` (`apps/server/src/lib/notifications/session-link-reminder.ts`) chạy mỗi 10 phút qua Cron Trigger để lọc bảng `lesson` theo `inArray(lesson.date, [todayISO, tomorrowISO])` và `eq(lesson.status, "upcoming")`. Vì `lesson` trước đó chỉ có `lesson_org_idx`, `lesson_enrollment_idx` và `lesson_class_date_idx`, SQLite/D1 phải quét toàn bảng (`SCAN lesson`) ở mỗi lượt chạy.

- **Schema & Migration (`packages/db/src/schema/lesson.ts`, `packages/db/src/migrations/0103_lesson_date_status_idx.sql`):** Bổ sung `index("lesson_date_status_idx").on(table.date, table.status)` (non-unique, additive) và sinh migration cộng thêm `0103_lesson_date_status_idx.sql` bằng `drizzle-kit generate --name lesson_date_status_idx` sau khi xác nhận `0100` đã đồng bộ lên `main` và `origin/develop` đang ở `0102`.
- **Kiểm chứng TDD (`packages/db/src/schema/lesson.test.ts`, `apps/server/src/readiness.test.ts`, `apps/server/src/lib/notifications/session-link-reminder.test.ts`):**
  - Diễn tập áp tuần tự migration `< 0103_` lên DB có sẵn dữ liệu (gồm dòng có ngày và dòng legacy `date = NULL`), xác nhận giữ nguyên dữ liệu, đúng thứ tự cột `["date", "status"]` và cho phép trùng `(date, status)`.
  - Bắt câu truy vấn thực tế từ `runSessionLinkReminderCron` qua Drizzle `logger` và chạy `EXPLAIN QUERY PLAN`, xác nhận chuyển từ `SCAN lesson` sang `SEARCH lesson USING INDEX lesson_date_status_idx (date=? AND status=?)`.
  - Xác nhận `/readyz` (`REQUIRED_OBJECTS`) kiểm tra `lesson_date_status_idx` và trả `503 {"ok":false}` khi thiếu index.
- **Runbook & Changelog (`docs/production-release-runbook.md`, `CHANGELOG.md`):** Bổ sung ghi chú cho migration `0103` và ghi nhận thay đổi trong `CHANGELOG.md` (giữ nguyên `package.json` ở `0.0.32`).

## Quyết định kỹ thuật & Đánh đổi

1. **Dùng composite non-partial index `(date, status)` thay vì partial index `WHERE status = 'upcoming'` hay đảo `(status, date)`:**
   - *Lý do:* Truy vấn Drizzle dùng tham số bind (`eq(lesson.status, "upcoming")` → `status = ?`), nên partial index với literal `'upcoming'` không được SQLite query planner khớp khi lập plan. Cột `date` đứng đầu có độ chọn lọc theo ngày cao hơn hẳn `status` (chỉ 5 trạng thái) và hỗ trợ tái sử dụng cho các truy vấn theo `date`.
2. **Làm rõ tính chất tương thích ngược của `0103` trong `docs/production-release-runbook.md`:**
   - *Lý do:* Khác với `0101` (thêm cột làm đổi `REQUIRED_COLUMN_TOTAL`), `0103` chỉ thêm index nên lùi riêng Worker về bản trước `0103` trên D1 đã migrate vẫn giữ `/readyz` `200 {"ok":true}`, nhưng cấm `DROP INDEX lesson_date_status_idx` thủ công trên D1 vì `d1_migrations` đã ghi nhận `0103`.

## Sự cố, Điểm vướng & Cách xử lý

- **Timeout 5000ms khi chạy song song Vitest trên VM (`packages/db/src/seed/vocab-library.test.ts:555` và `apps/lms/src/routes/verify-email.test.tsx:121`):** Đều là test có sẵn ngoài phạm vi `#1053` bị tranh chấp CPU khi nhiều worker chạy đồng thời. Xác nhận độc lập bằng `vocab-library.test.ts` chạy lẻ (`1.11s`), `@teacher-os/db` với `--maxWorkers=1` (`16/16` file, `112/112` test pass), và rerun `apps/lms` (`7/7` file, `58/58` test pass). Không chỉnh sửa các file ngoài phạm vi `#1053`.
- **Trình build `apps/lms/scripts/assemble-dist.mjs` yêu cầu `VITE_SERVER_URL`:** Worktree tách mới không có `.env` local; chạy `pnpm check-types` và `pnpm build` kèm `VITE_SERVER_URL=http://localhost:8000` giống `.github/workflows/quality.yml`.

## Bài học rút ra

1. Khi gọi `drizzle-kit generate` qua `pnpm --filter`, dùng `pnpm --filter @teacher-os/db exec drizzle-kit generate --name <slug>` trực tiếp thay vì `-- --name` để tránh pnpm v10 truyền nguyên `--`.
2. Kiểm tra `origin/develop` cả ngay trước bước tạo PR lẫn trước khi merge để phòng va chạm số thứ tự migration D1 và kiểm tra `defaultBranchRef` (`develop` vs `main`) trước khi chọn `Closes #N` hoặc `Relates to #N`.
