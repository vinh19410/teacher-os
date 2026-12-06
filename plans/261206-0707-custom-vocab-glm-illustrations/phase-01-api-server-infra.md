# Phase 1: Contracts, GLM Image Client, Server Route & Infra

## Context & Requirements
- Bổ sung hợp đồng dùng chung trong `@teacher-os/api` và hàm gọi GLM Image API (`https://api.z.ai/api/paas/v4/images/generations`) chạy được trên cả Cloudflare Workers lẫn Node.js.
- Kết nối DI vào `apps/server`, thêm route `POST /api/kernel/vocab/words/:wordId/image/generate`, thêm fake adapter cho E2E (`apps/e2e/src/boot.ts`), và khai báo `GLM_*` trong Alchemy & GitHub deploy workflows.

## Files
- Modify: `packages/api/src/contracts.ts`, `packages/api/src/vocab-contracts.test.ts`
- Create: `packages/api/src/lib/glm-vocab-image.ts`, `packages/api/src/lib/glm-vocab-image.test.ts`
- Create: `apps/server/src/lib/vocab/image-generator.ts`, `apps/server/src/lib/vocab/fake-image-generator.ts`
- Modify: `apps/server/package.json`, `apps/server/src/app.ts`, `apps/server/src/routes/kernel.ts`, `apps/server/src/index.ts`, `apps/server/src/routes/vocab-teacher.ts`, `apps/server/src/routes/vocab-teacher.test.ts`
- Modify: `apps/e2e/src/boot.ts`, `packages/infra/alchemy.run.ts`, `.github/workflows/deploy-staging.yml`, `.github/workflows/deploy.yml`

## Steps
1. Cập nhật `VOCAB_ERROR_CODES` và thêm `vocabWordImageGenerateSchema` trong `packages/api/src/contracts.ts`.
2. Cài đặt `packages/api/src/lib/glm-vocab-image.ts` thuần Web API (prompt builder, SSRF guard, redirect hop check, `atob` decode, magic byte check via `matchesVocabImageMagic`, `watermark_enabled` opt-in).
3. Viết unit test TDD trong `packages/api/src/lib/glm-vocab-image.test.ts` và `packages/api/src/vocab-contracts.test.ts`.
4. Tạo `image-generator.ts` và `fake-image-generator.ts` (PNG 64×64 deterministic theo word hash, trigger lỗi test qua marker trong `word`) + export trong `apps/server/package.json`.
5. Nối DI `getVocabImageGenerator` qua `app.ts`, `kernel.ts`, `index.ts`, `boot.ts`.
6. Thêm route `POST /words/:wordId/image/generate` trong `vocab-teacher.ts` với kiểm tra org ownership, guard `force`, ghi R2 `vocab-img/{orgId}/{wordId}/{uuid}`, CAS DB (`imageKey` + `imageUrl: null`), ref-counted cleanup `oldKey`, và map HTTP status.
7. Thêm env vars `GLM_API_KEY`, `GLM_IMAGE_API_BASE_URL`, `GLM_IMAGE_MODEL`, `GLM_IMAGE_SIZE`, `GLM_IMAGE_QUALITY`, `GLM_IMAGE_WATERMARK_ENABLED` vào `alchemy.run.ts` và 2 deploy workflows.
8. Viết integration test trong `apps/server/src/routes/vocab-teacher.test.ts`.

## Validation
- `pnpm --filter @teacher-os/api test`
- `pnpm --filter server test src/routes/vocab-teacher.test.ts`
- `pnpm check-types`
