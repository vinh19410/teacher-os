# Báo cáo Kiểm định QA Gate — PR 2 (Giai đoạn 2 Tối ưu Hiệu năng API)

- **Ngày kiểm định:** 2026-12-17
- **Người kiểm định:** Trang (Test Architect / BMAD QA)
- **Worktree:** `/data/projects/teacher-os-perf-api-phase2`
- **Nhánh:** `perf/api-phase-2-sql-indexes-cache-patch`
- **Commit đối tượng:** `a2862459e594feca7cad59b402f98e29602efa4a` (32 files changed, +14,103 / -54)
- **Đặc tả đối chiếu:** `plans/261217-api-perf-phase1-2/phase2-tech-spec.md` (commit `55ef8108`)

---

## Phán quyết Chính thức (Quality Gate Verdict): **`PASS`**

- **Tóm tắt phát hiện:** **0 P0 (Blocker)** · **0 P1 (Major)** · **4 P2 (Minor / Non-blocking Follow-ups)**.
- **Khuyến nghị:** Đủ điều kiện mở/merge PR 2 và deploy staging. Không có lỗi chặn merge, không có rủi ro hỏng migration, sai điểm số, rò rỉ cross-org hay stale cache trên luồng chính.

---

## 1. Kết quả Kiểm định Độc lập theo 4 Phạm vi Bắt buộc

### 1.1. Migration `0137` & Drizzle Schema — **PASS**

| Hạng mục kiểm chứng | Kết quả | Bằng chứng đối chiếu |
| --- | --- | --- |
| `_journal.json` monotonicity & tag | **PASS** | `packages/db/src/migrations/meta/_journal.json:964-970`: `idx: 137`, `version: "6"`, `when: 1797676800000`, `tag: "0137_api_perf_total_questions_and_indexes"`, `breakpoints: true`. Kiểm chứng toàn bộ 138 entries strictly monotonic (`1797676800000 > 1797590400000`, +86,400,000 ms). |
| `0137_snapshot.json` chain & diff | **PASS** | `prevId === "4ab947c3-5260-4535-8076-67c332097e0e"` (khớp chính xác `0136_snapshot.json.id`), `id === "e70d3321-1992-4d59-8b78-f90b80cd5b9e"`. Diff tự động `0136 -> 0137` chỉ thay đổi đúng 1 cột (`quiz_attempt.total_questions`, `notNull: false`) và 5 index mới trên 5 bảng (`assignment_prompt`, `assignment_test_part`, `class_assignment`, `student`, `study_pack_item`). |
| `0137` Backfill `total_questions` (14 edge cases, idempotent, null-safe) | **PASS** | `packages/db/src/migrations/0137_api_perf_total_questions_and_indexes.sql:1-40`: dùng `ALTER TABLE ... ADD total_questions integer` (nullable), nested `CASE WHEN json_valid(...) = 1 THEN CASE WHEN json_type(...) = 'array'` chống lỗi malformed JSON, đếm `je.type = 'object'`, lọc `AUTO_GRADABLE_SKILLS` (`reading`, `listening`, `grammar`, `vocabulary`) khớp `packages/api/src/lib/ielts-band.ts:27-32`, bảo toàn orphaned practice (`mode = 'practice' AND test_id IS NULL`), và `WHERE total_questions IS NULL` đảm bảo idempotent. Đã kiểm chứng qua 19 row / 14 nhóm case trong `api-perf-phase2-migration.test.ts`. |
| 5 Index mới & `EXPLAIN QUERY PLAN` (trước và sau `ANALYZE`) | **PASS** | - `assignment_test_part_prompt_idx(prompt_id)` (`packages/db/src/schema/assignment-test.ts:88`)<br>- `class_assignment_org_prompt_idx(prompt_id, org_id)` (`packages/db/src/schema/class-assignment.ts:63`) — điều chỉnh thứ tự cột của Hải **vừa giữ nguyên `MULTI-INDEX OR`** (`class_assignment_due_at_idx` + `class_assignment_due_idx`) trong `daily-deadline-reminder.ts` (verified bởi `daily-deadline-reminder.test.ts:1183-1330`), **vừa nâng cấp `deleteAssignmentPrompt`** từ `SCAN` sang `SEARCH class_assignment USING COVERING INDEX class_assignment_org_prompt_idx (prompt_id=?)`, vừa phục vụ seek `(prompt_id=? AND org_id=?)` cho `isPromptWritingSectionLocked` (xem ghi chú tên tại `P2-03`).<br>- `study_pack_item_source_idx(source_kind, source_id)` (`packages/db/src/schema/study-pack.ts:116`)<br>- `assignment_prompt_org_manual_created_idx(org_id, created_at, id) WHERE library_ref IS NULL` (`packages/db/src/schema/assignment-prompt.ts:74-76`) kết hợp `sql\`likely(${assignmentPrompt.libraryRef} IS NULL)\`` tại `apps/server/src/routes/snapshot.ts:409` và `apps/server/src/lib/assignments/assignment-service.ts:1540` loại bỏ hoàn toàn `USE TEMP B-TREE FOR ORDER BY` cả trước & sau `ANALYZE`.<br>- `student_email_normalized_idx(lower(trim("email")))` (`packages/db/src/schema/student.ts:75`, không gắn partial `WHERE` nên khớp 100% `createStudentGuard` tại `student.ts:291,312` và `/orgs` tại `student.ts:879`). |
| Tương thích `readiness.ts` (`REQUIRED_OBJECTS`, `REQUIRED_COLUMN_TOTAL`) | **PASS** | `apps/server/src/routes/readiness.ts:23-84` tự động derive cả 5 index mới (gồm partial & expression index trên `drizzle-orm@0.45.2`) và +1 cột `total_questions` qua 1 bound param `json_each(...)`. `apps/server/src/readiness.test.ts:102-106,206-228` xác nhận drop bất kỳ index nào trong 5 index hoặc drop `total_questions` đều trả `503 {"ok":false}`. |

---

### 1.2. `totalQuestions` Reads & Writes — **PASS**

| Hạng mục kiểm chứng | Kết quả | Bằng chứng đối chiếu |
| --- | --- | --- |
| Kiểm kê toàn bộ điểm ghi `quiz_attempt` (production) | **PASS** | Grep toàn bộ `apps/server/src` và `packages/` (ngoài test/migrations) xác nhận có đúng **3 điểm insert** `quizAttempt` và **0 điểm `.set({ questionsSnapshot })`**:<br>1. `apps/server/src/routes/student.ts:2869-2911` (`POST .../quiz/start`): select thêm `skill`, parse `parsedQuestions` 1 lần, ghi `totalQuestions: isAutoGradableSkill(prompt.skill) ? parsedQuestions.length : 0`.<br>2. `apps/server/src/routes/student-practice.ts:898-914` (`POST .../practice/:testId/attempts`): tính `mergedQuestions` 1 lần, ghi `totalQuestions: isAutoGradableSkill(loaded.test.skill) ? mergedQuestions.length : 0`.<br>3. `apps/server/src/routes/grading.ts:1322-1357` (`POST /api/grading/demo-sample`): ghi `totalQuestions: 0` ở cả `.values(...)` và `.onConflictDoUpdate(...)`. |
| Kiểm kê 3 điểm đọc short-circuit SQL | **PASS** | 1. `apps/server/src/routes/snapshot.ts:638-654`: giữ guard ngoài `inArray(assignmentPrompt.skill, [...AUTO_GRADABLE_SKILLS])`, short-circuit `WHEN totalQuestions IS NOT NULL THEN totalQuestions`, fallback nested `json_valid`/`json_type`/`json_each` khi `NULL` (deploy skew).<br>2. `apps/server/src/routes/grading.ts:237-263`: giữ `extraZeroCondition` (`isNotNull(assignmentPrompt.writingPart)`) đứng trước nên đề hybrid vẫn trả `totalCount: 0` trên hàng chờ chấm tay; auto-gradable & practice short-circuit `totalQuestions IS NOT NULL` và fallback `json_each` khi `NULL`.<br>3. `apps/server/src/lib/study-pack-assign.ts:1001-1012`: giữ `WHEN quizAttempt.id IS NULL THEN NULL` đầu tiên cho `LEFT JOIN`, short-circuit `totalQuestions IS NOT NULL`, đồng thời nâng cấp fallback thành nested `CASE` chống lỗi `json_type` trên JSON hỏng. |

---

### 1.3. Contracts, Fast-Path & Patch Envelopes — **PASS**

| Hạng mục kiểm chứng | Kết quả | Bằng chứng đối chiếu |
| --- | --- | --- |
| Sửa `assignmentPromptUpdateSchema` bỏ `.default` | **PASS** | `packages/api/src/contracts.ts:1842-1848` override `imageUrl` và `optionBank` không `.default(...)` trước `.partial().strict()`. Kiểm tra toàn bộ `assignmentPromptBaseSchema` (`contracts.ts:1328-1379`) xác nhận chỉ 2 trường này từng mang `.default`. `assignmentPromptCreateSchema` giữ nguyên kế thừa `assignmentPromptBaseSchema` nên không hồi quy create; các caller update (`apps/web/src/routes/_auth/assignments/new.tsx:691`, `apps/server/src/lib/mcp/server.ts:748,793`, `apps/server/src/routes/assignments/index.ts:215`) đều xử lý `undefined` chuẩn xác (thực tế sửa luôn lỗi ẩn trước đây tự chèn `imageUrl: ""` / `optionBank: []` khi partial PATCH). |
| Fast-path `updateAssignmentPrompt` (`{ status: "draft" }`) vs Ready vs Full Update | **PASS** | `apps/server/src/lib/assignments/assignment-service.ts:473-540,1311-1396`:<br>- `isStatusOnly && data.status === "draft"`: chỉ `SELECT` 5 cột (`skill`, `part`, `type`, `status`, `libraryRef`), không đọc blob (`passage`, `transcript`, `questions`, `optionBank`, `wordBank`), không chạy lock query; giữ nguyên 100% validation `type` (cho phép writing `type === ""` khi draft, reject `400 "invalid type"` cho skill khác/type lạ); bỏ qua `UPDATE` khi đã là `"draft"`; chỉ trả `patch: { kind: "prompt-status", id, status: "draft" }` khi `!isLibraryClone && !isDemoPrompt`.<br>- `isStatusOnly && data.status === "ready"`: KHÔNG đi vào fast-path 5 cột; đọc đủ cột nội dung và chạy trọn bộ readiness validation (audio, classify, passage/prompt/cueTopic, questions, pins, optionBank, writingPrompt), trả patch gọn `prompt-status` khi non-library/non-demo.<br>- Full update: `.returning(...)` đủ 29 cột cần cho `mapPromptRow(updated[0])`, khớp từng field với `snapshot.ts:1047-1120`; `writing` vẫn bị khóa bởi `isPromptWritingSectionLocked` (`assignment-service.ts:773`) nên không làm lệch `classAssignments[*].hasGradableTask`.<br>- MCP callers (`apps/server/src/lib/mcp/server.ts:812,1050`) chỉ đọc `updated.data.id`, tương thích 100%. |
| 4 endpoint assignments/tests + 7 action vocab cục bộ & cross-org isolation | **PASS** | - `PATCH/DELETE /api/assignments/prompts/:id`, `PATCH/DELETE /api/assignments/tests/:id`: trả đủ 5 patch kind (`prompt-status`, `prompt`, `prompt-deleted`, `test-meta`, `test-deleted`), ẩn patch cho `libraryRef` / `demo-prompt:` / `demo-test:`, mọi query đều kẹp `orgId`.<br>- 7 action vocab cục bộ (`apps/server/src/routes/vocab-teacher.ts:278-360,424-466,995-999,1239-1242` + `apps/server/src/lib/vocab/vocab-service.ts:1312-1317,1441-1445`): trả đủ 6 patch kind (`vocab-group-renamed`, `vocab-group-deleted`, `vocab-deck-meta`, `vocab-decks-group-moved`, `vocab-decks-deleted`, `vocab-suggestion-revoked`); `vocab-group-deleted` khớp `db.batch` gỡ `groupId: null` trên decks; `vocab-decks-deleted` (single & bulk) khớp `db.batch` xóa `vocabSuggestion`; giữ `updateVocabDeck` không gắn patch trực tiếp để bảo toàn caller MCP (`apps/server/src/lib/mcp/vocab-tools.ts:868`); schema `.strict()` (`vocabDeckBulkGroupResponseSchema`, `vocabDeckBulkDeleteResponseSchema`) được mở rộng an toàn với `patch?.optional()`. Mọi query lọc theo `ctx.orgId`, không rò dữ liệu cross-org. |

---

### 1.4. Web In-Place Cache Patching & Selective Invalidation — **PASS**

| Hạng mục kiểm chứng | Kết quả | Bằng chứng đối chiếu |
| --- | --- | --- |
| `parseKernelWritePatch` chịu lỗi dị dạng không throw | **PASS** | `apps/web/src/lib/repos/kernel.ts:624-815,856-859`: kiểm tra plain object + type guard cho từng biến thể (`isNonEmptyString`, `isStringOrNull`, `isNullableFiniteNumber`, `isPromptRow`); patch lạ/thiếu field/NaN/rỗng trả `undefined` thay vì throw, để command bus fallback về `refetch`. |
| `applyKernelWritePatch` immutability & fail-closed deploy-skew fallback | **PASS** | `apps/web/src/lib/repos/kernel.ts:1165-1288`: mọi nhánh trả object snapshot top-level mới + array mới + row mới (không mutate cache cũ), giữ `isSnapshotShape(next) === true` và kích hoạt `useMemo(mapKernelSnapshot)` trong `DataProvider` (`data-provider.tsx:115-118`). Trả `null` (fallback `refetchQueries`) khi thiếu row mục tiêu cho `prompt-status`, `prompt`, `test-meta`, `vocab-group-renamed`, `vocab-deck-meta`, `vocab-decks-group-moved`, hoặc thiếu `vocabGroups`. `vocab-group-deleted` cập nhật `groupId: null` trên `vocabDecks`; `vocab-decks-deleted` lọc đồng thời `vocabDecks` và `vocabSuggestions` theo `deckId`. `createKernelCommandBus` (`kernel.ts:1485-1494`) bọc `try/catch` quanh `deps.applyPatch` và fallback về `refetch(action)` khi `patch === undefined`, `applyPatch` trả `false` hoặc throw. |
| Audit 24 `SIDE_QUERY_EXEMPT_ACTION_TYPES` | **PASS (với 1 ghi nhận P2)** | `apps/web/src/lib/repos/kernel.ts:1290-1325` khớp 24/24 action theo `ADR-05` (`phase2-tech-spec.md:629-658`). Đối chiếu trực tiếp SQL của 4 side-query:<br>- `attendance` (`lesson`, `class`, `enrollment`, `student`): 24/24 an toàn.<br>- `sessionMaterials` (`lesson_material`, `material`, `syllabus_lesson_material`, `class_session`, `lesson`): 24/24 an toàn.<br>- `classStudyPacks` (`class_study_pack`, `class_assignment`, `assignment_prompt.skill` [immutable], `study_pack_item`, `quiz_attempt`): 24/24 an toàn (`deleteAssignmentPrompt` chặn xóa nếu đang được tham chiếu).<br>- `reminders` (`dashboard-reminders.ts`): 23/24 an toàn tuyệt đối; riêng `"delete-assignment-test"` có edge case rất hẹp với `overdueGrading` nhánh `practice` Writing/Speaking (xem `P2-01`).<br>- Mọi action ngoài allowlist (`update-class-notes`, `update-class-status`, `assign-class-prompt`, ...) và `refresh()` thủ công vẫn invalidate đủ 4 side-query. |

---

## 2. Danh sách Phát hiện (Findings)

### P0 — Blocker
*(Không có)*

### P1 — Major
*(Không có)*

### P2 — Minor / Non-blocking Follow-ups

| ID | Mức độ | Vị trí (`file:line`) | Mô tả & Tác động | Đề xuất xử lý (Follow-up) |
| --- | --- | --- | --- | --- |
| **P2-01** | `P2` | `apps/web/src/lib/repos/kernel.ts:1298`<br>`apps/server/src/routes/assignments/tests.ts:100-133`<br>`apps/server/src/routes/dashboard-reminders.ts:328-347`<br>`apps/web/src/lib/query-client.ts:53`<br>`apps/web/src/routes/_auth/dashboard.tsx:85,101-108` | `"delete-assignment-test"` nằm trong `SIDE_QUERY_EXEMPT_ACTION_TYPES` (bám sát `phase2-tech-spec.md:637`). Tuy nhiên `DELETE /api/assignments/tests/:id` không chặn xóa khi đề đã có `quiz_attempt`, còn `computeReminders()` dùng `INNER JOIN assignment_test` cho `overdueGrading` nhánh `practice` Writing/Speaking. Do `QueryClient` đặt `staleTime: Infinity` và `DashboardRoute` chỉ refetch `reminders` khi đang mount, nếu giáo viên vào `/dashboard` → sang `/assignments` xóa một đề practice Writing/Speaking đang có bài nộp quá hạn >24h chưa chấm → quay lại `/dashboard` không reload, số đếm thẻ "Quá hạn chấm" sẽ stale đến khi có write non-exempt hoặc reload trang. | Cân nhắc gỡ `"delete-assignment-test"` khỏi `SIDE_QUERY_EXEMPT_ACTION_TYPES` (hoặc chỉ invalidate `remindersBaseQueryKey` cho action này) ở PR bảo trì sau. |
| **P2-02** | `P2` | `apps/server/src/routes/student.ts:2905-2907`<br>`apps/server/src/routes/student-practice.ts:908-910`<br>`apps/server/src/routes/grading.ts:245,1332,1345`<br>`apps/server/src/lib/study-pack-assign.ts:1003`<br>`apps/server/src/api-perf-phase2-migration.test.ts:736-822` | `api-perf-phase2-migration.test.ts` đã kiểm chứng trực tiếp short-circuit `total_questions` vs fallback `NULL` cho `loadSnapshot`, nhưng chưa có test tương tự chứng minh trực tiếp short-circuit cho `loadGradingQueue` & `loadStudyPackAssignmentSubmissions`, và chưa có assertion đọc thẳng cột DB `quiz_attempt.total_questions` sau 3 endpoint ghi mới (`quiz/start`, `practice/:testId/attempts`, `grading/demo-sample`). Hiện các đường này được kiểm chứng qua code review và regression tests hiện hữu. | Bổ sung 2–3 unit test nhỏ assert trực tiếp cột `quiz_attempt.total_questions` khi tạo attempt và short-circuit trên `grading.ts` / `study-pack-assign.ts` ở đợt tăng cường test tiếp theo. |
| **P2-03** | `P2` | `packages/db/src/migrations/0137_api_perf_total_questions_and_indexes.sql:42`<br>`packages/db/src/schema/class-assignment.ts:63`<br>`packages/db/src/migrations/meta/0137_snapshot.json` | Tên index `class_assignment_org_prompt_idx` giữ tiền tố `org_prompt` trong khi thứ tự cột thực tế được Hải tối ưu thành `(prompt_id, org_id)`. Đây là thay đổi kỹ thuật **đúng đắn và tốt hơn spec** (giữ được `MULTI-INDEX OR` trong `daily-deadline-reminder.ts` đồng thời biến `deleteAssignmentPrompt` thành covering index `SEARCH`), và đồng bộ 100% giữa SQL, Drizzle schema, snapshot và `readiness.ts`. | Giữ nguyên tên index để không đụng migration `0137` / `readiness.ts`; có thể cập nhật 1 dòng ghi chú vào `phase2-tech-spec.md` để tài liệu đồng bộ với thực tế. |
| **P2-04** | `P2` | `apps/web/src/lib/repos/kernel.ts:655-665` | `isPromptRow` trong `parseKernelWritePatch` kiểm tra đủ 20 trường string bắt buộc + `questions` (`stem`, `answer`, `alts`), `optionBank`, `wordBank`, `writing`, nhưng chưa kiểm sâu kiểu các thuộc tính optional bên trong từng question (`opts`, `pin`, `type`). Rủi ro thực tế gần như bằng 0 vì `patch` đến từ chính server same-origin (`mapPromptRow`). | Có thể siết thêm type guard cho `opts`/`pin` nếu mở rộng schema câu hỏi về sau. |

---

## 3. Bằng chứng Tái kiểm chứng Tuần tự (Trực tiếp trên Commit `a2862459`)

Tất cả lệnh được chạy tuần tự trong `/data/projects/teacher-os-perf-api-phase2` (tránh OOM VPS):

| # | Lệnh kiểm chứng | Kết quả | Chi tiết |
| --- | --- | --- | --- |
| 1 | `pnpm exec biome check .` | **PASS** (exit 0) | 3,047 files checked, **0 errors** (177 warnings pre-existing toàn repo). Kiểm tra riêng 32 file của `a2862459`: **0 errors**, **0 new warnings** (chỉ có 1 warning pre-existing tại `apps/server/src/routes/student.ts:574`). |
| 2 | `pnpm exec turbo run check-types --concurrency=1` | **PASS** (exit 0) | 14/14 tasks successful (replayed turbo cache cho `a2862459`). |
| 3 | Fresh uncached typecheck tuần tự:<br>`pnpm --filter @teacher-os/db check-types && pnpm --filter @teacher-os/api check-types && pnpm --filter server check-types && pnpm --filter web check-types` | **PASS** (exit 0) | 4/4 packages chạm tới biên dịch sạch không lỗi (`tsc --noEmit` / `tsc -b`, tổng ~61s). |
| 4 | `pnpm --filter @teacher-os/api test` | **PASS** (exit 0) | **72/72 test files**, **876 passed**, 1 skipped pre-existing (`placement-test-contracts.test.ts`), 0 failed (11.82s). |
| 5 | `pnpm --filter @teacher-os/db test` | **PASS** (exit 0) | **23/23 test files**, **153/153 passed**, 0 failed (15.34s). |
| 6 | `pnpm --filter server exec vitest run --maxWorkers=2 src/api-perf-phase2-migration.test.ts src/readiness.test.ts src/lib/assignments/assignment-service.test.ts src/routes/assignments/ src/routes/vocab-teacher.test.ts src/routes/grading.test.ts src/routes/study-pack.test.ts src/routes/student-quiz.test.ts src/routes/student-practice.test.ts src/lib/notifications/daily-deadline-reminder.test.ts` | **PASS** (exit 0) | **14/14 test files**, **272/272 passed**, 0 failed (41.94s). Bao gồm `MULTI-INDEX OR` planner check trong `daily-deadline-reminder.test.ts`. |
| 7 | Server regression bổ sung:<br>`pnpm --filter server exec vitest run --maxWorkers=2 src/lib/study-pack-assign.test.ts src/student.test.ts src/kernel.test.ts src/assignment-rich-text-contract.test.ts` | **PASS** (exit 0) | **4/4 test files**, **364/364 passed**, 0 failed (31.12s). |
| 8 | `pnpm --filter web exec vitest run --maxWorkers=2 src/lib/repos/kernel.transport.test.ts src/lib/repos/kernel.test.ts src/lib/data-provider.test.tsx src/routes/_auth/assignments/index.test.tsx src/components/vocab/vocab-hub.test.tsx` | **PASS** (exit 0) | **5/5 test files**, **144/144 passed**, 0 failed (12.90s). |
| 9 | Web assignment regression bổ sung:<br>`pnpm --filter web exec vitest run --maxWorkers=2 src/components/assignment-tests/test-builder-shell.test.tsx src/lib/repos/assignment-prompts.test.ts src/lib/repos/assignment-tests.test.ts` | **PASS** (exit 0) | **3/3 test files**, **45/45 passed**, 0 failed (11.60s). |

**Tổng cộng đã thực thi trực tiếp:** **121 test files · 1,854 tests passed · 1 skipped (pre-existing) · 0 failed**.

---

## 4. Phạm vi Chưa kiểm chứng (Out of Scope / Post-Deploy)

- **E2E trên môi trường Staging thực tế (Cloudflare D1 / Workers):** chưa chạy vì PR 2 chưa push/deploy staging; sau khi promote staging cần smoke test `/readyz` (`200 {"ok":true}`), đo latency & số lượt `GET /api/kernel` khi toggle draft/ready prompt và đổi tên/xóa/di chuyển bộ từ vựng trên UI thật.
- **Full monorepo Playwright E2E và các test package không liên quan (`apps/admin`, `apps/student`, `apps/lms`, `packages/ui`):** ngoài phạm vi tổ hợp kiểm định của PR 2 (typecheck toàn monorepo 14/14 đã pass).
