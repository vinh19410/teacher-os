---
phase: 2
title: "Phase 2: Docs, Verification, Review, and Beta Ship"
status: done
priority: P1
effort: "1h"
dependencies: [1]
---

# Phase 2: Docs, Verification, Review, and Beta Ship

## Goal
Đồng bộ tài liệu vận hành (`docs/production-release-runbook.md`, `CHANGELOG.md`, journal), thực hiện local code review và chạy đầy đủ local quality gates, sau đó ship PR beta vào `develop`, review/merge PR, canh CI + `Deploy Staging` xanh (`/readyz` `200`), đóng plan và đăng comment POT lên issue `#906`.

## Files to Create / Modify
- Modify: `docs/production-release-runbook.md`
- Modify: `CHANGELOG.md`
- Create: `plans/journals/2026-12-03-notifications-pacing-and-class-assignment-due-indexes-906.md`

## Tasks & Steps

### Task 2.1 — Local Code Review (sau Phase 1)
- **Goal:** Kiểm tra toàn bộ diff và file mới của Phase 1 bằng subagent `code-reviewer` độc lập, sửa mọi lỗi Critical/Important nếu có.
- **Target files and symbols:** Toàn bộ thay đổi từ Phase 1 (`packages/db/src/schema/class-assignment*`, `packages/db/src/migrations/0111*`, `apps/server/src/readiness.test.ts`, `apps/server/src/lib/notifications/daily-deadline-reminder.test.ts`, `apps/server/src/routes/notification-logs.test.ts`).
- **Steps:**
  1. Gọi `code-reviewer` (ngữ cảnh sạch) đánh giá diff + file mới đối chiếu `#906`, `AGENTS.md`, `ak-development-rules.md`.
  2. Sửa toàn bộ phát hiện Critical/Important (nếu có) và chạy lại test liên quan; đóng subagent sau khi xong.
  3. Gọi `kongming` checkpoint sau local code review để xác nhận go/no-go.
- **Success criteria:** 0 Critical/Important còn tồn đọng; `kongming` cho phép đi tiếp.
- **Verify:**
  - `pnpm --filter @teacher-os/db test src/schema/class-assignment.test.ts` và `pnpm --filter server test src/readiness.test.ts src/lib/notifications/daily-deadline-reminder.test.ts src/routes/notification-logs.test.ts` đều exits `0`.

### Task 2.2 — Cập nhật tài liệu vận hành, CHANGELOG và Technical Journal
- **Goal:** Ghi nhận đầy đủ migration `0111` trong runbook phát hành, cập nhật `CHANGELOG.md` cho thay đổi `#906`, và lưu journal kỹ thuật trong `plans/journals/`.
- **Target files and symbols:**
  - `docs/production-release-runbook.md` (thêm mục mới cuối file sau dòng `1140` của migration `0110`, theo mẫu `0102`/`0103`)
  - `CHANGELOG.md` (dưới `## 2026-12-03` -> `### Changed`)
  - `plans/journals/2026-12-03-notifications-pacing-and-class-assignment-due-indexes-906.md`
- **Steps:**
  1. Đọc 30 dòng đầu `CHANGELOG.md` và cuối `docs/production-release-runbook.md`.
  2. Bổ sung mục `## Index due_at và due trên class_assignment (migration 0112) — issue #906` vào `docs/production-release-runbook.md` nêu rõ: hình dạng migration thuần cộng thêm `0112_class_assignment_due_indexes.sql`, lưu ý backup/Time Travel trước khi promote `main`, kiểm `/readyz` sau deploy, và hướng dẫn rollback (không đổi `REQUIRED_COLUMN_TOTAL`, tuyệt đối không `DROP INDEX` thủ công khi `d1_migrations` đã ghi nhận `0112`, ưu tiên forward-fix).
  3. Cập nhật `CHANGELOG.md` dưới `## 2026-12-03` -> `### Changed` nêu migration `0112` (`class_assignment_due_at_idx`, `class_assignment_due_idx`) và test hồi quy bổ sung cho pacing `sendIntervalMs` (đã giao ở `#1110`).
  4. Tạo `plans/journals/2026-12-03-notifications-pacing-and-class-assignment-due-indexes-906.md` ghi nhận ngắn gọn bối cảnh, overlap với `#1110`, kết quả `EXPLAIN QUERY PLAN`, và kiểm chứng `0111`.
- **Success criteria:** Runbook, CHANGELOG và journal chính xác, khớp schema/migration thật và không chứa secret hay nhãn nội bộ plan/audit.
- **Verify:** `no verification needed` (Task 2.3 kiểm tra đồng loạt qua `biome check` và toàn bộ test suite).

### Task 2.3 — Chạy toàn bộ Local Quality Gates & Kongming Pre-Ship Checkpoint
- **Goal:** Xác nhận toàn bộ lint, typecheck, build và unit/integration test pass ở local trước khi tạo PR beta (không chạy full E2E theo `AGENTS.md`).
- **Target files and symbols:** Toàn repo (`packages/*`, `apps/*`).
- **Steps:**
  1. Kiểm tra `node -v` là `v24.*`.
  2. Chạy `pnpm exec biome check .` (nếu lệch format thì chạy `pnpm check:fix` rồi chạy lại `pnpm exec biome check .`).
  3. Chạy `pnpm check-types`, `pnpm build`, `pnpm --filter @teacher-os/db test`, và `pnpm test`.
  4. Gọi `kongming` checkpoint sau testing/docs trước khi commit/push/tạo PR.
- **Success criteria:** Toàn bộ local gates exits `0` và `kongming` chấp thuận ship beta.
- **Verify:**
  - `pnpm exec biome check .` exits `0`.
  - `pnpm check-types` exits `0`.
  - `pnpm build` exits `0`.
  - `pnpm --filter @teacher-os/db test` exits `0`.
  - `pnpm test` exits `0`.

### Task 2.4 — Sync `develop`, Ship Beta PR, Review/Merge, Watch `Deploy Staging` & Đăng POT
- **Goal:** Đưa thay đổi lên PR nhắm `develop`, hoàn tất review PR + post-CI assessment từ `kongming`, merge squash, canh `CI` và `Deploy Staging` xanh, đóng plan và đăng POT trên `#906`.
- **Target files and symbols:** Git branch `vinh19410/chore-notifications-p-d-ng-gi-n-nh-p-sendinterva`, PR vào `develop`, GitHub issue `#906`.
- **Steps:**
  1. `git fetch origin develop && git merge origin/develop --no-edit` (kiểm tra không đụng số migration `0111`).
  2. Cập nhật các checkbox Acceptance Criteria đã đạt trong `plan.md`, bảo đảm Phase 1 đã đóng (`ak plan phase close <plan-id> 1`), rồi chạy `ak plan phase close <plan-id> 2` và `ak plan update <plan-id> --status completed` trước khi commit.
  3. Stage đúng các file thuộc task, commit bằng conventional commit (`perf(db,server): add class_assignment due indexes and resend pacing regression tests (#906)`), push nhánh (không force push), tạo PR `--base develop` (body tiếng Việt theo hợp đồng PR, có `Closes #906` và `Relates to #1110`), và chạy `ak plan update <plan-id> --linked-pr <PR_NUM>`.
  4. Chờ PR checks xanh (`gh pr checks <PR_NUM> --watch`), review PR bằng `code-reviewer`, gọi `kongming` cho review/merge readiness + post-CI-green assessment, đăng review/comment lên PR và `#906`, gắn nhãn `ready to ship beta` cho PR + `#906` và gỡ `in progress`.
  5. Merge PR (`gh pr merge <PR_NUM> --squash`), canh `CI` và `Deploy Staging` trên `develop` tới khi xanh hoàn toàn (gồm `/readyz` `200`), chạy `ak plan close <plan-id>`, và đăng comment **POT** đầy đủ bằng chứng lên `#906`.
- **Success criteria:** PR đã merge vào `develop`, `CI` + `Deploy Staging` xanh, plan đã đóng trong index, và POT hiển thị đầy đủ trên `#906`.
- **Verify:**
  - `gh pr view <PR_NUM> --json state` trả `MERGED`.
  - `gh run list --branch develop --commit <merge-sha>` cho thấy `CI` và `Deploy Staging` đều `completed` + `success`.
  - `gh issue view 906 --comments` xác nhận có comment POT đầy đủ bằng chứng.

## Verification
- Toàn bộ local gates (`pnpm exec biome check .`, `pnpm check-types`, `pnpm build`, `pnpm --filter @teacher-os/db test`, `pnpm test`) exits `0`.
- PR beta vào `develop` merge sạch; `CI` và `Deploy Staging` trên `develop` đều xanh; comment POT đã đăng và kiểm tra lại trên `#906`.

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
