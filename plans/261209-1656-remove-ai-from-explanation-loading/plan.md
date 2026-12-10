---
title: "Gỡ chữ AI khỏi các nhãn và trạng thái loading của phần giải thích bài tập"
status: completed
route: feature
mode: both
branch: fix/1247-remove-ai-explanation-loading
created: 2026-12-09
---

# Plan: Remove AI mention from explanation loading labels

## 1. Outcome, Constraints & Non-Goals

- **Outcome:** Toàn bộ các nhãn và trạng thái loading của phần giải thích đáp án (trên cổng học viên và giao diện xem bài làm tự chấm của giáo viên) hiển thị `"Đang tải phần giải thích…"` và không còn đề cập đến `"AI"`.
- **Constraints:**
  - Dùng chung một hằng số `QUIZ_EXPLANATION_LOADING_LABEL = "Đang tải phần giải thích…"` từ `packages/ui/src/components/quiz/quiz-review-item.tsx` (DRY).
  - Giữ nguyên `data-testid` (`quiz-explanation-generating`, `quiz-review-explanation-pending`), API contract (`explanationStatus: "generating"`), prop nội bộ (`explanationGenerating`), và thuộc tính a11y (`role="status"`, `aria-live="polite"`, thêm `aria-hidden="true"` cho icon `Loader2`).
  - Không phá vỡ layout Light/Dark trên 3 viewport (`1440×900`, `768×1024`, `375×812`) và `320×568`.
- **Non-Goals:**
  - Không đổi copy của các tính năng AI khác: chấm nháp AI Writing/Speaking cho giáo viên (`ai-draft-panel.tsx`, `grade-form.tsx`, `placement-ai-status-banner.tsx`), tạo ảnh minh họa AI (Admin Self Study Plan & Vocab), nhập đề AI (`exam-import`).
  - Không đổi output `fake-generator.ts` hay prompt `openai-generator.ts`.
  - Không đổi nút `"Dẫn chứng đáp án"` hoặc nhãn `"Giải thích"` / `"Dẫn chứng:"`.

## 2. Validate & Red-Team Findings (Pre-implementation Gate)

- **Validate:**
  - Kiểm tra tất cả 4 surfaces UI render trạng thái chờ giải thích:
    1. `QuizReviewItem` (`packages/ui/src/components/quiz/quiz-review-item.tsx`) — dùng chung cho câu đơn lẻ (Reading/Listening/Grammar/Vocab) và `QuizInlineInstruction` (`Đáp án & Giải thích`).
    2. `QuizMcqManyCard` (`packages/ui/src/components/quiz/quiz-paper.tsx`) — render phần review cho cụm câu `mcq_many`.
    3. `AttemptDetailScreen` (`apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx`) — banner loading hiển thị ở cả Reading split-pane và non-split-pane.
    4. `AutoSubmissionView` (`apps/web/src/components/grading/auto-submission-view.tsx`) — banner loading phía giáo viên.
  - Kiểm tra các nhãn khác thuộc phần giải thích (`QuizExplanationDisclosure`, `EvidencePassageBody`, `AnnotatableReadingPassage`, `TranscriptBody`, `QuizInlineInstruction`) — tất cả đã trung tính, không chứa `"AI"`.
- **Red-Team:**
  - *A11y:* `<Loader2>` trong 2 banner chưa có `aria-hidden="true"`; bổ sung `aria-hidden="true"` để screen reader đọc sạch `"Đang tải phần giải thích…"`.
  - *E2E flakiness:* Khi intercept `/api/student/attempts/*/detail*` bằng `page.route` để kiểm chứng và chụp trạng thái loading trong `student-quiz-ai-explanation.spec.ts`, phải giữ `unroute` + cho phép React Query poll lại (`EXPLANATION_POLL_INTERVAL_MS = 3500ms`), tránh làm timeout phần assertion giải thích thật phía sau.
  - *Dual-stage (`--both`):* `develop` và `main` đang lệch lịch sử commit (`0.0.41` vs `0.0.44`), Stage 2 bắt buộc tách nhánh sạch từ `origin/main`, cherry-pick commit từ Stage 1, rồi bump patch `0.0.44` → `0.0.45` + `CHANGELOG.md`.
  - Không có phát hiện blocking còn tồn đọng.

## 3. Acceptance Criteria

- [x] Banner loading trên màn chi tiết bài làm học viên (`AttemptDetailScreen`, cả split-pane và non-split-pane) hiển thị `"Đang tải phần giải thích…"` và không chứa từ `"AI"`.
- [x] Banner loading trên màn xem bài tự chấm giáo viên (`AutoSubmissionView`) hiển thị `"Đang tải phần giải thích…"` và không chứa từ `"AI"`.
- [x] Trạng thái pending từng câu ở `QuizReviewItem` (gồm cả `QuizInlineInstruction`) và `QuizMcqManyCard` (`QuizPaper`) hiển thị `"Đang tải phần giải thích…"` và không chứa từ `"AI"`.
- [x] Không còn nhãn hoặc trạng thái loading nào của phần giải thích đáp án chứa `"AI"` trong `apps/` và `packages/`.
- [x] Unit tests (`@teacher-os/ui`, `student`, `web`), `pnpm exec biome check .`, `pnpm check-types`, `CI=1 pnpm test`, `pnpm build` và targeted E2E `specs/student-quiz-ai-explanation.spec.ts` (kèm 4 ảnh POT light/dark & 3 viewport) đều đạt.
- [ ] Stage 1 Beta PR vào `develop` xanh CI & Deploy Staging; Stage 2 Official PR vào `main` xanh E2E/CI & Deploy Production; issue có comment POT đầy đủ.

## 4. Files to Modify / Add

1. `packages/ui/src/components/quiz/quiz-review-item.tsx` — export `QUIZ_EXPLANATION_LOADING_LABEL` và dùng trong `QuizReviewItem`.
2. `packages/ui/src/components/quiz/quiz-paper.tsx` — dùng `QUIZ_EXPLANATION_LOADING_LABEL` trong `QuizMcqManyCard`.
3. `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx` — dùng `QUIZ_EXPLANATION_LOADING_LABEL` + `aria-hidden="true"` cho `<Loader2>`.
4. `apps/web/src/components/grading/auto-submission-view.tsx` — dùng `QUIZ_EXPLANATION_LOADING_LABEL` + `aria-hidden="true"` cho `<Loader2>`.
5. `apps/student/test/quiz-review-explanation-dom.test.tsx` — cập nhật assertion pending label & phủ định `"AI"`.
6. `apps/student/test/quiz-review-item.test.tsx` — cập nhật assertion pending label & phủ định `"AI"`.
7. `packages/ui/src/components/quiz/quiz-paper.test.tsx` — bổ sung assertion `"Đang tải phần giải thích…"` & phủ định `"AI"` cho `mcq_many`.
8. `apps/web/src/components/grading/auto-submission-view.test.tsx` — khẳng định nội dung banner & pending items là `"Đang tải phần giải thích…"` và không chứa `"AI"`.
9. `apps/student/test/attempt-detail-explanation-loading.test.tsx` — test mới cho `AttemptDetailScreen` trạng thái `explanationStatus: "generating"` (split-pane & non-split-pane).
10. `apps/e2e/specs/student-quiz-ai-explanation.spec.ts` — kiểm chứng trạng thái loading trên UI thực tế + chụp 4 ảnh POT.

## 5. Verification & Rollback

- **Verification:** `pnpm exec biome check .`, `pnpm check-types`, `CI=1 pnpm test`, `pnpm build`, targeted E2E `specs/student-quiz-ai-explanation.spec.ts` (port `8100–8105`), plus GitHub Actions CI/E2E/Deploy on `develop` and `main`.
- **Rollback:** `git revert` commit tương ứng; thay đổi thuần UI text, không chạm schema DB hay API contract.
