---
phase: 2
title: "Phase 2: Requeue, Delivery CAS & TDD Tests"
status: completed
priority: P1
effort: "1h"
dependencies: [1]
---

# Phase 2: Requeue, Delivery CAS & TDD Tests

## Goal
Viết test TDD Red trước cho toàn bộ hợp đồng Resend `Idempotency-Key` theo `resendEpoch`, sau đó cài đặt tăng nguyên tử `resendEpoch` trong `requeue.ts`, helper `buildDeliveryIdempotencyKey` + `pinnedEpochById` + CAS guard trong `deliver.ts`, và đồng bộ lời gọi trong `kernel.ts`.

## Files to Create / Modify
- Modify: `apps/server/src/lib/notifications/notifications.test.ts`
- Modify: `apps/server/src/routes/notification-logs.test.ts`
- Modify: `apps/server/src/student-invitation.test.ts`
- Modify: `apps/server/src/lib/notifications/requeue.ts`
- Modify: `apps/server/src/lib/notifications/deliver.ts`
- Modify: `apps/server/src/lib/notifications/emit.ts`
- Modify: `apps/server/src/routes/notification-logs.ts`
- Modify: `apps/server/src/routes/kernel.ts`

## Tasks & Steps

### Task 2.1 — Viết test đỏ (TDD Red) cho `buildDeliveryIdempotencyKey`, fake Resend `409`, race CAS & cross-pass, và route API
<!-- Updated: Red-Team Review - fix phantom 409 test, isolated student-invitation buildApp with retryDelaysMs=[0,0], deterministic setTimeout spy, epoch 0->1(fail)->2(sent) flow, and non-blocking TDD Red import -->
- Goal: Có bộ test tự động tái hiện lỗi `409 invalid_idempotent_request` và các kịch bản race fail rõ ràng ở tầng hành vi trước khi sửa code sản phẩm.
- Target files and symbols: `apps/server/src/lib/notifications/notifications.test.ts`, `apps/server/src/routes/notification-logs.test.ts`, `apps/server/src/student-invitation.test.ts`
- Steps:
  1. Trong `apps/server/src/lib/notifications/notifications.test.ts`:
     - Để các test hành vi chạy được ở pha TDD Red mà không chết ở pha nạp module ESM, tra cứu `buildDeliveryIdempotencyKey` bằng dynamic import `(await import("./deliver") as Record<string, unknown>).buildDeliveryIdempotencyKey` trong test unit riêng (sau khi Task 2.2 cài đặt xong sẽ đổi sang static import chuẩn).
     - Thêm test unit cho `buildDeliveryIdempotencyKey(recordId, epoch)` với `0`, `1`, `2`, `-1`, `NaN`, `1.5`, `Infinity`, và trường hợp `recordId` dài `250` ký tự (đảm bảo hậu tố `:resend:${epoch}` không bị cắt quá 255 ký tự).
     - Tạo helper `createResendIdempotencyFakeMailer` lưu `Map<string, string>` ánh xạ `idempotencyKey -> JSON.stringify({ to, subject, html, text })`; nếu cùng khóa nhưng payload khác thì ném `new Error("resend send failed: 409 invalid_idempotent_request")`.
     - Thêm test vòng đời multi-epoch: gửi epoch `0` fail 3 pass (cả 3 pass giữ nguyên khóa `recordId`, `resendEpoch === 0`) → đổi `student.email` → `requeueSingleFailedNotification` (`resendEpoch === 1`, `idempotencyKey` DB giữ nguyên) → `deliverNotifications` epoch `1` tiếp tục fail 3 pass (cả 3 pass dùng `${recordId}:resend:1`, không bị 409) → đổi `student.email` lần 2 → `requeueSingleFailedNotification` (`resendEpoch === 2`) → `deliverNotifications` gửi thành công bằng `${recordId}:resend:2`.
     - Thêm test skip/concurrency: `no_email` / `not_failed` / `not_found` không tăng `resendEpoch`; gọi đồng thời 2 lần `requeueSingleFailedNotification` qua `Promise.all` chỉ 1 lần `ok` và `resendEpoch` tăng đúng `1`.
     - Thêm 4 test CAS/cross-pass tất định:
       a) Stale worker epoch 0 reject sau khi row đã requeue lên epoch 1 → `retryCount` giữ `0`, `status` giữ `"queued"`, `lastError` giữ `null`, không chạy pass 1.
       b) Stale worker epoch 0 resolve muộn sau khi row đã requeue lên epoch 1 → `status` giữ `"queued"`, `sentAt` giữ `null`.
       c) Stale worker epoch 0 fail pass 0 (dùng `vi.spyOn(globalThis, "setTimeout")` + deferred promise giống mẫu `notifications.test.ts:1040-1059` để giữ `sleep` trước pass 1 một cách tất định), trong lúc dừng chuyển row sang `failed` rồi requeue lên epoch 1 → thả `sleep`, worker 0 tỉnh dậy ở pass 1 bị `pinnedEpochById` bỏ qua, không gọi `mailer.send` lần 2.
       d) Delayed worker từ `emitNotifications` (được seed `expectedEpochById` = `0` trước `pass 0`) thức dậy trễ sau khi row đã bị fail và requeue lên epoch `1` → bị chặn ngay ở `pass 0`, không gửi trùng và không làm sai `retryCount` của epoch `1`.
       e) Pacing re-check (`sendIntervalMs > 0`): batch 2 dòng, trong lúc ngủ pacing sau dòng 1 thì dòng 2 đã được requeue lên epoch `1` → kiểm tra lại DB sau `sleep(sendIntervalMs)` bỏ qua dòng 2 ở epoch `0`, không gọi `mailer.send` tới địa chỉ cũ.
  2. Trong `apps/server/src/routes/notification-logs.test.ts`:
     - Với `POST /:id/resend` và `POST /resend-failed`: KHÔNG chỉ chạy trên row `failed` seed sẵn mà phải tạo/seed ở trạng thái `queued` và cho `deliverNotifications` fail qua CHÍNH instance `createResendIdempotencyFakeMailer` ở epoch `0` (ghi khóa `id -> oldPayload` vào `Map`) rồi mới đổi `student.email` và gọi `POST /:id/resend` / `POST /resend-failed` (kiểm tra gửi bằng `${id}:resend:1`, `readAt` giữ nguyên nếu có, và row `no_email` bị skip giữ `resendEpoch === 0`).
     - Kiểm tra `GET /` không làm rò rỉ trường `resendEpoch` trong từng phần tử `rows` (`expect("resendEpoch" in row).toBe(false)`).
  3. Trong `apps/server/src/student-invitation.test.ts`:
     - Dựng một instance `buildApp(...)` độc lập trong test mới (theo mẫu `brokenMailerApp` tại `student-invitation.test.ts:538-552`) với `notificationRetryDelaysMs: [0, 0]` và `createResendIdempotencyFakeMailer` riêng (truyền đủ `Origin: "http://localhost:8001"` và `Content-Type: application/json`): `POST /api/students` có lớp (`activateNow: false`) kích hoạt `deliverSingleClassInviteSync` fail lần đầu trên key `recordId` → sửa `student.email` → gọi `POST /api/notification-logs/:id/resend` gửi bằng `${recordId}:resend:1` không bị `409` và `status === "sent"`.
     - Thêm test CAS cho `deliverSingleClassInviteSync`: một request sync fail sau khi row đã chuyển `sent` hoặc tăng `resendEpoch` thì không ghi đè `status` về `"failed"`.
  4. Chạy test để xác nhận trạng thái TDD Red.
- Success criteria: Toàn bộ test mới thực thi ở mức hành vi và thoát mã khác `0` do lỗi `409`/race/`resendEpoch` chưa được cài đặt.
- Verify: `pnpm --filter server test src/lib/notifications/notifications.test.ts src/routes/notification-logs.test.ts src/student-invitation.test.ts` thoát mã khác `0` với lỗi assertion trên các test mới (Red phase — passing là failure).

### Task 2.2 — Cài đặt tăng `resendEpoch` trong `requeue.ts`, helper + `expectedEpochById` + pacing re-check + CAS trong `deliver.ts`, và đồng bộ `emit.ts`, `notification-logs.ts`, `kernel.ts`
<!-- Updated: Red-Team Review - add expectedEpochById, pacing re-check, 255-char key length safety, and CAS guard in deliverSingleClassInviteSync -->
- Goal: Hoàn thiện logic tách khóa `Idempotency-Key` theo epoch gửi lại thủ công và chặn mọi race worker cũ ở cả `deliverNotifications` lẫn `deliverSingleClassInviteSync`.
- Target files and symbols: `apps/server/src/lib/notifications/requeue.ts` (`requeueSingleFailedNotification`, `requeueFailedNotifications`), `apps/server/src/lib/notifications/deliver.ts` (`buildDeliveryIdempotencyKey`, `QueuedRow`, `deliverNotifications`), `apps/server/src/lib/notifications/emit.ts` (`emitNotifications`), `apps/server/src/routes/notification-logs.ts` (`triggerResendDelivery`), `apps/server/src/routes/kernel.ts` (`deliverSingleClassInviteSync`, `debt-reminders`, line 864)
- Steps:
  1. Trong `apps/server/src/lib/notifications/requeue.ts`:
     - Cập nhật JSDoc của `requeueSingleFailedNotification` nêu rõ tăng `resend_epoch` và giữ nguyên `idempotency_key` lẫn `read_at`.
     - Trong `.set({...})` của `requeueSingleFailedNotification` (dòng 112) và `requeueFailedNotifications` (dòng 202), thêm `resendEpoch: sql\`\${notificationRecord.resendEpoch} + 1\``.
     - Mở rộng `.returning({ id: notificationRecord.id, resendEpoch: notificationRecord.resendEpoch })` ở cả hai hàm để điền `requeuedEpochs: Record<string, number>` (giữ nguyên `requeuedIds: string[]` để tương thích ngược 100%).
  2. Trong `apps/server/src/lib/notifications/deliver.ts`:
     - Export `buildDeliveryIdempotencyKey(recordId: string, resendEpoch: number): string`:
       - Nếu `epoch <= 0` hoặc không phải số nguyên an toàn → trả `recordId`.
       - Nếu `epoch >= 1`: tạo hậu tố `:resend:${epoch}`. Nếu `${recordId}${suffix}.length <= 255` thì trả thẳng; nếu vượt `255` ký tự (bảo vệ `sanitizeHeaderValue(..., 255)` ở `mailer.ts:81`), rút ngắn phần prefix của `recordId` kèm hash 8 ký tự hex (FNV-1a / deterministic hash) sao cho tổng độ dài `<= 255` và hậu tố `:resend:${epoch}` được giữ nguyên vẹn.
     - Thêm `resendEpoch: number` vào `QueuedRow` và `resendEpoch: notificationRecord.resendEpoch` vào câu `.select({...})` (dòng 159-172).
     - Mở rộng `options` của `deliverNotifications` thêm `expectedEpochById?: ReadonlyMap<string, number>`.
     - Khởi tạo `const pinnedEpochById = new Map<string, number>(options?.expectedEpochById);` trước vòng `for (let pass = 0; ...)`.
     - Trong vòng `for (const row of rows)` (sau guard `channels` và `recipientEmail`), kiểm tra `pinnedEpochById`: nếu đã có và `pinnedEpoch !== row.resendEpoch` thì `continue`; nếu chưa có thì `pinnedEpochById.set(row.id, row.resendEpoch)`.
     - Nếu `attemptedInPass > 0 && sendIntervalMs > 0`, ngay sau `await sleep(sendIntervalMs)`, truy vấn lại `{ status: notificationRecord.status, resendEpoch: notificationRecord.resendEpoch }` của `row.id` — nếu không còn `"queued"` hoặc `fresh.resendEpoch !== row.resendEpoch` thì `continue` (tránh gửi thư bằng snapshot cũ sau ~27s sleep pacing).
     - Đổi dòng 205 từ `idempotencyKey: row.id,` thành `idempotencyKey: buildDeliveryIdempotencyKey(row.id, row.resendEpoch),`.
     - Thêm `eq(notificationRecord.resendEpoch, row.resendEpoch)` vào `.where(...)` của câu `UPDATE` thành công (dòng 220-225).
     - Thêm `eq(notificationRecord.resendEpoch, row.resendEpoch)` vào `.where(...)` của câu `UPDATE` thất bại (dòng 236-241) kèm `.returning({ id: notificationRecord.id, status: notificationRecord.status, retryCount: notificationRecord.retryCount })`, và chỉ push `row.id` vào `nextPendingIds` khi `updated[0]` tồn tại với `status === "queued" && retryCount < MAX_EMAIL_ATTEMPTS`.
  3. Trong `apps/server/src/lib/notifications/emit.ts`, `apps/server/src/routes/notification-logs.ts`, và `apps/server/src/routes/kernel.ts`:
     - `emit.ts` (`emitNotifications`): truyền `expectedEpochById: new Map(enqueued.queuedEmailIds.map((id) => [id, 0]))` vào `deliverNotifications`.
     - `notification-logs.ts` (`triggerResendDelivery`): nhận `requeuedEpochs?: Record<string, number>` và truyền `expectedEpochById` vào `deliverNotifications`.
     - `kernel.ts` (`debt-reminders` dòng 6229): truyền `expectedEpochById: new Map(createdIds.map((id) => [id, 0]))`.
     - `kernel.ts` (`deliverSingleClassInviteSync` dòng 414-435 & 864):
       - Dùng `buildDeliveryIdempotencyKey(createdRecordId, 0)` tại dòng 864.
       - Ở câu `UPDATE` thành công (dòng 421): `.where(and(eq(notificationRecord.id, row.id), eq(notificationRecord.resendEpoch, row.resendEpoch)))`.
       - Ở câu `UPDATE` thất bại (dòng 435): `.where(and(eq(notificationRecord.id, row.id), eq(notificationRecord.resendEpoch, row.resendEpoch), inArray(notificationRecord.status, ["queued", "failed"])))` để không bao giờ ghi đè ngược bản ghi đã `sent`/`read` hoặc đã sang epoch mới.
  4. Chuyển `buildDeliveryIdempotencyKey` trong `notifications.test.ts` sang static import chuẩn và chạy toàn bộ suite test liên quan.
- Success criteria: Toàn bộ test thông báo, log, migration, lời mời học viên và nhắc nhở pass sạch.
- Verify: `pnpm --filter server test src/lib/notifications/notifications.test.ts src/routes/notification-logs.test.ts src/notification-record-migration.test.ts src/student-invitation.test.ts src/lib/notifications/daily-deadline-reminder.test.ts src/lib/notifications/session-link-reminder.test.ts` thoát mã `0` và toàn bộ test pass.

## Verification
- `pnpm --filter server test src/lib/notifications/notifications.test.ts src/routes/notification-logs.test.ts src/notification-record-migration.test.ts src/student-invitation.test.ts src/lib/notifications/daily-deadline-reminder.test.ts src/lib/notifications/session-link-reminder.test.ts`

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
