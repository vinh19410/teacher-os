---
phase: 2
title: "Hiển thị ba trạng thái"
status: pending
priority: P1
effort: "4h"
dependencies: [1]
---

# Phase 2: Hiển thị ba trạng thái

## Goal
Học viên và giáo viên thấy cùng ba trạng thái từ cùng một hàm đọc phán quyết.

## Files
- Create: `packages/ui/src/components/quiz/shadowing-verdicts.tsx` (kiểu chữ theo trạng thái, chú giải, danh sách từ gần đúng)
- Modify: `shadowing-sentence-words.tsx`, `shadowing-lesson-workspace.tsx`, `shadowing-summary-panel.tsx`, `use-shadowing-speech.ts` trong `packages/ui/src/components/quiz/`
- Modify: `apps/web/src/components/grading/auto-submission-view.tsx`
- Test: `shadowing-lesson-workspace.test.tsx`, `auto-submission-view.test.tsx`

## Tasks

### Task 2.1 — Chấm bằng cách mới ở màn luyện
- Goal: nói và gõ đều chấm theo phiên âm.
- Steps: bắt đầu tải phiên âm khi bấm ghi âm hoặc mở ô gõ; khi chấm thì chờ tối đa 8 giây rồi so chữ nếu chưa có. Đã có phiên âm thì chấm đồng bộ như hiện nay. Kết quả về muộn lưu vào câu gốc, đọc tiến độ mới nhất lúc ghi. Một mã lượt tăng khi làm lại, hủy, rời trang hoặc bắt đầu lượt mới sẽ chặn kết quả cũ. Nút gõ và nút nộp bài khóa khi đang chấm.
- Verify: test workspace có trường hợp phiên âm tải lỗi vẫn ra điểm, có trường hợp `think`/`sink`, làm lại ở câu đầu khi đang chấm, và đổi câu khi đang chấm.

### Task 2.2 — Ba trạng thái
- Goal: đúng là nền xanh; gần đúng là nền vàng và gạch chân đứt; chưa đúng là nền đỏ và gạch chân liền. Mỗi từ lệch có chữ cho trình đọc màn hình.
- Steps: thay prop `matched` bằng `verdicts`. Khối kết quả có chú giải và danh sách «từ: cần /…/ · nghe được /…/ · lệch phụ âm». Câu chữ nói «theo chữ nhận diện được», không nói phân tích âm thanh.
- Verify: test kiểm cả lớp CSS lẫn chữ.

### Task 2.3 — Trang chấm bài
- Goal: cùng trạng thái, cùng danh sách ở phía giáo viên; bài cũ tô như trước.
- Steps: chỉ tải phiên âm khi bài có từ gần đúng.
- Verify: `pnpm --filter web exec vitest run src/components/grading/auto-submission-view.test.tsx` thoát 0, có test bài cũ 75% giữ màu và có test bài mới.

### Task 2.4 — Ngưỡng trên bảng tổng kết
- Goal: bài cũ ghi 75%, bài mới ghi 80%, bài trộn hoặc chưa luyện câu nào chỉ ghi «Đạt». Dòng «Đạt ngưỡng» của từng câu dùng `shadowingPassScore(progress)`.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/components/quiz` thoát 0.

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
