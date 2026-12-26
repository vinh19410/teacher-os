# Phase 2: Teacher UI, Backfill CLI/Workflow, QA & Ship

## Context & Requirements
- Cho phép giáo viên chủ động bấm tạo ảnh từng từ hoặc hàng loạt từ thiếu ảnh ngay trong `VocabDeckEditorDialog` với thanh tiến độ và nút dừng, đồng thời cập nhật preview không dính cache cũ.
- Cung cấp thư viện backfill, CLI và workflow `workflow_dispatch` an toàn để sinh ảnh cho toàn bộ bộ từ vựng tự tạo (`source_library_deck_id IS NULL`) trên Staging & Production.
- Chạy kiểm chứng đầy đủ, targeted E2E, chụp ảnh 3 viewport Light/Dark, review độc lập và ship `--ship --both` (Beta → Staging → Stable → Production + POT).

## Files
- Modify: `apps/web/src/components/vocab/vocab-word-row.tsx`, `apps/web/src/components/vocab/vocab-deck-editor.tsx`
- Modify: `apps/web/src/components/vocab/vocab-word-row.test.tsx`, `apps/web/src/components/vocab/vocab-hub.test.tsx`
- Modify: `packages/db/package.json`, `pnpm-lock.yaml`
- Create: `packages/db/src/seed/backfill-vocab-images.ts`, `packages/db/src/seed/backfill-vocab-images.test.ts`, `packages/db/scripts/backfill-vocab-images.ts`
- Create: `.github/workflows/backfill-vocab-images.yml`
- Modify: `scripts/ci-workflow.test.mjs`, `AGENTS.md`, `CHANGELOG.md` (khi ship stable)
- Create: `apps/e2e/specs/vocab-ai-image-generate.spec.ts`, `plans/reports/<issue>-*.png`

## Steps
1. Cập nhật `VocabWordRow` (`cache: "no-store"`, nút **"Tạo ảnh AI"** / **"Tạo lại AI"**, trạng thái disable khi đang sinh ảnh).
2. Cập nhật `VocabDeckEditorDialog` (nút **"Tạo ảnh AI (N từ thiếu)"**, thanh tiến độ `role="status"` + nút **"Dừng"**, vòng lặp tuần tự cập nhật tại chỗ bảo toàn draft).
3. Viết unit test UI trong `vocab-word-row.test.tsx` và `vocab-hub.test.tsx`.
4. Thêm `"@teacher-os/api": "workspace:*"` vào `packages/db/package.json` và đồng bộ `pnpm-lock.yaml`.
5. Cài đặt `backfill-vocab-images.ts`, CLI `packages/db/scripts/backfill-vocab-images.ts`, workflow `.github/workflows/backfill-vocab-images.yml`, cùng tests trong `backfill-vocab-images.test.ts` và `scripts/ci-workflow.test.mjs`.
6. Tạo và chạy targeted E2E `apps/e2e/specs/vocab-ai-image-generate.spec.ts` (3 viewport × 2 theme + ảnh hiển thị thật phía học viên), chạy lại `specs/vocab-csv-import.spec.ts`, chạy toàn bộ local gates (`biome check .`, `check-types`, unit tests, `lms build`).
7. Chạy `code-reviewer` subagent, sửa Critical/Important, cập nhật `AGENTS.md` và status plan.
8. Ship Beta (`develop`) → đợi `ci.yml` + `deploy-staging.yml` xanh → Ship Stable (`main`) → đợi `e2e.yml` + `deploy.yml` xanh → đăng POT lên GitHub Issue.

## Validation
- `pnpm exec biome check .`
- `pnpm check-types`
- `pnpm --filter web test src/components/vocab/vocab-word-row.test.tsx src/components/vocab/vocab-hub.test.tsx`
- `pnpm --filter @teacher-os/db test src/seed/backfill-vocab-images.test.ts`
- `node --test scripts/ci-workflow.test.mjs scripts/topology-drift.test.mjs`
- `pnpm --filter lms build`
- `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/vocab-ai-image-generate.spec.ts specs/vocab-csv-import.spec.ts`
