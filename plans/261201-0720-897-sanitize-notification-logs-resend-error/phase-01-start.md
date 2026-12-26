---
phase: 1
title: "Phase 1: TDD Red, Sanitize Error Log & Green Tests"
status: completed
priority: P2
effort: "30m"
dependencies: []
---

# Phase 1: TDD Red, Sanitize Error Log & Green Tests

## Goal
Viết trước bộ test TDD Red kiểm chứng che tham số `DrizzleQueryError` trong `sanitizeDeliveryError` (kể cả biến thể bọc prefix / prefix lặp), đường ghi `lastError` khi `db.update` trong `deliverNotifications` lỗi, và bọc fail-open + lọc log trong `triggerResendDelivery` (sync và `runInBackground`), sau đó triển khai sửa đổi ở `deliver.ts` và `notification-logs.ts` và xác minh toàn bộ test `apps/server` pass.

## Files to Create / Modify
- Modify: `apps/server/src/lib/notifications/notifications.test.ts`
- Modify: `apps/server/src/routes/notification-logs.test.ts`
- Modify: `apps/server/src/lib/notifications/deliver.ts`
- Modify: `apps/server/src/routes/notification-logs.ts`

## Tasks & Steps

### Task 1.1 — Viết test đỏ (TDD Red) cho `sanitizeDeliveryError`, đường `lastError` khi `db.update` lỗi, và `triggerResendDelivery`
<!-- Updated: Red-Team Review - cover wrapped/double-prefixed DrizzleQueryError, deliverNotifications db.update lastError persistence, getDb() throw fail-open, and POST /resend-failed sync mode -->
- Goal: Tái hiện hành vi thiếu che `DrizzleQueryError` params trong `sanitizeDeliveryError` và hành vi log thô / chưa bọc toàn thân `triggerResendDelivery` trước khi sửa code sản phẩm.
- Target files and symbols:
  - `apps/server/src/lib/notifications/notifications.test.ts` (`sanitizeDeliveryError`, `deliverNotifications`, `DrizzleQueryError`)
  - `apps/server/src/routes/notification-logs.test.ts` (`buildResendApp`, `describe("POST /api/notification-logs resend (#464)", ...)`)
- Steps:
  1. Trong `apps/server/src/lib/notifications/notifications.test.ts`:
     - Cập nhật dòng 11 thành `import { and, DrizzleQueryError, eq } from "drizzle-orm";` và bổ sung `sanitizeDeliveryError` vào import từ `"./deliver"` (dòng 16–21).
     - Cuối file, thêm `describe("sanitizeDeliveryError", ...)` gồm các case:
       a. `new DrizzleQueryError("SELECT * FROM student WHERE email = ?", ["minh@gmail.com", "Minh Tran"]).message`: cả `rawError` và `failedError` giữ đầu `Failed query: SELECT * FROM student WHERE email = ?`, chứa `params: [REDACTED]`, không chứa `minh@gmail.com` hay `Minh Tran`.
       b. Chuỗi mang tiền tố đơn hoặc lặp (`"${NOTIFICATION_ERROR_CODES.DELIVERY_FAILED}: ${NOTIFICATION_ERROR_CODES.DELIVERY_FAILED}: Failed query: UPDATE notification_record SET body = ? WHERE id = ?\nparams: secret@example.com,Nguyen Van A"`) và chuỗi bọc dạng `"DrizzleQueryError: Failed query: SELECT 1\nparams: minh@gmail.com,Minh Tran"`: che thành `params: [REDACTED]`, không lặp tiền tố ở `failedError`, không lộ email/tên.
       c. Params nhiều dòng kèm CRLF (`"Failed query: INSERT INTO notification_record VALUES (?)\r\nparams: line1\nminh@gmail.com\nMinh Tran"`): che toàn bộ phần đuôi tới hết chuỗi, không lộ PII.
       d. Chuỗi không phải Drizzle dù có `\nparams: invalid field`: giữ nguyên, không bị cắt nhầm.
       e. Kết hợp `Bearer secret-jwt-123` + `re_live_abc_999`, chuỗi > 500 ký tự (`rawError.length <= 500`, `failedError.length <= 500`), và input rỗng/khoảng trắng (`"   "` → `"Unknown delivery error"`).
     - Bổ sung test `deliverNotifications` trong `notifications.test.ts` khi `mailer.send` thành công nhưng `db.update` ở `deliver.ts:281` ném `DrizzleQueryError` chứa email/tên trong `params` (tới lượt lỗi thứ 3 thành `failed`) → khẳng định `lastError` lưu trong DB có tiền tố `E-selfomy-alignment-010:` + `params: [REDACTED]` và không chứa PII.
  2. Trong `apps/server/src/routes/notification-logs.test.ts`:
     - Cập nhật dòng 12 thành `import { DrizzleQueryError, eq } from "drizzle-orm";`.
     - Mở rộng `buildResendApp` (dòng 431–458) nhận thêm `getDb?: () => Db` và truyền `getDb: opts?.getDb ?? (() => resendDb)` vào `notificationLogRoutes`.
     - Trong `describe("POST /api/notification-logs resend (#464)", ...)`, thêm 5 test cho `triggerResendDelivery` (các test lỗi `deliverNotifications` luôn truyền `mailer: { async send() {} }` để không thoát sớm ở `deliver.ts:179`, luôn restore `vi.spyOn(console, "error")` trong `finally`, và dùng `getDb` trả `resendDb` ở lần gọi 1 cho `requeue*` và trả `failingDb` có `select()` throw ở lần gọi 2):
       a. `POST /:id/resend` chế độ sync với `Error` chứa `Bearer ...` và `re_live_...` → HTTP `200`, `console.error` được gọi 1 lần với 2 args `("[notifications] resend deliver failed:", <string>)`, chứa `"Bearer [REDACTED]"` và `"[REDACTED]"`, không rò rỉ bí mật ở bất kỳ arg nào.
       b. `POST /:id/resend` chế độ `runInBackground` với `new DrizzleQueryError("SELECT * FROM notification_record WHERE recipient_email = ?", ["minh@gmail.com", "Minh Tran"])` → HTTP `200`, `await Promise.all(bgJobs)`, `console.error` được gọi 1 lần với 2 args `("[notifications] resend deliver failed:", <string>)` (không phải instance `Error`), chứa `"Failed query:"` và `"params: [REDACTED]"`, không chứa `minh@gmail.com` hay `Minh Tran`.
       c. `POST /resend-failed` chế độ `runInBackground` với giá trị ném ra không phải `Error` (chuỗi chứa `Bearer ...` và `re_live_...`) → HTTP `200`, `await Promise.all(bgJobs)`, `console.error` được gọi 1 lần với `"[notifications] resend deliver failed:"` và `<string>` đã che `Bearer [REDACTED]` / `[REDACTED]`, không lộ bí mật.
       d. `POST /resend-failed` chế độ sync với `Error` chứa `Bearer ...` và `re_live_...` → HTTP `200`, `console.error` được gọi 1 lần với 2 args đã che sạch bí mật.
       e. `POST /:id/resend` chế độ sync khi `deps.getDb()` ném lỗi ở lần gọi thứ 2 (bên trong `triggerResendDelivery` / `notificationDepsFrom`) với `Error` chứa `Bearer ...` → HTTP `200` (vẫn fail-open), `console.error` được gọi 1 lần với 2 args đã che `Bearer [REDACTED]`, không lộ bí mật.
  3. Chạy vitest để xác nhận trạng thái Red.
- Success criteria: Toàn bộ test cũ pass, chỉ các test mới fail bằng assertion error rõ ràng.
- Verify: `pnpm --filter server test src/lib/notifications/notifications.test.ts src/routes/notification-logs.test.ts` thoát mã khác `0` do assertion error trên các test mới (Red phase — thoát mã `0` là failure).

### Task 1.2 — Chuẩn hoá `sanitizeDeliveryError` và toàn bộ luồng `triggerResendDelivery`
<!-- Updated: Red-Team Review - strip repeated prefix in a loop, match /(?:^|:\s*)Failed query:/i, and wrap whole triggerResendDelivery body in try/catch -->
- Goal: Vá triệt để che `\nparams:` của `DrizzleQueryError` (kể cả bọc prefix hoặc lặp prefix) trong `sanitizeDeliveryError`, và bọc fail-open + dùng `sanitizeDeliveryError(message).rawError` trong `triggerResendDelivery`.
- Target files and symbols:
  - `apps/server/src/lib/notifications/deliver.ts` (`sanitizeDeliveryError`, lines 71–97)
  - `apps/server/src/routes/notification-logs.ts` (`triggerResendDelivery`, lines 14 and 54–96)
- Steps:
  1. Trong `apps/server/src/lib/notifications/deliver.ts` (lines 71–97): cập nhật JSDoc và thân `sanitizeDeliveryError` theo thứ tự:
     - `let withoutPrefix = raw.trim();`
     - `while (withoutPrefix.startsWith(prefix)) { withoutPrefix = withoutPrefix.slice(prefix.length).trim(); }`
     - Nếu `/(?:^|:\s*)Failed query:/im.test(withoutPrefix)` thì `.replace(/\r?\nparams:[\s\S]*$/i, "\nparams: [REDACTED]")`.
     - Che `Bearer\s+\S+` thành `"Bearer [REDACTED]"` và `\bre_[A-Za-z0-9_]+\b` thành `"[REDACTED]"`, `.trim()`, fallback `"Unknown delivery error"`, cắt `<= LAST_ERROR_MAX` (`500`) cho cả `rawError` và `failedError`.
  2. Trong `apps/server/src/routes/notification-logs.ts`:
     - Line 14: import thêm `sanitizeDeliveryError` từ `"../lib/notifications/deliver"`.
     - Lines 54–96 (`triggerResendDelivery`): giữ nguyên guard `if (requeuedIds.length === 0) return;` và tách helper cục bộ `logResendDeliveryError(error: unknown)` (trích xuất `message = error instanceof Error ? error.message : String(error)`, gọi `console.error("[notifications] resend deliver failed:", sanitizeDeliveryError(message).rawError)`). Bọc phần thân từ `const notifDeps = notificationDepsFrom(deps);` tới hết `if (notifDeps.runInBackground) { ... } else { await delivery; }` trong `try { ... } catch (error) { logResendDeliveryError(error); }`, đồng thời giữ `.catch(logResendDeliveryError)` trên `deliverNotifications(...)` trước `if (notifDeps.runInBackground)` để cả lỗi sync ở `notificationDepsFrom` lẫn lỗi async ở `deliverNotifications` đều fail-open và được lọc log.
  3. Chạy lại 2 file test để xác nhận Green.
- Success criteria: Mọi test cũ và mới trong `notifications.test.ts` và `notification-logs.test.ts` đều pass.
- Verify: `pnpm --filter server test src/lib/notifications/notifications.test.ts src/routes/notification-logs.test.ts` thoát mã `0` với 0 failure.

### Task 1.3 — Xác minh toàn bộ test `apps/server` và hoàn tất Phase 1
<!-- Updated: Red-Team Review - use ak plan phase/check CLI instead of hand-editing status -->
- Goal: Đảm bảo không có hồi quy ở bất kỳ test file nào khác trong `apps/server`.
- Target files and symbols: toàn bộ `apps/server` và `plans/261201-0720-897-sanitize-notification-logs-resend-error/phase-01-start.md`
- Steps:
  1. Chạy `pnpm --filter server test`.
  2. Cập nhật trạng thái hoàn tất Phase 1 bằng CLI (`ak plan phase` / `status: completed` đồng bộ qua `ak plan reindex`) — kiểm tra `ak plan status` báo Phase 1 hoàn tất.
- Success criteria: Toàn bộ test suite của `apps/server` pass sạch và `phase-01-start.md` được đánh dấu `completed`.
- Verify: `pnpm --filter server test` thoát mã `0`.

## Verification
- `pnpm --filter server test src/lib/notifications/notifications.test.ts src/routes/notification-logs.test.ts`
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
