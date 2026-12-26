# Phase 3: Lease/CAS, Backoff, Tick Budget, Partial Persistence, and UUID Trash

## Goal

Biến luồng sync/cron recording trong `session-zoom-service.ts` thành state machine idempotent (lease 3 phút, tối đa 3 lần cron, attempt-3 crash fallback nhẹ, backoff `pending` + reup, tick budget 90s + headroom 60s), lưu bền vững metadata buổi nhiều đoạn (`recordingPartial`), xuất qua `snapshot.ts` (teacher-only), và ghim Trash theo `recordingZoomMeetingUuid`.

## Files to Create or Modify

- `apps/server/src/lib/zoom/session-zoom-service.ts`
- `apps/server/src/routes/snapshot.ts`
- `apps/server/src/routes/zoom-meeting.test.ts`
- `apps/server/src/routes/student-class.test.ts`

## Tasks & Steps

### Task 3.1 — Write/update tests for lease/backoff/budget/partial/UUID-Trash (TDD Red)
- **Goal:** Tạo/cập nhật test cho toàn bộ hành vi mới trước khi sửa service.
- **Target files and symbols:** `apps/server/src/routes/zoom-meeting.test.ts`.
- **Steps:**
  1. Cập nhật test đồng thời ở dòng ~1059 và ~2172 thành: (a) active-lease dedup (2 lệnh cùng lúc chỉ tải 1 lần, 0 object dư) và (b) stale-lease takeover (`now` nhảy +4 phút sau khi hết lease 3 phút). Giữ nguyên test `PUT /recording` giữa lúc tải (~2266).
  2. Thêm test cho: timeout 60s (`reupTimeoutMs`) + dọn object R2 dở + backoff 1h/3h/dừng sau 3 lần; mô phỏng hard-kill trên attempt 1/2/3 (attempt 3 chuyển fallback nhẹ không gọi `downloadRecordingFile`); progressive `pending` backoff (9m/30m/2h/6h, cap ở 72h) & bảo vệ lease khỏi 72h timeout; `CRON_TICK_BUDGET_MS` 90s + headroom 60s qua `monotonicNow`; manual sync tôn trọng active lease nhưng vượt backoff/cap 3 lần; multi-segment qua cả cron & manual (giữ `recordingUrl`/`recordingPassword`/`recordingPartial: true` ở snapshot & sync, không Trash, hết hạn 90 ngày dọn sạch, không rò qua student API); Trash ghim `recordingZoomMeetingUuid` có `/` cả khi chạy ngay và cron retry sau khi phòng mở lại.
- **Success criteria:** Các ca test mới fail đúng do logic mới chưa có (red phase).
- **Verify:** `pnpm --filter server test src/routes/zoom-meeting.test.ts` exits non-zero on the new assertions.

### Task 3.2 — Implement lease/CAS, backoff, tick budget, partial persistence, and UUID Trash
- **Goal:** Cài đặt đầy đủ logic an toàn trong `session-zoom-service.ts` và `snapshot.ts`.
- **Target files and symbols:** `apps/server/src/lib/zoom/session-zoom-service.ts`, `apps/server/src/routes/snapshot.ts`.
- **Steps:**
  1. Thêm `monotonicNow`, `reupTimeoutMs`, `tickBudgetMs` vào `ZoomServiceDeps`.
  2. Cài đặt pre-download lease 3 phút (`REUP_LEASE_MS = 180_000`), backoff reup (`[1h, 3h]`, attempt 3 đặt `claimNextRetryAt = claimLeaseUntil`), `expectedPostClaimState` CAS, timeout 60s bọc `downloadRecordingFile` + `putStream`, reset lease khi D1 commit throw.
  3. Cài đặt cron lightweight fallback khi `trigger === "cron" && recordingReupAttempts >= 3` (chỉ gọi `getRecording()`, không tải MP4).
  4. Cài đặt progressive `pending` backoff (9m/30m/2h/6h, cap `endMs + 72h`), đưa điều kiện lease + `recordingNextRetryAt` + legacy `failed` fallback vào SQL `WHERE`, bỏ qua row đang active lease trong vòng 72h timeout, và giữ `MAX_CRON_REUP_PER_TICK = 2` kèm `CRON_TICK_BUDGET_MS = 90_000` + headroom 60s (dùng `monotonicNow`).
  5. Lưu `recordingPartial: keepZoomOriginal`, giữ `recordingUrl` + `recordingPassword` khi `keepZoomOriginal`, lưu `recordingZoomMeetingUuid`, xuất đúng qua `syncRecordingForOccurrence`, `readWinnerSyncResponse`, và `snapshot.ts` (`exposeZoomLink = !isExpired && (!hasRecordingVideo || isPartialR2)`).
  6. Reset sạch `recordingPartial`, `recordingZoomMeetingUuid`, `recordingReupLeaseUntil`, `recordingNextRetryAt`, `recordingReupAttempts` tại `runRecordingExpiryCron`, nhánh expired trong `syncRecordingForOccurrence`, `updateSessionRecordingManual`, và `saveZoomFallback` (lưu ý `saveZoomFallback` giữ attempts đã claim và `nextRetryAt` hợp lệ).
  7. Truyền `recordingZoomMeetingUuid ?? zoomMeetingId` ở cả 3 điểm gọi `tryTrashZoomRecording` (kèm select `recordingZoomMeetingUuid` trong `trashCandidates`).
- **Success criteria:** Toàn bộ test server về Zoom, student class, và scheduled cron xanh.
- **Verify:** `pnpm --filter server test src/routes/zoom-meeting.test.ts src/routes/student-class.test.ts src/lib/scheduled.test.ts` exits 0.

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
