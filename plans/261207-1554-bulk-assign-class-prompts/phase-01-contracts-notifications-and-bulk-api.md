---
phase: 1
title: "Contracts, Grouped Notifications & Bulk API"
status: completed
---

# Phase 1: Contracts, Grouped Notifications & Bulk API

## Goal

Cung cấp shared contracts (`classAssignmentBulkCreateSchema`, `CLASS_ASSIGNMENT_BULK_MAX_PROMPTS = 20`, `CLASS_ASSIGNMENT_ERROR_CODES`), template thông báo gộp (`assignmentsBulkPublishedEvents`) và endpoint nguyên tử/an toàn D1 `POST /api/classes/:id/assignments/bulk` qua `createClassAssignmentsBulk`.

## Target Files and Symbols

- `packages/api/src/contracts.ts` (`CLASS_ASSIGNMENT_BULK_MAX_PROMPTS`, `CLASS_ASSIGNMENT_ERROR_CODES`, `classAssignmentBulkCreateSchema`, `classAssignmentBulkCreatedResponseSchema`)
- `packages/api/src/class-assignment-bulk.contracts.test.ts` (new TDD test file)
- `apps/server/src/lib/notifications/templates.ts` (`BulkAssignedPromptItem`, `renderBulkAssignmentsPublishedHtml`, `renderBulkAssignmentsPublishedText`, `assignmentsBulkPublishedEvents`)
- `apps/server/src/lib/notifications/templates.test.ts` (extend tests)
- `apps/server/src/lib/assignments/class-assignment-service.ts` (`D1_BATCH_STATEMENT_LIMIT`, `CLASS_ASSIGNMENT_SERVICE_CODES.DUPLICATE_PROMPTS`, `createClassAssignmentsBulk`)
- `apps/server/src/routes/kernel.ts` (`POST /classes/:id/assignments/bulk`)
- `apps/server/src/routes/class-assignment-bulk.test.ts` (new TDD integration test file)

## Tasks & Steps (TDD Handover)

### Task 1.1 — Contracts & Schema Tests
- **Goal:** Định nghĩa và kiểm thử contract cho bulk assign (`1..20` đề, `.strict()`).
- **Target files and symbols:** `packages/api/src/class-assignment-bulk.contracts.test.ts`, `packages/api/src/contracts.ts`.
- **Steps:**
  1. Write failing TDD tests in `packages/api/src/class-assignment-bulk.contracts.test.ts` covering `CLASS_ASSIGNMENT_BULK_MAX_PROMPTS === 20`, valid `1..20` `promptIds`, rejection of `0`/`21`/blank `promptIds`, `>100` `studentIds`, extra unknown keys (`.strict()`), and `classAssignmentBulkCreatedResponseSchema`.
  2. Run `pnpm --filter @teacher-os/api test` and observe red failure before editing `contracts.ts`.
  3. Add `CLASS_ASSIGNMENT_BULK_MAX_PROMPTS`, `CLASS_ASSIGNMENT_ERROR_CODES`, `classAssignmentBulkCreateSchema`, `ClassAssignmentBulkCreate`, `classAssignmentBulkCreatedResponseSchema`, `ClassAssignmentBulkCreatedResponse` to `packages/api/src/contracts.ts`.
  4. Re-run tests to confirm green.
- **Success criteria:** Contract schemas enforce bounds (`1..20` prompts, `1..100` students, `.strict()`), error codes exported.
- **Verify:**
  - Red: `pnpm --filter @teacher-os/api exec vitest run src/class-assignment-bulk.contracts.test.ts` exits non-zero before implementation.
  - Green: `pnpm --filter @teacher-os/api test` exits 0 with all tests passing.

### Task 1.2 — Grouped Notification Template (`assignmentsBulkPublishedEvents`)
- **Goal:** Tạo 1 thông báo gộp mỗi học viên kèm email digest chứa đủ link làm từng bài tập.
- **Target files and symbols:** `apps/server/src/lib/notifications/templates.test.ts`, `apps/server/src/lib/notifications/templates.ts`.
- **Steps:**
  1. Write failing TDD tests in `apps/server/src/lib/notifications/templates.test.ts` for `assignmentsBulkPublishedEvents` (`K = 1` delegates cleanly; `K = 2, 3, 5` emit 1 event/student with `eventType: "assignment_published"`, `refType: "class_assignment_batch"`, `linkPath` without query string, escaped HTML + plain-text containing all `K` `/learn/quizzes/:id` links with `studentOrigin`).
  2. Confirm red failure via vitest.
  3. Implement `BulkAssignedPromptItem`, `renderBulkAssignmentsPublishedHtml`, `renderBulkAssignmentsPublishedText`, and `assignmentsBulkPublishedEvents` in `apps/server/src/lib/notifications/templates.ts`.
  4. Re-run tests to confirm green.
- **Success criteria:** Every student gets 1 `assignment_published` row with safe `linkPath` and full HTML/text email digest.
- **Verify:**
  - Red: `pnpm --filter server exec vitest run src/lib/notifications/templates.test.ts` exits non-zero.
  - Green: `pnpm --filter server exec vitest run src/lib/notifications/templates.test.ts` exits 0.

### Task 1.3 — `createClassAssignmentsBulk` Service & `POST /classes/:id/assignments/bulk` Route
- **Goal:** Thực thi bulk assign an toàn D1 (`<= 100` binds/stmt, `<= 50` stmts/batch, atomic Batch #1, compensating cleanup nếu Batch #2+ lỗi, 1-query TOCTOU catch-up, 1 notification/student).
- **Target files and symbols:** `apps/server/src/routes/class-assignment-bulk.test.ts`, `apps/server/src/lib/assignments/class-assignment-service.ts`, `apps/server/src/routes/kernel.ts`.
- **Steps:**
  1. Write failing integration tests in `apps/server/src/routes/class-assignment-bulk.test.ts` covering: auth/role (`401`, `403` TA, `403` Origin), schema (`400`), happy path (`3` prompts → `201 { ids, count: 3 }`, exact selection order in `/api/kernel` snapshot with `createdAt <= now`, 1 notification/student, `sessionDate` vs `null` `linkPath`), all-or-nothing rollback (`DUPLICATE_PROMPTS`, missing prompt `404`, draft prompt `400`, cross-org IDOR `404`, cap `200` exceeded upfront and concurrent `199 + 2` → `400 ASSIGNMENT_LIMIT_REACHED` with 0 rows inserted), `targetScope` (`class` vs `selected` + TOCTOU catch-up), and multi-batch (`20` prompts × `40` students → `20 + ceil(800/15) = 74` statements > `50`, plus compensating cleanup on Batch #2 error).
  2. Confirm red failure via vitest.
  3. Implement `createClassAssignmentsBulk` in `apps/server/src/lib/assignments/class-assignment-service.ts` (keeping `requireActiveClass: false` parity with `POST /classes/:id/assignments`, extracting shared validation helpers without altering `createClassAssignment` semantics):
     - Assign `createdAt = new Date(baseMs - index)` (`createdAt <= now`, descending order).
     - In Batch #1, guard every insert `index` (`0..K-1`) with `(SELECT count(*) ... AND class_study_pack_id IS NULL) <= ${CLASS_ASSIGNMENT_LIMIT_PER_CLASS - (K - index)}` (and `< ${CLASS_ASSIGNMENT_LIMIT_PER_CLASS}`), `EXISTS (... ap_ready.id = promptI.id AND status = 'ready')`, and `sessionGuard` on Statement 0.
     - In Batch #1 `catch (err)` (do NOT copy `createClassAssignment`'s `explicit_students` bug): check (1) `capRowAfter + K > 200` → `400 ASSIGNMENT_LIMIT_REACHED`, (2) re-query `promptIds` → `404 PROMPT_NOT_FOUND` / `400 PROMPT_NOT_READY`, (3) only when `validSessionDate !== null` → `409 INVALID_SESSION`, (4) rethrow `err`.
     - If Batch #2+ throws after Batch #1 committed, run compensating cleanup (`DELETE class_assignment_target` then `DELETE class_assignment` in 1 `db.batch` scoped by `orgId` and `inArray(..., assignmentIds)`, wrapped in `try/catch` so original error propagates).
     - Align `CLASS_ASSIGNMENT_SERVICE_CODES` with `CLASS_ASSIGNMENT_ERROR_CODES` from `@teacher-os/api/contracts`, and mount `kernel.post("/classes/:id/assignments/bulk", ...)` in `apps/server/src/routes/kernel.ts` returning `{ error: result.error, code: result.code, ...(result.reason ? { reason: result.reason } : {}) }` on error.
  4. Run server tests to confirm green.
- **Success criteria:** All bulk assignment scenarios and D1 constraints pass deterministically; single-assign tests remain 100% green.
- **Verify:**
  - Red: `pnpm --filter server exec vitest run src/routes/class-assignment-bulk.test.ts` exits non-zero.
  - Green: `pnpm --filter server exec vitest run src/routes/class-assignment-bulk.test.ts src/lib/notifications/templates.test.ts src/routes/class-assignment-targets.test.ts` exits 0.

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
