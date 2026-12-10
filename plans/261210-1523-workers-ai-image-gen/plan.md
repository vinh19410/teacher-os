---
title: "Chuyển tạo ảnh AI Reading và Vocab sang Cloudflare Workers AI (FLUX.2 Klein)"
description: "Thay thế luồng tạo ảnh AI mặc định từ GLM Image API sang Cloudflare Workers AI (@cf/black-forest-labs/flux-2-klein-4b) cho cả Reading Self Study Plan và Custom Vocab, giữ fallback GLM qua IMAGE_GEN_PROVIDER=glm."
status: completed
priority: P1
effort: "1d"
tags: ["ai", "workers-ai", "study-pack", "vocab", "infra"]
created: 2026-12-10
---

# Chuyển tạo ảnh AI Reading và Vocab sang Cloudflare Workers AI (FLUX.2 Klein)

## Overview

Chuyển dịch vụ tạo ảnh minh họa AI mặc định từ GLM Image API sang **Cloudflare Workers AI** (`@cf/black-forest-labs/flux-2-klein-4b`) thông qua binding `env.AI` có sẵn của Worker, áp dụng cho cả bài Reading Self Study Plan (`1024x576` tỷ lệ 16:9) và từ vựng tự tạo (`1024x1024` tỷ lệ 1:1). Giữ nguyên GLM như chế độ cấu hình rõ ràng (`IMAGE_GEN_PROVIDER=glm`) hoặc fallback khi thiếu binding `env.AI`.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Triển khai client Workers AI dùng chung (`workers-ai-image.ts`) hỗ trợ `flux-2-klein-4b` multipart FormData, `flux-1-schnell`, kích thước bội 16 (`256..1920`), kiểm tra magic bytes, fallback kiểm duyệt và timeout/abort an toàn | P1 |
| 2 | Thống nhất factory server (`reading-image-generator.ts`, `image-generator.ts`) mặc định dùng Workers AI độc lập `AI_ENABLED`, giữ fallback GLM khi cấu hình hoặc thiếu `env.AI` | P1 |
| 3 | Chuẩn hóa cấu hình qua `resolveImageGenConfig` (`topology.ts`, `alchemy.run.ts`, `deploy*.yml`, `topology-drift.test.mjs`) và cập nhật Admin UI + `AGENTS.md` | P1 |
| 4 | Vượt qua toàn bộ gate local, code review và ship cả Beta (`develop`/Staging) lẫn Stable (`main`/Production) | P1 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Triển khai Workers AI Image Generator, Server Factories & Infra Config](./phase-01-start.md) | In Progress |

## Success Criteria

- [ ] `packages/api/src/lib/workers-ai-image.ts` + unit tests pass đầy đủ (multipart mới mỗi lần thử, `this === ai`, kích thước bội 16 `256..1920`, lỗi `3030`/`3036`/`4006`/`5035`/`5004`, stream/base64/Response decoding, abort cleanup)
- [ ] `apps/server/src/lib/vocab/image-generator.ts` và `apps/server/src/lib/study-pack/reading-image-generator.ts` + tests pass cho mọi nhánh `IMAGE_GEN_PROVIDER` (`workers-ai`, `glm`, `disabled`, auto)
- [ ] `packages/infra` + `deploy.yml` + `deploy-staging.yml` + `topology-drift.test.mjs` đồng bộ biến `IMAGE_GEN_PROVIDER`, `WORKERS_AI_IMAGE_MODEL`, `WORKERS_AI_IMAGE_SIZE`, `WORKERS_AI_READING_IMAGE_SIZE`
- [ ] `pnpm check:types` (`14/14` không dùng `as`), `biome check .`, unit tests, drift/workflow tests và `build` (`7/7`) xanh
- [ ] Đã ship Beta lên `develop` + `Deploy Staging` xanh và Stable lên `main` (`v0.0.48`) + 6-shard E2E + `Deploy Production` xanh, có POT trên `#1261`

<!-- slug: workers-ai-image-gen -->
