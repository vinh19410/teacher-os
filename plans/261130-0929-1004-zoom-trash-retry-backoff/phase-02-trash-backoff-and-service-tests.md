---
phase: 2
title: "Trash Classification, Backoff, Caps, CAS & Service Tests"
status: pending
priority: P1
effort: "1.5h"
dependencies: [1]
---

# Phase 2: Trash Classification, Backoff, Caps, CAS & Service Tests

## Goal
Cài đặt phân loại lỗi Zoom Trash theo cấu trúc, exponential backoff (1h→24h), trần kép 8 lần / 7 ngày, dừng ngay cho lỗi vĩnh viễn, ưu tiên `pending` trước `failed`, ngắt vòng Trash khi `429`, siết CAS theo `recordingZoomTrashAttempts`, và reset/dọn state tại đủ 8 điểm lifecycle.

## Files to Create / Modify
- Modify: `apps/server/src/lib/zoom/session-zoom-service.ts`
- Modify: `apps/server/src/routes/holidays.ts`
- Modify: `apps/server/src/lib/class-start-date-reschedule.ts`
- Modify: `apps/server/src/routes/zoom-meeting.test.ts`

## Tasks & Steps

### Task 2.1 — Viết test đỏ (TDD Red) trong `zoom-meeting.test.ts` cho toàn bộ hành vi backoff, stop & lifecycle
- Goal: Định nghĩa đầy đủ test case hành vi mong muốn trước khi sửa `session-zoom-service.ts`, giữ nguyên toàn bộ test cũ (đặc biệt test ở dòng `1036-1087`).
- Target files and symbols: `apps/server/src/routes/zoom-meeting.test.ts` (`describe("Recording và cron")`)
- Steps:
  1. Thêm các test vào `apps/server/src/routes/zoom-meeting.test.ts`:
     - Lỗi vĩnh viễn (`403`, `400/4711`, `401/104`): ghi `recordingZoomTrashStatus: "failed"`, `recordingZoomTrashAttempts: 1`, `recordingZoomTrashNextRetryAt: null`; các tick cron sau (+2h, +24h, +48h) gọi 0 lần `trash`; bấm tay `POST /recording/sync` vẫn thử lại (nếu sửa lỗi thì chuyển `trashed` và `attempts = 2, nextRetryAt = null`, nếu vẫn lỗi vĩnh viễn thì `attempts = 2, nextRetryAt = null` và cron vẫn gọi 0 lần).
     - Lỗi tạm thời (`503`): chuỗi backoff chính xác `+1h, +2h, +4h, +8h, +16h, +24h, +24h`; không retry trước mốc `nextRetryAt`; chạm `attempts = 8` thì `nextRetryAt = null` và cron sau gọi 0 lần.
     - Trần 7 ngày từ `recordingUploadedAt` (và fallback anchor `recordingExpiresAt - 90 ngày` khi `recordingUploadedAt = null`; khi cả hai đều `null` thì không áp trần 7 ngày và đồng nhất cả SQL lẫn JS) <!-- Updated: Red-Team Review - align SQL/JS behavior for dual-null anchors -->: bỏ qua ngay nếu quá 7 ngày, hoặc không đặt `nextRetryAt` nếu `now + delay >= anchor + 7 ngày`.
     - Lỗi `429 RATE_LIMITED`: tăng attempts + đặt `nextRetryAt` cho dòng vừa lỗi, `break` khỏi phần còn lại của vòng Trash trong tick hiện tại, và truyền `skipTrash = true` xuống Step 2 reup recording trong cùng tick đó (để bản ghi mới commit giữ `pending` thay vì gọi tiếp `DELETE` khi Zoom đang `429`) <!-- Updated: Red-Team Review - skip Step 2 trash call in same tick after Step 1 429 -->.
     - Ưu tiên `pending` trước `failed`: khi có 10 dòng `failed` cũ đến hạn và 1 dòng `pending` mới, 1 tick cron xử lý được dòng `pending` ngay (không bị starvation).
     - Dòng legacy pre-migration (`status = "failed"`, `attempts = 0`, `nextRetryAt = null`): dòng upload > 7 ngày trước bị bỏ qua ngay (0 call); dòng mới < 7 ngày được thử 1 lần rồi áp dụng chính sách mới (`403/4711` dừng ngay, `503` vào backoff).
     - CAS race guard & lifecycle: lỗi transient chậm không ghi đè state đã nâng `attempts` hoặc `trashed`; bản ghi R2 đã hết hạn (`recordingExpiresAt <= now` dù còn `storageKey`) không được cron Trash; R2 commit mới / fallback / manual override reset `attempts = 0, nextRetryAt = null`; expire và detach (`syncZoomOnSessionEdit`, `syncZoomOnSessionCancelOrDelete`) dọn `nextRetryAt = null`.
  2. Giữ nguyên `RecordingSyncCronResult` (`{ checked, updated, failed, expired, trashed }`) và test cũ tại dòng `1036-1087`.
- Success criteria: Các test mới chạy fail do logic backoff/cap/classification chưa được cài đặt.
- Verify: `pnpm --filter server test src/routes/zoom-meeting.test.ts` thoát mã khác 0 với assertion fail ở các test mới (Red phase).

### Task 2.2 — Cài đặt classification, backoff, CAS, cron priority & lifecycle resets trong `session-zoom-service.ts`, `holidays.ts` và `class-start-date-reschedule.ts`
- Goal: Toàn bộ test trong `zoom-meeting.test.ts` (cũ + mới) và `zoom-client.test.ts` đều xanh.
- Target files and symbols: `apps/server/src/lib/zoom/session-zoom-service.ts` (`ZOOM_TRASH_*`, `classifyZoomTrashError`, `computeNextTrashRetryAt`, `isTrashRetryDue`, `tryTrashZoomRecording`, `runRecordingSyncCron`, `syncRecordingForOccurrence`, `runRecordingExpiryCron`, `syncZoomOnSessionEdit`, `syncZoomOnSessionCancelOrDelete`, `updateSessionRecordingManual`), `apps/server/src/routes/holidays.ts` (`cancelStatements`), `apps/server/src/lib/class-start-date-reschedule.ts` (`statements` soft-detach)
- Steps:
  1. Export các hằng số: `ZOOM_TRASH_BASE_RETRY_MS = 60 * 60_000`, `ZOOM_TRASH_MAX_RETRY_DELAY_MS = 24 * 60 * 60_000`, `ZOOM_TRASH_MAX_ATTEMPTS = 8`, `ZOOM_TRASH_MAX_RETRY_WINDOW_MS = 7 * 24 * 60 * 60_000`.
  2. Cài `classifyZoomTrashError(err)` chỉ theo field cấu trúc (`RATE_LIMITED`/`upstreamStatus === 429` → `"rate_limited"`; `NOT_CONFIGURED`/`INVALID_CONFIG`/`upstreamStatus === 403`/`zoomCode === 4711`/`zoomCode === 104` → `"permanent"`; còn lại → `"transient"` — tuyệt đối không regex trên `err.message`).
  3. Cài `computeNextTrashRetryAt({ classification, nextAttempts, nowMs, recordingUploadedAt, recordingExpiresAt })` với anchor `recordingUploadedAt?.getTime() ?? (recordingExpiresAt ? recordingExpiresAt.getTime() - RECORDING_RETENTION_MS : null)` (khi `anchorMs !== null` và `nowMs + delayMs >= anchorMs + ZOOM_TRASH_MAX_RETRY_WINDOW_MS` → trả `null`; khi cả hai đều `null` chỉ áp trần `MAX_ATTEMPTS`), và `isTrashRetryDue(row, nowMs)` dùng cùng điều kiện biên chặt `< anchorMs + ZOOM_TRASH_MAX_RETRY_WINDOW_MS`.
  4. Cập nhật `tryTrashZoomRecording` nhận `(db, client, { rowId, targetId, expectedStorageKey, currentAttempts, recordingUploadedAt, recordingExpiresAt, now })` và trả `{ status: "trashed" | "failed"; rateLimited: boolean }`:
     - Thành công: set `recordingZoomTrashStatus: "trashed"`, `recordingZoomTrashAttempts: sql\`${classSessionMeeting.recordingZoomTrashAttempts} + 1\``, `recordingZoomTrashNextRetryAt: null`, `recordingSyncedAt: now` với `WHERE id = rowId AND recordingStorageKey = expectedStorageKey`.
     - Thất bại (và `!client.trashRecording` xếp `"permanent"`): tính `nextAttempts = currentAttempts + 1`, `nextRetryAt`, update với `WHERE id = rowId AND recordingStorageKey = expectedStorageKey AND recordingZoomTrashStatus != 'trashed' AND recordingZoomTrashAttempts = currentAttempts` `.returning({ id: classSessionMeeting.id })` (nếu 0 dòng thì đọc lại status thực tế và trả `status: currentRow?.recordingZoomTrashStatus === "trashed" ? "trashed" : "failed"` kèm `rateLimited: classification === "rate_limited"`).
     - Ghi log `console.warn("[zoom] trashRecording failed", ...)` chỉ gồm các field cấu trúc an toàn (`id`, `targetId`, `classification`, `code`, `upstreamStatus`, `zoomCode`, `attempts`, `nextRetryAt`, `message`) — không log raw `err` object hay token/secret <!-- Updated: Red-Team Review - structured safe logging without raw err and rateLimited preserved on CAS loss -->.
  5. Cập nhật `runRecordingSyncCron` phần 1:
     - `SELECT` bổ sung đủ 4 cột: `recordingUploadedAt`, `recordingExpiresAt`, `recordingZoomTrashAttempts`, `recordingZoomTrashNextRetryAt`.
     - Điều kiện `WHERE`: dùng `liveR2RecordingSql(nowMs)` (truyền số nguyên ms), `isNotNull(zoomMeetingId)`, và cho `status = 'failed'`: `lt(recordingZoomTrashAttempts, ZOOM_TRASH_MAX_ATTEMPTS)` kết hợp 3 nhánh tường minh cho cửa sổ 7 ngày (`(uploadedAt IS NOT NULL AND uploadedAt > windowCutoffMs) OR (uploadedAt IS NULL AND expiresAt IS NOT NULL AND expiresAt > expiresCutoffMs) OR (uploadedAt IS NULL AND expiresAt IS NULL)` dùng số nguyên ms), cùng điều kiện due `(nextRetryAt IS NOT NULL AND nextRetryAt <= now) OR (nextRetryAt IS NULL AND attempts = 0 AND (syncedAt IS NULL OR syncedAt <= retryCutoff))` — khớp 1-1 với `isTrashRetryDue`.
     - `ORDER BY`: `CASE WHEN recording_zoom_trash_status = 'pending' THEN 0 ELSE 1 END`, rồi `COALESCE(recording_zoom_trash_next_retry_at, recording_synced_at, 0) ASC`.
     - Lọc JS bằng `isTrashRetryDue(row, nowMs)` (xóa bỏ filter `CRON_FAILED_RETRY_MS` cũ).
     - Giữ kiểm tra `tickBudgetMs`; gọi `tryTrashZoomRecording`; nếu `res.rateLimited` thì gán `trashRateLimitedThisTick = true` và `break` khỏi vòng Trash, đồng thời truyền `skipTrash: trashRateLimitedThisTick` khi gọi `syncRecordingForOccurrence` ở phần 2 để không bắn thêm `DELETE` ngay sau `429` <!-- Updated: Red-Team Review - explicit 4 SELECT cols, 3-branch SQL window, and skipTrash propagation on 429 -->.
  6. Cập nhật đầy đủ **10 điểm lifecycle** trên `classSessionMeeting`:
     - Reset `recordingZoomTrashAttempts: 0, recordingZoomTrashNextRetryAt: null` tại: `claimedExhausted` (`lightRec.status === "ready"`), `saveZoomFallback`, R2 commit mới, `updateSessionRecordingManual`.
     - Dọn `recordingZoomTrashNextRetryAt: null` tại: `claimedExhausted` (nhánh `else`), `runRecordingExpiryCron`, `oldKeyExpired`, `syncZoomOnSessionEdit` (nhánh `zoomMeetingId = null`), `syncZoomOnSessionCancelOrDelete` (`softDetach`), `apps/server/src/routes/holidays.ts:502-506`, và `apps/server/src/lib/class-start-date-reschedule.ts:1404-1408`.
     - Cập nhật cả 2 call site `tryTrashZoomRecording` trong `syncRecordingForOccurrence`: nhánh live R2 (truyền `meeting.recordingZoomTrashAttempts`, `meeting.recordingUploadedAt`, `meeting.recordingExpiresAt`) và nhánh sau R2 commit mới (bỏ qua nếu `input.skipTrash`, ngược lại truyền `currentAttempts: 0`, `recordingUploadedAt: commitNow`, `recordingExpiresAt: expiresAt`) <!-- Updated: Red-Team Review - cover both tryTrashZoomRecording call sites, claimedExhausted else branch, and 2 inline softDetach sites -->.
- Success criteria: Toàn bộ `zoom-client.test.ts` và `zoom-meeting.test.ts` pass không lỗi, không cảnh báo SQL/type.
- Verify: `pnpm --filter server test src/lib/zoom/zoom-client.test.ts src/routes/zoom-meeting.test.ts` thoát mã 0 và toàn bộ test pass.

## Verification
- `pnpm --filter server test src/lib/zoom/zoom-client.test.ts src/routes/zoom-meeting.test.ts`
- `pnpm --filter server check-types`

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
