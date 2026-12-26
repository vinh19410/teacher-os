---
title: "Phase 3: Review, Dual-Stage Ship & POT"
status: pending
---

# Phase 3: Review, Dual-Stage Ship & POT

## Files
- `docs/system-architecture.md` (optional docs sync if contract/architecture note needs update)
- `package.json` (Stage 2 patch bump on `-main`)
- `CHANGELOG.md` (Stage 2 entry on `-main`)
- `plans/reports/<ISSUE_NUM>-*.png` (POT screenshots)

## Requirements
- [ ] Chạy local gates: `pnpm exec biome check .`, `pnpm check-types`, `CI=1 pnpm test`, `pnpm build`.
- [ ] Chạy fresh-context `code-reviewer` cho toàn bộ diff và khắc phục các phát hiện.
- [ ] Stage 1 (Beta): cập nhật plan status, commit & push nhánh `vinh19410/feat-study-plan-start`, tạo Beta PR nhắm `develop`, chạy review PR, gắn `ready to ship beta`, merge và theo dõi CI + Deploy Staging tới xanh.
- [ ] Stage 2 (Stable): tách nhánh sạch từ `origin/main`, cherry-pick commit từ Stage 1, bump patch version + `CHANGELOG.md`, chạy lại local gates, tạo Stable PR nhắm `main`, chạy review PR + chờ 6-shard E2E/CI xanh, gắn `ready to ship stable`, merge và theo dõi CI + Deploy Production tới xanh.
- [ ] Đóng plan index (`ak plan close`) và đăng comment POT kèm ảnh minh họa lên GitHub issue.

## Verification
- `pnpm exec biome check . && pnpm check-types && CI=1 pnpm test && pnpm build`
- `gh run watch` trên `develop` và `main` terminal green.
