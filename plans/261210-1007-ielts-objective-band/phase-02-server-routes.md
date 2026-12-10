# Phase 02 — Server Routes (`apps/server`)

**Goal:** Phát `classType: "communication"` có điều kiện ở `student.ts` và `grading.ts`, đồng thời gắn Band ước tính/chuẩn vào chuỗi `score` của `student-history.ts` và `student-practice.ts` với đầy đủ guard.

## Files to Create or Modify

- `apps/server/src/routes/student.ts`
- `apps/server/src/routes/grading.ts`
- `apps/server/src/routes/student-history.ts`
- `apps/server/src/routes/student-practice.ts`
- `apps/server/src/routes/student-quiz.test.ts`
- `apps/server/src/routes/grading.test.ts`
- `apps/server/src/routes/student-history.test.ts`
- `apps/server/src/routes/student-practice.test.ts`

## Tasks & Steps

### Task 2.1 — Phát `classType: "communication"` có điều kiện ở `student.ts` và `grading.ts` (TDD)
- **Goal:** Chỉ gửi `classType: "communication"` trên summary học viên và auto-submission giáo viên khi attempt thuộc lớp Giao tiếp; không gửi ở `/detail`, lớp IELTS hay practice.
- **Target files and symbols:**
  - `apps/server/src/routes/student-quiz.test.ts`
  - `apps/server/src/routes/grading.test.ts`
  - `apps/server/src/routes/student.ts` (`GET /attempts/:attemptId`)
  - `apps/server/src/routes/grading.ts` (`loadAutoGradableAttempt`)
- **Steps:**
  1. Thêm integration test vào `student-quiz.test.ts` và `grading.test.ts` kiểm tra: attempt Reading trên lớp `communication` trả `classType: "communication"` ở `/api/student/attempts/:id` và `/api/grading/:id?v=2`, KHÔNG có `classType` ở `/api/student/attempts/:id/detail` và KHÔNG có `classType` trên attempt lớp `ielts` / `practice`. Chạy 2 test này để xác nhận RED.
  2. Trong `apps/server/src/routes/student.ts` tại handler `GET /attempts/:attemptId` (khoảng dòng 3875): thêm `if (loaded.classType === "communication") { summary.classType = "communication"; }` (không đụng handler `/detail`).
  3. Trong `apps/server/src/routes/grading.ts` (`loadAutoGradableAttempt`, dòng 1300–1493):
     - Khai báo `let classType: string | null = null;`.
     - Thêm `classType: classTable.type` vào select `header` nhánh non-practice (khoảng dòng 1331) và gán `classType = header.classType ?? null;`.
     - Khi `teacherAutoSubmissionSchema.parse(...)`, truyền `...(classType === "communication" ? { classType: "communication" as const } : {})`.
- **Success criteria:** Integration tests pass cho cả `communication`, `ielts`, `practice`, và `/detail`.
- **Verify:** `pnpm --filter server test -- student-quiz grading` exits 0.

### Task 2.2 — Gắn Band vào `student-history.ts` và `student-practice.ts` (TDD)
- **Goal:** `entryGradeOf` và `practiceScoreLabel` trả `"11/13 · ~Band 7.5"` (hoặc `"34/40 · Band 7.5"`), ẩn Band cho `0/N`, `communication`, `shadowing`, `grammar`/`vocabulary` và giữ nguyên nhánh hybrid `writingPart !== null`.
- **Target files and symbols:**
  - `apps/server/src/routes/student-history.test.ts`
  - `apps/server/src/routes/student-practice.test.ts`
  - `apps/server/src/routes/student-history.ts` (`AttemptSourceRow`, `attemptRows`, `entryGradeOf`)
  - `apps/server/src/routes/student-practice.ts` (`practiceScoreLabel`, `GET /practice`)
- **Steps:**
  1. Thêm test vào `student-history.test.ts` và `student-practice.test.ts` cho: Reading/Listening IELTS bài lẻ (`1/2 · ~Band 5.5`, `2/2 · ~Band 9.0`), bài 40 câu (`34/40 · Band 7.5`), điểm thấp (`1/13 · ~Band < 4.0`), `0/13` (`"0/13"`), lớp `communication` (`"2/2"`), `shadowing` (`"1/2"`), `grammar` (`"2/2"`), và hybrid `writingPart !== null`. Chạy test để xác nhận RED.
  2. Trong `apps/server/src/routes/student-history.ts`:
     - Import `estimateObjectiveIeltsBand`, `formatObjectiveScoreWithBand` từ `@teacher-os/api/lib/ielts-band` và `isShadowingQuiz` từ `@teacher-os/api/lib/shadowing`.
     - Thêm `promptType: string | null` vào `AttemptSourceRow`, select `promptType: sql<string | null>\`NULL\`` ở `practiceRows`, select `promptType: assignmentPrompt.type` ở `assignmentRows`, map `promptType: row.promptType`.
     - Trong `entryGradeOf` nhánh auto (giữ nguyên nhánh `if (row.writingPart !== null)` phía trên): parse `const questions = parseQuizQuestions(row.questionsSnapshot, row.id);`, tính `isShadowing = isShadowingQuiz(questions, row.promptType || undefined)`, gọi `estimateObjectiveIeltsBand({ skill: row.skill, correctCount: row.correctCount, totalCount: questions.length, isShadowing, classType: row.classType })`, trả `{ score: formatObjectiveScoreWithBand(row.correctCount, questions.length, band), status: "auto" }`.
  3. Trong `apps/server/src/routes/student-practice.ts`:
     - Import `estimateObjectiveIeltsBand`, `formatObjectiveScoreWithBand` từ `@teacher-os/api/lib/ielts-band` và `isShadowingQuiz` từ `@teacher-os/api/lib/shadowing`.
     - Sửa `practiceScoreLabel(row, rowId, skill)` (dòng 320 & callsite dòng 719 truyền `row.skill`): parse `questions` một lần từ `row.questionsSnapshot`, tính `isShadowing = isShadowingQuiz(questions)`, tính `band = estimateObjectiveIeltsBand({ skill, correctCount: row.correctCount, totalCount: questions.length, isShadowing })`, trả `formatObjectiveScoreWithBand(row.correctCount, questions.length, band)`.
- **Success criteria:** Toàn bộ route test `student-history`, `student-practice`, `student-quiz`, `grading` pass và `server` typecheck xanh.
- **Verify:** `pnpm --filter server test -- student-quiz student-history student-practice grading && pnpm --filter server check-types` exits 0.

## Verification
- `pnpm --filter server test` exits 0.
- `pnpm --filter server check-types` exits 0.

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
