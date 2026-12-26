---
phase: 1
title: "Loại bỏ SpeakingGuideCard theo TDD, QA đa viewport & Dual-Stage Ship"
status: completed
priority: P2
effort: "1h"
dependencies: []
---

# Phase 1: Loại bỏ SpeakingGuideCard theo TDD, QA đa viewport & Dual-Stage Ship

## Goal

Loại bỏ hoàn toàn khung `SpeakingGuideCard` khỏi màn hình làm bài Speaking bằng quy trình TDD (Red → Green), xác minh toàn bộ quality gates + targeted Speaking E2E + Visual QA 3 viewport (Light/Dark), và phát hành qua cả 2 giai đoạn Beta (`develop`) và Stable (`main`).

## Files to Modify / Create

- Modify: `apps/student/test/quiz-take-view.test.tsx`
- Modify: `apps/student/src/components/quiz/quiz-take-view.tsx`
- Modify: `apps/student/src/components/quiz/speaking-submission-panel.tsx`
- Modify: `apps/student/src/components/quiz/speaking-upload-state.ts`
- Modify: `apps/student/test/speaking-submission-panel.test.tsx`
- Modify: `apps/student/test/speaking-upload-state.test.ts`
- Modify: `apps/e2e/specs/student-quiz-take-review.spec.ts`
- Modify: `CHANGELOG.md`
- Create: `plans/reports/<issue>-speaking-no-guide-*.png` (6 ảnh POT)

## Tasks & Steps

### Task 1.1 — TDD Red: Khóa hồi quy bằng test trong `quiz-take-view.test.tsx`
- Viết test kiểm tra `QuizTakeView` khi `skill: "speaking"` ở trạng thái đang làm bài (`part1` và `part2`) không render `region` `"Hướng dẫn làm bài"`, không chứa `"Lưu ý khi quay video"`, `"20–30 giây"`, `"1 phút chuẩn bị"`, trong khi vẫn giữ `"Bài nói của bạn"`, `"Tải file bài nói lên để nộp bài."`, `navigator-progress` (`"Chưa tải file bài nói"`), và nội dung đề Speaking trong `QuizPaper`.
- Verify Red: `pnpm --filter student exec vitest run test/quiz-take-view.test.tsx -t "does not render the instruction guide box"` fail vì `SpeakingGuideCard` vẫn còn render.

### Task 1.2 — TDD Green: Loại bỏ `SpeakingGuideCard` và code/test dư thừa
- Gỡ `SpeakingGuideCard` khỏi `quiz-take-view.tsx`, xóa `SpeakingGuideCard` và `mt-2` dư trên `SpeakingSubmissionView` trong `speaking-submission-panel.tsx`.
- Xóa `SPEAKING_FORMAT_LABELS`, `PART_GUIDES`, `speakingPartGuide` khỏi `speaking-upload-state.ts`.
- Xóa test block của `SpeakingGuideCard` và `speakingPartGuide`/`SPEAKING_FORMAT_LABELS` trong `speaking-submission-panel.test.tsx` và `speaking-upload-state.test.ts`.
- Cập nhật `apps/e2e/specs/student-quiz-take-review.spec.ts` để khẳng định không còn `Hướng dẫn làm bài` và `Lưu ý khi quay video`.
- Verify Green: `pnpm --filter student exec vitest run test/quiz-take-view.test.tsx test/speaking-submission-panel.test.tsx test/speaking-upload-state.test.ts` pass 100%.

### Task 1.3 — Gates, Targeted E2E & Visual QA (3 Viewports + Light/Dark)
- Chạy `pnpm exec biome check .`, `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`, `pnpm --filter student test`.
- Chạy targeted E2E: `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/student-quiz-take-review.spec.ts -g "speaking paper"`.
- Chụp 6 ảnh POT (`1440×900`, `768×1024`, `375×812` Light/Dark) qua `http://localhost:8103` và kiểm tra `scrollWidth <= innerWidth` ở cả `320×568`; dọn sạch process trên port `8100..8105`.
- Chạy `node scripts/design-compare/capture.mjs --screens s-quiz-speaking --side app --force` và dọn thay đổi ngoài phạm vi trong `plans/261020-1446-378-redesign-design-v2/`.

### Task 1.4 — Review, Changelog & Dual-Stage Ship (`--both`)
- Review bằng `code-reviewer` subagent, cập nhật `CHANGELOG.md`, ship Beta PR vào `develop`, đăng POT lên issue, merge và chờ `CI` + `Deploy Staging` xanh.
- Cherry-pick commit merge từ `develop` sang branch tạo từ `origin/main`, kiểm tra gates, mở Stable PR vào `main`, review, merge và chờ `CI` + `Deploy Production` (gồm E2E) xanh.
