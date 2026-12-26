---
title: "Loại bỏ khung Hướng dẫn làm bài ở màn hình làm bài Speaking"
description: "Loại bỏ card SpeakingGuideCard ('Hướng dẫn làm bài') và helper chết khỏi màn hình làm bài Speaking của học viên, giữ nguyên đề bài QuizPaper, panel nộp bài SpeakingSubmissionPanel và footer Speaking."
status: completed
priority: P2
effort: "1h"
issue: 1199
branch: vinh19410/remove-speaking-instruction-box
mode: both
route: feature
tags: [speaking, student, ui, cleanup]
blockedBy: []
blocks: []
created: 2026-12-07
---

# Loại bỏ khung Hướng dẫn làm bài ở màn hình làm bài Speaking

## Overview

Theo yêu cầu kèm ảnh chụp màn hình làm bài Speaking (`Lesson 1 Homework 5.1 – Speaking Part 1`), khung **Hướng dẫn làm bài** (`SpeakingGuideCard`: `<section aria-label="Hướng dẫn làm bài">`, gồm hướng dẫn theo part, hướng dẫn quay/ghi âm tải lên 1 file và khối `<details>` *Lưu ý khi quay video & định dạng hỗ trợ*) cần được loại bỏ hoàn toàn khỏi màn hình làm bài Speaking của học viên.

## Scope & Non-Goals

- **Trong phạm vi:**
  1. Gỡ bỏ `<SpeakingGuideCard part={detail.part} />` khỏi `QuizTakeView` (`apps/student/src/components/quiz/quiz-take-view.tsx`).
  2. Xóa `SpeakingGuideCard` khỏi `apps/student/src/components/quiz/speaking-submission-panel.tsx` và bỏ `mt-2` dư trên `<section aria-labelledby="speaking-submission-heading">` để khoảng cách dưới `QuizPaper` dùng gọn `mt-6` từ `QuizTakeView`.
  3. Dọn bỏ các export chỉ dùng cho `SpeakingGuideCard` trong `apps/student/src/components/quiz/speaking-upload-state.ts` (`SPEAKING_FORMAT_LABELS`, `PART_GUIDES`, `speakingPartGuide`), giữ nguyên `FORMAT_LIST_SENTENCE` và `rejectMessage` / `uploadFailure` / `progressState`.
  4. Cập nhật unit tests TDD (`quiz-take-view.test.tsx`, `speaking-submission-panel.test.tsx`, `speaking-upload-state.test.ts`) và targeted Speaking E2E (`apps/e2e/specs/student-quiz-take-review.spec.ts`).
- **Ngoài phạm vi (Non-Goals):**
  - Không đụng `QuizPaper` (giữ nguyên hướng dẫn giáo viên `note`/`intro`, `SpeakingWordBankCard`, cue card và câu hỏi Speaking).
  - Không đụng `SpeakingSubmissionPanel` dropzone, `QuizMediaPlayer`, dòng `"Tải file bài nói lên để nộp bài."`, `QuizSpeakingFooter` (`"Chưa tải file bài nói"`), hay các màn hình trước khi vào bài (`PracticeIntroScreen`, start gate trong `QuizTakeView`).
  - Không đụng phần Placement Test (`apps/web/src/components/placement-test/*`).
  - Không chạy full E2E ở local (`AGENTS.md`); chỉ chạy targeted Speaking E2E.

## Plan Validation & Red-Team Receipt

- **Assumptions:** `git grep` toàn repo xác nhận `SpeakingGuideCard`, `speakingPartGuide` và `SPEAKING_FORMAT_LABELS` chỉ được dùng tại `quiz-take-view.tsx`, `speaking-submission-panel.tsx`, `speaking-upload-state.ts`, 2 file unit test và 1 spec E2E (`student-quiz-take-review.spec.ts`).
- **Failure:** Việc bỏ `SpeakingGuideCard` không ảnh hưởng tới `uploadQuizMedia`, `deleteQuizMedia`, nút `Nộp bài` hay `data-testid="navigator-progress"`. Khoảng cách giữa `QuizPaper` và `Bài nói của bạn` giữ `mt-6` sạch sẽ sau khi bỏ `mt-2` dư.
- **Scope:** Chỉ sửa đúng 7 file code/test + `CHANGELOG.md` + plan/POT reports.
- **Security:** Không thay đổi auth, API, validation upload hay quyền truy cập.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Loại bỏ SpeakingGuideCard theo TDD, QA đa viewport & Dual-Stage Ship](./phase-01-remove-speaking-guide-card.md) | Completed |

## Acceptance Criteria

- [x] Màn hình làm bài Speaking (Homework & Practice, các part Speaking) không còn render khung `"Hướng dẫn làm bài"` (`SpeakingGuideCard`, `"Lưu ý khi quay video & định dạng hỗ trợ"`).
- [x] `QuizPaper` (đề Speaking, word bank, hướng dẫn giáo viên), `SpeakingSubmissionPanel` (`"Bài nói của bạn"`, dropzone, `"Audio hoặc video · tối đa 50 MB"`), dòng `"Tải file bài nói lên để nộp bài."` và `QuizSpeakingFooter` (`"Chưa tải file bài nói"`) hoạt động nguyên vẹn.
- [x] Code chết (`SpeakingGuideCard`, `SPEAKING_FORMAT_LABELS`, `PART_GUIDES`, `speakingPartGuide`) được dọn sạch, không còn reference nào trong repo.
- [x] Unit tests TDD (`quiz-take-view.test.tsx`, `speaking-submission-panel.test.tsx`, `speaking-upload-state.test.ts`), `pnpm --filter student test`, `pnpm exec biome check .`, `pnpm check-types`, targeted E2E `-g "speaking paper"` và `design:compare` (`s-quiz-speaking`) đều đạt 100%.
- [x] Visual QA 3 viewport (`1440×900`, `768×1024`, `375×812` Light/Dark) + `320×568` không overflow, kèm POT đầy đủ và hoàn tất ship `--both` (`develop` → `main`) với CI xanh.

<!-- slug: remove-speaking-guide-card -->
