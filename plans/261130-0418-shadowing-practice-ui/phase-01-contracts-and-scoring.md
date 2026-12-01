---
phase: 1
title: "Phase 1: Contracts, Shadowing Scoring Engine & Grade Quiz (TDD)"
status: pending
priority: P0
effort: "1h"
dependencies: []
---

# Phase 1: Contracts, Shadowing Scoring Engine & Grade Quiz (TDD)

## Goal

Xây dựng module thuần `@teacher-os/api/lib/shadowing` cùng cập nhật schema `@teacher-os/api/contracts` và hàm chấm `gradeQuiz` để hỗ trợ dạng bài `shadowing` an toàn deploy-skew, giới hạn cứng `<= 500` UTF-16 code units và cách ly snapshot lịch sử.

## Files to Create / Modify

- Create: `packages/api/src/lib/shadowing.test.ts`
- Create: `packages/api/src/lib/shadowing.ts`
- Modify: `packages/api/src/contracts.ts`
- Modify: `packages/api/src/lib/grade-quiz.ts`
- Modify: `packages/api/src/lib/grade-quiz.test.ts`

## Tasks & Steps

### Task 1.1 — Viết TDD tests (red phase) cho `@teacher-os/api/lib/shadowing`
- **Goal:** Khoá hành vi chuẩn hoá văn bản, tách token không chấm dấu câu rời, thuật toán LCS, chuyển trạng thái `commit`/`commitSelf`, tuần tự hoá JSON v1 `<= 500` UTF-16 code units và `isShadowingQuiz`.
- **Target files and symbols:**
  - `packages/api/src/lib/shadowing.test.ts`
- **Steps:**
  1. Viết test cho `isShadowingQuiz`: mảng rỗng → `false`; hỗn hợp `mcq1` + `shadowing` → `false`; snapshot `mcq1` dưới `promptType: "shadowing"` → `false`; mọi câu `shadowing` hoặc câu `type: null` với `promptType: "shadowing"` → `true`.
  2. Viết test cho `scoreShadowingAttempt`: khớp 100%, thiếu/sai từ, lặp từ (LCS), dấu nháy cong (`It’s` vs `It's`), từ gạch nối (`9-to-5`, `laid-back`), token toàn dấu câu (`...`, `—` không làm giảm mẫu số và có `isPunctuationOnly: true`), input rỗng.
  3. Viết test cho `commitShadowingAttempt` (`pass` giữ nguyên nếu lượt sau `< 75`, `attempts` tăng, `best` lấy max) và `commitShadowingSelfAssessment` (`attempts` tăng, `best` giữ nguyên từ lượt trước, `passed = false` chuyển về `"retry"`).
  4. Viết test cho `serializeShadowingProgress` + `parseShadowingProgress`: chuỗi nói >1200 ký tự chứa `"`, `'`, `\`, tiếng Việt có dấu, emoji surrogate pair → `.length <= 500` UTF-16 code units, không tách vỡ surrogate pair, `JSON.parse` thành công, parse chuỗi non-shadowing (`"A"`, `""`, `"{}"`, `{"v":2}`) trả về `null`.
  5. Viết test cho `summarizeShadowingProgress` (tính `passedCount`, `retryCount`, `todoCount`, `averageBest`, `weakIndices`).
- **Success criteria:** File test chạy thất bại vì chưa có implementation.
- **Verify:** `pnpm --filter @teacher-os/api exec vitest run src/lib/shadowing.test.ts` exits non-zero (missing module / red phase).

### Task 1.2 — Hiện thực `packages/api/src/lib/shadowing.ts`
- **Goal:** Đạt xanh toàn bộ test shadowing thuần với zero dependency ngoài.
- **Target files and symbols:**
  - `packages/api/src/lib/shadowing.ts` (`SHADOWING_PASS_SCORE`, `SHADOWING_MAX_SERIALIZED_LENGTH`, `isShadowingQuiz`, `normalizeShadowingText`, `tokenizeShadowingSentence`, `scoreShadowingAttempt`, `commitShadowingAttempt`, `commitShadowingSelfAssessment`, `serializeShadowingProgress`, `parseShadowingProgress`, `summarizeShadowingProgress`)
- **Steps:**
  1. Export types `ShadowingStatus`, `ShadowingMode`, `ShadowingLastAttempt`, `ShadowingSentenceProgress`, `ShadowingWordToken`, `ShadowingScoreResult`, `ShadowingProgressSummary`.
  2. Hiện thực LCS matching trên token đã chuẩn hoá, hỗ trợ tách từ có gạch nối khi so khớp nhưng map ngược về đúng index token hiển thị ban đầu; bỏ qua `isPunctuationOnly` trong mẫu số.
  3. Hiện thực `serializeShadowingProgress`: với `status === "todo" || attempts <= 0` trả `""`; khi serialize JSON v1 `{"v":1,"s":...,"b":...,"n":...,"l":...}`, dùng helper cắt `l.t` an toàn theo UTF-16 code unit (không cắt giữa high/low surrogate) sao cho `JSON.stringify(payload).length <= 500`, trường hợp vẫn vượt thì bỏ `l.t`.
  4. Hiện thực `parseShadowingProgress` strict + `summarizeShadowingProgress`.
- **Success criteria:** Toàn bộ unit test shadowing pass 100%.
- **Verify:** `pnpm --filter @teacher-os/api exec vitest run src/lib/shadowing.test.ts` exits 0.

### Task 1.3 — Mở rộng `contracts.ts` và nhánh `shadowing` trong `gradeQuiz` (TDD)
- **Goal:** Thêm `translation?`, `QUIZ_TYPE_DISPLAY.shadowing`, `"shadowing"` trong `libraryExerciseBaseSchema`, `quizAttemptSummarySchema.type?` và nhánh chấm shadowing trong `gradeQuiz`.
- **Target files and symbols:**
  - `packages/api/src/contracts.ts` (`QUIZ_TYPE_DISPLAY`, `assignmentQuestionSchema`, `studentQuizQuestionSchema`, `quizAttemptSummarySchema`, `libraryExerciseBaseSchema`)
  - `packages/api/src/lib/grade-quiz.ts` (`gradeQuiz`)
  - `packages/api/src/lib/grade-quiz.test.ts`
- **Steps:**
  1. Trong `grade-quiz.test.ts`, thêm test đỏ cho `type: "shadowing"` (trắng/rỗng → `"skipped"`, `s: "pass"` → `"correct"`, `s: "retry"` hoặc JSON hỏng không rỗng → `"wrong"`) và test snapshot `mcq1` với `promptType: "shadowing"` vẫn chấm như `mcq1`.
  2. Trong `contracts.ts`:
     - Thêm `shadowing: { label: "Shadowing", instruction: "Listen carefully to each sentence and shadow aloud clearly. Nghe kỹ từng câu và đọc nhại lại theo nhịp điệu tự nhiên." }` vào `QUIZ_TYPE_DISPLAY` (đúng shape `{ label: string; instruction: string }`).
     - Thêm `translation: z.string().trim().max(500).optional()` vào `assignmentQuestionSchema`, thêm `translation?: string` vào `AssignmentQuestion`, và thêm `translation: z.string().optional()` vào `studentQuizQuestionSchema` (read-wire schema tránh gãy `.max()`).
     - Thêm `type: z.string().optional()` vào `quizAttemptSummarySchema` với ghi chú chỉ emit khi shadowing để tương thích bundle cũ `.strict()`.
     - Thêm `"shadowing"` vào allowlist của `libraryExerciseBaseSchema` khi `skill === "listening"` (KHÔNG sửa `ASSIGNMENT_PART_TYPES`).
  3. Trong `grade-quiz.ts`: thêm nhánh `effectiveType === "shadowing"` kiểm tra `raw.trim().length === 0` trước rồi dùng `parseShadowingProgress`.
- **Success criteria:** Toàn bộ test và typecheck của `@teacher-os/api` và test presets ở `@teacher-os/ui` đều xanh.
- **Verify:** `pnpm --filter @teacher-os/api test && pnpm --filter @teacher-os/api check-types && pnpm --filter @teacher-os/ui exec vitest run src/components/assignments/editor/assignment-presets.test.ts` exits 0.

## Verification

- `pnpm --filter @teacher-os/api test && pnpm --filter @teacher-os/api check-types` exits 0.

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
