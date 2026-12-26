---
phase: 2
title: "Phase 2: E2E Regression & Screenshots POT"
status: todo
priority: P2
effort: "30m"
dependencies: [1]
---

# Phase 2: E2E Regression & Screenshots POT

## Goal
Xác minh hành vi thực tế trên bản build production (`vite preview`) của `apps/student` bằng spec E2E lẻ `student-quiz-take-review.spec.ts`, kiểm tra 3 viewport + 320px reflow + Light/Dark + focus bàn phím, và chụp 4 ảnh POT lưu vào `plans/reports/984-quiz-pending-*.png`.

## Files to Create / Modify
- Modify: `apps/e2e/specs/student-quiz-take-review.spec.ts`
- Create (when `CAPTURE_POT_ISSUE=984`): `plans/reports/984-quiz-pending-desktop.png`, `plans/reports/984-quiz-pending-tablet.png`, `plans/reports/984-quiz-pending-mobile.png`, `plans/reports/984-quiz-pending-dark.png`

## Tasks & Steps

### Task 2.1 — Bổ sung test case E2E #984 vào `apps/e2e/specs/student-quiz-take-review.spec.ts`
- Goal: Thêm test độc lập kiểm chứng URL đổi sang `/learn/quizzes/*` ẩn bảng điều khiển ngay và hiện `QuizRoutePending` trong khi API quiz bị giữ in-flight, cùng nhánh bấm `Thoát` sớm và chụp ảnh POT khi `CAPTURE_POT_ISSUE === "984"`.
- Target files and symbols: `apps/e2e/specs/student-quiz-take-review.spec.ts`.
- Steps:
  1. Thêm 1 prompt riêng `titlePendingLoading` ở CUỐI mảng `prompts` trong `beforeAll` để không làm lệch `assignmentIds[0..2]`.
  2. Thêm test mới dùng `signIn(page)`, giữ request `**/api/student/assignments/*/quiz` in-flight bằng deferred promise, bấm link bài tập.
  3. Assert URL là `/learn/quizzes/*`, heading `"Bài tập"` không còn visible, `quiz-route-pending` + `role="status"` (`"Đang tải bài tập…"`) visible ngay, kiểm focusable cho nút `Thoát`, kiểm không tràn ngang trên 1440×900, 768×1024, 375×812, 320×568 ở Light & Dark, và chụp 4 ảnh POT khi `CAPTURE_POT_ISSUE === "984"`.
  4. Thả API → assert vào màn bài tập thật; quay lại `/student`, lặp lại chặn API và bấm `Thoát` giữa chừng → assert quay về `/student` và giữ nguyên sau khi API cũ settle.
- Success criteria: Spec lẻ chạy xanh 100% và 4 file ảnh POT được sinh hợp lệ (không trắng/rỗng, không cắt chữ/tràn ngang).
- Verify: `CAPTURE_POT_ISSUE=984 E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e student-quiz-take-review.spec.ts` exits 0.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same failure evidence to the user. Never continue by self-reasoning.
