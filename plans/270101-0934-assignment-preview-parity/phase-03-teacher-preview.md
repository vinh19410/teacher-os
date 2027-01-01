---
phase: 3
title: "Màn xem trước của giáo viên"
status: pending
priority: P1
effort: "3h"
dependencies: [1, 2]
---

# Phase 3: Màn xem trước của giáo viên

## Goal
Bốn nơi xem trước render bằng component của học viên.

## Files to Create / Modify
- Create: `apps/web/src/components/assignments/student-take-preview.tsx` (+ test), `apps/web/src/lib/student-preview-detail.ts` (+ test)
- Modify: `routes/_auth/assignments/preview.tsx`, `preview-quiz-simulation.tsx` (chỉ còn phần soi bài), `prompt-student-paper.tsx`, `prompt-preview-panel.tsx`, `assign-class-prompt-modal.tsx`, `study-pack-item-viewer.tsx`, `lib/assignment-quiz-sim.ts`, `lib/assignment-preview-draft.ts`
- Delete: `student-preview-paper.tsx`, `prompt-preview-aside.tsx` cùng test (không còn nơi dùng)

## Tasks & Steps

### Task 3.1 — Dựng dữ liệu xem trước
- Goal: `PreviewDraft`, `AssignmentPrompt` và `StudyPackItemDetailView` đi qua `buildStudentQuizContent`.
- Steps: thêm `level` vào `PreviewDraft`; giữ câu stem rỗng; bỏ câu chữ tự chèn ở Self Study Plan; loại lớp lấy từ `classId` khi biết. Tiêu đề qua `sanitizeStudentDisplayTitle`. Self Study Plan truyền `groups`, `level`, `translation` nguyên gốc, không tự gán type. Mọi kỹ năng có khóa reset riêng gồm id nguồn và nội dung hiển thị (sửa `use-quiz-simulation.ts`, `new-assignment-helpers.ts`, `new.tsx`).
- Success criteria: index câu khi chấm trùng index câu khi làm.
- Verify: `pnpm --filter web exec vitest run src/lib/student-preview-detail.test.ts src/lib/assignment-quiz-sim.test.ts` exits 0.

### Task 3.2 — `StudentTakePreview`
- Goal: lớp phủ toàn màn hình gồm thanh giáo viên và `QuizTakeLayout frame="parent"`.
- Steps:
  1. `role="dialog"`, khóa cuộn nền, giữ focus bên trong, z-50, một vùng cuộn `flex-1 min-h-0 overflow-y-auto` nằm dưới thanh giáo viên. Esc bị bỏ qua khi `defaultPrevented` hoặc khi có `[role="alertdialog"]` đang mở. Khóa Tab chừa popover từ điển.
  2. Nộp bài qua cùng hộp thoại với học viên. Đề tự chấm sang màn soi bài; Writing báo bản xem trước không nộp bài.
  3. Speaking hiện vùng tải file; chọn file thì báo bản xem trước không tải file lên.
- Success criteria: test so DOM giữa hai bên pass.
- Verify: `pnpm --filter web exec vitest run src/components/assignments/student-take-preview.test.tsx` exits 0.

### Task 3.3 — Gắn vào bốn nơi
- Steps: trang xem trước, panel ngân hàng, hộp giao bài, tab «Làm thử». Chuyển test còn giá trị sang component mới.
- Success criteria: không còn `ClozeStemText` trong các component xem trước ở phạm vi kế hoạch.
- Verify: `pnpm --filter web test` exits 0.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output, with secrets, tokens and personal
  data redacted and each redaction named,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
