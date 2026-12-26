---
title: "Cơ chế dọn và phục hồi bản ghi notification_record bị kẹt ở trạng thái queued (#905)"
description: "Bổ sung cột notification_record.queued_at và index notification_record_status_queued_idx (migration 0109), cập nhật requeue đặt queued_at + sent_at = null, mở rộng deliverNotifications với maxPasses/budgetMs/monotonicNow/now + giữ thứ tự ids, và thêm cron recovery 2 tầng chống starvation trên */10 * * * *."
status: completed
priority: P1
effort: "3h"
tags: [feat, notifications, cron, recovery, d1]
created: 2026-12-01
issue: 905
branch: vinh19410/feat-notifications-c-ch-d-n-ph-c-h-i-b-n-ghi-not
---

# Cơ Chế Dọn Và Phục Hồi Bản Ghi `notification_record` Kẹt Ở Trạng Thái `queued` (#905)

Issue: [#905](https://github.com/vinh19410/teacher-os/issues/905)

## Outcome

- Mọi bản ghi `notification_record` ở trạng thái `queued` (`sent_at IS NULL`) quá 15 phút được cron `*/10 * * * *` (`runStuckNotificationRecoveryCron`) thu hồi có kiểm soát theo cơ chế 2 tầng chống head-of-line starvation:
  - **Pha A (thu hồi/hoàn tất ngay, tối đa `50`/tick):** các bản ghi quá trần tuổi tự thử lại (`>= 2h`), đã hết `retry_count >= 3`, thiếu `recipient_email`, hoặc lỗi kênh được chuyển nguyên tử sang `failed` (bảo toàn nguyên nhân gốc nếu có hoặc gán thông báo lỗi `E-selfomy-alignment-010` ngắn gọn, giữ nguyên `read_at` và `retry_count`), còn bản ghi thuần `in_app` bị kẹt `queued` (hoặc dòng lỡ có `sent_at != null`) được hoàn tất sang `sent`/`read` để không bị nâng cấp nhầm thành email khi gửi lại.
  - **Pha B (tự thử gửi lại trong cửa sổ `[15m, 2h)`, tối đa `15`/tick):** quét phân trang theo cursor chống starvation, kiểm tra cửa sổ thời gian và trạng thái sống (`lesson`/`class`/`enrollment`) với `session_link_reminder` (không gửi trễ sau giờ học hay lộ link khi bị gỡ/huỷ, giữ nguyên `"too_early"`), gọi `deliverNotifications` với `maxPasses: 1`, `budgetMs: 25_000` (giới hạn `timeoutMs` theo ngân sách còn lại), `sendIntervalMs: 550`, ghim đúng `resend_epoch` hiện có (giữ nguyên khóa `Idempotency-Key` của Resend để tránh gửi trùng khi Worker cũ chết sau lúc Resend đã nhận), và chỉ gọi `getMailer()` khi thực sự có bản ghi đủ điều kiện gửi lại (bảo toàn bất biến không gọi `getMailer()` ở tick nhàn rỗi).
- Cột nullable `queued_at` (`timestamp_ms`) và composite index `notification_record_status_queued_idx(status, queued_at, created_at)` (migration cộng thêm `0109`) giúp truy vấn nhanh theo prefix `status` và phân tách mốc vào hàng đợi khi gửi lại thủ công (`requeue.ts` đặt `queuedAt = now`, `sentAt = null`, giữ nguyên `createdAt`).

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  - `packages/db/src/schema/notification-record.ts`: thêm cột nullable `queuedAt` (`queued_at`) và index `notification_record_status_queued_idx(status, queuedAt, createdAt)`.
  - `packages/db/src/migrations/0109_notification_record_queued_at.sql` (+ `meta/0109_snapshot.json`, `meta/_journal.json`): migration thuần cộng thêm (`ALTER TABLE ADD` + `CREATE INDEX`).
  - `apps/server/src/lib/notifications/requeue.ts`: đặt `queuedAt: now` (nhận optional `now`) và `sentAt: null` trong `requeueSingleFailedNotification` và `requeueFailedNotifications`, giữ nguyên `createdAt` và điều kiện `status = "failed"`.
  - `apps/server/src/lib/notifications/deliver.ts`: mở rộng tương thích ngược `options` thêm `maxPasses`, `budgetMs`, `monotonicNow`, `now`, truyền `timeoutMs` co giãn theo ngân sách khi bật `budgetMs`, siết `.trim()` trên `recipientEmail`, và giữ thứ tự `rows` theo `pendingIds` đầu vào.
  - `apps/server/src/lib/notifications/recover-stuck-queued.ts`: module recovery 2 tầng mới.
  - `apps/server/src/lib/scheduled.ts`: tích hợp `runStuckNotificationRecoveryCron` vào vị trí thứ 3 của `*/10 * * * *` (`dailyDeadlineReminder` → `sessionLinkReminder` → `runStuckNotificationRecovery` → `runZoomSync`) với `try/catch` cô lập lỗi (`sanitizeDeliveryError`) và lazy `getMailer`.
  - Tests: `apps/server/src/notification-record-migration.test.ts`, `apps/server/src/readiness.test.ts`, `apps/server/src/lib/notifications/notifications.test.ts`, `apps/server/src/lib/notifications/recover-stuck-queued.test.ts`, `apps/server/src/routes/notification-logs.test.ts`, `apps/server/src/lib/scheduled.test.ts`.
  - Docs & Release metadata: `docs/production-release-runbook.md` (cập nhật mục cron `*/10 * * * *` và thêm mục migration `0109`), `CHANGELOG.md` (dưới `## 2026-12-01` → `### Added`), và journal `plans/journals/2026-12-01-notifications-stuck-queued-recovery-905.md`.
- **Explicit Non-Goals:**
  - Không sửa `#897` (`apps/server/src/routes/notification-logs.ts:88-90`), `#906`, `packages/api/src/contracts.ts`, `enqueue.ts`, `deliverSingleClassInviteSync` (`kernel.ts:387-456`), hay UI (`apps/web`, `apps/student`).
  - Không lộ `queuedAt` trên `GET /api/notification-logs`.
  - Không mở `POST /api/notification-logs/:id/resend` cho `status = "queued"` (giữ `409 not_failed`).
  - Không bump `package.json` trên `develop`; không chạy full E2E ở local.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Schema DB & Migration 0109](./phase-01-start.md) | Completed |
| 2 | [Phase 2: Requeue, Deliver & Stuck Recovery (TDD)](./phase-02-requeue-deliver-recovery-tdd.md) | Completed |
| 3 | [Phase 3: Cron, Docs, Review, Quality Gates & Beta Ship](./phase-03-scheduled-docs-verify-ship.md) | Completed |

## Acceptance Criteria

- [x] Migration thuần cộng thêm `0109_notification_record_queued_at.sql` bổ sung `queued_at` nullable và `notification_record_status_queued_idx`; `notification-record-migration.test.ts` chứng minh nâng cấp `0108 → 0109` sạch và `EXPLAIN QUERY PLAN` dùng prefix `status` trên index; `readiness.test.ts` phủ cột + index mới trên `/readyz`.
- [x] `requeueSingleFailedNotification` và `requeueFailedNotifications` đặt `queuedAt = now` và `sentAt = null` mà không đổi `createdAt`; giữ nguyên hợp đồng `409 not_failed` và không lộ `queuedAt` trên `GET /api/notification-logs`.
- [x] `deliverNotifications` hỗ trợ `maxPasses`, `budgetMs`, `monotonicNow`, `now` (kèm `timeoutMs` theo ngân sách còn lại khi bật `budgetMs`, check `delayMs`, `.trim()` `recipientEmail`, và giữ đúng thứ tự `ids`) mà không phá hành vi cũ.
- [x] `runStuckNotificationRecoveryCron` xử lý chính xác cả 11 kịch bản biên (bỏ qua `< 15m` gồm cả dòng vừa requeue, im lặng + không gọi `getMailer()` khi nhàn rỗi, thu hồi ngay `>= 2h`/hết lượt/thiếu email, hoàn tất thuần `in_app` & dòng có `sentAt != null`, auto-retry `[15m, 2h)` giữ `resend_epoch` với cursor phân trang chống starvation, kiểm tra cửa sổ & quyền sống `session_link_reminder` và giữ `too_early`, thiếu mailer chuyển `failed`, batch limit `15`/`50` đã clamp, `budgetMs`, CAS race safety, và mọi SQL `<= 100` bind params D1 trên cả `execute` + `batch`).
- [x] `dispatchScheduledCron` (`*/10 * * * *`) chạy theo thứ tự `dailyDeadlineReminder` → `sessionLinkReminder` → `runStuckNotificationRecovery` → `runZoomSync`, cô lập lỗi 4 chiều (kèm `sanitizeDeliveryError`), và giữ bất biến không gọi `getMailer()` ở tick nhàn rỗi.
- [ ] `docs/production-release-runbook.md` và `CHANGELOG.md` được cập nhật; `pnpm exec biome check .`, `pnpm check-types`, `pnpm build`, và `pnpm test` pass; PR beta vào `develop` được review, pass CI, merge và `Deploy Staging` xanh, kèm POT comment trên `#905`.

## Red Team Review

### Session — 2026-12-01
**Findings:** 11 phát hiện duy nhất sau khử trùng lặp từ 3 luồng đọc-only độc lập (Failure Mode Analyst, Security Adversary, Assumption Destroyer) — **11 accepted, 0 rejected**.
**Severity breakdown:** 0 Critical, 6 High, 5 Medium (sau khử trùng lặp).

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | `session_link_reminder` có thể lộ link Zoom khi buổi huỷ / lớp dừng / học viên bị gỡ sau lúc enqueue | High | Accept | `phase-02-requeue-deliver-recovery-tdd.md` (Task 2.1, 2.3) |
| 2 | Pha B bị head-of-line starvation nếu `>= 30` dòng `session_link_reminder` hết hạn nằm trước các email khác | High | Accept | `phase-02-requeue-deliver-recovery-tdd.md` (Task 2.1, 2.3) |
| 3 | `deliverNotifications` thiếu `timeoutMs` co giãn theo `budgetMs` (`mailer.ts` có thể treo ~22s/call) & check `delayMs` ở `pass > 0` | High | Accept | `phase-02-requeue-deliver-recovery-tdd.md` (Task 2.1, 2.2) |
| 4 | `ALTER TABLE notification_record DROP COLUMN queued_at` lỗi SQLite khi cột còn nằm trong `notification_record_status_queued_idx` | High | Accept | `phase-01-start.md` (Task 1.2) |
| 5 | `Proxy` đếm `paramCount <= 100` chỉ bọc `client.execute` sẽ bỏ sót toàn bộ `db.batch(...)` + cần guard `statements.length > 0` | High | Accept | `phase-02-requeue-deliver-recovery-tdd.md` (Task 2.1, 2.3) |
| 6 | Thiếu clamp `autoRetryBatchLimit`, thiếu `.trim()` đối xứng cho `recipientEmail` giữa Pha A/B/`deliver.ts`, và thiếu `ORDER BY` ở Pha A | High | Accept | `phase-02-requeue-deliver-recovery-tdd.md` (Task 2.1, 2.2, 2.3) |
| 7 | `session_link_reminder` trạng thái `"too_early"` bị ép fail nhầm thay vì giữ `queued` | Medium | Accept | `phase-02-requeue-deliver-recovery-tdd.md` (Task 2.1, 2.3) |
| 8 | `parseSessionLinkReminderSlot` cần kiểm `sepIdx > 0`, `studentId.length > 0`, `time` khớp `HH:MM` | Medium | Accept | `phase-02-requeue-deliver-recovery-tdd.md` (Task 2.1, 2.3) |
| 9 | `scheduled.ts` log lỗi recovery qua `sanitizeDeliveryError` để đồng nhất bảo vệ token/bí mật | Medium | Accept | `phase-03-scheduled-docs-verify-ship.md` (Task 3.1) |
| 10 | Lệnh `pnpm --filter @teacher-os/db db:generate` không truyền `--` thừa với `pnpm@10.33.1` | Medium | Accept | `phase-01-start.md` (Task 1.1) |
| 11 | Làm rõ `EXPLAIN QUERY PLAN` dùng index prefix `status = 'queued'` với `coalesce(queued_at, created_at)` | Medium | Accept | `phase-01-start.md` (Task 1.2) |

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-requeue-deliver-recovery-tdd.md`, `phase-03-scheduled-docs-verify-ship.md`
- Decision deltas checked: 11
- Reconciled stale references: 11
- Unresolved contradictions: 0

## Validation Log

### Verification Results
- **Tier:** Standard (Fact Checker + Contract Verifier)
- **CLI Validate:** `ak plan validate plans/261201-0727-905-notifications-stuck-queued-recovery` → `[OK] ... is a valid plan directory`
- **Claims checked:** 16 | **Verified:** 16 | **Failed:** 0 | **Unverified:** 0
  - `packages/db/src/schema/notification-record.ts:56-84` (`sentAt`, `createdAt`, indexes) — verified.
  - `packages/db/package.json:14` (`"db:generate": "drizzle-kit generate"`) — verified.
  - `packages/auth/src/mail/mailer.ts:12-13, 88, 108-124` (`timeoutMs`, `10_000` default, `429`/`5xx` retry `<= 2_000ms`) — verified.
  - `apps/server/src/lib/notifications/requeue.ts:78-266` (`requeueSingleFailedNotification`, `requeueFailedNotifications`, `clampRequeueBatchLimit`) — verified.
  - `apps/server/src/lib/notifications/deliver.ts:76-97, 167-332` (`sanitizeDeliveryError`, `deliverNotifications`, `SELECT_CHUNK = 50`) — verified.
  - `apps/server/src/lib/notifications/templates.ts:752-764` (`sessionLinkReminderEvent`, `idempotencyKey`, `refId`) — verified.
  - `packages/api/src/session-link-email.ts:52-84` (`evaluateSessionLinkReminderWindow`) — verified.
  - `apps/server/src/lib/notifications/session-link-reminder.ts:109-148` (`classTable`, `enrollment`, `lesson` guards) — verified.
  - `apps/server/src/lib/scheduled.ts:19-154` (`ScheduledDispatchDeps`, `dispatchScheduledCron`) & `apps/server/src/lib/scheduled.test.ts:17, 149-425` (`fakeDb`) — verified.
  - `apps/server/src/routes/readiness.ts:23-109` (`REQUIRED_OBJECTS`, `REQUIRED_COLUMN_TOTAL`, `PROBE_QUERY`) & `apps/server/src/readiness.test.ts:78-139` — verified.
  - `docs/production-release-runbook.md:1010, 1110-1115` & `CHANGELOG.md:13-16` — verified.

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-requeue-deliver-recovery-tdd.md`, `phase-03-scheduled-docs-verify-ship.md`
- Decision deltas checked: 11
- Reconciled stale references: 0
- Unresolved contradictions: 0

<!-- slug: 905-notifications-stuck-queued-recovery -->
