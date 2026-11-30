# Phase 3: Docs Sync, Review, Beta Ship, Staging Audit & POT

## Scope

Cập nhật tài liệu vận hành + sổ nợ kỹ thuật, chạy toàn bộ local gates, review độc lập, mở PR beta vào `develop`, merge và theo dõi `CI` + `Deploy Staging` + chạy `audit-1084.yml` trên staging, rồi đăng POT comment lên issue #1084.

## Target Files

- `docs/study-packs-runbook.md`
- `docs/tech-debt.md`
- `plans/journals/2026-11-30-1084-refresh-stale-materialized-prompts.md`

## Checklist

- [ ] Cập nhật `docs/study-packs-runbook.md` (hành vi auto-refresh/supersede của `materializePrompts` và hướng dẫn chạy `audit-1084.yml` / CLI).
- [ ] Cập nhật TD-21 trong `docs/tech-debt.md` (giữ ở bảng nợ mở với trạng thái chờ audit prod trên `main`).
- [ ] Chạy local gates: `pnpm check`, `pnpm check-types`, `pnpm --filter @teacher-os/db test`, `pnpm --filter server test`, `pnpm test:ci-workflow`, và smoke test CLI trên SQLite tạm (xoá file tạm sau khi test).
- [ ] Chạy `code-reviewer` subagent độc lập và xử lý hết Critical/Important findings.
- [ ] Commit + push + mở PR beta vào `develop` (`Refs #1084`, không bump version/CHANGELOG).
- [ ] Review PR, gắn label `ready to ship beta` cho PR + #1084, gỡ `in progress`, squash-merge vào `develop`.
- [ ] Theo dõi `CI` + `Deploy Staging` trên `develop` tới xanh; chạy `gh workflow run audit-1084.yml --ref develop -f stage=staging` và kiểm tra log.
- [ ] Đăng POT comment lên issue #1084 kèm bằng chứng và hướng dẫn bước audit production sau khi promote lên `main`.
