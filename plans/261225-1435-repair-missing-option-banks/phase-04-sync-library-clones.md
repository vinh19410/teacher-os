---
phase: 4
title: "Chẩn đoán và đồng bộ an toàn bản sao thư viện thiếu bank"
status: completed
priority: P1
effort: "3h"
dependencies: [2]
---

# Phase 4: Chẩn đoán và đồng bộ an toàn bản sao thư viện thiếu bank

## Goal
Mở rộng `missing-option-banks` (audit + CLI + workflow + tests) để chẩn đoán trạng thái nguồn của các bản sao thư viện (`library_clone` và `superseded`) bị thiếu/placeholder bank và cung cấp đường sửa nhắm đích theo `ref`, CAS đơn nguyên trên D1 REST, chỉ đồng bộ từ `study_pack_exercise` đã sạch khi mọi bất biến tương thích với `assignment_prompt.questions` lẫn toàn bộ `quiz_attempt.questions_snapshot` đều thoả. Giữ nguyên `apps/server/src/routes/admin-library.ts` (không nới `promptAttemptGuardSql` của #1264), 0 DB migration, 0 ghi `quiz_attempt`.

## Tasks

### Task 4.1 — Mở rộng audit chẩn đoán nguồn thư viện và bộ đồng bộ CAS
- **Goal:** `auditMissingOptionBanks` báo cáo `source_state`, `syncable`, `sync_blocker` cho clone thư viện và `formatMissingBankAudit` tách biệt số lượng đề org vs đề thư viện đang giao; thêm `parseSyncLibraryRefs`, `buildLibrarySyncPlan`, `formatLibrarySyncPlan`, `applyLibrarySyncPlan`, `parseLibrarySyncBackup`, `buildLibrarySyncRollbackPlan`, `formatLibrarySyncRollbackPlan`, `applyLibrarySyncRollbackPlan`.
- **Target files and symbols:** `packages/db/src/audit/missing-option-banks.ts` (imports `answerKindByType` từ `@teacher-os/api/contracts`, `ALT_SEPARATOR` từ `@teacher-os/api/lib/grade-quiz`; các type `LibrarySyncSourceState`, `LibrarySyncBlocker`, `LibrarySyncPreimage`, `LibrarySyncBackupFile`, `LibrarySyncPlanItem`, `LibrarySyncRollbackItem`; helper `parseLibraryRef`, `extractAudioName`, `evaluateLibraryCloneSync`, `checkQuestionsCompatible`, `countAssignedLibraryMissing`).
- **Steps:**
  1. Thêm parse `library_ref` chuẩn hoá (tách hậu tố `@superseded:<id>` và khớp `^(library_exercise|library_test_part):(.+)$`).
  2. Tải `study_pack_exercise` nguồn và toàn bộ `quiz_attempt.questions_snapshot` + `qa.option_bank_snapshot` gắn với prompt (qua cả `class_assignment` lẫn `assignment_test_part`, kèm `part_count > 1` để phát hiện đề practice nhiều phần; mọi truy vấn `IN` chia chunk `ID_CHUNK_SIZE = 80`). Đếm `frozen_bank_attempts` (các attempt có `option_bank_snapshot` parse ra JSON hợp lệ) để báo cáo nhưng **không chặn sync**.
  3. Sửa bug ở `classifyBank` (`missing-option-banks.ts:182`): truyền tham số thứ 4 `bank` vào `libraryOptionBankKindFor(skill, question.type ?? type, [], bank)` để bắt đúng lỗi `placeholder_bank`/`invalid_bank` trên `reading/summary` và `listening/summary|flow`.
  4. Cài đặt `evaluateLibraryCloneSync` kiểm tra đầy đủ theo thứ tự: `unsupported_source`, `source_missing`, `source_not_ready`, `source_broken`, `clone_not_ready`, `skill_mismatch`, `group_coverage_mismatch`, `question_count_mismatch`, `type_fallback_mismatch`, `answer_mismatch`, `snapshot_mismatch` (kể cả khi `part_count > 1`, JSON corrupt, hoặc lệch `mcq_many`/`shadowing`/`classify`/`answerSet`). Dùng parser JSON strict cho `questions_snapshot`/`groups`. Cho phép câu `b05` (`features` → `info`) và câu `b13` legacy (`shortans` → `features`) khi đáp án chính khớp sau normalize và nhãn nằm trong bank nguồn.
  5. Mở rộng `formatMissingBankAudit` thêm `assigned library prompts missing a visible bank: N`, `frozen_bank_attempts=<N>`, và các enum `source_state=... syncable=yes|no [sync_blocker=...]` mà không lộ `library_ref`, `org_id`, raw `id`, `passage`, `questions`, hay `answer`.
  6. Cài đặt `buildLibrarySyncPlan` (CAS một câu `UPDATE` đơn nguyên cập nhật đúng 16 cột do `study_pack_exercise` sở hữu, bảo toàn `image_url` không rỗng theo #1241, giữ nguyên `word_bank`/`writing_*`/`source`/`prompt`/`cue_*`, dùng `IS` cho cột nullable, kèm subquery `EXISTS` kiểm `study_pack_exercise` `updated_at`/`status`/`option_bank`/`groups` và count guard cho `quiz_attempt`, idempotent `action=unchanged`, từ chối ghi đè clone khoẻ khác nguồn) và `applyLibrarySyncPlan` (re-read verify toàn bộ cột + `classifyMissingBank === null`, báo rõ entry đã ghi khi lỗi giữa chừng).
  7. Cài đặt `parseLibrarySyncBackup`, `buildLibrarySyncRollbackPlan`, `formatLibrarySyncRollbackPlan`, `applyLibrarySyncRollbackPlan` phục vụ `--backup-file` local (`flag: "wx"`, `mode: 0o600`, ghi trước khi apply).
- **Success criteria:** Tất cả scenario `b05`, `b13`, `@superseded:`, custom `image_url`, mọi `sync_blocker`, idempotency, CAS conflict, partial D1 failure và redaction hoạt động đúng.
- **Verify:** `pnpm --filter @teacher-os/db exec vitest run src/audit/missing-option-banks.test.ts` exits 0 và toàn bộ test case pass.

### Task 4.2 — Thêm mode CLI và gate production cho đồng bộ thư viện
- **Goal:** CLI `repair-missing-option-banks.ts` hỗ trợ `sync-library-dry-run`, `sync-library-apply` và `sync-library-rollback` (local `--backup-file`), bắt buộc xác nhận `prod` cho mọi mode ghi.
- **Target files and symbols:** `packages/db/scripts/repair-missing-option-banks.ts` (`MODES`, `RepairOptionBanksArgs`, `parseRepairOptionBanksArgs`, `runRepairOptionBanksCli`, `USAGE_TEXT`).
- **Steps:**
  1. Mở rộng `MODES` và thêm parse `--backup-file <path>`.
  2. Chặn `--backup-file` ngoài `sync-library-apply`/`sync-library-rollback`, bắt buộc `--backup-file` với `sync-library-rollback`, và ép `--allow-prod --confirm-prod prod` cho cả 4 mode ghi (`apply`, `rollback`, `sync-library-apply`, `sync-library-rollback`).
  3. Đọc `SYNC_LIBRARY_REFS` cho `sync-library-dry-run`/`sync-library-apply` (không echo lại input sai khi parse lỗi); in nhắc nhở D1 Time Travel trước khi ghi trên D1; ghi preimage JSON (`flag: "wx"`, `mode: 0o600`) trước khi apply nếu truyền `--backup-file`.
- **Success criteria:** Không thể ghi prod thiếu xác nhận; không in secret hay dữ liệu bài đọc ra stdout.
- **Verify:** `pnpm --filter @teacher-os/db exec vitest run src/audit/missing-option-banks.test.ts` exits 0 (bao gồm các test `parseRepairOptionBanksArgs`).

### Task 4.3 — Cập nhật workflow thủ công và CI safety gate
- **Goal:** Workflow public `.github/workflows/repair-missing-option-banks.yml` cho phép chạy `sync-library-dry-run` / `sync-library-apply` với `sync_refs` qua `env:` mà không thêm artifact, secret hay mode rollback lộ nội dung.
- **Target files and symbols:** `.github/workflows/repair-missing-option-banks.yml`, `scripts/ci-workflow.test.mjs`.
- **Steps:**
  1. Thêm `sync-library-dry-run` và `sync-library-apply` vào `inputs.mode.options` (giữ `default: audit`).
  2. Thêm input `sync_refs` (default `""`) và truyền `SYNC_LIBRARY_REFS: ${{ inputs.sync_refs }}` trong `env:`.
  3. Mở rộng điều kiện kiểm tra `CONFIRM_PROD != "prod"` để chặn `sync-library-apply` chưa xác nhận trên `prod`.
  4. Không thêm `sync-library-rollback`, `--backup-file`, `actions/upload-artifact` hoặc secret mới.
  5. Cập nhật test `"repair-missing-option-banks.yml is manual, defaults to a read-only audit, and gates prod writes"` trong `scripts/ci-workflow.test.mjs` để assert cả 3 mode ghi trên CI (`apply`, `rollback`, `sync-library-apply`) đều bị chặn bởi `CONFIRM_PROD != "prod"`, `SYNC_LIBRARY_REFS` đi qua `env:`, và workflow không chứa `sync-library-rollback` hay `--backup-file`.
- **Success criteria:** Test CI workflow safety pass 100%.
- **Verify:** `node --test scripts/ci-workflow.test.mjs` exits 0.

### Task 4.4 — Viết test tái lập `b05`/`b13` (DB audit + server review) và cập nhật `AGENTS.md`
- **Goal:** Có test TDD bao phủ toàn bộ contract DB + kiểm chứng read/render/grading phía server (`applyOptionBankSnapshot`, `buildQuizPartsFromGroups`, `gradeQuiz`) cho `b05`/`b13` sau khi sync; cập nhật mục `#1348` trong `AGENTS.md`.
- **Target files and symbols:** `packages/db/src/audit/missing-option-banks.test.ts`, `apps/server/src/lib/quiz-review.test.ts`, `AGENTS.md`.
- **Steps:**
  1. Viết test đỏ trước trong `missing-option-banks.test.ts`, xác nhận fail trước khi sửa code ở Task 4.1–4.2.
  2. Bổ sung 2 case rõ ràng trong `apps/server/src/lib/quiz-review.test.ts`:
     - Khi `optionBankSnapshot` là `null`: `applyOptionBankSnapshot` merge đủ 3 `liveGroups` (`b05`: `g1` = `Paragraph A–G`, không lỗi thiếu bank; `b13`: `g2` = 7 tổ chức), `gradeQuiz` giữ nguyên điểm.
     - Khi `optionBankSnapshot` là JSON non-null không có `groups` (ví dụ `{"optionBank":["Paragraph A",...,"Paragraph G"]}`): `applyOptionBankSnapshot` giữ nguyên snapshot đóng băng (`groups: []`), không merge `liveGroups`.
     - Ghi chú hành vi UI thực tế: trên `b05`, `Paragraph A–G` là positional bank nên ẩn text list (chỉ hiện pill A–G); trên `b13`, nếu snapshot giữ `shortans` ở Q6–Q9 thì vẫn render ô text (nhưng vẫn chấm đúng), còn attempt mới nhận pill `features`.
  3. Cập nhật mục `#1348` trong `AGENTS.md` (chỉ sau khi có counsel từ `kongming`).
- **Success criteria:** Toàn bộ test, lint, và typecheck pass không lỗi.
- **Verify:** `pnpm --filter @teacher-os/db exec vitest run src/audit/missing-option-banks.test.ts && pnpm --filter server exec vitest run src/lib/quiz-review && node --test scripts/ci-workflow.test.mjs && pnpm check && pnpm check-types` exits 0.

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
