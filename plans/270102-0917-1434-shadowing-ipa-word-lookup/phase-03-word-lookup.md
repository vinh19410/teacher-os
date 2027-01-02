---
phase: 3
title: "Tra từ"
status: completed
priority: P1
dependencies: [2]
---

# Phase 3: Tra từ

## Goal

Bấm vào từ trong câu đang luyện thì mở từ điển nhanh với phiên âm và nghĩa tiếng Việt.

## Files

- Create: `apps/server/src/lib/dictionary/english-word-forms.ts` và test
- Modify: `apps/server/src/lib/dictionary/service.ts`, `apps/server/src/routes/student-dictionary.test.ts`
- Modify: `packages/ui/src/components/quiz/quick-dictionary-popover.tsx`, `quick-dictionary.test.tsx`, `shadowing-sentence.tsx`, `shadowing-lesson-workspace.tsx`, `quiz-take-layout.tsx`
- Modify: `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx`, `apps/student/test/shadowing-student.test.tsx`

## Tasks

### Task 3.1 — Nghĩa cho từ còn thiếu
- `english-word-forms.ts`: bảng nghĩa viết tay (dạng viết tắt và từ thường gặp mà D1 thiếu); `baseWordCandidates(word)`: `'s` bỏ đuôi; `-ies` thành `-y`; `-s` bỏ `s`; `-es` chỉ sau `s`, `x`, `z`, `ch`, `sh`, `o`. Từ gốc dưới 3 chữ cái và từ kết thúc bằng `ss` không tách.
- `service.ts`: tra từ nguyên dạng, không có mới tra từng ứng viên (nhiều nhất hai). Thứ tự: từ nguyên dạng, bảng viết tay, từ gốc, cache, từ điển ngoài. Dạng quá khứ viết tay (`spoke`) không được dùng làm từ gốc. Nghĩa danh từ xếp trước, trừ động từ thường gặp (`says`). Kết quả của từ gốc có `word` là từ gốc, `phonetic` và `audioUrl` là `null`.
- Test: `cares`→`care`, `rides`→`ride`, `catches`→`catch`, `movies`→`movie`, `name's`→`name`, `I'm`, `his`; từ gốc của lớp khác không lộ ra; cache `not_found` cũ không chặn.
- Verify: `pnpm --filter server exec vitest run src/routes/student-dictionary.test.ts` exit 0.

### Task 3.2 — Popover
- Prop mới `phonetic` (đọc trực tiếp, không chụp lúc bấm) và `onClose(reason)` với `dismiss` hoặc `outside`; prop `autoFocus`. Nơi dùng cũ không truyền thì giữ nguyên cách chạy.
- Tiêu đề và nút nghe dùng từ đã bấm. Kết quả thuộc từ khác thì ghi «Nghĩa của “name”».

### Task 3.3 — Màn luyện
- `ShadowingLessonWorkspace` nhận `dictionary?: { lookupWord, resolveAudioUrl }`, tự giữ popover. Có `dictionary` thì từ tra được là nút, tên nút là chính từ đó và mô tả «Tra từ điển», rộng ít nhất 24px.
- Bấm thì dừng mọi nguồn âm thanh rồi mở popover. `recPhase` khác `idle` thì nút có `aria-disabled` và không làm gì.
- Popover mở thì phím tắt tắt. Đổi câu, sang tổng kết, bắt đầu ghi âm hoặc video bắt đầu phát thì popover đóng.
- Khung bài có `tabIndex={-1}` ở mọi bài để nhận focus.

### Task 3.4 — Nối các màn
- `quiz-take-layout.tsx`: truyền `dictionary` khi chính sách cho phép; bài tính giờ truyền huy hiệu khóa vào `headerActions`. `$attemptId.detail.tsx`: nhánh shadowing truyền `dictionary`.
- Test có tên riêng: bài shadowing `timeLimitSeconds: 1800` không có nút từ, không gọi `lookupWord`, có huy hiệu khóa; phím tắt không chạy khi popover mở; mở popover thì giọng máy dừng; tắt cả hai công tắc rồi bấm từ vẫn có phiên âm.
- Verify: `pnpm --filter @teacher-os/ui test`, `pnpm --filter student test`, `pnpm --filter web test` exit 0.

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
