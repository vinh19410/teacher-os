# Phase 4: Teacher UI for Multi-Segment Recordings

## Goal

Hiển thị rõ ràng cho giáo viên khi buổi học nhiều đoạn chỉ lưu đoạn chính lên R2 (`Chỉ lưu đoạn chính`, cảnh báo, link `https://` mở bản gốc trên Zoom và mật khẩu kèm nút sao chép) trong `SessionZoomPanel` và `ClassSessionsSection`, tuân thủ token `DESIGN.md` và không làm rò/lệch UI học viên.

## Files to Create or Modify

- `apps/web/src/components/schedule/session-zoom-panel.tsx`
- `apps/web/src/components/schedule/session-zoom-panel.test.tsx`
- `apps/web/src/components/class-detail/class-sessions-section.tsx`
- `apps/web/src/components/class-detail/class-sessions-section.test.tsx` (or `apps/web/src/routes/_auth/classes/$classId.sessions.test.tsx`)

## Tasks & Steps

### Task 4.1 — Add failing UI tests for partial multi-segment recordings (TDD Red)
- **Goal:** Viết test fail trước kiểm tra badge, cảnh báo, link bản gốc `https://` và mật khẩu cho buổi nhiều đoạn trên cả `SessionZoomPanel` và `ClassSessionsSection`.
- **Target files and symbols:** `apps/web/src/components/schedule/session-zoom-panel.test.tsx`, `apps/web/src/components/class-detail/class-sessions-section.test.tsx`.
- **Steps:**
  1. Thêm ca test trong `session-zoom-panel.test.tsx` với `hasRecordingVideo: true, recordingPartial: true, recordingUrl: "https://zoom.us/rec/share/multi", recordingPassword: "Multi99"`, kiểm tra có badge `Chỉ lưu đoạn chính`, thông báo cảnh báo `role="note"`, nút `Xem recording` (mở modal), link `Mở bản gốc trên Zoom` (`https://`), và passcode + copy; đồng thời từ chối URL `javascript:`/`http:`.
  2. Thêm ca test cho `ClassSessionsSection` kiểm tra buổi partial hiện badge `Chỉ lưu đoạn chính`, link `Bản gốc Zoom`, và mật khẩu + nút copy, trong khi buổi R2 bình thường không hiện.
- **Success criteria:** Các test mới fail do UI chưa cài đặt (red phase).
- **Verify:** `pnpm --filter web test src/components/schedule/session-zoom-panel.test.tsx src/components/class-detail/class-sessions-section.test.tsx` exits non-zero on the new assertions.

### Task 4.2 — Update `SessionZoomPanel` and `ClassSessionsSection`
- **Goal:** Cài đặt hiển thị partial multi-segment theo đúng token `DESIGN.md` (Light & Dark, responsive 1440/768/375/320px).
- **Target files and symbols:** `apps/web/src/components/schedule/session-zoom-panel.tsx`, `apps/web/src/components/class-detail/class-sessions-section.tsx`.
- **Steps:**
  1. Thêm helper `isSafeHttpsUrl(raw)` kiểm tra `new URL(raw).protocol === "https:" && hostname.length > 0`.
  2. Trong `SessionZoomPanel`: tách `isPartialR2 = hasR2Video && Boolean(meeting?.recordingPartial)` và `safeOriginalZoomUrl`; đổi badge thành `<Badge variant="warn">Chỉ lưu đoạn chính</Badge>` khi `isPartialR2`; hiển thị hộp cảnh báo `border-warn/50 bg-warn-soft text-foreground`, nút link phụ `Mở bản gốc trên Zoom` bên cạnh `Xem recording`, và `Mật khẩu bản gốc Zoom:` + nút copy khi có `recordingPassword`.
  3. Trong `ClassSessionsSection`: khi `rowHasR2Video && meeting?.recordingPartial`, hiển thị `<Badge variant="warn">Chỉ lưu đoạn chính</Badge>`, link `Bản gốc Zoom` (`onKeyDown={stopActionKeyPropagation}`), và passcode + nút copy (`onKeyDown={stopActionKeyPropagation}`), bọc `flex-wrap` không tràn ngang.
- **Success criteria:** Tất cả unit test web liên quan pass.
- **Verify:** `pnpm --filter web test src/components/schedule/session-zoom-panel.test.tsx src/components/class-detail/class-sessions-section.test.tsx` exits 0.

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
