---
title: "Phase 4: Verify, Review, Ship Beta & POT"
status: todo
priority: P1
effort: "2h"
dependencies: [3]
---

# Phase 4: Verify, Review, Ship Beta & POT

## Goal

Vượt qua toàn bộ local verification gates, isolated code review, test audit, advisory checkpoint, mở và converge PR vào `develop`, kiểm tra Deploy Staging và đăng POT lên GitHub issue.

## Files to Create / Modify

- Modify: bất kỳ file nào cần sửa theo kết quả review hoặc `pnpm check:fix` (nếu có)
- Update: GitHub Issue & PR via `gh`, plan status via `ak plan`

## Tasks & Steps

### Task 4.1 — Chạy toàn bộ local verification gates
- **Goal:** Xác minh lint/format, typecheck toàn monorepo và toàn bộ test suite pass 100% (không chạy full E2E ở local theo `AGENTS.md`).
- **Target files and symbols:** toàn repo.
- **Steps:**
  1. Chạy `node -v` xác nhận Node 24.
  2. Chạy `pnpm exec biome check .` (nếu có lỗi format thì chạy `pnpm check:fix` rồi chạy lại `pnpm exec biome check .`).
  3. Chạy `pnpm check-types`.
  4. Chạy `pnpm test`.
- **Success criteria:** Tất cả lệnh exits 0 không có lỗi hoặc test skip ngoài ý muốn.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm test` exits 0.

### Task 4.2 — Isolated Code Review, Test Audit & Kongming Checkpoint #3
- **Goal:** Rà soát diff độc lập, audit chất lượng test mới và lấy go/no-go từ `kongming` trước khi ship.
- **Target files and symbols:** `git diff origin/develop...HEAD`, `apps/server/src/routes/mcp-class-assignments.test.ts`, `apps/server/src/routes/mcp.test.ts`.
- **Steps:**
  1. Spawn fresh-context `code-reviewer` review `git diff origin/develop...HEAD` (kiểm tra IDOR, lazy `mailer`, D1 100-bind limits, TOCTOU guards, 0 student PII, HTTP parity, test integrity). Nếu có Critical/Important finding → sửa triệt để và chạy lại Task 4.1.
  2. Audit các test mới để đảm bảo không có assertion rỗng/tautological.
  3. Spawn `kongming` Checkpoint #3 (Post-Impl & Pre-Ship) báo cáo diff summary, kết quả gates, review findings và docs updates.
- **Success criteria:** 0 Critical/Important unresolved findings; `kongming` cho phép ship.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm --filter server test` exits 0 sau lượt sửa cuối.

### Task 4.3 — Ship Beta PR vào `develop` & Review/Merge Convergence
- **Goal:** Đồng bộ `origin/develop`, tạo PR vào `develop`, review/fix/reply PR, chạy Mandatory Post-PR Advisory Gate, gắn nhãn `ready to ship beta`, merge và theo dõi `ci.yml` + `deploy-staging.yml` tới khi xanh + kiểm staging + đăng POT.
- **Target files and symbols:** branch `vinh19410/feat-mcp-assign-homework`, plan `261202-1245-mcp-assign-session-homework`, PR & Issue tạo ở Step 2.
- **Steps:**
  1. `git fetch origin develop && git merge origin/develop` (nếu có commit mới từ `develop`, chạy lại local verify sau merge).
  2. Đánh dấu plan hoàn thành để staged trong ship commit: `ak plan update 261202-1245-mcp-assign-session-homework --status completed`.
  3. Stage & commit theo conventional commits (không có AI reference), push lên `origin/vinh19410/feat-mcp-assign-homework`.
  4. Mở PR vào `develop` bằng `gh pr create --base develop` kèm `Refs #<ISSUE_NUMBER>` và tóm tắt docs/verify tiếng Việt, sau đó link plan↔PR: `ak plan update 261202-1245-mcp-assign-session-homework --linked-pr <PR_NUMBER>`.
  5. Chờ PR checks xanh (`gh pr checks <PR_NUMBER>`), chạy fresh-context `code-reviewer` trên `gh pr diff <PR_NUMBER>`, sửa/commit/push nếu cần, đăng review lên PR (`gh pr review` hoặc fallback `gh pr comment`).
  6. Spawn `kongming` cho Mandatory Post-PR Review Gate và đăng đánh giá + next steps lên cả PR lẫn source issue.
  7. Gắn label `ready to ship beta` và gỡ `in progress` khỏi issue & PR.
  8. Merge PR (`gh pr merge <PR_NUMBER> --squash`), watch `ci.yml` và `deploy-staging.yml` trên `develop` cho merge commit tới khi cả hai kết luận `success`; chạy `curl -i -sS -X POST https://api.staging.teacheros.io.vn/mcp ...` xác nhận HTTP `401` + `cache-control: no-store`; đóng plan (`ak plan close 261202-1245-mcp-assign-session-homework`); đăng comment **POT** đầy đủ lên `#<ISSUE_NUMBER>` và kiểm tra lại bằng `gh issue view <ISSUE_NUMBER> --comments`.
- **Success criteria:** PR merge vào `develop`, `ci.yml` & `deploy-staging.yml` xanh, staging `/mcp` trả `401` + `no-store`, issue có comment POT hợp lệ.
- **Verify:** `gh run list --branch develop --limit 5 --json status,conclusion,headSha,name` xác nhận `conclusion: "success"` cho merge commit và `curl` staging trả HTTP 401.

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
