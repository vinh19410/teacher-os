# Phase 01 — Contracts & Overview API

Status: Done

## Goal

Thêm contract `vocabProgressOverviewResponseSchema` (`.strict()`) và endpoint `GET /api/kernel/vocab/progress/overview` (`?classId=` | `?scope=unassigned` | `?studentId=`) an toàn cho Cloudflare D1 (`<= 40` học viên/chunk, lọc đúng `accessibleDecks`, giữ nguyên endpoint cũ `GET /api/kernel/vocab/progress`).

## Files to Create or Modify

- `packages/api/src/vocab-contracts.test.ts`
- `packages/api/src/contracts.ts`
- `apps/server/src/routes/vocab-teacher.test.ts`
- `apps/server/src/routes/vocab-teacher.ts`

## Tasks & Steps

### Task 1.1 — TDD Red: Add contract tests for `vocabProgressOverviewResponseSchema`
- **Goal:** Viết test kiểm tra schema strictness và giới hạn `activity30Days` dài đúng 30 phần tử.
- **Target files and symbols:** `packages/api/src/vocab-contracts.test.ts`.
- **Steps:**
  1. Import `vocabProgressOverviewResponseSchema` từ `./contracts`.
  2. Thêm test case kiểm tra payload hợp lệ (30 ngày, `scope: "class" | "unassigned" | "student"`, `streak >= 0`, `lastActivityAt` string hoặc null), từ chối `activity30Days` khác 30 phần tử, từ chối `streak < 0`, và từ chối extra keys (`.strict()`).
- **Success criteria:** Test chạy fail vì `vocabProgressOverviewResponseSchema` chưa tồn tại.
- **Verify:** `pnpm --filter @teacher-os/api exec vitest run src/vocab-contracts.test.ts` exits non-zero (failure expected before implementation).

### Task 1.2 — TDD Green: Define `vocabProgressOverviewResponseSchema` in `packages/api/src/contracts.ts`
- **Goal:** Định nghĩa và export `vocabProgressOverviewStudentSchema`, `vocabProgressOverviewResponseSchema` và types tương ứng, giữ nguyên `vocabStudentProgressResponseSchema`.
- **Target files and symbols:** `packages/api/src/contracts.ts` (ngay sau `vocabStudentProgressResponseSchema`).
- **Steps:**
  1. Thêm `vocabProgressOverviewStudentSchema` và `vocabProgressOverviewResponseSchema` dùng `.strict()`.
  2. Export `VocabProgressOverviewStudent` và `VocabProgressOverviewResponse`.
- **Success criteria:** Contract tests pass 100%, không làm gãy contract cũ.
- **Verify:** `pnpm --filter @teacher-os/api exec vitest run src/vocab-contracts.test.ts` exits 0.

### Task 1.3 — TDD Red: Add server tests for `GET /api/kernel/vocab/progress/overview`
- **Goal:** Viết test bao phủ validation 400/404, multi-class dedup, revoked suggestion isolation, library deck, `demo-student:%` exclusion, boundary `00:30 VN`, `streak > 30`, nghỉ > 30 ngày giữ `lastActivityAt`, `scope=unassigned`, và chunking `> 40` học viên.
- **Target files and symbols:** `apps/server/src/routes/vocab-teacher.test.ts`.
- **Steps:**
  1. Thêm test kiểm tra `400` khi thiếu hoặc xung đột query params (`classId` + `scope`), và `404` khi `classId` hoặc `studentId` thuộc org khác.
  2. Thêm test kiểm tra `classId`: trả 30 ngày gần nhất (`todayISO` VN), gom đúng log `00:30 VN`, `streak > 30` (33 ngày liên tiếp kết thúc hôm qua -> `streak === 33`), học viên nghỉ 40 ngày vẫn có `lastActivityAt` và `activity30Days` toàn 0, dedup deck `'class' > 'suggested'`, library deck có `source: 'library'` & `className: courseName`, suggestion bị `dismissed` không rò `vocab_card`, và loại bỏ `demo-student:%`.
  3. Thêm test `scope=unassigned`: gồm học viên không có enrollment active (kể cả có enrollment `invited` hoặc `removed`) và loại trừ học viên đang học lớp active + `demo-student:%`.
  4. Thêm test chunking với `45` học viên trong 1 lớp (> `40` chunk size) trả đủ 45 học viên.
- **Success criteria:** Test chạy fail vì route `/progress/overview` chưa tồn tại.
- **Verify:** `pnpm --filter server exec vitest run src/routes/vocab-teacher.test.ts` exits non-zero (failure expected before implementation).

### Task 1.4 — TDD Green: Implement `GET /api/kernel/vocab/progress/overview` in `apps/server/src/routes/vocab-teacher.ts`
- **Goal:** Cài đặt endpoint `/progress/overview` theo 4 bước A–D an toàn D1 (`MAX_PROGRESS_STUDENT_CHUNK = 40`).
- **Target files and symbols:** `apps/server/src/routes/vocab-teacher.ts` (`vocabTeacherRoutes`).
- **Steps:**
  1. Validate đúng 1 chế độ query (`classId` | `scope=unassigned` | `studentId`); kiểm tra tồn tại trong `ctx.orgId` và loại `notLike(student.id, "demo-student:%")`.
  2. Nếu không có học viên nào -> trả `{ todayISO, scope, classId: scope === "class" ? classId : null, students: [] }`.
  3. Theo từng chunk `<= 40` học viên:
     - Bước A: load accessible decks per `studentId` (enrolled active + accepted suggestion + provisioned library cards), dedup theo `'class' > 'suggested' > 'library'` và sort như `loadStudentAccessibleDecks`.
     - Bước B: đếm tổng từ per `deckId` (org decks 1 query theo `orgId`, library decks chunk `<= 50`).
     - Bước C: aggregate `vocab_card` (`state = 'review'`) trong SQL bằng `sql.raw` cho hằng số (level 1..5, `endOfTodayVN`), chỉ map vào `(studentId, deckId)` có trong Bước A; `stateNew = Math.max(0, total - stateReview)`.
     - Bước D: aggregate `vocab_review_log` cho 30 ngày (`strftime('%Y-%m-%d', (reviewed_at + 25200000) / 1000.0, 'unixepoch')`), all-time active days cho `streak` (kết thúc ở hôm nay hoặc hôm qua), và all-time `max(reviewed_at)` theo `(studentId, deckId)` cho `deck.lastActivityAt` + `student.lastActivityAt`.
  4. Giữ nguyên route `GET /progress` cũ.
- **Success criteria:** Toàn bộ `vocab-teacher.test.ts` pass 100%.
- **Verify:** `pnpm --filter server exec vitest run src/routes/vocab-teacher.test.ts` exits 0.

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
