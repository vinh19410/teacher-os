# Phase 1: DB Schema, Migration 0104, and API Contracts

## Goal

Bổ sung 5 cột trạng thái reup/lease/partial/UUID vào `class_session_meeting`, sinh migration `0104` thuần `ALTER TABLE ADD`, và mở rộng DTO/schema cho `recordingPartial`.

## Files to Create or Modify

- `packages/db/src/schema/class-session-meeting.ts`
- `packages/db/src/migrations/0104_*.sql` (generated)
- `packages/db/src/migrations/meta/_journal.json` & `meta/0104_snapshot.json` (generated)
- `packages/api/src/contracts.ts`

## Tasks & Steps

### Task 1.1 — Add 5 columns to `classSessionMeeting` schema
- **Goal:** Bổ sung đủ cột DB phục vụ lease, backoff, đếm lượt thử, cờ partial và UUID instance Zoom.
- **Target files and symbols:** `packages/db/src/schema/class-session-meeting.ts` (`classSessionMeeting`).
- **Steps:**
  1. Thêm `recordingReupAttempts: integer("recording_reup_attempts").notNull().default(0)`.
  2. Thêm `recordingReupLeaseUntil: integer("recording_reup_lease_until", { mode: "timestamp_ms" })`.
  3. Thêm `recordingNextRetryAt: integer("recording_next_retry_at", { mode: "timestamp_ms" })`.
  4. Thêm `recordingPartial: integer("recording_partial", { mode: "boolean" }).notNull().default(false)`.
  5. Thêm `recordingZoomMeetingUuid: text("recording_zoom_meeting_uuid")`.
- **Success criteria:** Schema định nghĩa đủ 5 cột đúng kiểu SQLite/Drizzle.
- **Verify:** Covered by Task 1.2 & 1.3.

### Task 1.2 — Generate migration `0104` via `db:generate`
- **Goal:** Tạo migration SQL thuần `ALTER TABLE ADD COLUMN` tương thích `/readyz` và D1.
- **Target files and symbols:** `packages/db/src/migrations/0104_*.sql`, `meta/_journal.json`.
- **Steps:**
  1. Chạy `pnpm --filter @teacher-os/db db:generate -- --name zoom_recording_reup_lease_partial_uuid`.
  2. Kiểm tra file SQL sinh ra chỉ chứa đúng 5 lệnh `ALTER TABLE \`class_session_meeting\` ADD ...` (tuyệt đối không chạy `drizzle-kit up` và không recreate bảng).
- **Success criteria:** File migration `0104_*.sql` tồn tại, chỉ có 5 câu `ALTER TABLE ADD`.
- **Verify:** `ls packages/db/src/migrations/0104_*.sql` exits 0 and `cat` shows 5 `ALTER TABLE` statements.

### Task 1.3 — Add `recordingPartial` to API contracts
- **Goal:** Mở rộng contract đọc/đồng bộ cho giáo viên mà không lộ cột nội bộ hay DTO học viên.
- **Target files and symbols:** `packages/api/src/contracts.ts` (`KernelSessionMeetingRow`, `sessionRecordingSyncResponseSchema`).
- **Steps:**
  1. Thêm `recordingPartial?: boolean;` vào `KernelSessionMeetingRow`.
  2. Thêm `recordingPartial: z.boolean().optional(),` vào `sessionRecordingSyncResponseSchema`.
  3. Không thêm `recordingZoomMeetingUuid`, `recordingReupAttempts`, `recordingReupLeaseUntil`, `recordingNextRetryAt`, hoặc `recordingPartial` vào `studentClassLessonSchema`.
- **Success criteria:** Contracts compile sạch và giữ nguyên schema học viên.
- **Verify:** `pnpm --filter @teacher-os/db check-types && pnpm --filter @teacher-os/api check-types && pnpm --filter server test src/readiness.test.ts` exits 0.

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
