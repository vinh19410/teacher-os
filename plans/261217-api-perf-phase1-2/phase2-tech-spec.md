# Tech Spec Giai đoạn 2 & Security Checklist Giai đoạn 1 — Tối ưu Hiệu năng API (`teacher-os`)

- **Ngày lập:** 2026-12-17
- **Tác giả:** Winston (System Architect)
- **Worktree triển khai Giai đoạn 2:** `/data/projects/teacher-os-perf-api-phase2`
- **Nhánh:** `perf/api-phase-2-sql-indexes-cache-patch` (tạo từ `origin/develop` `6b5f906e`)
- **Đối tượng thực thi Wave 2:** Hải (Developer) — code Giai đoạn 2; Trang (Test Architect) — kiểm định bảo mật PR 1 (`api_ctx`) & QA Giai đoạn 2.
- **Ranh giới tài liệu:** Tài liệu này là nguồn đặc tả kỹ thuật chuẩn xác cho Giai đoạn 2 và tiêu chí nghiệm thu bảo mật cho PR 1 (Giai đoạn 1). Không thay đổi code ứng dụng trong lượt lập spec này.

---

## Tóm tắt Quyết định Kiến trúc (ADR)

| ADR | Quyết định | Lý do & Trade-off |
| --- | --- | --- |
| **ADR-01** | Thêm cột `quiz_attempt.total_questions` kiểu `integer` **nullable** (không `NOT NULL DEFAULT 0`), backfill 1 lần trong migration `0137`, và short-circuit tại các read-path SQL với fallback về `json_each` khi `NULL`. | Giữ an toàn deploy skew (Worker cũ tạo row chưa ghi `total_questions` → giá trị `NULL` tự fallback sang `json_each` thay vì hiển thị nhầm `0` câu) và bảo toàn >20 test insert raw `quiz_attempt` hiện có. |
| **ADR-02** | Bổ sung 5 index trong `0137` (`assignment_test_part_prompt_idx`, `class_assignment_org_prompt_idx`, `study_pack_item_source_idx`, partial index `assignment_prompt_org_manual_created_idx`, expression index `student_email_normalized_idx`) **kèm** đổi `isNull(assignmentPrompt.libraryRef)` → `sql\`likely(\${assignmentPrompt.libraryRef} IS NULL)\`` tại `snapshot.ts` và `assignment-service.ts`. | Thử nghiệm `EXPLAIN QUERY PLAN` thực tế trên `libsql`/SQLite cho thấy `assignment_prompt_org_library_ref_uq` (không partial) khiến planner bỏ qua partial index mới kể cả sau `ANALYZE`. Dùng `likely(library_ref IS NULL)` ép planner chọn `assignment_prompt_org_manual_created_idx`, loại bỏ hoàn toàn `USE TEMP B-TREE FOR ORDER BY` mà vẫn an toàn deploy skew. |
| **ADR-03** | Fast-path đọc 5 cột nhẹ trong `updateAssignmentPrompt` chỉ kích hoạt khi payload chỉ có duy nhất `{ status: "draft" }`. Chuyển `draft -> ready` (kể cả khi chỉ gửi `{ status: "ready" }`) vẫn đọc đủ nội dung để chạy trọn bộ readiness check, nhưng trả patch gọn `prompt-status`. | Hạ về draft không phụ thuộc nội dung blob (`passage`, `transcript`, `questions`, `optionBank`, `wordBank`, `groups`) hay lock attempt; ngược lại chuyển sang `ready` bắt buộc validate audio, passage/prompt/cueTopic, câu hỏi, pin, optionBankCoverage và writingPrompt. |
| **ADR-04** | Thêm trường `patch?: KernelWritePatch` tùy chọn (backward-compatible) trên write envelope cho **4 endpoint assignments/tests** và **7 action vocab bank cục bộ**. | `DataProvider` chỉ cập nhật cache `['kernel']` in-place khi vừa có `patch` hợp lệ vừa có snapshot sẵn trong `QueryClient`; thiếu `patch` (server cũ khi deploy skew hoặc test mock `{}`) tự động fallback về `refetchQueries`. 7 action vocab cục bộ chỉ tác động `vocabGroups` / `vocabDecks` / `vocabSuggestions` theo cách deterministic 100%, cắt đáng kể số lượt `GET /api/kernel` thừa. |
| **ADR-05** | Selective side-query invalidation trong `DataProvider` dùng **allowlist** `SIDE_QUERY_EXEMPT_ACTION_TYPES` gồm 24 action nhóm prompt/test/vocab/commentBank. | Mọi action thuộc class/lesson/session/syllabus/enrollment/invoice/report/classAssignment (và `refresh()` thủ công) mặc định vẫn invalidate đủ 4 side-query (`attendanceBaseQueryKey`, `remindersBaseQueryKey`, `sessionMaterialsAllQueryKey`, `classStudyPacksAllQueryKey`), bảo toàn 100% hợp đồng `data-provider.test.tsx`. |

---

## Mục lục

1. [Phần 1: Migration `0137_api_perf_total_questions_and_indexes.sql` + Drizzle Schema Contract](#phần-1-migration-0137_api_perf_total_questions_and_indexessql--drizzle-schema-contract)
2. [Phần 2: Fast-Path `updateAssignmentPrompt` + Server-Returned Patch Envelopes + `DataProvider` In-Place Cache Patching](#phần-2-fast-path-updateassignmentprompt--server-returned-patch-envelopes--dataprovider-in-place-cache-patching)
3. [Phần 3: Security & QA Checklist cho PR 1 (Cookie `api_ctx`)](#phần-3-security--qa-checklist-cho-pr-1-cookie-api_ctx)
4. [Thứ tự triển khai & Kế hoạch kiểm định Wave 2](#thứ-tự-triển-khai--kế-hoạch-kiểm-định-wave-2)

---

## Phần 1: Migration `0137_api_perf_total_questions_and_indexes.sql` + Drizzle Schema Contract

### 1.1. Journal & Snapshot Chain

Kiểm chứng trực tiếp tại [`packages/db/src/migrations/meta/_journal.json`](packages/db/src/migrations/meta/_journal.json#L957-L964) và [`packages/db/src/migrations/meta/0136_snapshot.json`](packages/db/src/migrations/meta/0136_snapshot.json#L1-L6):

- Entry cuối cùng hiện tại (`idx: 136`):
  ```json
  {
    "idx": 136,
    "version": "6",
    "when": 1797590400000,
    "tag": "0136_grading_feedback_audio",
    "breakpoints": true
  }
  ```
- Snapshot `0136_snapshot.json` hiện giữ:
  - `"id": "4ab947c3-5260-4535-8076-67c332097e0e"`
  - `"prevId": "8aa967a7-d904-4f36-a5eb-84739d336748"`
- **Yêu cầu bắt buộc cho entry `idx: 137` trong `packages/db/src/migrations/meta/_journal.json`:**
  ```json
  {
    "idx": 137,
    "version": "6",
    "when": 1797676800000,
    "tag": "0137_api_perf_total_questions_and_indexes",
    "breakpoints": true
  }
  ```
  - `1797676800000 > 1797590400000` (tăng đúng +86,400,000 ms = +1 ngày so với `idx: 136`, đảm bảo **strictly monotonic** cho Drizzle migrator).
- **Yêu cầu cho `packages/db/src/migrations/meta/0137_snapshot.json`:**
  - `"prevId"` PHẢI bằng `"4ab947c3-5260-4535-8076-67c332097e0e"`.
  - `"id"` là UUID v4 mới.
  - Bổ sung cột `total_questions` vào `tables.quiz_attempt.columns` và 5 index mới vào `indexes` của 5 bảng tương ứng.

> **Pitfall quan trọng khi chạy `db:generate`:** Timestamp `1797590400000` của `0136` là timestamp tương lai so với đồng hồ thực tại `2026-12-17` (~`1797478xxx000`). Khi chạy `pnpm --filter @teacher-os/db db:generate`, `drizzle-kit` lấy `Date.now()` làm giá trị `when`, khiến `when` của `0137` bị **nhỏ hơn** `1797590400000` và Drizzle migrator sẽ bỏ qua migration mới! Hải bắt buộc kiểm tra và sửa tay lại `when: 1797676800000` cùng `tag: "0137_api_perf_total_questions_and_indexes"` trong `_journal.json`, đồng thời kiểm tra SQL expression index trước khi commit.

---

### 1.2. Thêm cột `quiz_attempt.total_questions` & Backfill SQL 1 lần

#### 1.2.1. Thay đổi Drizzle Schema

Tại [`packages/db/src/schema/quiz-attempt.ts`](packages/db/src/schema/quiz-attempt.ts#L75), bổ sung cột `totalQuestions` ngay sau `correctCount`:

```ts
correctCount: integer("correct_count"),
/** Tổng số câu hỏi tự chấm đã đóng băng từ questions_snapshot lúc tạo attempt.
 * Nullable để giữ an toàn deploy-skew và tương thích các test insert raw quiz_attempt;
 * các read-path SQL short-circuit sang cột này khi NOT NULL và fallback sang json_each khi NULL. */
totalQuestions: integer("total_questions"),
```

**Lý do bắt buộc dùng nullable `integer("total_questions")` (không `NOT NULL DEFAULT 0`):**
1. **Deploy skew safety:** Trong cửa sổ rolling deploy trên Cloudflare Workers, code cũ chưa điền `total_questions` vẫn có thể insert `quiz_attempt`. Nếu để `DEFAULT 0`, read-path code mới sẽ thấy `0` và hiểu nhầm bài Reading/Listening có `0` câu thay vì fallback về `json_each(questions_snapshot)`. Với `NULL`, read-path nhận biết chính xác row chưa có cache giá trị đếm và fallback an toàn.
2. **Tương thích test suite:** Hiện có >20 test insert trực tiếp vào `quiz_attempt` bằng Drizzle hoặc raw SQL mà không truyền `totalQuestions` (ví dụ `apps/server/src/enrollment-removal.test.ts`, `apps/server/src/student.test.ts`, `apps/server/src/lib/study-pack-assign.test.ts`, `apps/server/src/lib/ai-grading/run-grading.test.ts`, các `*-migration.test.ts`). Giữ nullable giúp không phá vỡ bất kỳ fixture cũ nào.

#### 1.2.2. File Migration `packages/db/src/migrations/0137_api_perf_total_questions_and_indexes.sql`

Toàn bộ file SQL sử dụng dấu phân cách `--> statement-breakpoint` chuẩn Drizzle/D1:

```sql
ALTER TABLE `quiz_attempt` ADD `total_questions` integer;--> statement-breakpoint
UPDATE `quiz_attempt`
SET `total_questions` = CASE
	WHEN (
		CASE
			WHEN `quiz_attempt`.`mode` = 'assignment' THEN (
				SELECT `ap`.`skill`
				FROM `class_assignment` AS `ca`
				INNER JOIN `assignment_prompt` AS `ap`
					ON `ap`.`id` = `ca`.`prompt_id`
					AND `ap`.`org_id` = `ca`.`org_id`
				WHERE `ca`.`id` = `quiz_attempt`.`assignment_id`
					AND `ca`.`org_id` = `quiz_attempt`.`org_id`
				LIMIT 1
			)
			WHEN `quiz_attempt`.`mode` = 'practice' AND `quiz_attempt`.`test_id` IS NOT NULL THEN (
				SELECT `at`.`skill`
				FROM `assignment_test` AS `at`
				WHERE `at`.`id` = `quiz_attempt`.`test_id`
					AND `at`.`org_id` = `quiz_attempt`.`org_id`
				LIMIT 1
			)
			ELSE NULL
		END
	) IN ('reading', 'listening', 'grammar', 'vocabulary')
	OR (`quiz_attempt`.`mode` = 'practice' AND `quiz_attempt`.`test_id` IS NULL)
	THEN
		CASE
			WHEN `quiz_attempt`.`questions_snapshot` IN ('', '[]') THEN 0
			WHEN json_valid(`quiz_attempt`.`questions_snapshot`) = 1 THEN
				CASE
					WHEN json_type(`quiz_attempt`.`questions_snapshot`) = 'array' THEN
						(SELECT COUNT(*) FROM json_each(`quiz_attempt`.`questions_snapshot`) AS `je` WHERE `je`.`type` = 'object')
					ELSE 0
				END
			ELSE 0
		END
	ELSE 0
END
WHERE `total_questions` IS NULL;--> statement-breakpoint
CREATE INDEX `assignment_test_part_prompt_idx` ON `assignment_test_part` (`prompt_id`);--> statement-breakpoint
CREATE INDEX `class_assignment_org_prompt_idx` ON `class_assignment` (`org_id`,`prompt_id`);--> statement-breakpoint
CREATE INDEX `study_pack_item_source_idx` ON `study_pack_item` (`source_kind`,`source_id`);--> statement-breakpoint
CREATE INDEX `assignment_prompt_org_manual_created_idx` ON `assignment_prompt` (`org_id`,`created_at`,`id`) WHERE `library_ref` IS NULL;--> statement-breakpoint
CREATE INDEX `student_email_normalized_idx` ON `student` (lower(trim("email")));
```

#### 1.2.3. Ma trận kiểm chứng Edge Cases của SQL Backfill

Logic `AUTO_GRADABLE_SKILLS` khớp 100% [`packages/api/src/lib/ielts-band.ts`](packages/api/src/lib/ielts-band.ts#L27-L32) (`["reading", "listening", "grammar", "vocabulary"]`) và [`apps/server/src/routes/snapshot.ts`](apps/server/src/routes/snapshot.ts#L638-L653):

| Trường hợp dữ liệu cũ | Điều kiện trong `UPDATE` | Giá trị `total_questions` sau backfill |
| --- | --- | --- |
| Skill tự chấm (`reading`/`listening`/`grammar`/`vocabulary`), `questions_snapshot = '[{"stem":"q1"},{"stem":"q2"}]'` | `skill IN ('reading','listening','grammar','vocabulary')` → nhánh `json_each` | `2` |
| Đề gộp hybrid (vd `skill = 'reading'`, `writing_part = 'task2'`) | `skill IN ('reading', ...)` → giữ số câu trắc nghiệm (khớp `snapshot.ts:638-653` & `801-817`; riêng `grading.ts` vẫn giữ guard ngoài `writingPart IS NOT NULL -> 0`) | `N` (số câu trắc nghiệm) |
| `questions_snapshot IN ('', '[]')` | Short-circuit `WHEN ... IN ('', '[]') THEN 0` | `0` |
| JSON lỗi cú pháp (vd `'{bad json'`) | Nested `CASE WHEN json_valid(...) = 1 THEN CASE WHEN json_type(...) = 'array' ...` chặn SQLite evaluate `json_type()`/`json_each()` lên chuỗi lỗi | `0` (không lỗi `malformed JSON`) |
| JSON hợp lệ nhưng không phải array (vd `'{"a":1}'`, `'42'`) | `json_type(...) = 'array'` false → `ELSE 0` | `0` |
| JSON array chứa phần tử không phải object (vd `'[{"stem":"q1"}, "str", null, 42, {"stem":"q2"}]'`) | `WHERE je.type = 'object'` (khớp `parseQuizQuestions`) | `2` |
| Skill `writing` hoặc `speaking` (cả `assignment` và `practice`), kể cả nếu `questions_snapshot` bị ghi rác khác `'[]'` | Nhánh skill ngoài `AUTO_GRADABLE_SKILLS` → `ELSE 0` | `0` |
| `mode = 'practice'` nhưng đề gốc đã bị xóa (`test_id IS NULL` do `ON DELETE SET NULL`) | Nhánh `OR (mode = 'practice' AND test_id IS NULL)` giữ đúng `json_each` (`'[]'` với writing/speaking → `0`; reading/listening cũ → giữ nguyên `N`) | `0` hoặc `N` |
| Row đã có `total_questions IS NOT NULL` | `WHERE total_questions IS NULL` | Không bị ghi đè (idempotent) |

---

### 1.3. Năm (5) Index Mới, Drizzle Schema & Tương thích `readiness.ts`

#### 1.3.1. Kiểm chứng tương thích `apps/server/src/routes/readiness.ts` & `drizzle-orm` `0.45.2`

Repo đang dùng `"drizzle-orm": "^0.45.2"` tại [`pnpm-workspace.yaml`](pnpm-workspace.yaml#L22). Theo [`apps/server/src/routes/readiness.ts`](apps/server/src/routes/readiness.ts#L23-L84):
- `REQUIRED_OBJECTS` tự động thu thập `getTableName(value)` và `getTableConfig(value).indexes.map((idx) => idx.config.name)` từ mọi bảng export trong `@teacher-os/db/schema/index`.
- `REQUIRED_COLUMN_TOTAL` tự động cộng tổng `config.columns.length` (+1 cột khi thêm `quizAttempt.totalQuestions`).
- `PROBE_QUERY` truyền toàn bộ danh sách `REQUIRED_OBJECTS` qua **1 bound parameter duy nhất** (`json_each(${JSON.stringify(REQUIRED_OBJECTS)})`), giữ `params.length === 1 <= 100` (trần Cloudflare D1).
- Đã kiểm chứng trên `drizzle-orm@0.45.2` rằng cả `index(...).where(...)` (partial index) và `index(...).on(sql\`...\`)` (expression index) đều xuất đúng `idx.config.name` qua `getTableConfig(table).indexes`. Do đó **không cần sửa `readiness.ts`** — chỉ cần cập nhật test tại [`apps/server/src/readiness.test.ts`](apps/server/src/readiness.test.ts).

#### 1.3.2. Đặc tả chi tiết 5 Index mới và Kiểm chứng `EXPLAIN QUERY PLAN`

| # | Tên Index & File Schema | Cú pháp Drizzle ORM (`0.45.2`) | Query hưởng lợi & Lưu ý Planner (`EXPLAIN QUERY PLAN` thực nghiệm) |
| --- | --- | --- | --- |
| 1 | `assignment_test_part_prompt_idx`<br>File: [`packages/db/src/schema/assignment-test.ts`](packages/db/src/schema/assignment-test.ts#L83-L88) (`assignmentTestPart`) | `index("assignment_test_part_prompt_idx").on(table.promptId)` | **Callers:** `isPromptWritingSectionLocked` (`assignment-service.ts:301-312`), `deleteAssignmentPrompt` (`assignment-service.ts:1283`), và FK `ON DELETE RESTRICT`.<br>**Trước `0137`:** `SCAN assignment_test_part` (trong `NOT EXISTS`) / scan qua `assignment_test_org_idx` + `assignment_test_part_test_part_unique`.<br>**Sau `0137`:** `SEARCH assignment_test_part USING COVERING INDEX assignment_test_part_prompt_idx (prompt_id=?)` và `SEARCH atp USING INDEX assignment_test_part_prompt_idx (prompt_id=?)`. |
| 2 | `class_assignment_org_prompt_idx`<br>File: [`packages/db/src/schema/class-assignment.ts`](packages/db/src/schema/class-assignment.ts#L47-L63) (`classAssignment`) | `index("class_assignment_org_prompt_idx").on(table.orgId, table.promptId)` | **Callers:** `isPromptWritingSectionLocked` (`assignment-service.ts:290-299`: `WHERE prompt_id = ? AND org_id = ?`) → chuyển từ `SEARCH class_assignment USING INDEX class_assignment_org_idx (org_id=?)` sang `SEARCH class_assignment USING INDEX class_assignment_org_prompt_idx (org_id=? AND prompt_id=?)`.<br>**Lưu ý cho `deleteAssignmentPrompt` (`assignment-service.ts:1282`):** Subquery `NOT EXISTS (SELECT 1 FROM class_assignment WHERE class_assignment.prompt_id = assignment_prompt.id)` cố ý không lọc `org_id` để chặn rủi ro `ON DELETE CASCADE` chéo org. SQLite vẫn chuyển từ full table `SCAN class_assignment` sang `SCAN class_assignment USING COVERING INDEX class_assignment_org_prompt_idx` (chỉ duyệt B-tree index gọn nhẹ). **Không** thêm điều kiện `org_id` vào subquery `NOT EXISTS` này để giữ nguyên invariant bảo vệ cascade. |
| 3 | `study_pack_item_source_idx`<br>File: [`packages/db/src/schema/study-pack.ts`](packages/db/src/schema/study-pack.ts#L104-L116) (`studyPackItem`) | `index("study_pack_item_source_idx").on(table.sourceKind, table.sourceId)` | **Callers:** `isPromptWritingSectionLocked` (`assignment-service.ts:315-331`), `deleteAssignmentPrompt` (`assignment-service.ts:1284`).<br>**Trước `0137`:** `SCAN study_pack_item USING COVERING INDEX study_pack_item_pack_day_source_uq`.<br>**Sau `0137`:** `SEARCH study_pack_item USING COVERING INDEX study_pack_item_source_idx (source_kind=? AND source_id=?)`. |
| 4 | `assignment_prompt_org_manual_created_idx`<br>File: [`packages/db/src/schema/assignment-prompt.ts`](packages/db/src/schema/assignment-prompt.ts#L68-L74) (`assignmentPrompt`) | `index("assignment_prompt_org_manual_created_idx").on(table.orgId, table.createdAt, table.id).where(sql\`${table.libraryRef} IS NULL\`)` | **Callers:** `loadSnapshot` (`snapshot.ts:403-412`) và `listAssignmentPrompts` (`assignment-service.ts:1379-1431`).<br>**Phát hiện Pitfall & Bắt buộc xử lý (xem mục 1.3.3 ngay dưới):** Cần đổi `isNull(assignmentPrompt.libraryRef)` → `sql\`likely(${assignmentPrompt.libraryRef} IS NULL)\`` tại 2 call site trên để SQLite planner dùng `SEARCH assignment_prompt USING INDEX assignment_prompt_org_manual_created_idx (org_id=?)` và bỏ `USE TEMP B-TREE FOR ORDER BY`. |
| 5 | `student_email_normalized_idx`<br>File: [`packages/db/src/schema/student.ts`](packages/db/src/schema/student.ts#L70-L75) (`student`) | `index("student_email_normalized_idx").on(sql\`lower(trim(${table.email}))\`)` | **Callers:** `createStudentGuard` ([`apps/server/src/routes/student.ts`](apps/server/src/routes/student.ts#L286-L295) và [#L307-L316](apps/server/src/routes/student.ts#L307-L316)), `GET /api/student/orgs` ([`student.ts`](apps/server/src/routes/student.ts#L867-L884)), [`packages/auth/src/student-provisioning.ts`](packages/auth/src/student-provisioning.ts#L123), [`apps/server/src/lib/placement-submission-service.ts`](apps/server/src/lib/placement-submission-service.ts#L125).<br>**Trước `0137`:** `SCAN student` + `USE TEMP B-TREE FOR ORDER BY`.<br>**Sau `0137`:** `SEARCH student USING INDEX student_email_normalized_idx (<expr>=?)` + `USE TEMP B-TREE FOR ORDER BY` (chỉ sort 1–2 row của đúng học viên thay vì full-table scan). |

> **Lưu ý số dòng tại `apps/server/src/routes/student.ts`:** `createStudentGuard` bắt đầu tại dòng 268; khối `270-282` kiểm tra `sessionUser` & `emailVerified`, còn câu truy vấn `lower(trim(${student.email})) = ${normalizedEmail}` thực tế nằm ở dòng `286-295` và `307-316`.

#### 1.3.3. Pitfall & Giải pháp cho Partial Index `assignment_prompt_org_manual_created_idx`

Khi kiểm chứng thực nghiệm `EXPLAIN QUERY PLAN` trên `libsql` in-memory với 50 manual rows (`library_ref IS NULL`) + 100 library rows (`library_ref IS NOT NULL`) cả trước và sau `ANALYZE`:

- **Hiện tượng:** `assignment_prompt` đã có sẵn `uniqueIndex("assignment_prompt_org_library_ref_uq").on(table.orgId, table.libraryRef)` (không partial). Khi truy vấn viết `isNull(assignmentPrompt.libraryRef)` (`library_ref IS NULL`), SQLite đọc `sqlite_stat1` (`150 150 2`) hoặc ước lượng equality trên unique index là cực chọn lọc (`~1-2 rows`) nên luôn ưu tiên:
  ```text
  SEARCH assignment_prompt USING INDEX assignment_prompt_org_library_ref_uq (org_id=? AND library_ref=?)
  USE TEMP B-TREE FOR ORDER BY
  ```
  và **bỏ qua hoàn toàn** `assignment_prompt_org_manual_created_idx` dù có `ORDER BY created_at, id`!
- **Giải pháp (an toàn deploy-skew, không cần `DROP INDEX` / recreate `assignment_prompt_org_library_ref_uq`):**
  Tại 2 điểm đọc dùng cho danh sách & snapshot prompt tự soạn:
  1. [`apps/server/src/routes/snapshot.ts`](apps/server/src/routes/snapshot.ts#L409)
  2. [`apps/server/src/lib/assignments/assignment-service.ts`](apps/server/src/lib/assignments/assignment-service.ts#L1381) (trong `listAssignmentPrompts`)
  Thay `isNull(assignmentPrompt.libraryRef)` bằng:
  ```ts
  sql`likely(${assignmentPrompt.libraryRef} IS NULL)`
  ```
- **Chứng minh tương thích & `EXPLAIN QUERY PLAN`:**
  - `likely(expr)` là hàm chuẩn của SQLite có giá trị trả về giống hệt `expr` (`100%` đồng nhất kết quả), chỉ báo cho query planner biết đa số dòng trong org có `library_ref IS NULL`.
  - **Trước migration `0137` (deploy skew):** Planner vẫn dùng `assignment_prompt_org_library_ref_uq` bình thường, không lỗi SQL.
  - **Sau migration `0137` (cả trước và sau `ANALYZE`):**
    - `snapshot.ts:403-412` → `SEARCH assignment_prompt USING INDEX assignment_prompt_org_manual_created_idx (org_id=?)` (không còn `USE TEMP B-TREE FOR ORDER BY`).
    - `listAssignmentPrompts` (`assignment-service.ts:1408-1431`) → `SEARCH assignment_prompt USING INDEX assignment_prompt_org_manual_created_idx (org_id=?)` (backward index scan `ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`, không còn `USE TEMP B-TREE FOR ORDER BY`).
    - Riêng query `count()` ở dòng `1407` tiếp tục dùng covering index `assignment_prompt_org_library_ref_uq` rất nhanh.

#### 1.3.4. Pitfall cú pháp Drizzle cho `student_email_normalized_idx`

File [`packages/db/src/schema/student.ts`](packages/db/src/schema/student.ts#L70-L75) đã có tiền lệ dùng expression index trên `lower(trim(email))`:
```ts
	(table) => [
		index("student_org_idx").on(table.orgId),
		uniqueIndex("student_org_email_uq")
			.on(table.orgId, sql`lower(trim(${table.email}))`)
			.where(sql`trim(${table.email}) != ''`),
		index("student_email_normalized_idx").on(sql`lower(trim(${table.email}))`),
	],
```
**Lưu ý bắt buộc:**
- **Không** gắn `.where(sql\`trim(${table.email}) != ''\`)` vào `student_email_normalized_idx` vì query trong `student.ts:291, 312, 879` chỉ lọc `lower(trim("student"."email")) = ?` mà không kèm `trim("student"."email") != ''` (SQLite không dùng partial index nếu `WHERE` của query không hàm ý `WHERE` của index).
- `drizzle-kit generate` đôi khi serialize `sql\`...\`` hoặc cần kiểm tra lại DDL output — Hải PHẢI xác nhận file `.sql` cuối cùng sinh đúng:
  ``CREATE INDEX `student_email_normalized_idx` ON `student` (lower(trim("email")));``
- Biểu thức trong `student.ts:291` được Drizzle biên dịch thành `lower(trim("student"."email")) = ?`; SQLite khớp chuẩn expression index `(lower(trim("email")))` và báo `SEARCH student USING INDEX student_email_normalized_idx (<expr>=?)`.

---

### 1.4. Kiểm kê toàn bộ điểm Ghi & điểm Đọc `quiz_attempt.total_questions`

#### 1.4.1. Toàn bộ điểm Ghi `quiz_attempt` (production)

Grep toàn bộ `apps/server/src` và `packages/` (ngoài test) xác nhận chỉ có đúng **3 điểm insert `quizAttempt`** và **0 điểm `.set({ questionsSnapshot })`**:

| # | Vị trí | Hành vi hiện tại | Yêu cầu cập nhật Wave 2 |
| --- | --- | --- | --- |
| 1 | [`apps/server/src/routes/student.ts`](apps/server/src/routes/student.ts#L2869-L2905)<br>(`POST /api/student/assignments/:assignmentId/quiz/start`) | Select `{ questions, optionBank, groups }` từ `assignmentPrompt`; insert `questionsSnapshot: JSON.stringify(parseQuizQuestions(prompt.questions, target.promptId))` | Thêm `skill: assignmentPrompt.skill` vào `select` (dòng 2870-2874). Parse 1 lần `const parsedQuestions = parseQuizQuestions(prompt.questions, target.promptId);`, ghi `questionsSnapshot: JSON.stringify(parsedQuestions)` và `totalQuestions: isAutoGradableSkill(prompt.skill) ? parsedQuestions.length : 0` (`isAutoGradableSkill` đã import sẵn ở dòng 58). |
| 2 | [`apps/server/src/routes/student-practice.ts`](apps/server/src/routes/student-practice.ts#L897-L911)<br>(`POST /api/student/practice/:testId/attempts`) | Insert `questionsSnapshot: JSON.stringify(buildMergedQuestions(loaded.parts, testId))` | Import `isAutoGradableSkill` từ `@teacher-os/api/lib/ielts-band` (dòng 18-23). Tính 1 lần `const mergedQuestions = buildMergedQuestions(loaded.parts, testId);`, ghi `questionsSnapshot: JSON.stringify(mergedQuestions)` và `totalQuestions: isAutoGradableSkill(loaded.test.skill) ? mergedQuestions.length : 0`. |
| 3 | [`apps/server/src/routes/grading.ts`](apps/server/src/routes/grading.ts#L1321-L1354)<br>(`POST /api/grading/demo-sample`) | Upsert attempt mẫu Writing Task 2 với `questionsSnapshot: "[]"` | Thêm `totalQuestions: 0` vào cả `.values({...})` và `.onConflictDoUpdate({ set: { ..., totalQuestions: 0 } })`. |

*(Ghi chú: `apps/server/src/lib/speaking-analysis/service.ts:614` chỉ cập nhật `speakingAnalysis` JSON và không chạm `questionsSnapshot`.)*

#### 1.4.2. Toàn bộ điểm Đọc chuyển sang short-circuit `total_questions`

Grep toàn repo xác nhận có đúng **3 điểm SQL đọc số câu bằng `json_each(questions_snapshot)`**:

1. **[`apps/server/src/routes/snapshot.ts`](apps/server/src/routes/snapshot.ts#L638-L653) (`loadSnapshot` → `submittedAttemptRows`):**
   Giữ nguyên lớp bảo vệ skill ngoài để đề Writing/Speaking luôn về `0`, đồng thời short-circuit vào `quizAttempt.totalQuestions` khi `IS NOT NULL` để tránh đọc overflow page `questions_snapshot`:
   ```ts
   totalQuestions: sql<number>`CASE
   	WHEN ${inArray(assignmentPrompt.skill, [...AUTO_GRADABLE_SKILLS])} THEN
   		CASE
   			WHEN ${quizAttempt.totalQuestions} IS NOT NULL THEN ${quizAttempt.totalQuestions}
   			WHEN ${quizAttempt.questionsSnapshot} IN ('', '[]') THEN 0
   			WHEN json_valid(${quizAttempt.questionsSnapshot}) = 1 THEN
   				CASE
   					WHEN json_type(${quizAttempt.questionsSnapshot}) = 'array' THEN
   						(SELECT COUNT(*) FROM json_each(${quizAttempt.questionsSnapshot}) AS je WHERE je.type = 'object')
   					ELSE 0
   				END
   			ELSE 0
   		END
   	ELSE 0
   END`
   	.mapWith(Number)
   	.as("total_questions"),
   ```

2. **[`apps/server/src/routes/grading.ts`](apps/server/src/routes/grading.ts#L237-L262) (`buildQuestionCountExpr` trong `loadGradingQueue` cho cả 2 nhánh `assignment` và `practice`):**
   Thay `jsonCountExpr` (dòng 244-253) bằng biểu thức ưu tiên `quizAttempt.totalQuestions IS NOT NULL`:
   ```ts
   const jsonCountExpr = sql<number>`CASE
   	WHEN ${quizAttempt.totalQuestions} IS NOT NULL THEN ${quizAttempt.totalQuestions}
   	WHEN ${quizAttempt.questionsSnapshot} IN ('', '[]') THEN 0
   	WHEN json_valid(${quizAttempt.questionsSnapshot}) = 1 THEN
   		CASE
   			WHEN json_type(${quizAttempt.questionsSnapshot}) = 'array' THEN
   				(SELECT COUNT(*) FROM json_each(${quizAttempt.questionsSnapshot}) AS je WHERE je.type = 'object')
   			ELSE 0
   		END
   	ELSE 0
   END`;
   ```
   Lớp `CASE WHEN ${extraZeroCondition} THEN 0 WHEN ${inArray(skillCol, [...AUTO_GRADABLE_SKILLS])} THEN ${jsonCountExpr} ELSE 0 END` giữ nguyên để đề hybrid (`writingPart IS NOT NULL`) vẫn trả `totalCount: 0` trên hàng chờ chấm tay.

3. **[`apps/server/src/lib/study-pack-assign.ts`](apps/server/src/lib/study-pack-assign.ts#L1001-L1007) (`getClassStudyPackItemSubmissions`):**
   Giữ `WHEN ${quizAttempt.id} IS NULL THEN NULL` đầu tiên (do `LEFT JOIN quiz_attempt`) và nâng cấp fallback thành nested `CASE` an toàn JSON lỗi:
   ```ts
   totalQuestions: sql<number | null>`CASE
   	WHEN ${quizAttempt.id} IS NULL THEN NULL
   	WHEN ${quizAttempt.totalQuestions} IS NOT NULL THEN ${quizAttempt.totalQuestions}
   	WHEN ${quizAttempt.questionsSnapshot} IN ('', '[]') THEN 0
   	WHEN json_valid(${quizAttempt.questionsSnapshot}) = 1 THEN
   		CASE
   			WHEN json_type(${quizAttempt.questionsSnapshot}) = 'array' THEN
   				(SELECT COUNT(*) FROM json_each(${quizAttempt.questionsSnapshot}) AS je WHERE je.type = 'object')
   			ELSE 0
   		END
   	ELSE 0
   END`.as("total_questions"),
   ```

#### 1.4.3. Điểm đọc `questionsSnapshot` giữ nguyên có chủ đích

- `apps/server/src/routes/student-history.ts:143, 177, 291`: cần toàn bộ mảng câu hỏi cho `isShadowingQuiz(questions, ...)` và `isClassifyQuiz(questions, ...)` để phân loại quy đổi Band IELTS (không thay thế bằng scalar count ở đợt này).
- Chi tiết làm bài / chấm bài / review (`apps/server/src/routes/student.ts:2651, 2974, 3553, 3818`, `apps/server/src/routes/student-practice.ts:345, 802`, `apps/server/src/routes/grading.ts:852, 1091, 1516, 1751`): đọc toàn bộ nội dung từng câu hỏi (`stem`, `opts`, `answer`, `alts`).

---

### 1.5. Lệnh kiểm chứng Phần 1 (Wave 2)

1. **Migration & `EXPLAIN QUERY PLAN` test mới:** tạo `apps/server/src/api-perf-phase2-migration.test.ts` theo mẫu [`apps/server/src/quiz-attempt-option-bank-snapshot-migration.test.ts`](apps/server/src/quiz-attempt-option-bank-snapshot-migration.test.ts):
   - Assert `_journal.json` có `idx: 137`, `when: 1797676800000 > entry136.when`, `tag: "0137_api_perf_total_questions_and_indexes"`, và `0137_snapshot.json.prevId === snap136.id`.
   - Migrate lên tới `0136_grading_feedback_audio.sql`, seed toàn bộ edge cases bảng 1.2.3, verify `/readyz` trả `503 {"ok":false}`.
   - Chạy `0137_api_perf_total_questions_and_indexes.sql`, verify:
     - `pragma_table_info('quiz_attempt')` có `total_questions` với `notnull = 0`.
     - Toàn bộ 14 case backfill ra đúng kết quả.
     - `/readyz` trả `200 {"ok":true}`.
   - Chạy `EXPLAIN QUERY PLAN` trên SQL thực tế (kể cả sau `ANALYZE`) cho đủ 5 index:
     - `student.ts:286-295` → `SEARCH student USING INDEX student_email_normalized_idx`
     - `snapshot.ts:403-412` & `listAssignmentPrompts` (`likely(library_ref IS NULL)`) → `SEARCH assignment_prompt USING INDEX assignment_prompt_org_manual_created_idx (org_id=?)` và không có `USE TEMP B-TREE FOR ORDER BY`
     - `isPromptWritingSectionLocked` trên `class_assignment`, `assignment_test_part`, `study_pack_item` → dùng đúng 3 index mới.
2. **Cập nhật [`apps/server/src/readiness.test.ts`](apps/server/src/readiness.test.ts):** *(Lưu ý: file test nằm tại `apps/server/src/readiness.test.ts`, không nằm trong `src/routes/`)*:
   - Bổ sung 5 tên index mới vào test kiểm tra `PROBE_QUERY` `names` (dòng 90-101).
   - Bổ sung test `DROP INDEX <từng index trong 5 index>` và `ALTER TABLE quiz_attempt DROP COLUMN total_questions` → `/readyz` trả `503 {"ok":false}`.
3. **Lệnh chạy kiểm tra:**
   ```bash
   pnpm --filter @teacher-os/db check-types
   pnpm --filter server exec vitest run src/readiness.test.ts src/api-perf-phase2-migration.test.ts src/routes/grading.test.ts src/lib/study-pack-assign.test.ts src/student.test.ts src/kernel.test.ts
   ```

---

## Phần 2: Fast-Path `updateAssignmentPrompt` + Server-Returned Patch Envelopes + `DataProvider` In-Place Cache Patching

### 2.1. Fast-Path `updateAssignmentPrompt` (`apps/server/src/lib/assignments/assignment-service.ts`)

Hiện tại `updateAssignmentPrompt` ([`assignment-service.ts`](apps/server/src/lib/assignments/assignment-service.ts#L465-L1258)) luôn `SELECT` 24 cột (gồm `passage`, `transcript`, `questions`, `optionBank`, `wordBank`, `prompt`, `intro`, `cuePoints`, `writingPrompt`), `JSON.parse` `questions` và `optionBank`, ngay cả khi giáo viên chỉ bấm nút toggle nhanh `"ready" -> "draft"` ở danh sách đề (`apps/web/src/routes/_auth/assignments/index.tsx:472-476`).

#### Thiết kế tách nhánh trong `updateAssignmentPrompt`

1. **Phân loại payload sau Zod parse (`assignmentPromptUpdateSchema`):**
   ```ts
   const definedKeys = (
     Object.keys(data) as Array<keyof AssignmentPromptUpdate>
   ).filter((key) => data[key] !== undefined);
   const isStatusOnly =
     definedKeys.length === 1 && definedKeys[0] === "status";
   ```

2. **Nhánh 1 — Fast-Path (`isStatusOnly && data.status === "draft"`):**
   - Chỉ `SELECT` **5 cột nhẹ**:
     ```ts
     const [row] = await db
       .select({
         skill: assignmentPrompt.skill,
         part: assignmentPrompt.part,
         type: assignmentPrompt.type,
         status: assignmentPrompt.status,
         libraryRef: assignmentPrompt.libraryRef,
       })
       .from(assignmentPrompt)
       .where(
         and(eq(assignmentPrompt.id, promptId), eq(assignmentPrompt.orgId, orgId)),
       )
       .limit(1);
     ```
   - Không kéo `passage`, `transcript`, `questions`, `optionBank`, `wordBank`, `groups`, `prompt`, `intro`, `cuePoints`, `note`, `writingPrompt`; không `JSON.parse`; không query `hasPromptContentAttempt` / `isPromptWritingSectionLocked`.
   - Nếu `!row` → trả `{ ok: false, status: 404, error: "prompt not found" }`.
   - **Giữ nguyên 100% logic validate `type`/`status`** (tương đương dòng 507-526):
     - Tính `slotTypes` từ `ASSIGNMENT_PART_TYPES[row.skill as AssignmentSkill]?.types[row.part] ?? []`.
     - Tính `isLibraryClone = (row.libraryRef ?? "").trim().length > 0`, mở rộng `partTypes` với `librarySkillTypes(row.skill)` khi `isLibraryClone && isLibrarySkill(row.skill)`.
     - Với `effectiveStatus === "draft"`: nếu `row.skill === "writing"`, chấp nhận `row.type === ""` hoặc `partTypes.includes(row.type)`; với skill khác, bắt buộc `row.type && partTypes.includes(row.type)` (trả `400 "invalid type"` nếu vi phạm).
   - Nếu `row.status !== "draft"`:
     ```ts
     const updated = await db
       .update(assignmentPrompt)
       .set({ status: "draft" })
       .where(
         and(eq(assignmentPrompt.id, promptId), eq(assignmentPrompt.orgId, orgId)),
       )
       .returning({ id: assignmentPrompt.id });
     if (!updated[0]) {
       return { ok: false, status: 404, error: "prompt not found" };
     }
     ```
   - Nếu `row.status === "draft"` → bỏ qua câu `UPDATE` (no-op idempotent).
   - Kết quả trả về:
     - Nếu `!isLibraryClone && !promptId.startsWith("demo-prompt:")`:
       `{ ok: true, data: { id: promptId, patch: { kind: "prompt-status", id: promptId, status: "draft" } } }`
     - Nếu `isLibraryClone || promptId.startsWith("demo-prompt:")`:
       `{ ok: true, data: { id: promptId } }` (vì `loadSnapshot` không chứa library clone / demo prompt).

3. **Nhánh 2 — Status-only chuyển sang Ready (`isStatusOnly && data.status === "ready"`):**
   - **KHÔNG** đi vào fast-path 5 cột! Chuyển `draft -> ready` (hoặc idempotent khi gửi `{ status: "ready" }`) PHẢI đọc đầy đủ các cột nội dung hiện tại và đi qua toàn bộ block kiểm tra readiness ở dòng `507-526` và `874-1182` (kiểm tra audio listening, classify columns/questions/alts, title, prompt/passage/cueTopic, `effectiveQuestions.length >= 1`, stem/answer/gap blank/mcq/pin/imageUrl, optionBank coverage, writingPrompt).
   - Khi `row.status === "ready"` sẵn rồi (no-op) hoặc sau khi `UPDATE` sang `"ready"` thành công:
     - Nếu `!isLibraryClone && !promptId.startsWith("demo-prompt:")`, vẫn trả patch siêu gọn `{ kind: "prompt-status", id: promptId, status: "ready" }` (không trả full `passage`/`transcript`/`questions` qua wire vì nội dung không đổi).

4. **Nhánh 3 — Cập nhật nội dung / metadata (`!isStatusOnly`):**
   - Đọc đầy đủ cột như hiện tại (chú ý nếu cần trả full `KernelAssignmentPromptRow` ở `.returning()`, giữ chọn lọc cột cần cho validation trước đó và dùng `.update(assignmentPrompt).set(updates).where(...).returning({...allMapPromptRowColumns})` trong cùng 1 round-trip DB).
   - Lưu ý cột `task`, `band`, `level`, `source`, `createdAt`, `libraryRef` cần có trong `.returning({...})` để gọi trực tiếp `mapPromptRow(updatedRow)` ([`assignment-service.ts`](apps/server/src/lib/assignments/assignment-service.ts#L188-L254)).
   - Khi `Object.keys(updates).length === 0` (resend nội dung y hệt): trả `{ ok: true, data: { id: promptId } }` (client có thể no-op hoặc fallback refresh, hoặc nếu select sẵn `task/band/level/source/createdAt` thì không cần refetch).
   - Khi `!isLibraryClone && !promptId.startsWith("demo-prompt:")` và có `updated[0]`:
     `{ ok: true, data: { id: promptId, patch: { kind: "prompt", prompt: mapPromptRow(updated[0]) } } }`.
   - Khi `isLibraryClone || promptId.startsWith("demo-prompt:")`: chỉ trả `{ ok: true, data: { id: promptId } }`.

5. **Kiểm tra callers trên server (`apps/server/src/lib/mcp/server.ts`):**
   - MCP tools `update_assignment_prompt` (`server.ts:812`) và `update_assignment_test` (`server.ts:1050`) chỉ đọc `updated.data.id`, do đó thêm `patch?: KernelWritePatch` trên `AssignmentServiceResult` giữ tương thích 100%.

---

### 2.2. Contract `KernelWritePatch` & Server-Returned Patch Envelopes

#### 2.2.1. Đánh giá và Chốt phạm vi nhóm Vocab Bank cục bộ

Khảo sát toàn bộ 16 action vocab trong [`apps/web/src/lib/repos/kernel.ts`](apps/web/src/lib/repos/kernel.ts#L395-L476) và [`apps/server/src/routes/vocab-teacher.ts`](apps/server/src/routes/vocab-teacher.ts):

- **7 action vocab cục bộ CHỐT bổ sung `patch` ngay trong Giai đoạn 2** (100% deterministic, chỉ cập nhật metadata/xóa trong `vocabGroups`, `vocabDecks`, `vocabSuggestions`, không đụng `wordCount`, không tạo row mới cần sinh `createdAt`/`sourceLibraryDeckId`, không có logic dedup phức tạp):
  1. `rename-vocab-group` (`POST /api/kernel/vocab/groups/rename`, `vocab-teacher.ts:246-315`)
  2. `delete-vocab-group` (`POST /api/kernel/vocab/groups/delete`, `vocab-teacher.ts:322-348`)
  3. `rename-vocab-deck` (`POST /api/kernel/vocab/decks/rename`, `vocab-teacher.ts:412-422` + `updateVocabDeck` tại `vocab-service.ts:1115-1220`)
  4. `move-vocab-decks-group` (`POST /api/kernel/vocab/decks/move-group`, `vocab-teacher.ts:424-443` + `moveVocabDecksToGroup` tại `vocab-service.ts:1228-1314`)
  5. `delete-vocab-deck` (`POST /api/kernel/vocab/decks/delete`, `vocab-teacher.ts:901-973`)
  6. `delete-vocab-decks-bulk` (`POST /api/kernel/vocab/decks/delete-bulk`, `vocab-teacher.ts:975-993` + `deleteVocabDecks` tại `vocab-service.ts:1321-1438`)
  7. `revoke-vocab-suggestion` (`POST /api/kernel/vocab/suggestions/revoke`, `vocab-teacher.ts:1174-1214`)

- **9 action vocab CỐ Ý GIỮ FULL REFETCH:** `create-vocab-group`, `create-vocab-deck`, `upsert-vocab-word`, `remove-vocab-word`, `import-vocab-csv-decks`, `import-vocab-deck-words`, `clone-vocab-library-decks`, `clone-vocab-teacher-decks`, `suggest-vocab-deck` (vì tạo nhiều row mới, đổi `wordCount`, hoặc dedup theo `sourceLibraryDeckId`/`sourceDeckId` cần snapshot chuẩn từ DB).

#### 2.2.2. Định nghĩa `KernelWritePatch` trong `packages/api/src/contracts.ts`

```ts
export type KernelWritePatch =
	| {
			kind: "prompt-status";
			id: string;
			status: "draft" | "ready";
	  }
	| {
			kind: "prompt";
			prompt: KernelAssignmentPromptRow;
	  }
	| {
			kind: "prompt-deleted";
			id: string;
	  }
	| {
			kind: "test-meta";
			id: string;
			title: string;
			description: string | null;
			timeLimitSeconds: number | null;
			collection: string | null;
			testGroup: string | null;
			status: "draft" | "ready" | string;
	  }
	| {
			kind: "test-deleted";
			id: string;
	  }
	| {
			kind: "vocab-group-renamed";
			id: string;
			name: string;
			updatedAt: string;
	  }
	| {
			kind: "vocab-group-deleted";
			id: string;
	  }
	| {
			kind: "vocab-deck-meta";
			id: string;
			title: string;
			groupId: string | null;
			lessonNumber: number | null;
			topic: string | null;
			lang: string;
	  }
	| {
			kind: "vocab-decks-group-moved";
			deckIds: string[];
			groupId: string | null;
	  }
	| {
			kind: "vocab-decks-deleted";
			deckIds: string[];
	  }
	| {
			kind: "vocab-suggestion-revoked";
			id: string;
	  };

export interface CreatedResponse {
	id: string;
	patch?: KernelWritePatch;
}
```

**Cập nhật Zod response schemas đang dùng `.strict()` trong `packages/api/src/contracts.ts`:**
- Tại `contracts.ts:5201-5209` (`vocabDeckBulkGroupResponseSchema`):
  ```ts
  export const vocabDecksGroupMovedPatchSchema = z
  	.object({
  		kind: z.literal("vocab-decks-group-moved"),
  		deckIds: z.array(z.string().min(1)),
  		groupId: z.string().min(1).nullable(),
  	})
  	.strict();

  export const vocabDeckBulkGroupResponseSchema = z
  	.object({
  		updated: z.number().int().min(0),
  		groupId: z.string().min(1).nullable(),
  		patch: vocabDecksGroupMovedPatchSchema.optional(),
  	})
  	.strict();
  ```
- Tại `contracts.ts:5225-5232` (`vocabDeckBulkDeleteResponseSchema`):
  ```ts
  export const vocabDecksDeletedPatchSchema = z
  	.object({
  		kind: z.literal("vocab-decks-deleted"),
  		deckIds: z.array(z.string().min(1)),
  	})
  	.strict();

  export const vocabDeckBulkDeleteResponseSchema = z
  	.object({
  		deleted: z.number().int().min(0),
  		patch: vocabDecksDeletedPatchSchema.optional(),
  	})
  	.strict();
  ```
  (Giữ `.strict()` để `packages/api/src/vocab-contracts.test.ts:1408-1511` vẫn pass nguyên vẹn, đồng thời mở rộng cho test `patch`.)

#### 2.2.3. Bảng ánh xạ Server Endpoint → Patch Payload

| Action | Route Server | Nguồn dữ liệu build `patch` | Response JSON trả về |
| --- | --- | --- | --- |
| `update-assignment-prompt` | `PATCH /api/assignments/prompts/:id`<br>(`routes/assignments/index.ts:212`) | `updateAssignmentPrompt(...)` | Status-only (non-library/non-demo): `{ id, patch: { kind: "prompt-status", id, status } }`<br>Full update (non-library/non-demo): `{ id, patch: { kind: "prompt", prompt } }` |
| `delete-assignment-prompt` | `DELETE /api/assignments/prompts/:id`<br>(`routes/assignments/index.ts:243`) | `deleteAssignmentPrompt(...)` (đã filter `libraryRef IS NULL` & `notLike("demo-prompt:%")`) | `{ id, patch: { kind: "prompt-deleted", id } }` |
| `update-assignment-test` | `PATCH /api/assignments/tests/:id`<br>(`routes/assignments/tests.ts:80`) | `updateAssignmentTest(...)` — mở rộng `.returning({ id, title, description, timeLimitSeconds, collection, testGroup, status })`; bỏ `patch` khi `testId.startsWith("demo-test:")` hoặc `updates` rỗng | `{ id, patch: { kind: "test-meta", id, title, description, timeLimitSeconds, collection, testGroup, status } }` |
| `delete-assignment-test` | `DELETE /api/assignments/tests/:id`<br>(`routes/assignments/tests.ts:100`) | `testId` sau khi `db.batch([deleteParts, deleteTest])` | `{ id: testId, patch: { kind: "test-deleted", id: testId } }` (khi `!testId.startsWith("demo-test:")`) |
| `rename-vocab-group` | `POST /api/kernel/vocab/groups/rename`<br>(`routes/vocab-teacher.ts:246`) | Khởi tạo `const now = new Date();` dùng chung cho `.set({ updatedAt: now })` | `{ id: found.id, patch: { kind: "vocab-group-renamed", id: found.id, name: body.data.name, updatedAt: now.toISOString() } }` |
| `delete-vocab-group` | `POST /api/kernel/vocab/groups/delete`<br>(`routes/vocab-teacher.ts:322`) | `found.id` sau `db.batch([updateDecks, deleteGroup])` | `{ id: found.id, patch: { kind: "vocab-group-deleted", id: found.id } }` |
| `rename-vocab-deck` | `POST /api/kernel/vocab/decks/rename`<br>(`routes/vocab-teacher.ts:412`) | `res.data` trả về từ `updateVocabDeck(...)` (lưu ý `updateVocabDeck` dùng chung với MCP nên giữ trả `{ id, title, groupId, groupName, lessonNumber, topic, lang }`, route gắn `patch`) | `{ id: res.data.id, patch: { kind: "vocab-deck-meta", id: res.data.id, title: res.data.title, groupId: res.data.groupId, lessonNumber: res.data.lessonNumber, topic: res.data.topic, lang: res.data.lang } }` |
| `move-vocab-decks-group` | `POST /api/kernel/vocab/decks/move-group`<br>(`routes/vocab-teacher.ts:424`) | `updatedRows` từ `moveVocabDecksToGroup` (`vocab-service.ts:1292`: `.returning({ id: vocabDeck.id })`) | `{ updated, groupId, patch: { kind: "vocab-decks-group-moved", deckIds: updatedRows.map(r => r.id), groupId } }` |
| `delete-vocab-deck` | `POST /api/kernel/vocab/decks/delete`<br>(`routes/vocab-teacher.ts:901`) | `deck.id` sau `db.batch(...)` | `{ id: deck.id, patch: { kind: "vocab-decks-deleted", deckIds: [deck.id] } }` |
| `delete-vocab-decks-bulk` | `POST /api/kernel/vocab/decks/delete-bulk`<br>(`routes/vocab-teacher.ts:975`) | `deletedDecks` từ `deleteVocabDecks` (`vocab-service.ts:1404`: `.returning({ id: vocabDeck.id })`) | `{ deleted, patch: { kind: "vocab-decks-deleted", deckIds: deletedDecks.map(d => d.id) } }` |
| `revoke-vocab-suggestion` | `POST /api/kernel/vocab/suggestions/revoke`<br>(`routes/vocab-teacher.ts:1174`) | `existing.id` sau `UPDATE vocab_suggestion SET status = 'dismissed'` | `{ id: existing.id, patch: { kind: "vocab-suggestion-revoked", id: existing.id } }` |

**Các test hiện có đang dùng `.toEqual` cứng trên body JSON cần cập nhật khi triển khai Wave 2:**
- `apps/server/src/routes/assignments/prompt-delete.test.ts:174` (`expect(await delRes.json()).toEqual({ id: promptId })`)
- `apps/server/src/routes/assignments/tests.test.ts:774` (`expect(await res.json()).toEqual({ id: promptId })`)
- `apps/server/src/routes/vocab-teacher.test.ts:1941, 2215, 3860, 3886, 4877, 4971, 5062`

---

### 2.3. Hợp đồng `DataProvider` & `createKernelCommandBus`

#### 2.3.1. Parse phòng thủ trong `apps/web/src/lib/repos/kernel.ts`

1. Mở rộng `KernelWriteEnvelope` (`kernel.ts:585-601`) thêm `patch?: KernelWritePatch;`.
2. Thêm hàm `parseKernelWritePatch(raw: unknown): KernelWritePatch | undefined` gọi bên trong `parseWriteEnvelope` (`kernel.ts:603-643`):
   - Kiểm tra `raw` là plain object có `kind` hợp lệ.
   - Validate từng biến thể bằng type guard chặt (không tin dữ liệu mù):
     - `"prompt-status"`: `id` string khác rỗng, `status === "draft" || status === "ready"`.
     - `"prompt"`: `prompt` phải có đủ `id`, `task`, `genre`, `skill`, `part`, `type`, `title`, `band`, `source`, `prompt`, `intro`, `passage`, `transcript`, `cueTopic`, `cuePoints`, `audioName`, `imageUrl`, `note`, `status`, `createdAt` đúng kiểu string, `Array.isArray(prompt.questions)`, `Array.isArray(prompt.optionBank)`, optional `wordBank`/`writing`/`audioUrl`/`hasAudio`/`level`.
     - `"prompt-deleted"`, `"test-deleted"`, `"vocab-group-deleted"`, `"vocab-suggestion-revoked"`: `id` string khác rỗng.
     - `"test-meta"`: `id`, `title`, `status` string, `description`/`collection`/`testGroup` string|null, `timeLimitSeconds` number|null.
     - `"vocab-group-renamed"`: `id`, `name`, `updatedAt` string.
     - `"vocab-deck-meta"`: `id`, `title`, `lang` string, `groupId`/`topic` string|null, `lessonNumber` number|null.
     - `"vocab-decks-group-moved"`: `deckIds` là `string[]`, `groupId` string|null.
     - `"vocab-decks-deleted"`: `deckIds` là `string[]`.
   - Nếu `raw` là `kind` lạ hoặc thiếu field (vd deploy skew giữa FE và BE) → trả `undefined` → bus tự fallback về `refetch()`.

#### 2.3.2. Hàm thuần `applyKernelWritePatch(snapshot: KernelSnapshot, patch: KernelWritePatch): KernelSnapshot | null`

**Nguyên tắc bất biến (Invariant):**
- Cache tại `kernelQueryKey = ["kernel"]` lưu **raw `KernelSnapshot`** (chưa qua `mapKernelSnapshot`). Vì vậy `applyKernelWritePatch` PHẢI thao tác trực tiếp trên `KernelSnapshot`, tạo object top-level mới và mảng collection mới để:
  1. `isSnapshotShape(next)` (`kernel.ts:802-820`) luôn giữ `true` (mọi collection bắt buộc như `assignmentPrompts`, `assignmentTests`, `vocabDecks` luôn là array).
  2. `DataProvider` nhận tham chiếu `snapshot` mới → `useMemo(() => (snapshot ? mapKernelSnapshot(snapshot) : emptyKernelData), [snapshot])` ([`data-provider.tsx`](apps/web/src/lib/data-provider.tsx#L111-L114)) chạy lại `mapAssignmentPrompts`, `mapAssignmentTests`, v.v., đảm bảo không bị stale UI trên mọi màn consume `useData()`.
- **Fail-closed fallback (`return null` → fallback `refetchQueries`):**

| `patch.kind` | Thao tác trên `KernelSnapshot` | Điều kiện trả `null` (fallback full refetch) |
| --- | --- | --- |
| `"prompt-status"` | Map `snapshot.assignmentPrompts`: tìm row `r.id === patch.id`, cập nhật `{ ...r, status: patch.status }` | Không tìm thấy `patch.id` trong `snapshot.assignmentPrompts` |
| `"prompt"` | Map `snapshot.assignmentPrompts`: thay đúng phần tử `r.id === patch.prompt.id` bằng `patch.prompt` | Không tìm thấy `patch.prompt.id` trong `snapshot.assignmentPrompts` (không tự append để tránh lọt library prompt/stale state) |
| `"prompt-deleted"` | `assignmentPrompts: snapshot.assignmentPrompts.filter((r) => r.id !== patch.id)` | Không (idempotent delete) |
| `"test-meta"` | Map `snapshot.assignmentTests`: giữ nguyên `skill` và `parts`, cập nhật `{ ...t, title, description, timeLimitSeconds, collection, testGroup, status }` | Không tìm thấy `patch.id` trong `snapshot.assignmentTests` |
| `"test-deleted"` | `assignmentTests: snapshot.assignmentTests.filter((t) => t.id !== patch.id)` | Không |
| `"vocab-group-renamed"` | Map `(snapshot.vocabGroups ?? [])`: cập nhật `{ ...g, name: patch.name, updatedAt: patch.updatedAt }` | `!Array.isArray(snapshot.vocabGroups)` hoặc không tìm thấy `patch.id` |
| `"vocab-group-deleted"` | Xóa `patch.id` khỏi `vocabGroups` **VÀ** cập nhật mọi `d` trong `vocabDecks` có `d.groupId === patch.id` thành `{ ...d, groupId: null }` (khớp `db.batch` server) | Không |
| `"vocab-deck-meta"` | Map `snapshot.vocabDecks`: cập nhật `{ ...d, title, groupId, lessonNumber, topic, lang }` (giữ nguyên `wordCount`, `classId`, `createdAt`, `sourceLibraryDeckId`, `sourceDeckId`) | Không tìm thấy `patch.id` trong `snapshot.vocabDecks` |
| `"vocab-decks-group-moved"` | Với `movedSet = new Set(patch.deckIds)`: map `snapshot.vocabDecks` cập nhật `{ ...d, groupId: patch.groupId }` | Thiếu bất kỳ `id` nào trong `patch.deckIds` so với `snapshot.vocabDecks` |
| `"vocab-decks-deleted"` | Với `deletedSet = new Set(patch.deckIds)`: lọc khỏi `vocabDecks` **VÀ** lọc mọi item trong `vocabSuggestions` có `deletedSet.has(s.deckId)` (khớp `db.batch` xóa `vocab_suggestion` trên server!) | Không |
| `"vocab-suggestion-revoked"` | `vocabSuggestions: (snapshot.vocabSuggestions ?? []).filter((s) => s.id !== patch.id)` (vì `snapshot.ts:480` chỉ nạp `status = 'pending'`) | Không |

#### 2.3.3. Luồng `createKernelCommandBus` & `DataProvider` Selective Side-Query Invalidation

**Trong [`apps/web/src/lib/repos/kernel.ts`](apps/web/src/lib/repos/kernel.ts#L947-L1146):**
- Cập nhật `KernelCommandBusDeps`:
  ```ts
  export interface KernelCommandBusDeps {
  	postCommand(action: KernelAction): Promise<KernelWriteEnvelope>;
  	refetch(action?: KernelAction): Promise<void>;
  	applyPatch?(
  		action: KernelAction,
  		patch: KernelWritePatch,
  	): boolean | Promise<boolean>;
  	onAuthLost(): void;
  	onRoleBlocked?(reason?: string): void;
  }
  ```
- Trong `runOne(action, options)`:
  1. Giữ nguyên `if (options?.skipRefresh) return { kind: "committed", ...payload };`.
  2. Nếu `envelope.patch !== undefined && deps.applyPatch`:
     ```ts
     const applied = await deps.applyPatch(action, envelope.patch);
     if (applied) {
     	return { kind: "refreshed", ...payload };
     }
     ```
  3. Ngược lại (thiếu `patch` do deploy skew / endpoint không trả patch / `startKernelServer` mặc định trả `{}`, hoặc `applyPatch` trả `false` do cache chưa có snapshot hoặc thiếu target row): chạy vòng retry `for (let attempt = 1; attempt <= REFRESH_ATTEMPTS; attempt++) { await deps.refetch(action); ... }` như hiện tại.
- Trong `refresh()`: gọi `await deps.refetch()` (không truyền `action` → luôn refetch `['kernel']` + invalidate toàn bộ side-query).

**Selective Side-Query Invalidation trong [`apps/web/src/lib/data-provider.tsx`](apps/web/src/lib/data-provider.tsx#L120-L156):**
- Export constant & helper trong `apps/web/src/lib/repos/kernel.ts`:
  ```ts
  export const SIDE_QUERY_EXEMPT_ACTION_TYPES = new Set<KernelAction["type"]>([
  	// Prompt bank
  	"create-assignment-prompt",
  	"update-assignment-prompt",
  	"delete-assignment-prompt",
  	// Test bank
  	"create-assignment-test",
  	"update-assignment-test",
  	"delete-assignment-test",
  	"set-assignment-test-parts",
  	// Vocab bank
  	"create-vocab-group",
  	"rename-vocab-group",
  	"delete-vocab-group",
  	"create-vocab-deck",
  	"rename-vocab-deck",
  	"move-vocab-decks-group",
  	"delete-vocab-deck",
  	"delete-vocab-decks-bulk",
  	"upsert-vocab-word",
  	"import-vocab-csv-decks",
  	"import-vocab-deck-words",
  	"remove-vocab-word",
  	"clone-vocab-library-decks",
  	"clone-vocab-teacher-decks",
  	"suggest-vocab-deck",
  	"revoke-vocab-suggestion",
  	// Comment bank
  	"add-comment-bank",
  ]);

  export function isSideQueryExemptAction(action?: KernelAction): boolean {
  	return action !== undefined && SIDE_QUERY_EXEMPT_ACTION_TYPES.has(action.type);
  }
  ```
- Trong `DataProvider`:
  ```ts
  const invalidateSideQueries = () =>
  	Promise.all([
  		queryClient.invalidateQueries({ queryKey: attendanceBaseQueryKey }),
  		queryClient.invalidateQueries({ queryKey: remindersBaseQueryKey }),
  		queryClient.invalidateQueries({ queryKey: sessionMaterialsAllQueryKey }),
  		queryClient.invalidateQueries({ queryKey: classStudyPacksAllQueryKey }),
  	]);
  ```
  - `applyPatch(action, patch)`:
    ```ts
    const current = queryClient.getQueryData<KernelSnapshot>(kernelQueryKey);
    if (!current || !isSnapshotShape(current)) return false;
    const next = applyKernelWritePatch(current, patch);
    if (!next) return false;
    queryClient.setQueryData<KernelSnapshot>(kernelQueryKey, next);
    if (!isSideQueryExemptAction(action)) {
    	await invalidateSideQueries();
    }
    return true;
    ```
  - `refetch(action)`:
    ```ts
    await queryClient.refetchQueries(
    	{ queryKey: kernelQueryKey, exact: true, type: "all" },
    	{ throwOnError: true },
    );
    if (!isSideQueryExemptAction(action)) {
    	await invalidateSideQueries();
    }
    ```
- **Kiểm chứng tương thích `data-provider.test.tsx`:**
  - `update-class-notes` (`ACTION` ở dòng 27) và `update-class-status` (dòng 294) KHÔNG nằm trong `SIDE_QUERY_EXEMPT_ACTION_TYPES` → tiếp tục invalidate đủ cả 4 key (`attendanceBaseQueryKey`, `remindersBaseQueryKey`, `sessionMaterialsAllQueryKey`, `classStudyPacksAllQueryKey`).
  - `startKernelServer` mặc định trả `200 {}` (không có `patch`) → bus tự fallback về `refetchQueries` → giữ nguyên 100% các test hiện tại của `data-provider.test.tsx`.
  - **Lưu ý phụ (Dashboard listener):** [`apps/web/src/routes/_auth/dashboard.tsx`](apps/web/src/routes/_auth/dashboard.tsx#L80-L105) có `useEffect` theo dõi `dataUpdatedAt` của `['kernel']` để gọi `reminders.refetch()` khi trang Dashboard đang mount. Khi giáo viên thao tác trên `/assignments` hoặc `/vocab`, component Dashboard không mount nên `setQueryData` không kích hoạt refetch reminders thừa; tuy nhiên trong unit test tích hợp, cần nhớ hiệu ứng này nếu mount chung `Dashboard` trong cùng cây component.

---

### 2.4. Lệnh kiểm chứng Phần 2 (Wave 2)

```bash
pnpm --filter @teacher-os/api test
pnpm --filter server exec vitest run src/routes/assignments/ src/routes/vocab-teacher.test.ts
pnpm --filter web exec vitest run src/lib/data-provider.test.tsx src/lib/repos/kernel.transport.test.ts src/lib/repos/kernel.test.ts src/lib/repos/kernel-command.test.ts
```

**Test case mới bắt buộc bổ sung ở Wave 2:**
1. **Server (`apps/server/src/routes/assignments/`):**
   - `updateAssignmentPrompt` với `{ status: "draft" }`: khẳng định fast-path không chạm nội dung blob (`passage`, `questions`, ...), vẫn reject `400 "invalid type"` nếu type không hợp lệ (trừ writing được phép rỗng khi draft), trả `{ id, patch: { kind: "prompt-status", id, status: "draft" } }` cho manual prompt và KHÔNG trả `patch` cho `libraryRef` prompt.
   - `updateAssignmentPrompt` với `{ status: "ready" }` chỉ gửi `{ status: "ready" }`: khẳng định KHÔNG bỏ qua readiness validation (thiếu audio listening / thiếu passage / questions rỗng vẫn trả `400`), và khi hợp lệ trả `{ id, patch: { kind: "prompt-status", id, status: "ready" } }`.
   - Full update prompt trả `{ id, patch: { kind: "prompt", prompt: ... } }` khớp từng field với snapshot; `DELETE` prompt trả `prompt-deleted`; `PATCH`/`DELETE` test trả `test-meta`/`test-deleted`.
2. **Server (`apps/server/src/routes/vocab-teacher.test.ts`):**
   - Verify 7 action vocab cục bộ trả đúng `patch` schema và giữ tương thích schema `.strict()` của bulk move/delete.
3. **Web (`apps/web/src/lib/repos/kernel.transport.test.ts`, `kernel.test.ts`, `data-provider.test.tsx`):**
   - `parseWriteEnvelope` bỏ qua `patch` dị dạng/lạ mà không throw.
   - `applyKernelWritePatch` trả `null` khi thiếu target row (trừ các delete/revoke idempotent), cập nhật đúng `vocabDecks.groupId = null` khi `vocab-group-deleted` và lọc `vocabSuggestions` theo `deckIds` khi `vocab-decks-deleted`.
   - `DataProvider`:
     - Khi server trả `{ id, patch }` hợp lệ: `server.snapshotLoads` giữ nguyên `= 1` (0 lần gọi `GET /api/kernel`), UI cập nhật tức thì qua `useData()`.
     - Khi server trả `{}` (deploy skew) hoặc `patch` tham chiếu `id` chưa có trong cache: fallback gọi `GET /api/kernel` (`snapshotLoads === 2`).
     - Selective invalidation: dispatch `update-assignment-prompt` / `rename-vocab-deck` KHÔNG làm `attendance`, `overdue`, `reminders`, `sessionMaterials`, `classStudyPacks` refetch; ngược lại `update-class-notes` và `update-class-status` VẪN invalidate như cũ.

---

## Phần 3: Security & QA Checklist cho PR 1 (Cookie `api_ctx`)

Bảng nghiệm thu dưới đây dành cho **Trang (Test Architect)** kiểm định PR 1 (`api_ctx` stateless auth-context cookie) trước khi merge hoặc rollout lên staging/production. Mọi tiêu chí `AC-SEC-01` đến `AC-SEC-08` đều là **hard gate** (Fail bất kỳ mục nào → Block merge/deploy).

| ID | Hạng mục & Mốc codebase đối chiếu | Tiêu chí Nghiệm thu Bắt buộc (Pass Criteria) | Kịch bản Kiểm thử (Test Cases) & Bằng chứng cần thu thập |
| --- | --- | --- | --- |
| **AC-SEC-01** | **Domain-Separated HMAC-SHA256 & Constant-Time Verify**<br>Đối chiếu: `apps/server/src/lib/safe-equal.ts`, `BETTER_AUTH_SECRET` | 1. Dùng context/domain-separation tag chính xác `"teacher-os:api-ctx:v1"` khi derive key hoặc tiền tố signing input.<br>2. Tuyệt đối KHÔNG dùng chung raw signature của Better-Auth `session_token` hay các HMAC khác (`leadIpSecret`, webhooks).<br>3. Verify chữ ký bằng constant-time (`crypto.subtle.verify` hoặc `timingSafeEqual` / `safeEqual` kèm guard độ dài trước so sánh).<br>4. Bắt buộc kiểm tra `v === 1`, `Number.isInteger(exp)`, `exp > now`, `exp <= now + 300 + skew`. | - Unit test sửa 1 bit payload / signature, cắt ngắn chữ ký, base64url sai padding, JSON lỗi cú pháp, payload `v !== 1`, payload thiếu trường, hoặc dùng raw HMAC không có `"teacher-os:api-ctx:v1"` → tất cả trả **MISS** (fallback DB, không crash 500).<br>- Inspect code xác nhận không dùng `===` so sánh chữ ký hoặc digest. |
| **AC-SEC-02** | **`session_token` Hash Binding (`th`)**<br>Đối chiếu: `packages/auth/src/index.ts` | 1. Payload `api_ctx` chứa `th` = SHA-256 (base64url) của giá trị cookie `session_token` hiện hành.<br>2. Khi verify, tính `sha256(currentSessionTokenCookie)` và so sánh constant-time với `payload.th`.<br>3. Có `api_ctx` hợp lệ nhưng vắng `session_token` → coi là **không hợp lệ / chưa đăng nhập** (tuyệt đối không xác thực chỉ bằng `api_ctx`). | - Test A: Gửi chỉ `api_ctx` (không có `session_token`) → HTTP 401 + `Set-Cookie` xóa `api_ctx`.<br>- Test B: Giữ `api_ctx` cũ, đổi sang `session_token` khác (kể cả session token khác hợp lệ) → `th` lệch → MISS, xóa `api_ctx` cũ và re-resolve từ DB.<br>- Test C: Cookie `session_token` bị Better-Auth xoay (`replaceSessionTokenCookie`) → `api_ctx` cũ không thể replay với token mới. |
| **AC-SEC-03** | **Staging `cookiePrefix` Isolation (#125)**<br>Đối chiếu: `packages/auth/src/topology.ts:60`, `apps/server/src/index.ts:129-131`, `packages/auth/src/index.ts:894` | 1. Tên cookie `api_ctx` kế thừa `BETTER_AUTH_COOKIE_PREFIX` (`better-auth.api_ctx` mặc định, `teacheros-staging.api_ctx` khi `cookiePrefix="teacheros-staging"`, và tương thích `__Secure-` prefix nếu bật).<br>2. Đọc `Cookie` header bằng parser **exact-name, first-wins** (không dùng `.includes()`, `.endsWith()`, hay regex lỏng dễ khớp nhầm tiền tố).<br>3. Không bị prod cookie trên parent domain (`.domain`) che khuất staging cookie. | - Test gửi header chứa đồng thời `better-auth.session_token=...; better-auth.api_ctx=...; teacheros-staging.session_token=...; teacheros-staging.api_ctx=...` tới app cấu hình `cookiePrefix: "teacheros-staging"` → phải chỉ đọc/verify/xóa cặp `teacheros-staging.*`.<br>- Test đặt cookie `teacheros-staging.api_ctx` đứng **sau** một cookie giả có tên trùng suffix (vd `evil_teacheros-staging.api_ctx`) → exact-name parser vẫn bỏ qua cookie giả và lấy đúng exact name. |
| **AC-SEC-04** | **Thu hồi tức thời trên Auth Mutations & Auth Failures**<br>Đối chiếu: `apps/server/src/app.ts:522-523`, `packages/auth/src/index.ts` | Phải phát `Set-Cookie` xóa `api_ctx` (`Max-Age=0` hoặc `Expires=Thu, 01 Jan 1970 00:00:00 GMT` kèm đủ `Path=/`, `HttpOnly`, `Secure`, `SameSite=None`, và `Domain` khớp `COOKIE_DOMAIN`) ngay trên:<br>- `/api/auth/sign-out`<br>- `/api/auth/reset-password` (và biến thể path)<br>- `/api/auth/change-password`<br>- `/api/auth/update-user`<br>- `/api/auth/verify-email`<br>- `/api/auth/revoke-session`, `/api/auth/revoke-sessions`, `/api/auth/revoke-other-sessions`<br>- `/api/auth/get-session` khi response trả `null` hoặc `401`<br>- Mọi `/api/*` khi auth fail (`401`, `403` role/allowlist block, hoặc verify `api_ctx` thất bại). | - Chạy integration test cho từng endpoint auth trong danh sách: assert header `Set-Cookie` chứa `<prefix>.api_ctx=;` và `Max-Age=0` (hoặc `Expires=...1970`) + đúng `Domain` khi `COOKIE_DOMAIN` được bật.<br>- Test replay cookie `api_ctx` cũ sau `sign-out` / `revoke-session`: vì `session_token` đã bị xóa/hết hạn trong DB và cookie trình duyệt bị clear, request với `api_ctx` mất cặp `session_token` phải `401`. |
| **AC-SEC-05** | **Bypass Endpoint Nhạy Cảm & Live In-RAM Checks**<br>Đối chiếu: `apps/server/src/app.ts:315-360, 523, 550`, `apps/server/src/routes/mcp-tokens.ts`, `apps/server/src/lib/require-admin.ts:28-49` | 1. **Luôn đi thẳng DB (KHÔNG dùng `api_ctx` cache):** `/api/auth/*`, `/api/mcp-tokens` (và `/api/mcp-tokens/*`), và `/mcp` (dùng Bearer PAT).<br>2. **Live authorization checks trong RAM kể cả khi `api_ctx` cache hit:**<br>   - `deps.teacherEmails` (gỡ email khỏi mảng live → lập tức `403 ACCOUNT_TEACHER_NOT_ALLOWED`)<br>   - `deps.adminEmails` (gỡ email khỏi mảng live → lập tức `403 ACCOUNT_NOT_ADMIN`)<br>   - `emailVerified === true` (unverified bị chặn ở teacher/student/admin theo đúng rule hiện hành)<br>   - Role isolation (`student` / `admin` bị chặn trên teacher `/api/*`, `teacher` / `admin` bị chặn trên `/api/student/*`, non-`admin` bị chặn trên `/api/admin/*`, `canAccessFinance`, `canPublishGrade`). | - Test gọi `GET /api/mcp-tokens` hoặc `POST /api/mcp-tokens` với cookie `api_ctx` hợp lệ nhưng session đã bị xóa trong DB → PHẢI trả `401` (chứng minh không tin cache).<br>- Test cấp `api_ctx` hợp lệ cho teacher/admin, sau đó mutate `deps.teacherEmails` / `deps.adminEmails` (bỏ email đó ra) rồi gửi lại request kèm `api_ctx` → PHẢI trả `403` ngay lập tức (không đợi hết TTL 300s). |
| **AC-SEC-06** | **Thuộc tính Cookie, Redaction & Anti-Edge-Caching**<br>Đối chiếu: `packages/auth/src/index.ts:876-880`, `apps/server/src/log-redaction.ts` | 1. `Set-Cookie` luôn đặt: `HttpOnly; SameSite=None; Secure; Path=/; Max-Age=300` (và `Domain` khi có `COOKIE_DOMAIN`).<br>2. Không rò rỉ `BETTER_AUTH_SECRET`, raw `session_token`, raw `api_ctx`, `email`, `userId`, `orgId` vào `console.log`/`console.error` hay header `Server-Timing`.<br>3. Response có `Set-Cookie: ...api_ctx=...` không bao giờ mang `Cache-Control: public` (phải là `private`/`no-store`, và media route giữ `Vary: Cookie`). | - Assert exact cookie attributes từ `res.headers.getSetCookie()` trong cả luồng cấp mới lẫn xóa.<br>- Spy `console.log`/`console.error` và inspect `Server-Timing` header: không có token, email, UUID user/org, hay secret xuất hiện.<br>- Assert `Cache-Control` trên response chứa `Set-Cookie`. |
| **AC-SEC-07** | **DB Query Count = 0 khi Cache Hit**<br>Đối chiếu: `bootstrapMiddleware` (`app.ts:293-394`), `student.ts:684-729`, `require-admin.ts:22-70` | Với instrumented `libsql`/DB client và spy `getSessionUser`:<br>- **Teacher `/api/*` (`bootstrapMiddleware`):** Request 1 (miss) gọi DB lấy session + `membership` và phát `api_ctx`; Request 2 (hit) có **0 DB queries** cho auth + bootstrap (`membership`) và gắn đúng `kernelCtx` (`orgId`, `userId`, `role`).<br>- **Student `/api/student/*`:** Request 2 (hit) có **0 Better-Auth session DB queries** (nếu Phase 1 cache cả `studentCtx` cần chứng minh thêm org-isolation theo mục `AC-SEC-08`).<br>- **Admin `/api/admin/me` & `/api/admin/*`:** Request 2 (hit) có **0 DB queries** (lưu ý `createAdminMeRoutes` gọi `deps.getSessionUser` ở cả middleware lẫn handler `/me`, đều phải hit cache 0 DB). | - Viết test đếm chính xác `dbExecuteCount` và `authGetSessionCalls` cho Request 1 (warm-up) vs Request 2 (cache hit) trên cả 3 surface: Teacher (`/api/kernel` hoặc `/api/dashboard/reminders`), Student (`/api/student/me` hoặc `/api/student/orgs`), Admin (`/api/admin/me`).<br>- Assert `dbAuthQueriesOnHit === 0` và payload HTTP giữa Request 1 và Request 2 giống hệt nhau. |
| **AC-SEC-08** | **Isolate Safety, Multi-Org & Cửa sổ TTL cứng 300s**<br>Đối chiếu: `packages/auth/src/index.ts:212`, `apps/server/src/routes/student.ts:268-330` | 1. Không lưu session/user context vào biến global/module-level trong Worker isolate (tránh leak chéo request đồng thời).<br>2. TTL cứng `300s`: không tự gia hạn `exp` vô hạn trên các `/api/*` request nếu chưa re-verify DB.<br>3. Nếu `api_ctx` có mang `studentCtx`/org thì header `x-student-org-id` hoặc query `?org=` đổi sang org khác (hoặc org lạ) phải miss/từ chối `403 STUDENT_ORG_MISMATCH`, tuyệt đối không phục vụ nhầm org cũ. | - Test gửi đồng thời 2 request từ User A và User B qua `Promise.all` → không cross-contamination.<br>- Test giả lập đồng hồ vượt `now + 301_000` (`exp` hết hạn) → phải miss, query lại DB và cấp cookie mới.<br>- Test multi-org trên student: chuyển `x-student-org-id` từ `org-1` sang `org-2` và `org-foreign` → trả đúng dữ liệu `org-2` và `403` cho `org-foreign`. |

---

## Thứ tự triển khai & Kế hoạch kiểm định Wave 2

1. **Wave 2 — Hải (Developer) triển khai trên worktree `/data/projects/teacher-os-perf-api-phase2` (nhánh `perf/api-phase-2-sql-indexes-cache-patch`):**
   - **Bước 2.1 (DB & Migration):** Sửa 6 file schema trong `packages/db/src/schema/` (`quiz-attempt.ts`, `assignment-test.ts`, `class-assignment.ts`, `study-pack.ts`, `assignment-prompt.ts`, `student.ts`), tạo `0137_api_perf_total_questions_and_indexes.sql`, cập nhật `_journal.json` (`when: 1797676800000`) & `0137_snapshot.json`, sửa `readiness.test.ts` + viết `api-perf-phase2-migration.test.ts`.
   - **Bước 2.2 (Server Reads & Writes):** Cập nhật `totalQuestions` tại 3 điểm ghi (`student.ts`, `student-practice.ts`, `grading.ts`), short-circuit tại 3 điểm đọc (`snapshot.ts`, `grading.ts`, `study-pack-assign.ts`), và `likely(library_ref IS NULL)` tại `snapshot.ts:409` + `assignment-service.ts:1381`.
   - **Bước 2.3 (Contracts, Fast-Path & Patch Envelopes):** Thêm `KernelWritePatch` + schema vào `packages/api/src/contracts.ts`, triển khai fast-path + patch trong `assignment-service.ts`, `routes/assignments/index.ts`, `routes/assignments/tests.ts`, `routes/vocab-teacher.ts`, `lib/vocab/vocab-service.ts`; cập nhật các test `.toEqual` và bổ sung test fast-path + patch envelopes.
   - **Bước 2.4 (Web Cache Patching & Selective Invalidation):** Cập nhật `parseWriteEnvelope`, `applyKernelWritePatch`, `SIDE_QUERY_EXEMPT_ACTION_TYPES`, `createKernelCommandBus` trong `apps/web/src/lib/repos/kernel.ts` và `DataProvider` trong `apps/web/src/lib/data-provider.tsx`; bổ sung test unit + component (`kernel.transport.test.ts`, `kernel.test.ts`, `data-provider.test.tsx`).
   - **Bước 2.5 (Typecheck & Full Test Suite):** Chạy `pnpm check-types` và toàn bộ test package `api`, `db`, `server`, `web`.

2. **Wave 2 — Trang (Test Architect) kiểm định:**
   - Nghiệm thu PR 1 (`api_ctx`) đối chiếu đủ **8 tiêu chí `AC-SEC-01` .. `AC-SEC-08`** ở Phần 3 và xác nhận bằng chứng DB query count = 0.
   - Nghiệm thu PR 2 (`perf/api-phase-2-sql-indexes-cache-patch`) về tính chính xác của migration `0137`, `EXPLAIN QUERY PLAN`, deploy-skew fallback, và không rò rỉ stale cache trên UI.
