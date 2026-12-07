# Phase 1: D1 Migration `0125` & Student Vocab UI Cleanup

## Goal
Làm sạch dữ liệu `vocab_word.example` bị dính tiền tố `Paraphrase:` + thẻ kỹ năng qua migration `0125_clean_paraphrase_vocab_examples.sql`, và bỏ nhãn `"Ví dụ"` / `"Ví dụ:"` cùng định dạng phòng thủ trên 4 màn hình từ vựng học viên.

## Tasks & Steps

### Task 1.1 — Red test cho migration `0125_clean_paraphrase_vocab_examples.sql`
- Goal: Tạo test kiểm chứng toàn bộ case chuyển đổi, giữ nguyên dòng không liên quan, idempotency, và chuỗi Drizzle `_journal.json` / `0125_snapshot.json`.
- Target files and symbols: `apps/server/src/vocab-paraphrase-example-migration.test.ts`
- Steps:
  1. Dựng in-memory libsql client, apply các migration đến `0124_rename_study_packs_to_self_study_plan.sql`, seed org + `vocab_deck` + các dòng `vocab_word` đại diện cho toàn bộ case (`(Reading)`, `(Listening)`, `(Basic Listening)`, `(Writing)`, `(Speaking)`, ngoặc nội dung như `encouraged (strongly)`, `Helen Tungate (a scientist)`, chữ hoa/thường/khoảng trắng, không có thẻ kỹ năng, giá trị rỗng sau strip thành `NULL`, và các dòng control không khớp).
  2. Apply `0125_clean_paraphrase_vocab_examples.sql`, kiểm tra giá trị mới, `updated_at` chỉ tăng trên dòng đổi, và chạy lại lần 2 để kiểm tra idempotency.
  3. Kiểm tra kích thước statement `< 50_000` bytes, `meta/_journal.json`, `meta/0125_snapshot.json` nối `prevId` từ `0124_snapshot.json`, và `migrate(db, { migrationsFolder })`.
- Success criteria: File test chạy và fail đúng kỳ vọng (Red) vì chưa có `0125_`.
- Verify: `pnpm --filter server test -- src/vocab-paraphrase-example-migration.test.ts` exits non-zero (Red phase: missing `0125_`).

### Task 1.2 — Viết migration `0125_clean_paraphrase_vocab_examples.sql` và Drizzle metadata
- Goal: Tạo SQL migration forward-only idempotent cùng `_journal.json` và `0125_snapshot.json`.
- Target files and symbols: `packages/db/src/migrations/0125_clean_paraphrase_vocab_examples.sql`, `packages/db/src/migrations/meta/_journal.json`, `packages/db/src/migrations/meta/0125_snapshot.json`
- Steps:
  1. Viết 1 statement `WITH paraphrase_candidates AS (...), cleaned_examples AS (...) UPDATE vocab_word ... WHERE vocab_word.id = cleaned_examples.id AND vocab_word.example IS NOT cleaned_examples.new_example;`.
  2. Cập nhật `meta/_journal.json` với `idx: 125`, `tag: "0125_clean_paraphrase_vocab_examples"`, `when: 1796654000000`, `breakpoints: true`.
  3. Tạo `meta/0125_snapshot.json` sao chép `0124_snapshot.json` với `prevId = snap124.id` và `id = crypto.randomUUID()`.
- Success criteria: Tất cả test trong `vocab-paraphrase-example-migration.test.ts` pass xanh.
- Verify: `pnpm --filter server test -- src/vocab-paraphrase-example-migration.test.ts` exits 0.

### Task 1.3 — Red tests cho `formatVocabExample` và 4 component học viên
- Goal: Khóa hành vi bỏ nhãn `"Ví dụ"` / `"Ví dụ:"` và lọc phòng thủ `Paraphrase:` + thẻ kỹ năng qua unit test TDD.
- Target files and symbols: `apps/student/src/components/vocab/vocab-example.test.ts`, `apps/student/src/components/vocab/vocab-session-view.test.tsx`, `apps/student/src/components/vocab/vocab-group-detail-view.test.tsx`
- Steps:
  1. Tạo `vocab-example.test.ts` kiểm tra đủ biến thể `formatVocabExample`.
  2. Cập nhật `vocab-session-view.test.tsx` (kiểm tra không còn text `Ví dụ` / `Ví dụ:` ở `LearnIntroCard`, `PromptSelfCheck`, `VocabFeedbackPanel`; thêm test với dữ liệu `Paraphrase: see / hear a fire (Reading)` và `encouraged (strongly) (Reading)`).
  3. Cập nhật `vocab-group-detail-view.test.tsx` cho `VocabDeckDetailPage`.
- Success criteria: Test fail đúng kỳ vọng (Red) trước khi sửa code UI.
- Verify: `pnpm --filter student test -- src/components/vocab/vocab-example.test.ts src/components/vocab/vocab-session-view.test.tsx src/components/vocab/vocab-group-detail-view.test.tsx` exits non-zero.

### Task 1.4 — Implement `formatVocabExample` và cập nhật 4 component học viên + `CHANGELOG.md`
- Goal: Hoàn thiện code UI và pass toàn bộ unit test `student`.
- Target files and symbols:
  - `apps/student/src/components/vocab/vocab-example.ts` (`formatVocabExample`)
  - `apps/student/src/components/vocab/vocab-session-view.tsx` (`LearnIntroCard`)
  - `apps/student/src/components/vocab/prompt-self-check.tsx` (`PromptSelfCheck`)
  - `apps/student/src/components/vocab/vocab-feedback-panel.tsx` (`VocabFeedbackPanel`)
  - `apps/student/src/routes/_auth/practice/vocabulary/$deckId.tsx` (`VocabDeckDetailPage`)
  - `CHANGELOG.md`
- Steps:
  1. Tạo `vocab-example.ts` export `formatVocabExample`.
  2. Cập nhật 4 file component/route học viên để gọi `formatVocabExample` và bỏ hoàn toàn nhãn `"Ví dụ"` / `"Ví dụ:"`.
  3. Bổ sung mục `### Changed` dưới `## 2026-12-07` trong `CHANGELOG.md`.
- Success criteria: Toàn bộ unit test `student` pass, không còn `"Ví dụ"` ở 4 surface học viên.
- Verify: `pnpm --filter student test -- src/components/vocab/vocab-example.test.ts src/components/vocab/vocab-session-view.test.tsx src/components/vocab/vocab-group-detail-view.test.tsx` exits 0.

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
