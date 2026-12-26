---
title: "Thêm giao diện làm bài dạng shadowing theo open-design/shadowing-lesson.html"
description: "Chuyển đổi 13 bài shadowing trong first-step-gt2 sang dạng bài shadowing riêng với UI luyện nói từng câu, TTS highlight, SpeechRecognition + MediaRecorder local + fallback gõ/tự đánh giá, autosave/nộp bài vào quiz_attempt và hỗ trợ đầy đủ Summary, Review, Study Pack preview và Teacher grading."
status: done
priority: P1
effort: "1d"
issue: 1091
tags: [feature, shadowing, student, web, study-pack, ui]
created: 2026-11-30
branch: vinh19410/feat-shadowing-practice-ui
---

# Thêm giao diện làm bài dạng shadowing theo thiết kế `open-design/shadowing-lesson.html`

## Overview

Hiện thực hoá giao diện làm bài dạng **Shadowing** dựa theo thiết kế mẫu `open-design/shadowing-lesson.html` (Teacher OS Design v2 neutral oklch, hỗ trợ Light/Dark, layout 2 cột gồm thẻ câu + thanh điều khiển nghe/ghi âm/gõ/tự đánh giá + sidebar danh sách câu + màn tổng kết & luyện lại câu yếu) và tích hợp xuyên suốt vào luồng học tập của học viên lẫn giao diện xem/chấm của giáo viên:

1. Chuyển đổi đúng **13 bài shadowing** trong `packages/db/seed-data/study-packs/first-step-gt2.json` (`sysex-first-step-gt2-b02`, `b04`, `b06`, `b09`, `b20`, `b22`, `b24`, `b26`, `b28`, `b39`, `b41`, `b43`, `b46`) sang `skill: "listening"`, `part: "s1"`, `type: "shadowing"`, giữ nguyên toàn bộ `id` và `audioKey`.
2. Xây dựng engine chấm điểm & tuần tự hoá tiến độ thuần (`packages/api/src/lib/shadowing.ts`) với định dạng JSON v1 `<= 500` UTF-16 code units tương thích `quiz_attempt.answers` + `gradeQuiz()`.
3. Dựng component dùng chung `ShadowingLessonWorkspace` tại `packages/ui/src/components/quiz/` hỗ trợ 3 chế độ (`take` | `review` | `preview`) và khắc phục đầy đủ các bẫy trình duyệt/lifecycle (`getUserMedia` race, Safari MIME, Chrome TTS GC/watchdog, `aria-modal` shortcut guard, punctuation-only tokens).
4. Tích hợp vào `apps/student` (`QuizTakeView`, `AttemptSummaryPage`, `AttemptDetailPage`) và `apps/web` (`StudyPackItemViewer`, `AutoSubmissionView`).

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  1. `packages/api`: `shadowing.ts` (scoring LCS, `normalizeShadowingText`, `tokenizeShadowingSentence`, `serializeShadowingProgress` đảm bảo toán học `<= 500` UTF-16 code units, `parseShadowingProgress`, `commitShadowingAttempt`, `commitShadowingSelfAssessment`, `isShadowingQuiz`, `summarizeShadowingProgress`), `contracts.ts` (`translation?: string`, `QUIZ_TYPE_DISPLAY.shadowing`, `libraryExerciseBaseSchema` cho phép `"shadowing"` ở listening, `quizAttemptSummarySchema.type?: string`), `grade-quiz.ts` (nhánh `shadowing`), và `study-pack-seed.contracts.test.ts`.
  2. `packages/db`: `seedQuestionSchema` thêm `translation?: string`, chuyển đổi 13 bài shadowing trong `first-step-gt2.json` giữ nguyên `id` và `audioKey`, loại bỏ stage directions trong ngoặc khỏi `stem`, mỗi bài `<= 40` câu `{ en, vi }`.
  3. `apps/server`: forward `translation` (omit khi rỗng) qua toàn bộ 8 điểm (`student.ts`, `snapshot.ts`, `assignment-service.ts`, `student-practice.ts`, `quiz-review.ts`) và gắn `type: "shadowing"` ở `GET /attempts/:attemptId` + `/detail` chỉ khi `isShadowingQuiz(questions, promptType)` đúng (snapshot-first).
  4. `packages/ui`: `use-shadowing-speech.ts`, `shadowing-summary-panel.tsx`, `shadowing-lesson-workspace.tsx` + bộ test RTL/Vitest đầy đủ.
  5. `apps/student`: `QuizTakeView` (chế độ `take`, sửa `hasServerAnswers` cho `""`, copy `QuizSubmitGuardDialog` cho shadowing, `shortcutsDisabled` khi dialog mở, R2 audio qua `useQuizAudioStream`), `AttemptSummaryPage` (KPI summary), `AttemptDetailPage` (review snapshot + rehearsal cục bộ không mutate attempt).
  6. `apps/web`: `StudyPackItemViewer` (tab `"Đề & Đáp án"` danh sách câu Anh/Việt + tab `"Làm thử"` dùng `disableMicrophone`), `AutoSubmissionView` (nhận diện qua `isShadowingQuiz(submission.questions, submission.detail.type)`).
- **Explicit Non-Goals:**
  - Không tạo DB migration mới; không upload bản ghi âm của học viên lên R2.
  - Không thêm `"shadowing"` vào `ASSIGNMENT_PART_TYPES` (`assignment-presets.test.ts` pin 43 loại).
  - Không tạo form soạn bài Shadowing trong `/assignments/new` hoặc sửa `admin-library.ts`.
  - Không sửa `materializePrompts` trong `apps/server/src/lib/study-pack-clone.ts` (thuộc phạm vi issue #1084).
  - Không nới lỏng `Permissions-Policy: microphone=()` trên `/teacher/*` (được pin bởi `apps/lms/src/worker.test.ts:284` và `apps/web/src/worker.test.ts:291`) — tab `"Làm thử"` truyền `disableMicrophone`.
  - Không sửa filter `isNull(classAssignment.classStudyPackId)` ở `loadGradingQueue` (`apps/server/src/routes/grading.ts:215`).
  - Không chạy full E2E suite ở local (`AGENTS.md`).

## Goals

| # | Goal | Priority |
|---|---|---|
| 1 | Chuẩn hoá contract, schema `translation` và engine chấm/lưu tiến độ shadowing `<= 500` ký tự an toàn 100% | P0 |
| 2 | Chuyển đổi 13 bài shadowing `first-step-gt2.json` giữ nguyên `id`/`audioKey` và forward `translation` + snapshot-first detection trên server | P0 |
| 3 | Dựng `ShadowingLessonWorkspace` trong `packages/ui` đúng Design v2, Light/Dark, sạch lỗi trình duyệt & a11y | P0 |
| 4 | Tích hợp Student Portal (`QuizTakeView`, Summary, Detail) và Teacher Portal (`StudyPackItemViewer`, `AutoSubmissionView`) | P0 |
| 5 | Vượt toàn bộ local gates, `design:compare`, E2E lẻ + ảnh POT 3 viewport, code review, docs, PR beta vào `develop` và POT trên issue | P1 |

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Contracts, Shadowing Scoring Engine & Grade Quiz (TDD)](./phase-01-contracts-and-scoring.md) | Done |
| 2 | [Phase 2: Seed Data (13 bài) & Server Forwarding + Integration Tests (TDD)](./phase-02-seed-and-server.md) | Done |
| 3 | [Phase 3: Shared Shadowing Lesson Workspace UI & Speech/Recorder Hooks (TDD)](./phase-03-shared-shadowing-ui.md) | Done |
| 4 | [Phase 4: Student Portal Integration (Take, Summary, Detail + Tests)](./phase-04-student-portal.md) | Done |
| 5 | [Phase 5: Teacher Surfaces (`apps/web`) & End-to-End Verification / POT](./phase-05-teacher-surfaces-and-verification.md) | Done |

## Acceptance Criteria

- [x] 13 bài shadowing trong `packages/db/seed-data/study-packs/first-step-gt2.json` chuyển sang `type: "shadowing"`, giữ nguyên `id` và `audioKey`, mỗi bài `<= 40` câu `{ stem, translation }` (b02 khớp 22 câu từ `open-design/shadowing-lesson.html`), pass `study-packs.test.ts` (`pack 2/2, exercise 142/142, item 142/142`) và `study-pack-seed.contracts.test.ts`.
- [x] `serializeShadowingProgress` đảm bảo `length <= 500` UTF-16 code units với mọi chuỗi đầu vào (dài >1000 ký tự, dấu ngoặc kép, backslash, emoji/surrogate, tiếng Việt), roundtrip qua `PATCH /attempts/:id/answer` (`json_quote`), và `""` reset sạch.
- [x] `isShadowingQuiz(questions, promptType)` đảm bảo historical `mcq1` attempts không bị render nhầm thành Shadowing ngay cả khi `assignment_prompt.type` live là `"shadowing"` trên cả Student review lẫn Teacher `AutoSubmissionView`.
- [x] Học viên làm bài shadowing tại `/learn/quizzes/$assignmentId`: nghe TTS từng câu (speed `0.75×/1×/1.25×`, `1–3` lượt, word highlight), mở full audio R2 MP3 khi `hasAudio`, thu âm + phát lại local (Safari-safe, không leak mic), kiểm tra gõ câu và tự đánh giá, autosave từng câu, reload vẫn giữ tiến độ, bấm Nộp bài qua dialog xác nhận chuẩn shadowing, xem KPI Summary và Detail + luyện thêm cục bộ không mutate attempt.
- [x] Giáo viên xem Study Pack item shadowing ở tab `"Đề & Đáp án"` (danh sách Anh/Việt, không lộ `"PASS"`) và tab `"Làm thử"` (dùng TTS + R2 audio + gõ/tự đánh giá với thông báo tắt micro theo policy), và xem bài nộp tự chấm trên `/grading/$attemptId` bằng giao diện Shadowing sạch sẽ.
- [x] Đạt đủ gate: `pnpm exec biome check .`, `pnpm check-types`, `pnpm test`, `pnpm design:compare`, spec E2E lẻ + ảnh POT 3 viewport (Light/Dark, 320px không tràn ngang), PR beta vào `develop` merge xanh và có POT comment trên issue.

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
