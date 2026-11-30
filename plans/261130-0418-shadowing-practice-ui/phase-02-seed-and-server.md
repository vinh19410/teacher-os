---
phase: 2
title: "Phase 2: Seed Data (13 bài) & Server Forwarding + Integration Tests (TDD)"
status: pending
priority: P0
effort: "1.5h"
dependencies: [1]
---

# Phase 2: Seed Data (13 bài) & Server Forwarding + Integration Tests (TDD)

## Goal

Chuyển đổi 13 bài shadowing trong `first-step-gt2.json` giữ nguyên `id`/`audioKey` và forward đầy đủ `translation` + `type: "shadowing"` (snapshot-first) qua toàn bộ server endpoints mà không ảnh hưởng #1084 hay attempt `mcq1` lịch sử.

## Files to Create / Modify

- Modify: `packages/db/src/seed/study-packs.ts`
- Modify: `packages/db/seed-data/study-packs/first-step-gt2.json`
- Modify: `packages/api/src/study-pack-seed.contracts.test.ts`
- Modify: `apps/server/src/routes/student.ts`
- Modify: `apps/server/src/routes/snapshot.ts`
- Modify: `apps/server/src/lib/assignments/assignment-service.ts`
- Modify: `apps/server/src/routes/student-practice.ts`
- Modify: `apps/server/src/lib/quiz-review.ts`
- Create or Modify: `apps/server/src/routes/student-shadowing.test.ts` (or in `student-quiz.test.ts`)

## Tasks & Steps

### Task 2.1 — Cho phép `translation` trong seed schema & cập nhật test hợp đồng seed
- **Goal:** Hỗ trợ `translation` trong `seedQuestionSchema` và cập nhật `study-pack-seed.contracts.test.ts` kiểm tra chặt 13 bài shadowing.
- **Target files and symbols:**
  - `packages/db/src/seed/study-packs.ts` (`seedQuestionSchema`)
  - `packages/api/src/study-pack-seed.contracts.test.ts`
- **Steps:**
  1. Thêm `translation: z.string().trim().max(500).optional()` vào `seedQuestionSchema` (`.strict()`).
  2. Trong `study-pack-seed.contracts.test.ts`, miễn trừ `ex.type === "shadowing"` khỏi global `seenStems` uniqueness check và bổ sung suite kiểm tra cả 13 ID shadowing: `type === "shadowing"`, `skill === "listening"`, `1 <= questions.length <= 40`, mỗi câu có `type: "shadowing"`, `opts: null`, `answer: "PASS"`, `stem` & `translation` không rỗng (`<= 500`), không chứa stage direction trong ngoặc hay raw HTML.
- **Success criteria:** Contract test fail trước khi chuyển đổi JSON (red phase).
- **Verify:** `pnpm --filter @teacher-os/api exec vitest run src/study-pack-seed.contracts.test.ts` exits non-zero.

### Task 2.2 — Chuyển đổi 13 bài shadowing trong `first-step-gt2.json`
- **Goal:** Tạo dữ liệu `{ stem, translation }` tự nhiên, chuẩn xác cho 13 bài shadowing (`b02, b04, b06, b09, b20, b22, b24, b26, b28, b39, b41, b43, b46`).
- **Target files and symbols:**
  - `packages/db/seed-data/study-packs/first-step-gt2.json`
- **Steps:**
  1. Giữ nguyên 100% `id`, `skill: "listening"`, `part: "s1"`, `title`, `band`, `level`, `audioUrl`, `audioKey`, `transcript`, `optionBank`, `note`, `status`.
  2. Đổi `type` thành `"shadowing"`, cập nhật `intro` sang hướng dẫn luyện shadowing tiếng Anh/tiếng Việt rõ ràng.
  3. Dùng chính xác 22 cặp `{ en, vi }` từ `open-design/shadowing-lesson.html` cho `b02`, và biên tập cẩn thận 12 bài còn lại từ transcript gốc: tách lời thoại tự nhiên `<= 40` câu/bài (`b06` gộp lượt ngắn cùng người nói để vừa giới hạn), loại bỏ hoàn toàn stage direction như `(At Sam's home)`, `(In the living room)`, `(Emily and Jessie see John sitting alone on a bench.)`, `(In the classroom)`, `In the dining room`, kèm `translation` tiếng Việt tự nhiên (`<= 500` ký tự), `opts: null`, `answer: "PASS"`, `alts: ""`, `type: "shadowing"`.
  4. Cập nhật mô tả tổng ở `pack.description` nếu cần (giữ đúng tổng 48 Reading, 25 Listening gồm 13 Shadowing + 12 nghe hiểu).
- **Success criteria:** Seed pipeline và contract test xanh 100%, giữ nguyên số lượng `pack: 2, exercise: 142, item: 142`.
- **Verify:** `pnpm --filter @teacher-os/api exec vitest run src/study-pack-seed.contracts.test.ts && pnpm --filter @teacher-os/db test` exits 0.

### Task 2.3 — Forward `translation` trên đủ các đường dẫn server & emit `type: "shadowing"` theo snapshot (TDD)
- **Goal:** Không để `translation` bị strip ở bất kỳ mapper nào và đảm bảo `GET /attempts/:id`, `/detail`, `/api/grading/:id` cô lập tuyệt đối attempt `mcq1` cũ.
- **Target files and symbols:**
  - `apps/server/src/routes/student.ts` (`parseQuizQuestions`, `GET /assignments/:assignmentId/quiz`, `GET /attempts/:attemptId`, `GET /attempts/:attemptId/detail`)
  - `apps/server/src/routes/snapshot.ts` (`parseQuestions`)
  - `apps/server/src/lib/assignments/assignment-service.ts` (`normalizeQuestions`)
  - `apps/server/src/routes/student-practice.ts` (`toPracticeQuizDetail`)
  - `apps/server/src/lib/quiz-review.ts` (`buildQuizReviewEvaluation`)
  - `apps/server/src/routes/student-shadowing.test.ts`
- **Steps:**
  1. Tạo `apps/server/src/routes/student-shadowing.test.ts` (TDD đỏ trước) test hai invariant trọng yếu bằng libsql thật:
     - **Invariant #1 (Roundtrip & Bounds):** Start shadowing quiz → `GET /assignments/:id/quiz` trả `type: "shadowing"`, `hasAudio`, `translation` → `PATCH /answer` với chuỗi JSON <= 500 chứa quotes/backslash/emoji/dấu tiếng Việt và reset `""` → `POST /submit` → `GET /attempts/:id` trả `type: "shadowing"` + đúng `correctCount/wrongCount/skippedCount` → `GET /attempts/:id/detail` trả `type: "shadowing"` + `translation` + đáp án nguyên vẹn.
     - **Invariant #2 (Historical `mcq1` Isolation):** Nộp bài `mcq1` rồi đổi `assignment_prompt.type` live thành `"shadowing"` → `GET /attempts/:id` không phát `type: "shadowing"`, `GET /attempts/:id/detail` giữ `type: "mcq1"`, và `GET /api/grading/:attemptId?v=2` chấm/trả câu `mcq1` nguyên vẹn.
  2. Forward `translation` (chỉ đính key khi chuỗi `.trim()` không rỗng) tại `student.ts:parseQuizQuestions`, `snapshot.ts:parseQuestions`, `assignment-service.ts:normalizeQuestions`, `student.ts` (`/quiz` & `/detail`), `student-practice.ts` (`toPracticeQuizDetail`), `quiz-review.ts` (`buildQuizReviewEvaluation`).
  3. Tại `student.ts` `GET /attempts/:attemptId` và `GET /attempts/:attemptId/detail`, tính `isShadowingQuiz(questions, promptType)` (với `attempt.mode === "practice"` thì truyền `promptType = undefined`) từ snapshot đã freeze để chỉ gắn `type: "shadowing"` khi đúng là bài shadowing.
- **Success criteria:** Toàn bộ test server liên quan, `student-shadowing.test.ts` và typecheck server pass 100%.
- **Verify:** `pnpm --filter server exec vitest run src/routes/student-shadowing.test.ts src/routes/student-quiz.test.ts src/routes/grading.test.ts src/routes/study-pack.test.ts && pnpm --filter server check-types` exits 0.

## Verification

- `pnpm --filter @teacher-os/db test && pnpm --filter @teacher-os/api test && pnpm --filter server exec vitest run src/routes/student-shadowing.test.ts src/routes/student-quiz.test.ts src/routes/grading.test.ts src/routes/study-pack.test.ts && pnpm --filter server check-types` exits 0.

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
