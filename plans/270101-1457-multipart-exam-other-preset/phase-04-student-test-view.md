---
title: "Phase 4: Màn học viên"
status: todo
---

# Phase 4: Màn học viên

## Goal
Học viên thấy một bộ đề, biết đã làm mấy phần và làm tiếp được.

## Tasks & Steps

### Task 4.1 — Grouping helper, test first
- Goal: gom dòng cùng key thành một mục.
- Target files: `apps/student/src/lib/test-delivery.ts` và test cạnh nó.
- Steps: `collapseTestDeliveries(assignments)` giữ thứ tự, trả mục thường hoặc mục nhóm; trạng thái nhóm: quá hạn hoặc sắp hạn khi còn phần chưa nộp, đã nộp khi mọi phần đã nộp, đã chấm khi mọi phần cần chấm đã chấm.
- Success criteria: test viết trước và đỏ khi chưa có hàm, xanh sau khi viết.
- Verify: `pnpm --filter student exec vitest run src/lib/test-delivery` exits 0.

### Task 4.2 — Lists
- Goal: mọi danh sách hiện một dòng cho cả bộ.
- Target files: `assignment-list.tsx`, `assignment-row.tsx`, `class-card.tsx`, `class-assignment-table.tsx`, `class-lesson-list.tsx`, `student-overview-selectors.ts` (`selectNextTaskHero`), `next-task-hero.tsx` (liên kết cứng), `class-detail-view.tsx` (`TodoBanner`, số đã làm), `session-detail-view.tsx` (huy hiệu số bài).
- Steps: dùng hàm gom; dòng nhóm hiện tên bộ, «Bộ đề · x/n phần», dẫn tới trang bộ đề; thẻ «Bài tiếp theo» hiện tên bộ và trỏ tới trang bộ đề, chỉ đếm một lần.
- Success criteria: test từng danh sách với bộ trộn kỹ năng xanh; danh sách không có bộ đề không đổi.
- Verify: `pnpm --filter student exec vitest run src/components src/lib` exits 0.

### Task 4.3 — Test page and next part
- Goal: trang bộ đề và lối sang phần kế.
- Target files: `apps/student/src/routes/_auth/learn/tests/$deliveryKey.tsx` (mới), `lib/repos/quiz.ts`, `quiz-take-view.tsx`, `routes/_auth/learn/quizzes/attempt/$attemptId.tsx`, `lib/quiz-exit-target.ts`.
- Steps:
  1. Trang liệt kê phần theo thứ tự: nhãn, tên, kỹ năng, trạng thái, điểm từng phần, nút làm hoặc xem; nêu rõ nộp riêng từng phần.
  2. Mở phần kèm `returnTo` là trang bộ đề; `returnTo` đã được lọc chống chuyển hướng ngoài.
  3. Trang kết quả đọc key từ `returnTo` dạng `/learn/tests/<key>` rồi tải bộ đề; không có key thì giữ như cũ. Có «Làm phần tiếp theo» (phần chưa nộp đầu tiên) và «Về bộ đề».
- Success criteria: nộp phần 1 xong bấm được sang phần 2; phần cuối chỉ còn «Về bộ đề».
- Verify: `pnpm --filter student exec vitest run` exits 0; `pnpm --filter student check-types` exits 0.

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
