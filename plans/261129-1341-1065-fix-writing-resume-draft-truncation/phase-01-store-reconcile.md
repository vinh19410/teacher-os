---
phase: 1
title: "Phase 1: Mirror v2, Store Ownership & TDD Tests"
status: done
priority: P0
effort: "1h"
dependencies: []
---

# Phase 1: Mirror v2, Store Ownership & TDD Tests

## Goal

Sửa triệt để lỗi mất bài nháp Writing khi bấm "Tiếp tục" (#1065) bằng cơ chế mirror v2 có `base` + `sent` nhân quả, xoá mirror ngay khi autosave thành công, vá lỗi `clearMirrorIfOwned()` giữa các tab, chặn legacy v1 mirror ngắn hơn ghi đè server, và sửa stale closure trong `useQuizAttemptStore`.

## Files to Create / Modify

- Modify: `apps/student/test/quiz-attempt-store.test.ts`
- Modify: `apps/student/test/quiz-take-view.test.tsx`
- Modify: `apps/student/src/lib/quiz-attempt-store.ts`

## Tasks & Steps

### Task 1.1 — Write failing TDD tests for store mirror v2 & #1065 truncation repro
- **Goal:** Tạo bộ test đỏ khóa chặt tái hiện #1065 (legacy v1 + v2 stale mirror), xoá mirror sau 2xx, xoá cố ý trên v2, edit chồng lên `PATCH` đang bay (`sent`), tab sạch không xoá mirror tab khác, và `4xx` vs `503` trên `unconfirmedSent`.
- **Target files and symbols:** `apps/student/test/quiz-attempt-store.test.ts` (`describe("QuizAttemptStore — #1065 causal mirror v2 & safe reconciliation")`).
- **Steps:**
  1. Thêm chuỗi `FULL_44_WORD_ESSAY` bắt đầu bằng `"In my "` (đủ 44 từ).
  2. Viết test v1 stale shorter mirror: `serverAnswers: { "0": FULL_44_WORD_ESSAY }`, stored `{ t: 100, answers: { "0": "In my " } }`, `valueMax: 10000` → kỳ vọng `getAnswer(0) === FULL_44_WORD_ESSAY`, `mirrorOf(h)` là `null`, `saveState === "saved"`, sau `QUIZ_AUTOSAVE_DEBOUNCE_MS` số lần gọi `send` là `0`.
  3. Viết test v2 diverged mirror: `serverAnswers: { "0": FULL_44_WORD_ESSAY }`, stored `{ v: 2, t: 100, answers: { "0": "In my " }, base: { "0": "" } }` → kỳ vọng `getAnswer(0) === FULL_44_WORD_ESSAY`, `mirrorOf(h)` là `null`, `send` gọi `0` lần.
  4. Viết test clear mirror ngay sau 2xx: `setAnswer(0, "hello")` → mirror khác `null` → advance debounce → `send` resolve → `mirrorOf(h)` là `null`; và trường hợp 2 key (key 0 thành công, key 1 lỗi 503) → mirror chỉ còn key `"1"`.
  5. Viết test xoá bớt chữ cố ý trên v2: `serverAnswers: { "0": FULL_44_WORD_ESSAY }`, `setAnswer(0, "In my ")` → kiểm tra payload mirror có `v: 2`, `base["0"] === FULL_44_WORD_ESSAY`, `answers["0"] === "In my "` → tạo store mới từ cùng `serverAnswers` và `storage` → `getAnswer(0) === "In my "` và sau debounce `send` được gọi với `"In my "`.
  6. Viết test overlapping edit khi `PATCH` v1 đang bay (`sent` match sau reload) và test `400` gỡ `unconfirmedSent` còn `503` giữ `unconfirmedSent`.
  7. Viết test clean tab `dispose()` (`mirrorRaw === null`) không xoá mirror của tab khác.
- **Success criteria:** Các test mới thất bại trên code chưa sửa.
- **Verify:** `pnpm --filter student exec vitest run test/quiz-attempt-store.test.ts` exits non-zero (red phase).

### Task 1.2 — Write failing TDD test in `QuizTakeView` for Writing resume flow (#1065)
- **Goal:** Tái hiện toàn luồng UI Writing khi có `QuizResumeDialog` và stale mirror `"In my "` trong `localStorage`.
- **Target files and symbols:** `apps/student/test/quiz-take-view.test.tsx`.
- **Steps:**
  1. Thêm test mock `skill: "writing"`, `part: "task2"`, `questions: []`, `attempt: { id: "att-writing-1065", status: "in_progress", answers: {}, essay: FULL_44_WORD_DRAFT, media: null }`.
  2. Seed `localStorage.setItem("quiz-attempt:att-writing-1065", JSON.stringify({ t: 100, answers: { "0": "In my " } }))`.
  3. Render `<QuizTakeView source={{ kind: "assignment", id: "ca-w-1065" }} serverAnswers={{ "0": FULL_44_WORD_DRAFT }} />`.
  4. Kiểm tra dialog `"Tiếp tục bài làm"` hiện và textarea đang có `FULL_44_WORD_DRAFT`; bấm nút `"Tiếp tục"`.
  5. Kiểm tra textarea vẫn giữ nguyên `FULL_44_WORD_DRAFT`, `essay-word-count` là `"44"`, `localStorage.getItem("quiz-attempt:att-writing-1065")` là `null`, và sau khi qua khoảng debounce `patchEssayMock` không bị gọi (`0` lần).
- **Success criteria:** Test mới thất bại trên code chưa sửa (textarea bị cắt còn `"In my "` và `patchEssayMock` bị gọi).
- **Verify:** `pnpm --filter student exec vitest run test/quiz-take-view.test.tsx` exits non-zero (red phase).

### Task 1.3 — Implement mirror v2, safe `reconcile`, and `clearMirrorIfOwned` fix
- **Goal:** Triển khai đầy đủ cơ chế mirror v2 và các chốt an toàn trong `createQuizAttemptStore` & `useQuizAttemptStore`.
- **Target files and symbols:** `apps/student/src/lib/quiz-attempt-store.ts` (`createQuizAttemptStore`, `useQuizAttemptStore`).
- **Steps:**
  1. Định nghĩa `MirrorPayloadV2` (`v: 2`, `t`, `answers`, `base`, `sent?`), `ParsedMirror`, hằng `MAX_UNCONFIRMED_SENT_PER_KEY = 3`.
  2. Khai báo `syncedAnswers`, `dirtyBase`, `unconfirmedSent` cùng `recordUnconfirmedSent` và `removeUnconfirmedSent`.
  3. Sửa `clearMirror()` để reset `mirrorRaw = null`; sửa `clearMirrorIfOwned()` từ `mirrorRaw === null || ...` thành `mirrorRaw !== null && storage.getItem(mirrorKey) === mirrorRaw`.
  4. Sửa `writeMirror(opts?: { onlyIfOwned?: boolean })` chỉ ghi các key đang nằm trong `dirtyBase`, hoặc xoá mirror nếu `dirtyBase.size === 0`.
  5. Cập nhật `flushPending()`: ghi `recordUnconfirmedSent(q, value)` trước khi tạo promise (không ghi storage); trong `try` sau `await send(...)` cập nhật `syncedAnswers`, xoá `unconfirmedSent`, cập nhật/xoá `dirtyBase` và gọi `clearMirrorIfOwned()` hoặc `writeMirror({ onlyIfOwned: disposing })`; trong `catch` xử lý `removeUnconfirmedSent` cho mọi lỗi tất định (401/wrong-role/409/`org_mismatch`/non-retryable) và giữ lại cho lỗi transient.
  6. Cập nhật `reconcile(server)`: nạp `syncedAnswers`; đối chiếu v2 qua `base` hoặc `sent`, đối chiếu legacy v1 với guard chặn bản ngắn hơn ghi đè server non-empty; điền `dirtyBase.set(q, serverVal)` khi chấp nhận; chỉ gọi `clearMirrorIfOwned()` khi `requeued === 0` hoặc `writeMirror()` khi `pruned || rebased`.
  7. Cập nhật `setAnswer()`, `halt()`, `finalize()`, `dispose()`, và sửa `useQuizAttemptStore` để gọi qua `optionsRef.current` thay vì `current`.
- **Success criteria:** Toàn bộ test trong `quiz-attempt-store.test.ts`, `quiz-take-view.test.tsx`, `wrong-role-redirect.test.ts`, và `student-org-recovery.test.ts` đều pass.
- **Verify:** `pnpm --filter student exec vitest run test/quiz-attempt-store.test.ts test/quiz-take-view.test.tsx test/wrong-role-redirect.test.ts test/student-org-recovery.test.ts` exits 0.

## Verification

- `pnpm --filter student exec vitest run test/quiz-attempt-store.test.ts test/quiz-take-view.test.tsx test/wrong-role-redirect.test.ts test/student-org-recovery.test.ts` exits 0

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
