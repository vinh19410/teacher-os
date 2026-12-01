---
phase: 1
title: "Phase 1: TDD Red, Pacing, Requeue Clamp & Green Tests"
status: completed
priority: P2
effort: "1h"
dependencies: []
---

# Phase 1: TDD Red, Pacing, Requeue Clamp & Green Tests

## Goal
Viết trước bộ test TDD Red kiểm chứng hành vi pacing `sendIntervalMs`, xử lý `queuedEmailIds` + `.catch` ở `/debt-reminders`, và `clampRequeueBatchLimit` (kèm đo tham số bind SQL D1 `<= 100`), sau đó cài đặt logic sản phẩm và xác minh toàn bộ `apps/server` test pass.

## Files to Create / Modify
- Modify: `apps/server/src/lib/notifications/notifications.test.ts`
- Modify: `apps/server/src/routes/notification-logs.test.ts`
- Modify: `apps/server/src/routes/debt-reminders.test.ts`
- Modify: `apps/server/src/lib/notifications/emit.ts`
- Modify: `apps/server/src/lib/notifications/requeue.ts`
- Modify: `apps/server/src/app.ts`
- Modify: `apps/server/src/routes/notification-logs.ts`
- Modify: `apps/server/src/routes/kernel.ts`
- Modify: `apps/server/src/routes/holidays.ts`
- Modify: `apps/server/src/routes/assignments/index.ts`
- Modify: `apps/server/src/routes/grading.ts`
- Modify: `apps/server/src/routes/student-placement-test.ts`

## Tasks & Steps

### Task 1.1 — Viết test đỏ (TDD Red) cho `resolveNotificationSendIntervalMs`, `clampRequeueBatchLimit`, route pacing, và D1 bind limit
<!-- Updated: Red-Team Review - isolate nt-failed-1 via tuition filter + await Promise.all(backgroundJobs), assert executed.length & UPDATE paramCount, isolate studentIds per debt-reminder case, and arm DB fault after enqueue insert -->
- Goal: Tái hiện rõ các khoảng trống ở tầng hành vi bằng test tự động trước khi sửa code sản phẩm.
- Target files and symbols:
  - `apps/server/src/lib/notifications/notifications.test.ts`
  - `apps/server/src/routes/notification-logs.test.ts` (`buildResendApp`, `POST /api/notification-logs resend (#464)`)
  - `apps/server/src/routes/debt-reminders.test.ts` (describe cô lập mới)
- Steps:
  1. Trong `apps/server/src/lib/notifications/notifications.test.ts`:
     - Để test chạy qua pha nạp ESM ở TDD Red, tra cứu `resolveNotificationSendIntervalMs` và `clampRequeueBatchLimit` bằng dynamic import (`(await import("./emit") as Record<string, unknown>).resolveNotificationSendIntervalMs` và tương tự cho `./requeue`). (Sẽ đổi sang static import chuẩn ở Task 1.2.)
     - Thêm `describe("pacing sendIntervalMs và clamp limit requeue (#1110)", ...)` gồm:
       a. Test `resolveNotificationSendIntervalMs`: `{ runInBackground } -> 550`, `{} -> 0`, `{ runInBackground, sendIntervalMs: 0 } -> 0`, `{ runInBackground, sendIntervalMs: 250 } -> 250`, `{ sendIntervalMs: 120 } -> 120`, `{ runInBackground, sendIntervalMs: -10 } -> 0`, `NaN`/`±Infinity` rơi về `550` (có `runInBackground`) hoặc `0` (sync).
       b. Test `clampRequeueBatchLimit`: `undefined`/`NaN`/`Infinity`/`-Infinity -> 50`, `120/51/50 -> 50`, `25 -> 25`, `3.9 -> 3`, `1/0.5/0/-5 -> 1`.
       c. Test `requeueFailedNotifications` với libsql `Proxy` đếm tham số bind SQL (giữ `recording = false` khi seed 60 dòng `failed`, chỉ bật `recording = true` quanh lời gọi `requeueFailedNotifications(..., { limit: 120 })`): khẳng định `requeued === 50`, `remaining === 10`, `executed.length >= 4`, có ít nhất 1 câu `UPDATE "notification_record"` với `0 < paramCount <= 100`, và mọi câu SQL trong `executed` đều có `paramCount <= 100`; kiểm tra tiếp `limit: 0` (requeue 1, remaining 9), `limit: -5` (requeue 1, remaining 8), `limit: 3.9` (requeue 3, remaining 5), `limit: NaN` (requeue 5, remaining 0).
  2. Trong `apps/server/src/routes/notification-logs.test.ts`:
     - Import `vi` từ `"vitest"`.
     - Mở rộng `buildResendApp` (dòng 431) nhận thêm `notificationSendIntervalMs?: number` và truyền vào `notificationLogRoutes`.
     - Thêm test cho `POST /resend-failed` bằng 3 bản ghi `failed` thuộc nhóm `eventGroup: "tuition"` và gửi body `{ event: "tuition" }` (tránh va chạm `nt-failed-1` vốn thuộc `class_invite` từ `beforeEach`): với `runInBackground` không truyền override → `await Promise.all(backgroundJobs)` rồi khẳng định `sentCalls.length === 3` và `sleepDelays` (qua `vi.spyOn(globalThis, "setTimeout")` bật sau seed, khôi phục trong `finally`) bằng `[550, 550]`; với `runInBackground` + `notificationSendIntervalMs: 0` → `await Promise.all(backgroundJobs)` rồi khẳng định `sentCalls.length === 3` và `sleepDelays` bằng `[]`; khi sync không có `runInBackground` → `sentCalls.length === 3` và `sleepDelays` bằng `[]`.
     - Thêm test cho `POST /:id/resend` (1 bản ghi failed) với `runInBackground` → `await Promise.all(backgroundJobs)` rồi khẳng định `sentCalls.length === 1` và `sleepDelays` bằng `[]`.
  3. Trong `apps/server/src/routes/debt-reminders.test.ts`:
     - Import `vi` từ `"vitest"`.
     - Tạo một `describe("POST /api/debt-reminders pacing và runInBackground (#1110)", ...)` hoàn toàn cô lập (DB in-memory riêng, helper `buildApp` riêng, và `studentId` riêng cho từng case 3.a–3.d để không bị trùng khóa `tuition_reminder:<invoiceId>:<today>` hay gộp chung hóa đơn chưa trả giữa các case):
       a. `studentIds` riêng (3 hóa đơn chưa trả) + `runInBackground` + `notificationRetryDelaysMs: [0, 0]` (không đặt `notificationSendIntervalMs`) → HTTP 200 `{ queued: 3, skipped: 0 }`, `await Promise.all(backgroundJobs)`, `sentMails.length === 3`, `sleepDelays` bằng `[550, 550]`.
       b. `studentIds` riêng (3 hóa đơn chưa trả) + `runInBackground` + `notificationSendIntervalMs: 0` qua `AppDeps` → HTTP 200 `{ queued: 3, skipped: 0 }`, `await Promise.all(backgroundJobs)`, `sentMails.length === 3`, `sleepDelays` bằng `[]`.
       c. `studentIds` riêng (học viên trống email `email: ""`, 1 hóa đơn) + `runInBackground` → HTTP 200 `{ queued: 1, skipped: 0 }`, `backgroundJobs.length === 0`, `sentMails.length === 0`, bản ghi DB có `channels === "in_app"` và `status === "sent"`.
       d. Lỗi DB trong `deliverNotifications` nền khi `runInBackground`: dùng DB proxy chỉ bật fault (`deliverFaultArmed = true`) khi `db.insert` (của `enqueueNotifications`) chạy xong, khiến câu `db.select` ngay sau đó trong `deliverNotifications` ném `"query failed Authorization: Bearer re_live_debt_secret_999"` (không chạm 7 lượt `select` trước đó); spy `console.error` trong `try/finally`, khẳng định `res.status === 200`, `backgroundJobs.length === 1`, `await Promise.all(backgroundJobs)` không ném unhandled rejection, log có `"Bearer [REDACTED]"` và không lộ secret.
  4. Chạy vitest để xác nhận trạng thái TDD Red.
- Success criteria: Tất cả 60 test cũ giữ nguyên pass, còn các test mới `#1110` fail rõ ràng với assertion error (không lỗi cú pháp).
- Verify: `pnpm --filter server exec vitest run src/lib/notifications/notifications.test.ts src/routes/notification-logs.test.ts src/routes/debt-reminders.test.ts` thoát mã khác `0` do lỗi assertion trên các test mới (Red phase — thoát mã `0` là failure).

### Task 1.2 — Cài đặt `resolveNotificationSendIntervalMs`, `clampRequeueBatchLimit`, pacing cho `triggerResendDelivery` & `/debt-reminders`, và đồng bộ DI
- Goal: Hoàn thiện logic pacing, kẹp giới hạn requeue, vá 2 bug ẩn ở `/debt-reminders`, và đồng bộ DI `notificationSendIntervalMs` trên toàn `AppDeps` + các sub-route.
- Target files and symbols:
  - `apps/server/src/lib/notifications/emit.ts` (`DEFAULT_EMIT_SEND_INTERVAL_MS`, `resolveNotificationSendIntervalMs`, `emitNotifications`)
  - `apps/server/src/lib/notifications/requeue.ts` (`clampRequeueBatchLimit`, `requeueFailedNotifications`)
  - `apps/server/src/app.ts` (`AppDeps`)
  - `apps/server/src/routes/notification-logs.ts` (`NotificationLogRouteDeps`, `triggerResendDelivery`)
  - `apps/server/src/routes/kernel.ts` (`kernelRoutes` deps, `POST /debt-reminders`)
  - `apps/server/src/routes/holidays.ts` (`holidayRoutes` deps)
  - `apps/server/src/routes/assignments/index.ts` (`assignmentRoutes` deps)
  - `apps/server/src/routes/grading.ts` (`gradingRoutes` deps)
  - `apps/server/src/routes/student-placement-test.ts` (`StudentPlacementTestRouteDeps`)
  - `apps/server/src/lib/notifications/notifications.test.ts` (đổi sang static import)
- Steps:
  <!-- Updated: Red-Team Review - pin minimal Pick<NotificationDeps, ...> signature and avoid hand-editing plan.md Phases table -->
  1. Trong `emit.ts`: export `resolveNotificationSendIntervalMs(deps: Pick<NotificationDeps, "sendIntervalMs" | "runInBackground">): number` và gọi nó trong `emitNotifications`.
  2. Trong `requeue.ts`: export `clampRequeueBatchLimit(limit)` (`!Number.isFinite(limit)` → `RESEND_BATCH_LIMIT`, ngược lại `Math.min(Math.max(1, Math.trunc(limit)), RESEND_BATCH_LIMIT)`), cập nhật JSDoc của `requeueFailedNotifications`, và dùng `clampRequeueBatchLimit(filter.limit)`.
  3. Thêm `notificationSendIntervalMs?: number;` ngay dưới `notificationRetryDelaysMs?: number[];` ở `AppDeps` (`app.ts:165`), `kernelRoutes` (`kernel.ts:234`), `NotificationLogRouteDeps` (`notification-logs.ts:44`), `holidayRoutes` (`holidays.ts:595`), `assignmentRoutes` (`assignments/index.ts:49`), `gradingRoutes` (`grading.ts:531`), và `StudentPlacementTestRouteDeps` (`student-placement-test.ts:84`).
  4. Trong `notification-logs.ts`: cập nhật `triggerResendDelivery` dùng `resolveNotificationSendIntervalMs(notifDeps)` và gắn `deliverOptions.sendIntervalMs = sendIntervalMs` khi `sendIntervalMs > 0`. Giữ nguyên `.catch` ở dòng 79-81 (phạm vi `#897`).
  5. Trong `kernel.ts`: cập nhật `POST /debt-reminders` dùng `{ createdIds, queuedEmailIds }`, chỉ gọi `deliverNotifications` khi `queuedEmailIds.length > 0` với `expectedEpochById` trên `queuedEmailIds` và `sendIntervalMs` từ `resolveNotificationSendIntervalMs(notifDeps)`, bọc `delivery.catch(...)` với `sanitizeDeliveryError` trên nhánh `runInBackground`, và giữ nguyên response `{ queued: createdIds.length, skipped: events.length - createdIds.length }`.
  6. Trong `notifications.test.ts`: chuyển `resolveNotificationSendIntervalMs` và `clampRequeueBatchLimit` sang static import chuẩn.
- Success criteria: Code sạch kiểu TypeScript, khớp 100% thiết kế đã khóa.
- Verify: `pnpm --filter server exec vitest run src/lib/notifications/notifications.test.ts src/routes/notification-logs.test.ts src/routes/debt-reminders.test.ts` thoát mã `0` và mọi test case pass.

### Task 1.3 — Xác minh toàn bộ test suite của `apps/server` và cập nhật Phase 1
- Goal: Bảo đảm không có test nào khác trong `apps/server` bị fail hoặc chậm bất thường do thay đổi pacing.
- Target files and symbols: toàn bộ `apps/server`
- Steps:
  1. Chạy `pnpm --filter server test` và kiểm tra thời lượng cũng như kết quả pass 100%.
  2. Cập nhật `status: completed` trong frontmatter `phase-01-start.md` và chạy `ak plan reindex` (không sửa tay bảng Phases trong `plan.md`).
- Success criteria: Toàn bộ test file trong `apps/server` pass sạch.
- Verify: `pnpm --filter server test` thoát mã `0` với 0 failure.

## Verification
- `pnpm --filter server exec vitest run src/lib/notifications/notifications.test.ts src/routes/notification-logs.test.ts src/routes/debt-reminders.test.ts`
- `pnpm --filter server test`

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
