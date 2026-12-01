---
phase: 1
title: "Phase 1: Server Cron classId Filter & Unit Tests"
status: pending
priority: P1
effort: "1h"
dependencies: []
---

# Phase 1: Server Cron `classId` Filter & Unit Tests

## Goal
Cho phép `runRecordingSyncCron` và `runRecordingExpiryCron` lọc tùy chọn theo `classId` (fail-closed) mà không thay đổi `MAX_CRON_REUP_PER_TICK = 2` hoặc hành vi mặc định khi không truyền `opts`.

## Files to Create / Modify
- Modify: `apps/server/src/routes/zoom-meeting.test.ts`
- Modify: `apps/server/src/lib/zoom/session-zoom-service.ts`

## Tasks & Steps

### Task 1.1 — Viết trước 6 unit tests (TDD Red)
- Goal: Tạo bộ unit test fail-first kiểm chứng cô lập `classId` trên cả 3 truy vấn cron, fail-closed `classId: ""`, và bảo toàn `MAX_CRON_REUP_PER_TICK = 2`.
- Target files and symbols: `apps/server/src/routes/zoom-meeting.test.ts` (khối `describe` cuối file, sau dòng 4263; dùng `runRecordingSyncCron`, `runRecordingExpiryCron`).
- Steps:
  1. Thêm test cô lập khi có 31 lớp mồi khác nhau (do `UNIQUE(class_id, date)` trên `class_session_meeting`) có buổi chưa kết thúc ở ngày mới hơn (`2026-11-18` `19:00`) cộng thêm 3 lớp mồi có buổi đến hạn (`2026-11-17` `10:00`) trước `targetClassId`: chạy 1 lượt không scope ở `2026-11-18T05:00:00Z` khẳng định `checked: 0, updated: 0`; sau đó chạy 1 lượt `{ classId: targetClassId }` khẳng định `{ checked: 1, updated: 1, failed: 0, expired: 0, trashed: 1 }` và không dòng mồi nào bị sửa.
  2. Thêm test cô lập trash-retry: lớp mồi có R2 live với `recordingZoomTrashStatus: "pending"`, lớp đích ghi nhiều đoạn (`hasMultipleSegments: true`); cron `{ classId: targetClassId }` trả `updated: 1, trashed: 0`, `trash` calls = 0, dòng mồi giữ nguyên `"pending"`.
  3. Thêm test cô lập expiry (cả `runRecordingSyncCron` không cấu hình Zoom lẫn `runRecordingExpiryCron`): lớp mồi hết hạn sớm hơn không bị xóa object R2 hay đổi trạng thái DB.
  4. Thêm test cô lập 72 giờ timeout (`timedOutIds`): lớp mồi quá 72 giờ vẫn giữ `"pending"` khi chạy cron `{ classId: targetClassId }`.
  5. Thêm test fail-closed khi truyền `opts` không hợp lệ (`{ classId: "" }`, `{ classId: "   " }`, `{}`, `{ classId: undefined }`): **trước tiên phải seed sẵn ít nhất 1 lớp thật có cả 3 loại dòng đến hạn** (1 buổi `pending` đến hạn sync, 1 buổi R2 live có `recordingZoomTrashStatus: "pending"`, và 1 buổi R2 đã hết hạn trong `store` & DB) để tránh phantom test trên DB rỗng; sau đó gọi `runRecordingSyncCron(deps, opts)` và `runRecordingExpiryCron(deps, opts)` rồi khẳng định cả hai đều trả toàn `0`, `fake.calls` rỗng, và cả 3 dòng đã seed vẫn nguyên trạng (object R2 trong `store` vẫn còn).
  6. Thêm test bảo toàn `MAX_CRON_REUP_PER_TICK = 2`: một lớp đích có 3 buổi đến hạn ở 3 ngày khác nhau vẫn chỉ reup tối đa 2 buổi trong 1 tick dù có truyền `{ classId }`.
- Success criteria: 6 tests tồn tại trong `apps/server/src/routes/zoom-meeting.test.ts` và fail đúng chỗ vì chữ ký hàm chưa hỗ trợ `opts`.
- Verify: `pnpm --filter server exec vitest run src/routes/zoom-meeting.test.ts` thoát mã khác 0 do lỗi tham số/assertion của 6 test mới (các test cũ vẫn pass).

### Task 1.2 — Thêm `RecordingSyncCronOptions` vào `session-zoom-service.ts` (TDD Green)
<!-- Updated: Red-Team Review - fail-closed when opts !== undefined and classId missing/blank -->
- Goal: Lọc `classId` tùy chọn (fail-closed) trong `runRecordingExpiryCron` và `runRecordingSyncCron` mà giữ nguyên toàn bộ hằng số production.
- Target files and symbols: `apps/server/src/lib/zoom/session-zoom-service.ts` (`RecordingSyncCronOptions`, `runRecordingExpiryCron`, `runRecordingSyncCron`).
- Steps:
  1. Export `export interface RecordingSyncCronOptions { classId?: string; }` ngay trước `runRecordingExpiryCron`, kèm helper nội bộ chuẩn hóa scope: khi `opts === undefined` trả `{ scoped: false }`; khi `opts !== undefined`, kiểm tra `typeof opts.classId === "string" ? opts.classId.trim() : ""` — nếu rỗng thì trả `{ scoped: true, classId: null }` để cả `runRecordingExpiryCron` lẫn `runRecordingSyncCron` trả kết quả toàn `0` ngay lập tức (fail-closed, không query DB hay gọi Zoom).
  2. Thêm tham số thứ 2 `opts?: RecordingSyncCronOptions` vào `runRecordingExpiryCron`; khi `scoped && classId === null` return `{ expired: 0, failed: 0 }`; khi `scoped && classId !== null` gắn `eq(classSessionMeeting.classId, classId)` vào `.where(and(...))`.
  3. Thêm tham số thứ 2 `opts?: RecordingSyncCronOptions` vào `runRecordingSyncCron`; khi `scoped && classId === null` return `{ checked: 0, updated: 0, failed: 0, expired: 0, trashed: 0 }`; truyền `opts` vào lời gọi `runRecordingExpiryCron(...)` ở đầu hàm, và gắn cùng điều kiện `eq(classSessionMeeting.classId, classId)` vào `trashCandidates` và `candidates`.
  4. Kiểm tra không sửa `MAX_CRON_REUP_PER_TICK = 2` hay bất kỳ hằng số cron nào.
- Success criteria: Toàn bộ `zoom-meeting.test.ts` và `scheduled.test.ts` pass; `MAX_CRON_REUP_PER_TICK = 2` không đổi.
- Verify: `pnpm --filter server exec vitest run src/routes/zoom-meeting.test.ts src/lib/scheduled.test.ts` thoát mã 0; `grep -n "const MAX_CRON_REUP_PER_TICK = 2;" apps/server/src/lib/zoom/session-zoom-service.ts` trả về đúng 1 dòng.

## Todo
- [x] Task 1.1: Viết 6 unit tests mới (TDD Red)
- [x] Task 1.2: Cài đặt `RecordingSyncCronOptions` và verify xanh (TDD Green)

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
