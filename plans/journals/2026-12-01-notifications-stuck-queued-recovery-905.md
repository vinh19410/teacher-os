# Journal: Cơ chế dọn và phục hồi bản ghi `notification_record` kẹt ở trạng thái `queued` (#905)

- **Date:** 2026-12-01 (Europe/London · business TZ `Asia/Ho_Chi_Minh`)
- **Issue:** [#905](https://github.com/vinh19410/teacher-os/issues/905)
- **Branch:** `vinh19410/feat-notifications-c-ch-d-n-ph-c-h-i-b-n-ghi-not`
- **Plan:** `plans/261201-0727-905-notifications-stuck-queued-recovery/plan.md`
- **Component:** `packages/db`, `apps/server`, `docs`, `CHANGELOG.md`
- **Status:** Completed implementation & local verification; ready for Kongming pre-ship gate & Beta PR (`develop`)

## Bối cảnh & Bài toán

Các bản ghi `notification_record` được chuyển sang `queued` ở đường gửi nền (`emitNotifications`, `requeueSingleFailedNotification`, `requeueFailedNotifications`) có thể bị treo vĩnh viễn ở `status = 'queued'` với `sent_at IS NULL` nếu Cloudflare Worker bị hủy/timeout hoặc gặp ngoại lệ trước khi `deliverNotifications` ghi nhận `sent`/`failed`. Điều này kéo theo 2 hệ quả:
- Email hợp lệ chưa gửi kịp không bao giờ tự phục hồi dù nhà cung cấp thư vẫn bình thường.
- Các bản ghi kẹt ở `queued` khiến nút gửi lại trên UI bị chặn bởi guard `409 not_failed` (`POST /api/notification-logs/:id/resend`) và các bản ghi quá hạn có thể gửi bù trễ gây spam nếu phục hồi không giới hạn tuổi.
- Khi gửi lại thủ công (`requeue.ts`), `created_at` không đổi nên nếu cron recovery chỉ nhìn `created_at` thì một bản ghi vừa requeue sẽ bị tính là đã kẹt từ lâu và bị thu hồi ngay sau vài phút.

## Thay đổi đã thực hiện

1. **Schema & Migration cộng thêm (`0109`):**
   - `packages/db/src/schema/notification-record.ts`: thêm cột nullable `queuedAt` (`integer("queued_at", { mode: "timestamp_ms" })`) và composite index `notification_record_status_queued_idx(status, queuedAt, createdAt)`.
   - `packages/db/src/migrations/0109_notification_record_queued_at.sql` (+ `meta/0109_snapshot.json`, `meta/_journal.json`): thuần cộng thêm (`ALTER TABLE notification_record ADD queued_at integer;` + `CREATE INDEX ...`), không rebuild bảng, giữ dòng cũ với `queued_at = NULL`.
   - `apps/server/src/notification-record-migration.test.ts` & `apps/server/src/readiness.test.ts`: kiểm thử nâng cấp `0108 → 0109`, `EXPLAIN QUERY PLAN` dùng prefix `status` của `notification_record_status_queued_idx`, và `/readyz` phát hiện thiếu index hoặc thiếu cột `queued_at` (xóa index trước khi `DROP COLUMN` trên SQLite).

2. **Đặt `queued_at` khi requeue & giới hạn ngân sách trên `deliverNotifications`:**
   - `apps/server/src/lib/notifications/requeue.ts`: bổ sung tham số `now?: () => Date` cho `requeueSingleFailedNotification` và `requeueFailedNotifications`; cả hai đặt `queuedAt: now` và `sentAt: null` trong khi giữ nguyên `createdAt` và điều kiện CAS `status = 'failed'`. Không lộ `queuedAt` trên `GET /api/notification-logs` và giữ `409 not_failed` cho `queued`.
   - `apps/server/src/lib/notifications/deliver.ts`: mở rộng `DeliverOptions` (tương thích ngược) thêm `maxPasses`, `budgetMs`, `monotonicNow`, `now`; kiểm tra `hasBudgetRemaining(delayMs)` trước sleep retry, `hasBudgetRemaining(sendIntervalMs)` trước pacing, và truyền `timeoutMs` co giãn `[1_000, 10_000]` ms theo ngân sách còn lại chỉ khi bật `budgetMs`; siết `.trim()` ở `recipientEmail`; giữ đúng thứ tự `pendingIds` đầu vào sau `SELECT IN (...)`.

3. **Service phục hồi 2 tầng `runStuckNotificationRecoveryCron` & tích hợp `*/10 * * * *`:**
   - `apps/server/src/lib/notifications/recover-stuck-queued.ts`:
     - **Pha A (tối đa `50`/tick):** thu hồi ngay bản ghi kẹt `>= 15m` thuộc nhóm `sent_at IS NOT NULL`, thuần `in_app` (hoàn tất `sent`/`read`, giữ nguyên `sent_at`/`read_at`), hoặc `>= 2h` / `retry_count >= 3` / thiếu email/kênh `email` (CAS sang `failed` với `E-selfomy-alignment-010`, giữ `last_error` có sẵn nếu có).
     - **Pha B (tối đa `15`/tick trong `[15m, 2h)`):** phân trang cursor lexicographical `(coalesce(queued_at, created_at), id)` (tối đa 10 trang × 30 dòng) tránh starvation bởi `session_link_reminder` hết hạn; đối chiếu `parseSessionLinkReminderSlot`, `evaluateSessionLinkReminderWindow` (giữ nguyên `"too_early"`), và DB sống (`lesson.status = 'upcoming'`, `class.status = 'active'`, `mode = 'online'`, `enrollment.status = 'active'`) theo chunk `<= 15` (tối đa `63 <= 100` bind params D1); resolve `getMailer()` lazy chỉ khi `validCandidates.length > 0`; gọi `deliverNotifications` với `maxPasses: 1`, `budgetMs: 25_000`, `sendIntervalMs: 550` và ghim `resend_epoch` hiện có.
   - `apps/server/src/lib/scheduled.ts` & `scheduled.test.ts`: gắn `executeStuckNotificationRecovery` ở vị trí thứ 3 trên `*/10 * * * *` (`dailyDeadlineReminder` → `sessionLinkReminder` → `runStuckNotificationRecovery` → `runZoomSync`) với cô lập lỗi + `sanitizeDeliveryError` và lazy `getMailer`.
   - `docs/production-release-runbook.md` & `CHANGELOG.md`: cập nhật mô tả cron `*/10 * * * *`, hướng dẫn migrate/rollback `0109`, và changelog tiếng Việt cho `#905`.

## Quyết định kỹ thuật & Đánh đổi

- **Cột `queued_at` nullable + giữ `enqueue.ts` không chạm:** `enqueue.ts` đang dùng ~80/100 bind params cho batch insert; để `queued_at` nullable mặc định `NULL` và chỉ gán ở `requeue.ts` vừa giữ nguyên trần D1 trên đường enqueue, vừa dùng `coalesce(queued_at, created_at)` thống nhất cho cả dòng mới và dòng cũ.
- **Tách Pha A (reclaim) và Pha B (cursor-paginated auto-retry):** ngăn tình trạng nhiều dòng quá hạn hoặc `session_link_reminder` hết giờ làm đói các email hợp lệ trong `[15m, 2h)`, đồng thời giới hạn cứng `15` email + `25s` wall-clock để nhường đường cho `runZoomSync`.
- **Ghim nguyên `resend_epoch` khi auto-retry:** tái sử dụng cùng khóa `Idempotency-Key` với Resend để tránh gửi trùng thư nếu Worker cũ kịp gọi Resend nhưng chết trước khi ghi DB.
- **Kiểm tra live DB cho `session_link_reminder` theo chunk `<= 15`:** chống rò rỉ link Zoom khi buổi học bị huỷ, lớp dừng hoặc học viên bị gỡ sau thời điểm enqueue mà vẫn giữ tổng tham số bind `<= 63 < 100`.

## Vấn đề gặp phải & Khắc phục

- **JSDoc chứa `*/10 * * * *`:** đóng sớm block comment làm parser oxc lỗi → escape thành `*\/10 * * * *`.
- **Bind param D1 trên `db.batch(...)`:** Test Proxy ban đầu chỉ chặn `execute` nên dễ bỏ sót `batch` → mở rộng Proxy bọc cả `execute` lẫn `batch` và guard `FAIL_RECLAIM_BATCH_LIMIT = 50`.
- **Tranh chấp CPU khi Vitest chạy nhiều worker song song trên VM chia sẻ:** `turbo run check-types` song song OOM-kill `server#check-types` (137), và `pnpm test` gặp timeout mặc định 5000ms tại `packages/db/src/seed/vocab-library.test.ts:555` (`CLI --help`), `apps/student` (6 file), `apps/admin` (`part-form.test.tsx`). Xác minh riêng với `--concurrency=1` (Turbo) và `--maxWorkers=1` (Vitest) toàn bộ các gói đều pass 100% không sửa code test ngoài phạm vi.

## Kiểm chứng

- `pnpm --filter server exec vitest run src/lib/scheduled.test.ts src/lib/notifications/recover-stuck-queued.test.ts src/lib/notifications/notifications.test.ts src/routes/notification-logs.test.ts src/notification-record-migration.test.ts src/readiness.test.ts`: **6/6 files, 95/95 tests pass**.
- `code-reviewer` (local read-only review): **0 Critical, 1 Important** (4 lỗi format Biome trên `deliver.ts`, `notifications.test.ts`, `recover-stuck-queued.test.ts`, `readiness.test.ts` — đã sửa), **3 Minor**.
- `pnpm exec biome check .`: pass (`2732` files, exit `0`).
- `pnpm exec turbo run check-types --concurrency=1`: **14/14 tasks pass**.
- `pnpm exec turbo run build --concurrency=1`: **7/7 tasks pass**.
- Toàn repo test với kiểm soát concurrency (`--maxWorkers=1` cho `db`/`student`/`server`/`admin`/`web`, `turbo run test --concurrency=1` cho 8 package còn lại, và 5 root scripts):
  - `@teacher-os/db`: 17/17 files, 116/116 pass; `student`: 85/85 files, 905/905 pass; `server`: 155/155 files, 2059 passed + 1 expected fail; `admin`: 28/28 files, 258/258 pass; `web`: 234/234 files, 2737/2737 pass; 8 workspace còn lại (`@teacher-os/api`, `@teacher-os/auth`, `@teacher-os/infra`, `@teacher-os/ui`, `lms`, `profile`, `landing`, `e2e`) + 5 script gốc (`ci-workflow`, `topology-drift`, `devserver-watchdog`, `design-compare`, `discord-changelog`): pass 100%.
- Full E2E: không chạy ở local theo `AGENTS.md` (chạy trên CI/deploy khi merge `main`).
