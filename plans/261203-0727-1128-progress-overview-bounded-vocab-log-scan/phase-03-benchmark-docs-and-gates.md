# Phase 03 — Benchmark, Runbook Docs & Quality Gates

Status: Done

## Goal

Đo hiệu năng sau tối ưu với >10k dòng log/học viên, cập nhật tài liệu vận hành cho migration `0111`, và xác minh toàn bộ local quality gates trước khi review và ship beta.

## Files to Create or Modify

- `docs/production-release-runbook.md`
- `plans/261203-0727-1128-progress-overview-bounded-vocab-log-scan/plan.md`

## Tasks & Steps

### Task 3.1 — Run AFTER benchmark (>10k rows/student)
- **Goal:** Thu thập số đo độ trễ Trước vs Sau trên cùng kịch bản >10k `vocab_review_log` rows/học viên (15k dòng/học viên, lớp 5 học viên = 75k dòng) bằng lệnh chạy tạm không lưu file vào repo.
- **Target files and symbols:** Không sửa file trong repo (chỉ chạy `pnpm --filter server exec tsx -e ...`).
- **Steps:**
  1. Chạy lại cùng script benchmark `buildApp` + `GET /api/kernel/vocab/progress/overview` như bước BEFORE cho 3 kịch bản: `st-active` (15k logs, streak 45d), `st-idle` (15k logs, nghỉ >40d), `class-bench` (5 học viên = 75k logs).
  2. Ghi lại giá trị trung bình, trung vị (ms) và `EXPLAIN QUERY PLAN` để đưa vào PR và comment POT.
- **Success criteria:** Độ trễ sau tối ưu giảm rõ rệt (mục tiêu >=5x end-to-end qua HTTP handler trên dữ liệu 15k–75k dòng) và mọi câu đọc lịch sử dùng index seek.
- **Verify:** `pnpm --filter server exec tsx -e ...` exits 0 và in đầy đủ số liệu AFTER.

### Task 3.2 — Document migration 0111 in `docs/production-release-runbook.md`
- **Goal:** Bổ sung hướng dẫn deploy/readiness/rollback cho migration `0111` theo đúng chuẩn mục `0103`.
- **Target files and symbols:** `docs/production-release-runbook.md` (sau mục `0110`).
- **Steps:**
  1. Đọc cuối `docs/production-release-runbook.md`.
  2. Thêm mục `## Index \`vocab_review_log(student_id, deck_id, reviewed_at)\` cho \`/progress/overview\` (migration 0111) — issue #1128` nêu rõ: hình dạng index-only non-unique, giữ index cũ, lưu D1 Time Travel bookmark trước khi merge `main` + verify staging trước, hành vi `/readyz` (`REQUIRED_OBJECTS` tự cập nhật, không đổi `REQUIRED_COLUMN_TOTAL`), và quy tắc rollback (không `DROP INDEX` thủ công khi `d1_migrations` đã ghi nhận `0111`, ưu tiên forward-fix).
- **Success criteria:** Runbook phản ánh chính xác tên file migration `0111` và tên index `vocab_review_log_student_deck_reviewed_idx`.
- **Verify:** `git diff docs/production-release-runbook.md` exits 0 và chứa đầy đủ các mục bắt buộc.

### Task 3.3 — Run full local quality gates
- **Goal:** Xác minh lint, typecheck và toàn bộ unit/integration tests liên quan đều xanh.
- **Target files and symbols:** Toàn workspace (`biome`, `check-types`, `@teacher-os/db`, `server`).
- **Steps:**
  1. Chạy `pnpm exec biome check .` (nếu cần format, chạy `pnpm check` rồi chạy lại `pnpm exec biome check .`).
  2. Chạy `pnpm check-types`.
  3. Chạy `pnpm --filter @teacher-os/db test`.
  4. Chạy `VITEST_SKIP_SLOW=1 pnpm --filter server test`.
- **Success criteria:** Cả 4 lệnh đều exit 0, không có lỗi hay cảnh báo bị bỏ qua.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm --filter @teacher-os/db test && VITEST_SKIP_SLOW=1 pnpm --filter server test` exits 0.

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
