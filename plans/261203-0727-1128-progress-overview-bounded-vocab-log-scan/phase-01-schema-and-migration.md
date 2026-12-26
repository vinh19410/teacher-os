# Phase 01 — Schema & Additive Migration 0111

Status: Done

## Goal

Thêm index cộng thêm không duy nhất `vocab_review_log_student_deck_reviewed_idx` trên `(student_id, deck_id, reviewed_at)` vào `vocabReviewLog`, sinh migration `0111` bằng Drizzle, và thêm test diễn tập migration + `EXPLAIN QUERY PLAN` + `/readyz`.

## Files to Create or Modify

- `packages/db/src/schema/vocab.ts`
- `packages/db/src/migrations/0111_vocab_review_log_student_deck_reviewed_idx.sql`
- `packages/db/src/migrations/meta/0111_snapshot.json`
- `packages/db/src/migrations/meta/_journal.json`
- `packages/db/src/schema/vocab.test.ts`
- `apps/server/src/readiness.test.ts`

## Tasks & Steps

### Task 1.1 — Add composite index to `vocabReviewLog` schema and generate migration 0111
- **Goal:** Bảng `vocab_review_log` giữ nguyên index `vocab_review_log_student_reviewed_idx` và có thêm index `vocab_review_log_student_deck_reviewed_idx (student_id, deck_id, reviewed_at)` qua migration `0111`.
- **Target files and symbols:**
  - `packages/db/src/schema/vocab.ts` (`vocabReviewLog` index builder, dòng ~201–206)
  - `packages/db/src/migrations/0111_vocab_review_log_student_deck_reviewed_idx.sql`
  - `packages/db/src/migrations/meta/_journal.json`
  - `packages/db/src/migrations/meta/0111_snapshot.json`
- **Steps:**
  1. Trong `packages/db/src/schema/vocab.ts`, giữ nguyên `index("vocab_review_log_student_reviewed_idx").on(table.studentId, table.reviewedAt)` và thêm `index("vocab_review_log_student_deck_reviewed_idx").on(table.studentId, table.deckId, table.reviewedAt)` ngay bên dưới.
  2. Chạy `pnpm --filter @teacher-os/db exec drizzle-kit generate --name vocab_review_log_student_deck_reviewed_idx`.
  3. Đọc file SQL vừa sinh (`0111_vocab_review_log_student_deck_reviewed_idx.sql`) và xác nhận chỉ chứa duy nhất 1 lệnh `CREATE INDEX \`vocab_review_log_student_deck_reviewed_idx\` ON \`vocab_review_log\` (\`student_id\`,\`deck_id\`,\`reviewed_at\`);`.
- **Success criteria:** Migration `0111` chỉ thêm 1 non-unique index, không tạo lại bảng hay sửa index cũ.
- **Verify:** `cat packages/db/src/migrations/0111_vocab_review_log_student_deck_reviewed_idx.sql` exits 0 và khớp đúng 1 lệnh `CREATE INDEX`.

### Task 1.2 — Add migration rehearsal and EXPLAIN QUERY PLAN tests in `vocab.test.ts`
- **Goal:** Diễn tập migration `0111` trên DB có dữ liệu sẵn và xác nhận SQLite sử dụng `COVERING INDEX` cho cả 3 mẫu truy vấn mới.
- **Target files and symbols:** `packages/db/src/schema/vocab.test.ts`.
- **Steps:**
  1. Thêm `describe("vocab_review_log_student_deck_reviewed_idx migration 0111 (#1128)", ...)` vào cuối `packages/db/src/schema/vocab.test.ts`.
  2. Test 1: chạy mọi migration trước `0111_`, chèn bản ghi mẫu vào `organization`, `student`, `vocab_review_log`, chạy `0111_`, kiểm tra dòng `vocab_review_log` giữ nguyên và `sqlite_master` có cả `vocab_review_log_student_reviewed_idx` lẫn `vocab_review_log_student_deck_reviewed_idx`.
  3. Test 2: trên DB đã migrate đủ, chạy `EXPLAIN QUERY PLAN` cho:
     - correlated deck `max(reviewed_at)` -> chứa `COVERING INDEX vocab_review_log_student_deck_reviewed_idx`, không chứa `SCAN vocab_review_log`.
     - correlated student `max(reviewed_at)` -> chứa `COVERING INDEX vocab_review_log_student_reviewed_idx`, không chứa `SCAN vocab_review_log`.
     - `WITH RECURSIVE` `json_each` + `EXISTS` streak query -> chứa `COVERING INDEX vocab_review_log_student_reviewed_idx`, không chứa `SCAN vocab_review_log`.
- **Success criteria:** Toàn bộ test trong `vocab.test.ts` pass 100%.
- **Verify:** `pnpm --filter @teacher-os/db exec vitest run src/schema/vocab.test.ts` exits 0.

### Task 1.3 — Update `/readyz` readiness regression tests
- **Goal:** Bảo đảm `/readyz` phát hiện thiếu `vocab_review_log_student_deck_reviewed_idx` và vẫn nằm dưới giới hạn 100 bind vars của D1.
- **Target files and symbols:** `apps/server/src/readiness.test.ts`.
- **Steps:**
  1. Trong test `"probe query stays within Cloudflare D1's 100 bound-parameter limit"`, thêm `expect(names).toContain("vocab_review_log_student_deck_reviewed_idx");`.
  2. Thêm test `"vocab_review_log_student_deck_reviewed_idx absent is not ready"` chạy `DROP INDEX vocab_review_log_student_deck_reviewed_idx` và assert status `503`, body `'{"ok":false}'`.
- **Success criteria:** Tất cả test `/readyz` pass 100%.
- **Verify:** `pnpm --filter server exec vitest run src/readiness.test.ts` exits 0.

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
