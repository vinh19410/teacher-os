---
title: "Phase 2: Backend API, AI Grader & Snapshot"
status: completed
---

# Phase 2: Backend API, AI Grader & Snapshot

## Goal
Server đọc/ghi `grade_scale` theo `class.type`, chấm AI theo đúng thang và Rubric, trả đúng payload cho teacher grading, kernel snapshot và student portal.

## Files to Create / Modify
- Modify: `apps/server/src/lib/quiz-grade.ts`
- Modify: `apps/server/src/routes/grading.ts`, `apps/server/src/routes/grading.test.ts`
- Modify: `apps/server/src/lib/ai-grading/grader.ts`, `workers-ai-grader.ts`, `workers-ai-grader.test.ts`, `fake-grader.ts`, `run-grading.ts`, `run-grading.test.ts`
- Modify: `apps/server/src/routes/snapshot.ts`
- Modify: `apps/server/src/routes/student.ts`
- Modify: `apps/server/src/routes/student-class.ts`, `apps/server/src/routes/student-class.test.ts`
- Modify: `apps/server/src/routes/student-history.ts`, `apps/server/src/routes/student-history.test.ts`

## Tasks
1. Cập nhật `quiz-grade.ts` để `toQuizAttemptGrade`, `parseGradeScores`, `parsePartialGradeScores` hỗ trợ `GradingScale` (`ielts` vs `communication_100`).
2. Cập nhật `grading.ts`: `loadGradingQueue` trả `classType` và `grade.scale` cho lớp `communication`; `loadGradableAttempt` trả `gradingScale`; `toSubmission` trả `classType` và `gradingScale`; `toDraftView` trả `gradeScale`; `POST /grade` và `PATCH /draft` (gồm cả raw SQL `INSERT INTO ai_grading_draft`) validate và lưu `gradeScale`.
3. Cập nhật `ai-grading/*`: truyền `gradingScale`, prompt Workers AI chấm thang 100 theo Rubric FOU&FT, `fake-grader` trả điểm mẫu thang 100, `run-grading` lưu `gradeScale` vào `aiGradingDraft`.
4. Cập nhật `snapshot.ts`, `student.ts`, `student-class.ts`, `student-history.ts` xử lý đúng `communication_100` và giữ nguyên hành vi ẩn Band cho bài cũ trong lớp `communication`.

## Verify
- `pnpm --filter server test` exits 0
