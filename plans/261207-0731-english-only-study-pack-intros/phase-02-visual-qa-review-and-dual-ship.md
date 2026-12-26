---
phase: 2
title: "Local Gates, 3-Viewport Visual QA, Review & Dual-Stage Ship"
status: completed
priority: P1
effort: "2h"
dependencies: [1]
---

# Phase 2: Local Gates, 3-Viewport Visual QA, Review & Dual-Stage Ship

## Goal

Kiểm chứng toàn bộ local gates, chụp ảnh UI 3 viewport (Light/Dark) làm POT, review diff với fresh-context subagent, rồi lần lượt ship Beta PR (`develop`) và Stable PR (`main`) đến khi CI/deploy xanh.

## Steps

1. Chạy các gate test:
   - `pnpm --filter @teacher-os/api test -- study-pack-seed.contracts.test.ts`
   - `pnpm --filter @teacher-os/db test -- study-packs.test.ts`
   - `pnpm --filter @teacher-os/infra test -- flat-migrations.test.ts`
   - `pnpm --filter server test -- study-pack-english-intros-migration.test.ts foun-gt1-grammar-guide-migration.test.ts reading-illustrations-backfill-migration.test.ts study-pack-migration.test.ts study-pack-clone.test.ts`
   - `pnpm --filter @teacher-os/ui test -- quiz-paper.test.tsx quiz-instruction.test.ts`
   - `pnpm exec biome check .`
   - `pnpm check-types`
2. Khởi chạy API + Web build trên port tạm, chụp ảnh `sysex-foun-gt1-b13` ở 3 viewport (`1440×900`, `768×1024`, `375×812`) Light + Dark vào `plans/reports/`, kiểm tra ảnh bằng `read_file`, rồi tắt server tạm sạch sẽ.
3. Chạy `code-reviewer` subagent (fresh context) kiểm tra toàn bộ diff và khắc phục mọi finding Critical/Important.
4. Stage 1 (Beta → `develop`): commit, push `vinh19410/english-only-description`, tạo PR vào `develop`, review/fix/merge, theo dõi `deploy-staging.yml` xanh.
5. Stage 2 (Stable → `main`): tạo worktree tách riêng từ `origin/main`, áp đúng các file của issue (đảm bảo `0123_english_only_study_pack_intros.sql` giống hệt từng byte), cập nhật `0123_snapshot.json` (nối `prevId` từ `0119`) + `_journal.json` (`idx: 120`, cùng `when` và `tag`) + `CHANGELOG.md`, chạy lại toàn bộ local gates, tạo Stable PR vào `main`, review/fix/merge sau khi CI + E2E xanh, theo dõi `deploy.yml` xanh, dọn worktree tạm.
6. Đăng POT comment đầy đủ lên GitHub issue với SHA-pinned image URLs và kiểm tra lại qua `gh issue view <N> --comments`.
