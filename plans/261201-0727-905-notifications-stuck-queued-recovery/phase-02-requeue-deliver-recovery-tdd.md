---
phase: 2
title: "Phase 2: Requeue, Deliver & Stuck Recovery (TDD)"
status: done
priority: P1
effort: "1.5h"
dependencies: [1]
---

# Phase 2: Requeue, Deliver & Stuck Recovery (TDD)

## Goal
Viết trước bộ test TDD Red cho `requeue`, `deliverNotifications`, và `runStuckNotificationRecoveryCron` (11 kịch bản + giới hạn D1 `<= 100` bind params + API contract `/api/notification-logs`), sau đó cài đặt logic sản phẩm đạt xanh toàn bộ.

## Files to Create / Modify
- Modify: `apps/server/src/lib/notifications/notifications.test.ts`
- Create: `apps/server/src/lib/notifications/recover-stuck-queued.test.ts`
- Modify: `apps/server/src/routes/notification-logs.test.ts`
- Modify: `apps/server/src/lib/notifications/requeue.ts`
- Modify: `apps/server/src/lib/notifications/deliver.ts`
- Create: `apps/server/src/lib/notifications/recover-stuck-queued.ts`

## Tasks & Steps

### Task 2.1 — Viết TDD Red tests cho `requeue`, `deliverNotifications`, `recover-stuck-queued` và `/api/notification-logs`
<!-- Updated: Red-Team Review - intercept both execute & batch in Proxy, test session_link_reminder live enrollment/class/lesson & too_early guards, whitespace email symmetry, and cursor pagination against starvation -->
- Goal: Tái hiện đầy đủ các trường hợp biên và ràng buộc D1/CAS/mailer/bảo mật bằng test trước khi sửa mã sản phẩm.
- Target files and symbols:
  - `apps/server/src/lib/notifications/notifications.test.ts`
  - `apps/server/src/lib/notifications/recover-stuck-queued.test.ts`
  - `apps/server/src/routes/notification-logs.test.ts`
- Steps:
  1. Trong `apps/server/src/lib/notifications/notifications.test.ts`:
     - Thêm test cho `requeueSingleFailedNotification` và `requeueFailedNotifications` nhận `now`: bản ghi `failed` tạo 24h trước (kèm `sentAt` cũ) sau khi requeue giữ nguyên `createdAt` cũ, có `queuedAt` bằng `now()`, `sentAt === null`, `resendEpoch` tăng 1, và kiểm tra không vượt `<= 100` bind params D1.
     - Thêm test cho `deliverNotifications` với các option mới (`maxPasses`, `budgetMs`, `monotonicNow`, `now`, và thứ tự `ids` đầu vào):
       a. `maxPasses: 1` chỉ gọi `mailer.send` đúng 1 lần khi lỗi (`retryCount: 0 → 1`, `status` vẫn `'queued'`); gọi lại với `retryCount: 2` → tăng lên `3` và chuyển `'failed'`.
       b. `budgetMs` + `monotonicNow` giả lập: dừng sớm trước email vượt ngân sách, không ngủ `sleep(delayMs)` hoặc `sleep(sendIntervalMs)` nếu phần còn lại không đủ chứa, giữ phần còn lại ở `'queued'`, và truyền `timeoutMs` giới hạn theo ngân sách còn lại khi `budgetMs` được đặt.
       c. `now` được dùng ghi `sentAt` khi thành công, thứ tự gửi tuân theo thứ tự `ids` đầu vào (`['id-z', 'id-a']`), và `recipientEmail` chỉ gồm khoảng trắng (`"   "`) được bỏ qua an toàn.
  2. Tạo `apps/server/src/lib/notifications/recover-stuck-queued.test.ts` dùng libsql in-memory + migrations thật + `Proxy` bọc **cả `execute` lẫn `batch`** đếm `paramCount` cho mọi statement:
     - Kịch bản 1: Dòng `queued` mới (`age < 15m`, gồm dòng có `createdAt = now - 24h` nhưng `queuedAt = now - 5m`) → bỏ qua hoàn toàn, `getMailer` không được gọi.
     - Kịch bản 2: Tick nhàn rỗi (0 dòng kẹt) → trả về các bộ đếm đều `0`, `getMailer` không được gọi, không log `console.info` hay `console.warn`.
     - Kịch bản 3: Dòng cũ `>= 2h` (`queuedAt = null`) → Pha A chuyển thẳng `failed` theo thứ tự cũ nhất trước, 0 lần `mailer.send`, bảo toàn `lastError` cũ (qua `sanitizeDeliveryError`) khi có hoặc dùng lỗi mặc định khi null, giữ nguyên `retryCount` & `readAt`; giới hạn `50`/tick và 60 dòng `>= 2h` KHÔNG chặn các dòng `[15m, 2h)` ở Pha B.
     - Kịch bản 4: Dòng `15m <= age < 2h` + mailer khỏe → Pha B gọi `deliverNotifications` (`maxPasses: 1`, `sendIntervalMs`, giữ `resendEpoch`: `0 → recordId`, `1 → recordId:resend:1`) → chuyển `sent` hoặc `read` (nếu `readAt != null`).
     - Kịch bản 5: Dòng `15m <= age < 2h` + mailer lỗi qua 3 tick liên tiếp → `retryCount: 0 → 1 → 2 → 3` rồi `failed` với `E-selfomy-alignment-010: ...`, giữ nguyên `readAt`.
     - Kịch bản 6: Dòng `15m <= age < 2h` + `!mailer` (`getMailer: () => undefined`) → chuyển `failed` ngay với `E-selfomy-alignment-010: Hệ thống gửi email chưa sẵn sàng khi xử lý hàng đợi`, không kẹt `queued`.
     - Kịch bản 7: `session_link_reminder` ở `[15m, 2h)`:
       - Buổi `upcoming` + lớp `active` + ghi danh `active` + còn trong cửa sổ `"due"` → gửi lại thành công.
       - Đã qua giờ bắt đầu (`started`), `invalid`, hoặc `refId`/`idempotencyKey` dị dạng (gồm cả `refId = "2026-12-01"` thiếu `classId:` hay `studentId = ""`) → chuyển `failed` ngay (`0` lần `mailer.send`); hỗ trợ `classId`/`studentId` có ký tự `:`.
       - Cửa sổ `"too_early"` → giữ nguyên `queued` (không đánh fail nhầm).
       - Bảo mật thu hồi quyền: buổi bị huỷ (`lesson.status = 'cancelled'`), lớp bị tạm dừng (`class.status != 'active'`), hoặc học viên bị gỡ khỏi lớp (`enrollment.status = 'removed'`) dù đang `"due"` → chuyển `failed` ngay (`0` lần `mailer.send`), không lộ link Zoom.
       - Chống starvation Pha B: 35 dòng `session_link_reminder` hết hạn ở `[15m, 2h)` KHÔNG chặn 5 dòng `grade_returned` mới hơn ở `[15m, 2h)` phía sau được auto-retry trong cùng 1 tick.
     - Kịch bản 8: Dữ liệu bẩn ở `queued > 15m`: thuần `channels = 'in_app'` (`readAt = null` → `sent`, `readAt != null` → `read`, `sentAt = now`, `lastError = null`, `0` lần `mailer.send`); `channels = 'email,in_app'` với `recipientEmail` null/trống/khoảng trắng (`"   "`), `channels = ''`, hoặc `retryCount >= 3` → `failed` ngay, `0` lần `mailer.send`; và dòng `queued` nhưng lỡ có `sentAt != null` được hoàn tất sang `sent`/`read` giữ `sentAt`.
     - Kịch bản 9: Giới hạn `autoRetryBatchLimit = 15` (cũ nhất trước, clamp cả giá trị biên `0`/`NaN` giữ `[1, 50]`) và `tickBudgetMs` dừng sớm giữ phần còn lại `queued`.
     - Kịch bản 10: CAS race safety (dòng đổi sang `sent` hoặc tăng `resendEpoch` trước khi UPDATE) → không ghi đè.
     - Kịch bản 11: Mọi câu SQL (cả `SELECT` lẫn `UPDATE` trong `execute` và `batch`) đều có `paramCount <= 100`, đồng thời assert `executed.some(q => q.sql.toLowerCase().includes("update"))`.
  3. Trong `apps/server/src/routes/notification-logs.test.ts`:
     - Khẳng định `GET /api/notification-logs` không trả key `queuedAt` trên các row.
     - Thêm test tích hợp: dòng `queued` quá hạn bị `POST /api/notification-logs/:id/resend` trả `409 not_failed`; sau khi `runStuckNotificationRecoveryCron` chuyển dòng đó sang `failed` (do quá 2h hoặc thiếu mailer), `POST /api/notification-logs/:id/resend` trả `200`, đặt `queuedAt` mới, tăng `resendEpoch`, và gửi email thành công.
- Success criteria: Chạy vitest xác nhận các test mới fail đúng nguyên nhân chưa cài đặt (Red phase).
- Verify: `pnpm --filter server exec vitest run src/lib/notifications/notifications.test.ts src/routes/notification-logs.test.ts src/lib/notifications/recover-stuck-queued.test.ts` thoát mã khác `0` (Red phase — thoát mã `0` là failure).

### Task 2.2 — Cập nhật `requeue.ts` và mở rộng `deliver.ts`
<!-- Updated: Red-Team Review - bound budgetMs across sleep(delayMs), cap mail timeoutMs under budgetMs, and trim recipientEmail -->
- Goal: Gắn `queuedAt = now` + `sentAt = null` khi requeue, và mở rộng tương thích ngược `deliverNotifications` hỗ trợ `maxPasses`, `budgetMs`, `monotonicNow`, `now`, và thứ tự `pendingIds`.
- Target files and symbols:
  - `apps/server/src/lib/notifications/requeue.ts` (`requeueSingleFailedNotification`, `requeueFailedNotifications`)
  - `apps/server/src/lib/notifications/deliver.ts` (`deliverNotifications`)
- Steps:
  1. Trong `apps/server/src/lib/notifications/requeue.ts`:
     - Thêm `options?: { now?: () => Date }` vào `requeueSingleFailedNotification`, tính `const queuedAt = options?.now ? options.now() : new Date();` và thêm `queuedAt, sentAt: null` vào `.set({...})`.
     - Thêm `now?: () => Date;` vào `filter` của `requeueFailedNotifications`, tính `const queuedAt = filter.now ? filter.now() : new Date();` và thêm `queuedAt, sentAt: null` vào `.set({...})`. Không sửa `createdAt`, giữ nguyên `eq(notificationRecord.status, "failed")`.
  2. Trong `apps/server/src/lib/notifications/deliver.ts`:
     - Mở rộng `options` thêm `maxPasses?: number; budgetMs?: number; monotonicNow?: () => number; now?: () => Date;`.
     - Chuẩn hóa `const maxPasses = typeof options?.maxPasses === "number" && Number.isFinite(options.maxPasses) ? Math.min(Math.max(1, Math.trunc(options.maxPasses)), MAX_EMAIL_ATTEMPTS) : MAX_EMAIL_ATTEMPTS;`.
     - Định nghĩa `const budgetMs = typeof options?.budgetMs === "number" && Number.isFinite(options.budgetMs) ? Math.max(0, options.budgetMs) : undefined;` và `const readMonotonic = options?.monotonicNow ?? (() => Date.now());` cùng `const startedAt = readMonotonic();` và helper `remainingBudgetMs(extraMs = 0)` (`budgetMs === undefined ? Number.POSITIVE_INFINITY : budgetMs - (readMonotonic() - startedAt) - extraMs`) + `hasBudgetRemaining(extraMs = 0)` (`remainingBudgetMs(extraMs) > 0`).
     - Kiểm tra `hasBudgetRemaining(delayMs)` trước `await sleep(delayMs)` khi `pass > 0`, kiểm tra `hasBudgetRemaining()` sau `await sleep(delayMs)` (trước vòng `SELECT`), trước mỗi row trong vòng `for (const row of rows)`, trước `await sleep(sendIntervalMs)` với `hasBudgetRemaining(sendIntervalMs)`, và sau `await sleep(sendIntervalMs)` với `hasBudgetRemaining()`. Khi hết ngân sách, thoát cả vòng `rows` lẫn vòng `pass`.
     - Siết `if (!row.recipientEmail?.trim()) continue;` ở `deliver.ts:238`.
     - Khi `budgetMs !== undefined`, truyền `timeoutMs: Math.min(10_000, Math.max(1_000, Math.floor(remainingBudgetMs())))` xuống `mailer.send(...)` để 1 lần timeout Resend không vượt quá trần `budgetMs` quá mức (không truyền `timeoutMs` khi caller không đặt `budgetMs`, bảo toàn tương thích tuyệt đối với test cũ).
     - Sau khi gom `rows` theo chunk `SELECT_CHUNK`, sắp xếp `rows` theo vị trí xuất hiện trong `pendingIds` (`orderById`).
     - Khi cập nhật `sent`/`read`, dùng `sentAt: options?.now ? options.now() : new Date()`.
- Success criteria: Các test mới của `requeue` và `deliverNotifications` trong `notifications.test.ts` pass toàn bộ mà không làm vỡ test cũ.
- Verify: `pnpm --filter server exec vitest run src/lib/notifications/notifications.test.ts` thoát mã `0` với toàn bộ test pass.

### Task 2.3 — Tạo `recover-stuck-queued.ts` và đưa toàn bộ test Phase 2 về xanh
<!-- Updated: Red-Team Review - cursor pagination in Phase B, live DB eligibility check for session_link_reminder, too_early keep-queued, strict slot parser, clamp autoRetryBatchLimit, symmetric trim, ORDER BY in Phase A, and non-empty batch guard -->
- Goal: Cài đặt hoàn chỉnh `runStuckNotificationRecoveryCron` 2 tầng chống starvation, CAS + D1-safe, không gọi `getMailer()` khi nhàn rỗi, kiểm chứng quyền `session_link_reminder`, và pass toàn bộ test Phase 2.
- Target files and symbols:
  - `apps/server/src/lib/notifications/recover-stuck-queued.ts` (`STUCK_QUEUED_THRESHOLD_MS`, `MAX_AUTO_RETRY_AGE_MS`, `FAIL_RECLAIM_BATCH_LIMIT`, `AUTO_RETRY_BATCH_LIMIT`, `RECOVERY_TICK_BUDGET_MS`, `DEFAULT_RECOVERY_SEND_INTERVAL_MS`, `parseSessionLinkReminderSlot`, `runStuckNotificationRecoveryCron`)
  - `apps/server/src/lib/notifications/recover-stuck-queued.test.ts`
  - `apps/server/src/routes/notification-logs.test.ts`
- Steps:
  1. Tạo `apps/server/src/lib/notifications/recover-stuck-queued.ts` theo đúng thiết kế đã khóa:
     - Export các hằng số và kiểu `StuckNotificationRecoveryDeps`, `StuckNotificationRecoveryCronResult`. Kẹp cả `failBatchLimit` và `autoRetryBatchLimit` vào `[1, FAIL_RECLAIM_BATCH_LIMIT]` (dùng helper chung `clampBatchLimit`, tái sử dụng `clampRequeueBatchLimit` từ `./requeue`).
     - Export `parseSessionLinkReminderSlot(row: { refId: string; idempotencyKey: string; studentId: string })`: kiểm tra `const sepIdx = row.refId.lastIndexOf(":"); if (sepIdx <= 0 || row.studentId.length === 0) return null;`, kiểm tra `idempotencyKey.startsWith(\`session_link_reminder:\${row.refId}:\`)` và `idempotencyKey.endsWith(\`:\${row.studentId}\`)` (và độ dài khớp không chồng lấn), tách `classId = row.refId.slice(0, sepIdx)`, `date = row.refId.slice(sepIdx + 1)`, `time` ở giữa, và xác nhận `time` khớp `/^(?:[01]\d|2[0-3]):[0-5]\d$/`.
     - **Quan trọng:** luôn truyền `staleCutoffMs` và `maxAutoRetryCutoffMs` là số nguyên milliseconds (`number`) vào `sql\`coalesce(${notificationRecord.queuedAt}, ${notificationRecord.createdAt}) ...\``, tuyệt đối không truyền `Date`.
     - **Pha A (Order xác định + không lọt khe):** SELECT tối đa `failBatchLimit` (kẹp `[1, 50]`) bản ghi `status = 'queued' AND coalesce(queued_at, created_at) <= staleCutoffMs` thỏa ít nhất 1 điều kiện (`sent_at IS NOT NULL` | `coalesce(queued_at, created_at) <= maxAutoRetryCutoffMs` | `retry_count >= MAX_EMAIL_ATTEMPTS` | `instr(',' || channels || ',', ',email,') = 0` | `recipient_email IS NULL OR length(trim(recipient_email)) = 0`), `ORDER BY coalesce(queued_at, created_at) ASC, id ASC LIMIT ${failBatchLimit}`. Thực thi cập nhật qua helper `runBatchCasUpdates(db, statements)` (luôn guard `if (statements.length > 0)` trước `db.batch([statements[0], ...statements.slice(1)])`) với `WHERE id=? AND status='queued' AND resend_epoch=? RETURNING id`:
       - Nếu `row.sentAt !== null` hoặc (`!hasEmail && hasInApp`) → `status = CASE WHEN read_at IS NULL THEN 'sent' ELSE 'read' END`, `sentAt = row.sentAt ?? now`, `lastError = null`.
       - Thiếu email (`!hasEmail || !row.recipientEmail?.trim()`) → `failed`, `lastError = sanitizeDeliveryError(MISSING_RECIPIENT_ERROR).failedError`.
       - Hết lượt / quá 2h → `failed`, `lastError = sanitizeDeliveryError(row.lastError?.trim() ? row.lastError : EXPIRED_QUEUE_ERROR).failedError`.
     - **Pha B (Phân trang chống starvation + xác thực `session_link_reminder` sống):**
       - Quét phân trang bằng cursor `(effectiveQueuedAt, id)` trong cửa sổ `(maxAutoRetryCutoffMs, staleCutoffMs]` (giữ `sent_at IS NULL`, `retryCount < MAX_EMAIL_ATTEMPTS`, `instr(',' || channels || ',', ',email,') > 0`, `recipientEmail IS NOT NULL AND length(trim(recipientEmail)) > 0`, `ORDER BY coalesce(queued_at, created_at) ASC, id ASC`, mỗi trang `30` dòng, tối đa `10` trang) cho đến khi thu đủ `autoRetryBatchLimit` `validCandidates` hoặc hết cửa sổ (và hoàn thành thu hồi các dòng không hợp lệ tối đa `failBatchLimit` cho Pha B).
       - Với dòng `session_link_reminder`:
         - Nếu slot `null` hoặc `windowRes.status === "started" || windowRes.status === "invalid"` → đưa vào danh sách fail ngay (`SESSION_LINK_EXPIRED_ERROR`).
         - Nếu `windowRes.status === "too_early"` → bỏ qua giữ nguyên `queued` (không đánh fail).
         - Nếu `windowRes.status === "due"` → gom kiểm tra live DB theo chunk `<= 25`: xác nhận tồn tại `lesson` (`status = 'upcoming'`, `classId`, `date`, `time`) nối `classTable` (`status = 'active'`) nối `enrollment` (`status = 'active'`, `studentId`). Nếu không còn hiệu lực (buổi huỷ, lớp dừng, hoặc học viên bị gỡ) → đưa vào danh sách fail ngay (`"Buổi học hoặc ghi danh không còn hiệu lực để gửi link"`, 0 lần gọi `mailer.send`); nếu còn hiệu lực → thêm vào `validCandidates`.
       - Thực thi `runBatchCasUpdates` cho các dòng fail của Pha B (`WHERE id=? AND status='queued' AND sent_at IS NULL AND resend_epoch=? RETURNING id`).
       - Với `validCandidates`: nếu rỗng → KHÔNG gọi `getMailer()`; nếu khác rỗng → resolve `mailer = deps.mailer ?? deps.getMailer?.()`, nếu `!mailer` → fail tối đa `failBatchLimit` dòng trong `validCandidates` qua `runBatchCasUpdates` với `NO_MAILER_ERROR`; nếu có `mailer` → lấy `toDeliver = validCandidates.slice(0, autoRetryBatchLimit)`, gọi `deliverNotifications` với `{ retryDelaysMs: deps.retryDelaysMs, sendIntervalMs, expectedEpochById, maxPasses: 1, budgetMs: tickBudgetMs, monotonicNow: deps.monotonicNow, now: deps.now }`, sau đó SELECT lại trạng thái của `toDeliver` (chunk `<= 50`) để đếm `retriedSent`, `retriedFailed`, `retriedStillQueued`.
     - Chỉ `console.info("[notifications] stuck queued recovery:", result)` khi tổng số dòng xử lý `> 0` (không log PII).
  2. Chạy kiểm tra cả 3 file test Phase 2.
  3. Cập nhật `status: completed` cho Phase 2 sau khi pass.
- Success criteria: Toàn bộ test mới và cũ trong Phase 2 pass sạch, 0 câu SQL vượt 100 bind params.
- Verify: `pnpm --filter server exec vitest run src/lib/notifications/recover-stuck-queued.test.ts src/lib/notifications/notifications.test.ts src/routes/notification-logs.test.ts` thoát mã `0` với toàn bộ test pass.

## Verification
- `pnpm --filter server exec vitest run src/lib/notifications/recover-stuck-queued.test.ts src/lib/notifications/notifications.test.ts src/routes/notification-logs.test.ts`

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
