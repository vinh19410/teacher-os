---
phase: 3
title: "Phase 3: Server-D1-Batch-And-SQL"
status: pending
priority: P1
effort: "3h"
dependencies: [2]
---

# Phase 3: Server-D1-Batch-And-SQL

## Goal
Giảm số lượt D1 RPC tuần tự/fan-out trên `GET /api/kernel`, `GET /api/dashboard/reminders`, `GET /api/grading`, `GET /api/leads`, `GET /api/notification-logs`, và `GET /api/attendance/overdue` xuống 1 `db.batch([...])` mỗi luồng độc lập, đồng thời tối ưu đếm từ vựng và tránh đọc overflow JSON ở `grading.ts`.

## Files to Create / Modify
- Modify: `apps/server/src/routes/reporting/loaders.ts`
- Modify: `apps/server/src/routes/snapshot.ts`
- Modify: `apps/server/src/routes/dashboard-reminders.ts`
- Modify: `apps/server/src/routes/grading.ts`
- Modify: `apps/server/src/routes/leads.ts`
- Modify: `apps/server/src/routes/notification-logs.ts`
- Modify: `apps/server/src/routes/daily-attendance.ts`
- Modify / Create unit tests in `apps/server/src/routes/` (`dashboard-reminders.test.ts`, `grading.test.ts`, `snapshot-batch.test.ts`)

## Tasks & Steps

### Task 3.1 — Batch `loadSnapshot` trong `snapshot.ts` xuống 1 `db.batch([...])` + SQL `GROUP BY` cho `vocabWord`
- **Goal**: `loadSnapshot` thực thi toàn bộ 31 query đọc trong 1 `db.batch([...])` duy nhất (giữ nguyên thứ tự `classAssignment` trước `classAssignmentTarget` & `quizAttempt` trong cùng transaction nguyên tử để bảo toàn `#208`), và đếm `vocabWord` bằng SQL `GROUP BY deck_id`.
- **Target files and symbols**:
  - `apps/server/src/routes/reporting/loaders.ts`: `reportsQuery`, `notifsQuery`, `commentBankQuery`, giữ `loadReports`, `loadNotifs`, `loadCommentBank`
  - `apps/server/src/routes/snapshot.ts`: `invoicesQuery`, `mapInvoiceRows`, `eventsQuery`, `mapEventRows`, `loadSnapshot`
- **Steps**:
  1. Trong `reporting/loaders.ts`, tách raw query builder `reportsQuery(db, orgId)`, `notifsQuery(db, orgId)`, `commentBankQuery(db, orgId)`; giữ `loadReports`, `loadNotifs`, `loadCommentBank` gọi các query đó để `reporting/index.ts` không đổi.
  2. Trong `snapshot.ts`, tách `invoicesQuery(db, orgId)` + `mapInvoiceRows` và `eventsQuery(db, orgId)` + `mapEventRows` (giữ `loadInvoices`, `loadEvents`).
  3. Đổi `vocabWordDeckIds` sang:
     ```ts
     db.select({
       deckId: vocabWord.deckId,
       wordCount: sql<number>`count(*)`.mapWith(Number),
     })
       .from(vocabWord)
       .innerJoin(vocabDeck, eq(vocabWord.deckId, vocabDeck.id))
       .where(eq(vocabDeck.orgId, orgId))
       .groupBy(vocabWord.deckId)
     ```
     và dùng `wordCountByDeck = new Map(...)` để điền `wordCount: wordCountByDeck.get(row.id) ?? 0`.
  4. Gom toàn bộ query đọc của `loadSnapshot` (đặt `classAssignmentQuery` trước `classAssignmentTargetQuery` và `submittedAttemptQuery`) vào **1 `db.batch([...])`** với 2 nhánh rõ ràng cho `financeAllowed` (`true`: kèm `invoicesQuery` ở cuối; `false`: không kèm `invoicesQuery`, gán `invoiceRows = []`). Nếu TypeScript 6.0.3 gặp lỗi instantiation depth với tuple ~31 phần tử, tách thành helper typed gọn nhưng vẫn chỉ gọi **1 `db.batch()`** runtime.
  5. Chạy test `#208` trong `apps/server/src/kernel.test.ts`; nếu có test phụ thuộc 2 lượt `await`, báo lại theo Failure Protocol.
- **Success criteria**:
  - `loadSnapshot` gọi `db.batch` đúng 1 lần, không còn 31 RPC rời.
  - `vocabDecks[*].wordCount` khớp tuyệt đối cho cả deck 0 từ lẫn nhiều từ.
- **Verify**: `pnpm --filter server test` exits 0; `pnpm --filter server check-types` exits 0.

### Task 3.2 — Batch `dashboard-reminders.ts`, `grading.ts`, `leads.ts`, `notification-logs.ts`, `daily-attendance.ts`
- **Goal**: Toàn bộ các endpoint/service có nhiều query độc lập chạy trong 1 `db.batch([...])` (dùng non-empty tuple `[first, ...rest]` và guard mảng rỗng, giữ nguyên ranh giới phân quyền `scope.finance` & `scope.kind`), và `grading.ts` giữ nguyên nhánh `!includeAuto` + `AS je` khi đếm JSON.
- **Target files and symbols**:
  - `apps/server/src/routes/dashboard-reminders.ts`: `computeReminders`
  - `apps/server/src/routes/grading.ts`: `buildQuestionCountExpr`, `loadGradingQueue`
  - `apps/server/src/routes/leads.ts`: `GET /` handler
  - `apps/server/src/routes/notification-logs.ts`: `GET /` handler
  - `apps/server/src/routes/daily-attendance.ts`: `queryRowsForBuckets`
- **Steps**:
  <!-- Updated: Red-Team Session 1 - non-empty tuple [first, ...rest], explicit offset tracking + strict role/scope query exclusion in computeReminders, keep includeAuto guard & AS je in grading.ts -->
  1. Trong `dashboard-reminders.ts`, tách builder cho `attendanceRows`, `assignmentOverdue` (hỗ trợ cả `scope.kind === "org"` và `scope.kind === "assigned"` theo chunk `D1_IN_ARRAY_CHUNK = 50`), `practiceOverdue`, và `tuitionDue`:
     - Giữ nguyên early return khi `scope.kind === "assigned" && scope.classIds.length === 0`.
     - Chỉ push `practiceOverdue` khi `scope.kind !== "assigned"`.
     - Chỉ push `tuitionDue` khi `scope.kind === "org" && scope.finance !== false` (tuyệt đối không query `invoice` cho `ta`/`class_teacher` hoặc `assigned` scope).
     - Ghi nhận offset `[start, end)` cho từng nhóm (attendance chunks, assignment chunks, practice index, tuition index), destructure `const [firstQuery, ...restQueries] = queries;`, gọi `await db.batch([firstQuery, ...restQueries])` 1 lần duy nhất, rồi unpack đúng theo slice offset đã ghi nhận.
  2. Trong `grading.ts`:
     - Viết `buildQuestionCountExpr(includeAuto: boolean, skillCol: ..., extraZeroCondition?: SQL)`: nếu `!includeAuto` trả `sql<number>\`0\`` (giữ nguyên cho `/api/grading` mặc định); khi `includeAuto === true`, chỉ đếm `(SELECT COUNT(*) FROM json_each(${quizAttempt.questionsSnapshot}) AS je WHERE je.type = 'object')` khi `inArray(skillCol, [...AUTO_GRADABLE_SKILLS])` (và nhánh assignment bỏ qua thêm khi `extraZeroCondition`, tức `isNotNull(assignmentPrompt.writingPart)`), kèm fast-path `IN ('', '[]') THEN 0`.
     - Đổi `Promise.all([assignmentRows, practiceRows])` sang `const [assignmentRows, practiceRows] = await db.batch([assignmentQuery, practiceQuery]);`.
     - Gom các chunk `assignmentTestPart` (`distinctTestIds`) thành mảng `partQueries`; destructure `const [firstPartQuery, ...restPartQueries] = partQueries; if (firstPartQuery) { const partBatches = await db.batch([firstPartQuery, ...restPartQueries]); ... }`.
  3. Trong `leads.ts` (`lines 141-155`) và `notification-logs.ts` (`lines 97-140`), đổi `Promise.all([rows, totalRows, statusGroups])` sang `const [rows, totalRows, statusGroups] = await db.batch([...]);`.
  4. Trong `daily-attendance.ts` (`queryRowsForBuckets`), gom `pairQueries` theo `OVERDUE_BUCKET_BATCH = 25`; destructure `const [firstQuery, ...restQueries] = pairQueries; if (!firstQuery) return []; const batches = await db.batch([firstQuery, ...restQueries]); return batches.flat();`.
  5. Thêm unit test kiểm tra `computeReminders` gọi `db.batch` 1 lần (cả `org` có/không `finance` và `assigned` > 50 lớp) và `loadGradingQueue` + `snapshot` batch cho đúng kết quả.
- **Success criteria**:
  - Không còn vòng `await` tuần tự cho bucket/chunk đọc trong các route trên.
  - Toàn bộ server unit tests và `check-types` pass.
- **Verify**: `pnpm --filter server test` exits 0; `pnpm --filter server check-types` exits 0.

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
