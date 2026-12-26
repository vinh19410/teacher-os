# Phase 3: QA, POT Screenshots & Dual-Stage Ship

## Checklist
1. Grep audit đảm bảo không còn chuỗi cũ ngoài lịch sử/test migration.
2. Chạy đầy đủ gate local: `biome check .`, `pnpm check-types`, tests các package, `ci-workflow.test.mjs`, `pnpm build`.
3. Chạy E2E `study-pack.spec.ts` + chụp ảnh POT 3 viewport light/dark vào `plans/reports/<N>-self-study-plan-*.png`, khôi phục `702-packs-system-*.png`.
4. Fresh-context `code-reviewer` subagent review diff, sửa toàn bộ Critical/Important nếu có.
5. Stage 1 Beta PR vào `develop` → review/fix/reply → merge → theo dõi CI & Deploy Staging xanh.
6. Stage 2 Stable PR từ `origin/main` (port sạch không kẹp `0123` và `#1193`) → chờ full CI + 6-shard E2E xanh → review/fix/reply → merge → theo dõi Deploy Production xanh.
7. Đăng comment POT lên issue `#<N>` kèm permalink ảnh theo SHA và ghi chú đồng bộ Prod D1.
