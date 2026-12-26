# Phase 2: Quality Gates, Visual QA, Review & Beta Ship

## Goal
Xác minh chất lượng qua lint/typecheck/unit test/1 spec E2E, chụp 6 ảnh POT (3 viewport × light/dark), qua review `code-reviewer` + `kongming`, đăng POT, merge PR vào `develop` và theo dõi `Deploy Staging` xanh.

## Tasks & Steps

### Task 2.1 — Quality gates & single E2E spec
- Goal: Đảm bảo toàn bộ unit test liên quan, biome, typecheck và E2E `vocab-csv-import.spec.ts` đều pass.
- Target files and symbols: `apps/e2e/specs/vocab-csv-import.spec.ts`
- Steps:
  1. Chạy `pnpm --filter student test`, `pnpm --filter @teacher-os/db test`, `pnpm --filter server test -- src/vocab-paraphrase-example-migration.test.ts src/routes/vocab.test.ts src/routes/vocab-teacher.test.ts`.
  2. Chạy `pnpm check` (nếu cần `pnpm check:fix`) và `pnpm check-types`.
  3. Bổ sung assertion vào `apps/e2e/specs/vocab-csv-import.spec.ts` kiểm tra không còn `"Ví dụ"`, rồi chạy riêng spec đó với port override `8100..8105`.
- Success criteria: Mọi lệnh gate exit 0 và không còn process tồn đọng trên port `8100..8105`.
- Verify: `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/vocab-csv-import.spec.ts` exits 0.

### Task 2.2 — Chụp 6 ảnh POT & kiểm tra 320px / keyboard focus
- Goal: Tạo 6 ảnh minh chứng màn hình `LearnIntroCard` với dữ liệu `Week 01 - Paraphrase Pairs` (`detect a fire` / `Chunk` / `phát hiện đám cháy` / `see / hear a fire`) tại 1440×900, 768×1024, 375×812 (light + dark).
- Target files and symbols: `plans/reports/<ISSUE>-vocab-paraphrase-intro-*.png`
- Steps:
  1. Chạy stack e2e tạm trên port `8100..8103`, seed 1 deck `Week 01 - Paraphrase Pairs` có từ `detect a fire` (kể cả `example = "Paraphrase: see / hear a fire (Reading)"` hoặc giá trị đã migrate để kiểm chứng trực quan), mở phiên học và lật thẻ.
  2. Chụp 6 ảnh vào `plans/reports/`, kiểm tra 320px không tràn ngang và focus ring khi Tab.
  3. Đọc trực tiếp ít nhất ảnh desktop light + mobile dark bằng `read_file` để kiểm tra hiển thị; dừng sạch server tạm.
- Success criteria: 6 file PNG hợp lệ, không trắng/rỗng, không còn phần gạch đỏ.
- Verify: `ls -lh plans/reports/<ISSUE>-vocab-paraphrase-intro-*.png` shows 6 non-empty PNG files and `ss -ltnp` shows ports 8100-8105 free.

### Task 2.3 — Review (`kongming` + `code-reviewer`), Commit, Beta PR, POT & Merge to `develop`
- Goal: Hoàn tất review, mở PR vào `develop`, CI xanh, đăng bình luận `kongming` và POT lên issue, merge và chờ `Deploy Staging` xanh.
- Target files and symbols: `plans/261207-1425-clean-vocab-example-paraphrase/plan.md`, `plans/reports/`
- Steps:
  1. Gọi `kongming` (Checkpoint 2) và `code-reviewer` (fresh context) kiểm tra diff; xử lý mọi Critical/Important nếu có.
  2. Đánh dấu `status: completed` trong `plan.md`, commit & push lên `origin/vinh19410/remove-crossed-out-sections`.
  3. Tạo PR vào `develop`, chờ `gh pr checks --watch` xanh, xử lý review comment (nếu có).
  4. Chạy Post-PR `kongming` gate, đăng assessment lên PR + issue; đăng POT comment (6 ảnh theo SHA permalink + kết quả test) lên issue; gắn label `ready to ship beta` và gỡ `in progress`.
  5. Merge PR (`gh pr merge --squash --delete-branch=false`) và theo dõi `develop` CI + `Deploy Staging` đến khi xanh.
- Success criteria: PR đã merge vào `develop`, `Deploy Staging` xanh, issue có POT và label `ready to ship beta`.
- Verify: `gh run list --branch develop --limit 3` shows completed `success` for the merge commit.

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
