---
phase: 2
title: "Trình soạn và màn làm bài"
status: completed
priority: P1
dependencies: []
---

# Phase 2: Trình soạn và màn làm bài

## Goal
Bài có nhiều nhóm khác dạng sửa được trong trình soạn mà không hỏng đáp án, và học viên thấy danh sách lựa chọn ở đúng nhóm.

## Files to Create / Modify
- Modify: `packages/ui/src/components/assignments/editor/{answer-key-grid,option-bank-editor,question-key-editor}.tsx`, `bulk-key-paste.ts`, `question-summary.ts` và test cạnh chúng
- Modify: `packages/ui/src/lib/quiz-instruction.ts` và test

## Tasks & Steps

### Task 2.1 — Summary rows beside a matching bank
- Goal: câu `summary` chỉ dùng ngân hàng khi không có dạng bắt buộc ngân hàng nào trong bài.
- Target files: `answer-key-grid.tsx`, `bulk-key-paste.ts`, `question-summary.ts`.
- Steps: viết test đỏ với headings + summary (ô đáp án là chữ, không báo lỗi «không thuộc bộ đáp án»), rồi sửa bằng một hàm dùng chung.
- Success criteria: bài Summary có Word Bank riêng giữ nguyên hành vi.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/components/assignments/editor` exits 0.

### Task 2.2 — Removing a bank row
- Goal: xóa một lựa chọn không xóa đáp án của câu không dùng ngân hàng (MCQ, Summary).
- Target files: `option-bank-editor.tsx`.
- Steps: test đỏ với features + mcq; câu có `type` riêng không dùng ngân hàng thì giữ nguyên.
- Success criteria: câu dùng ngân hàng vẫn được đặt lại như trước.
- Verify: lệnh ở 2.1 exits 0.

### Task 2.3 — Range warning
- Goal: xóa, thêm hoặc đổi chỗ câu làm lệch các khối «Questions X–Y» thì trình soạn báo ngay.
- Target files: `question-key-editor.tsx`.
- Steps: khi `intro` có từ hai khối trở lên, báo nếu khối không tách được, không phủ hết số câu, hoặc một khối chứa hai dạng. Chỉ cảnh báo, không chặn lưu.
- Success criteria: bài không có khối hoặc có một khối không hiện cảnh báo.
- Verify: lệnh ở 2.1 exits 0.

### Task 2.4 — Vietnamese passage-only wording
- Goal: câu lệnh Summary chuẩn của ứng dụng («KHÔNG QUÁ BA TỪ · lấy từ bài đọc») không làm danh sách tiêu đề nhảy lên đầu bài.
- Target files: `quiz-instruction.ts` (`scopeFlattenedOptionBank`).
- Steps: nhận cụm tiếng Việt như «from the passage». Nhóm Summary không có hướng dẫn thì bước gộp ghi sẵn câu lệnh chuẩn.
- Success criteria: các test hiện có của `quiz-instruction` và `quiz-paper` giữ nguyên kết quả.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/lib/quiz-instruction.test.ts src/components/quiz` exits 0.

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
