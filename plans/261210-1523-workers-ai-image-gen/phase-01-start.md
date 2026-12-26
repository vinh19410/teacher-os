---
title: "Phase 1: Triển khai Workers AI Image Generator, Server Factories & Infra Config"
status: in-progress
---

# Phase 1: Triển khai Workers AI Image Generator, Server Factories & Infra Config

## Overview

Cài đặt trọn bộ backend tạo ảnh Cloudflare Workers AI cho Reading và Vocab, gắn vào `apps/server`, cấu hình qua `packages/infra` + GitHub Actions workflows, cập nhật thông báo Admin UI + `AGENTS.md`, và kiểm chứng đầy đủ trước khi ship `--both`.

## Requirements

- [x] Export `formatMagicHexPrefix` và `decodeBase64ToBytes` từ `packages/api/src/lib/glm-vocab-image.ts` (không đổi hành vi GLM)
- [x] Tạo `packages/api/src/lib/workers-ai-image.ts` và `packages/api/src/lib/workers-ai-image.test.ts`
- [x] Cập nhật `apps/server/src/lib/vocab/image-generator.ts`, `apps/server/src/lib/study-pack/reading-image-generator.ts`, `apps/server/src/index.ts` và tests tương ứng
- [x] Cập nhật `packages/infra/src/topology.ts`, `packages/infra/src/topology.test.ts`, `packages/infra/alchemy.run.ts`, `.github/workflows/deploy.yml`, `.github/workflows/deploy-staging.yml`, `scripts/topology-drift.test.mjs`
- [x] Cập nhật `apps/admin/src/components/library/library-error.ts` và `AGENTS.md`

## Implementation Steps

1. Export helper giải mã/magic-byte ở `packages/api/src/lib/glm-vocab-image.ts` và cài đặt `workers-ai-image.ts` + test.
2. Thống nhất factory server `createVocabImageGenerator` / `createReadingIllustrationGenerator` và gắn vào `apps/server/src/index.ts`.
3. Thêm `resolveImageGenConfig` vào `packages/infra/src/topology.ts`, bind vào `alchemy.run.ts`, deploy workflows và `topology-drift.test.mjs`.
4. Sửa thông báo `GEN_DISABLED` trong `library-error.ts` và tài liệu vận hành trong `AGENTS.md`.
5. Chạy toàn bộ local gates, review bằng `code-reviewer`, rồi thực hiện ship Beta (`develop`) và Stable (`main`).

## Todo

- [x] `glm-vocab-image.ts` & `workers-ai-image.ts` + unit tests
- [x] Server image generators + tests + `apps/server/src/index.ts`
- [x] Infra topology + Alchemy + Deploy workflows + drift tests
- [x] Admin UI error text + `AGENTS.md`
- [x] Local gates + `code-reviewer` + Ship Beta & Stable

## Success Criteria

Tất cả unit tests, `topology-drift.test.mjs`, `ci-workflow.test.mjs`, `discord-changelog`, `biome check .`, `check-types`, `build`, `Deploy Staging`, 6-shard E2E và `Deploy Production` đều xanh; POT được đăng trên issue `#1261`.
