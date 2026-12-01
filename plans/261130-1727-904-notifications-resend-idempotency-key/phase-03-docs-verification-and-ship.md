---
phase: 3
title: "Phase 3: Docs, Verification & Ship"
status: completed
priority: P1
effort: "30m"
dependencies: [2]
---

# Phase 3: Docs, Verification & Ship

## Goal
Cập nhật tài liệu vận hành (`CHANGELOG.md`, `docs/production-release-runbook.md`), kiểm toán chất lượng test và review code nội bộ, chạy đủ bộ quality gates local, ghi journal và ship PR beta nhắm `develop`.

## Files to Create / Modify
- Modify: `CHANGELOG.md`
- Modify: `docs/production-release-runbook.md`
- Create: `plans/journals/2026-11-30-notifications-resend-idempotency-key-904.md`

## Tasks & Steps

### Task 3.1 — Cập nhật `CHANGELOG.md` và `docs/production-release-runbook.md`
<!-- Updated: Red-Team Review - acknowledge grandfathered 1071-line runbook length -->
- Goal: Ghi nhận sửa lỗi `#904` trong changelog và hướng dẫn kiểm tra `/readyz` + rollback forward-fix cho migration `0108`.
- Target files and symbols: `CHANGELOG.md` (`## 2026-11-30` → `### Fixed`), `docs/production-release-runbook.md` (cuối file, sau mục `0105`)
- Steps:
  1. Trong `CHANGELOG.md` dưới `## 2026-11-30` → `### Fixed`, thêm 1 gạch đầu dòng tiếng Việt mô tả thay đổi trên `packages/db`, `apps/server`, `docs` cho `#904` (không đụng `package.json`).
  2. Trong `docs/production-release-runbook.md`, thêm mục ngắn 4–5 dòng cho migration `0108` theo mẫu `0105` (`0108_notification_record_resend_epoch.sql` thuần `ALTER TABLE ADD`, chụp Time Travel / export D1 trước promote, `/readyz` tăng `REQUIRED_COLUMN_TOTAL` thêm 1, không `DROP COLUMN` thủ công và ưu tiên forward-fix). Ghi nhận file này đã vượt `800` dòng từ trước (`1071` dòng) nên chỉ bổ sung tối giản thay vì mở rộng phạm vi tách runbook.
- Success criteria: Cả hai file markdown tuân thủ đúng format sẵn có và ghi nhận chính xác migration `0108`.
- Verify: `grep -n "0108" docs/production-release-runbook.md CHANGELOG.md` thoát mã `0` và tìm thấy kết quả ở cả hai file.

### Task 3.2 — Đồng bộ `origin/develop`, Local Code Review, Audit Test & Full Local Quality Gates
<!-- Updated: Red-Team Review - merge origin/develop before full gates and include pnpm build -->
- Goal: Đảm bảo nhánh đồng bộ `origin/develop`, code sạch lint, sạch typecheck, build sạch, toàn bộ test workspace xanh và không còn phát hiện Critical/Important từ code review.
- Target files and symbols: toàn bộ diff nhánh `vinh19410/fix-notifications-resend-idempotency-key-c-th-tr`
- Steps:
  1. Đồng bộ `origin/develop` trước khi chạy toàn bộ gate: `git fetch origin develop && git merge origin/develop --no-edit` (nếu có migration `0108_*` mới từ `develop`, DỪNG lại và chuyển về planning model).
  2. Audit lại các test mới thêm trong Phase 1 và Phase 2 (đảm bảo mỗi test đều fail nếu bug quay lại, không có assertion rỗng).
  3. Gọi `code-reviewer` subagent review `git diff origin/develop`; sửa toàn bộ phát hiện Critical/Important nếu có và chạy lại test liên quan.
  4. Chạy tuần tự 4 lệnh gate bắt buộc ở local khớp `.github/workflows/quality.yml` (không chạy full E2E ở local):
     - `pnpm exec biome check .` (nếu lỗi format thì chạy `pnpm check:fix` rồi kiểm tra lại `pnpm exec biome check .`).
     - `pnpm check-types`
     - `pnpm build`
     - `pnpm test`
- Success criteria: Review sạch Critical/Important và cả 4 lệnh local gate thoát mã `0`.
- Verify: `pnpm exec biome check . && pnpm check-types && pnpm build && pnpm test` thoát mã `0` với `0` lỗi.

### Task 3.3 — Ghi Journal & Ship Beta PR (`develop`) + Review/Merge/CI Convergence
- Goal: Ghi nhật ký kỹ thuật, chốt trạng thái plan trước commit, tạo PR nhắm `develop`, review/reply/post-PR Kongming, đăng POT lên `#904`, merge vào `develop` và theo dõi CI xanh.
- Target files and symbols: `plans/journals/2026-11-30-notifications-resend-idempotency-key-904.md`, GitHub PR & Issue `#904`
- Steps:
  1. Tạo nhật ký kỹ thuật dưới `plans/journals/2026-11-30-notifications-resend-idempotency-key-904.md`.
  2. Chạy checkpoint `kongming` trước khi ship (gửi diff summary + kết quả 4 gate).
  3. Kiểm tra lại `git fetch origin develop`; nếu có commit mới thì merge và chạy lại bộ gate ở Task 3.2; hoàn tất check phase & `ak plan update <PLAN_ID> --status completed`, commit conventional commit và push lên `origin`.
  4. Tạo PR nhắm `develop` với đủ 7 mục hợp đồng PR body tiếng Việt + `Closes #904` + Ship Mode `beta`, gắn `--linked-pr`, chạy review PR + Kongming post-PR comment lên PR và `#904`, gắn nhãn `ready to ship beta`, đăng POT lên `#904`, merge PR và theo dõi CI `develop` tới khi xanh, cuối cùng chạy `ak plan close <PLAN_ID>`.
- Success criteria: PR đã merge vào `develop`, CI `develop` xanh (hoặc ghi nhận external blocker có bằng chứng nếu secret môi trường thiếu), issue `#904` có POT + đánh giá Kongming + nhãn `ready to ship beta`, và plan index đã close.
- Verify: `gh pr view --json state,mergedAt,baseRefName` báo `state: "MERGED"` trên `develop` và `ak plan status` / `ak plan close` hoàn tất.

## Verification
- `pnpm exec biome check .`
- `pnpm check-types`
- `pnpm build`
- `pnpm test`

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
