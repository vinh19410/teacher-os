---
title: "Fix Cloudflare Workers Illegal invocation in GLM Image Generation"
description: "Khắc phục lỗi Illegal invocation: function called with incorrect this reference trên Cloudflare Workers cho đường gọi GLM Image API dùng chung (Reading illustration & Vocab image), bổ sung test TDD giả lập strict receiver của Workers và phát hành hai chặng Beta -> Stable."
status: completed
priority: P1
effort: "1h"
tags: [bugfix, api, server, cloudflare-workers, glm]
created: 2026-12-10
---

# Fix Cloudflare Workers `Illegal invocation` in GLM Image Generation (#1258)

## Overview

Endpoint `POST /api/admin/library/exercises/:id/image/generate` (và đường dẫn anh em `POST /api/kernel/vocab/words/:wordId/image/generate`) trên Cloudflare Workers (`workerd`) ném lỗi `TypeError: Illegal invocation: function called with incorrect \`this\` reference` tại `packages/api/src/lib/glm-vocab-image.ts`. Nguyên nhân gốc là `executeGlmImageGeneration` lấy `const fetchImpl = options.fetchImpl ?? fetch;` rồi truyền qua object `opts` tới `requestGlmImageForPrompt(opts)` (dòng `769`) và `downloadGeneratedImageAttempt(opts)` (dòng `566`), khiến lệnh gọi `opts.fetchImpl(...)` gán `this = opts` thay vì `globalThis`.

Giải pháp thêm helper nội bộ `invokeFetch` trong `packages/api/src/lib/glm-vocab-image.ts` để gọi trực tiếp `globalThis.fetch(input, init)` khi `fetchImpl` vắng mặt hoặc bằng `globalThis.fetch`, và gọi bare `fetchImpl(input, init)` (`this === undefined`) đối với custom `fetchImpl`, kèm bộ unit test TDD tái hiện đúng lỗi `workerd` trên cả `packages/api` và `apps/server`.

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  1. `packages/api/src/lib/glm-vocab-image.ts`: bổ sung `invokeFetch` (internal), đổi `fetchImpl?: typeof fetch` ở 3 helper nội bộ, bỏ `options.fetchImpl ?? fetch` ở `executeGlmImageGeneration`, thay `opts.fetchImpl(...)` ở dòng `566` và `769` bằng `invokeFetch(opts.fetchImpl, ...)`.
  2. `packages/api/src/lib/glm-vocab-image.test.ts` & `packages/api/src/lib/glm-reading-image.test.ts`: test TDD với regular `function` stub `globalThis.fetch` ném `Illegal invocation` khi `this !== globalThis`, phủ omitted `fetchImpl` (cả `POST`, `1301` fallback, `GET` redirect + CDN `404` retry), explicit `fetchImpl: globalThis.fetch`, custom `fetchImpl` nhận `this === undefined`, và bound `fetchImpl`.
  3. `apps/server/src/lib/study-pack/reading-image-generator.test.ts` & `apps/server/src/lib/vocab/image-generator.test.ts`: unit test factory với Workers-strict `globalThis.fetch` stub + `AbortSignal`.
  4. Kế hoạch tại `plans/261210-1311-fix-glm-image-illegal-invocation/`, GitHub issue + POT comment, Beta PR (`develop`) + Staging CI, và Stable PR (`main`, cherry-pick không kéo `#1257`, bump `package.json` + `CHANGELOG.md`) + Production CI/E2E/Deploy.
- **Explicit Non-Goals:**
  - Không sửa các adapter khác (`openai-grader.ts`, `openai-generator.ts`, `sepay-client.ts`, `study-pack-audio.ts`, `vocab-media.ts`, `zoom-client.ts`) vì toàn bộ đã dùng bare function call hợp lệ trên `workerd`.
  - Không thay đổi public type/signature (`GlmVocabImageOptions`, `executeGlmImageGeneration`, `generateGlmVocabImage`, `generateGlmReadingIllustration`) hay thông báo lỗi redaction của `downloadGeneratedImageAttempt`.
  - Không sửa evergreen docs (`docs/`, `AGENTS.md`) và không chạy full E2E suite ở local (`AGENTS.md`).

## Goals

| # | Goal | Priority |
|---|---|---|
| 1 | Khắc phục triệt để `Illegal invocation` trên `workerd` ở cả pha `POST /images/generations` lẫn pha `GET <url>` của `glm-vocab-image.ts` | P0 |
| 2 | Bổ sung unit test TDD tái hiện đúng `this !== globalThis` trên cả `packages/api` lẫn server generator factories | P0 |
| 3 | Vượt toàn bộ local gates, fresh code review, và ship hai chặng Beta (`develop`) -> Stable (`main`) không kéo commit ngoài phạm vi | P1 |

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: GLM Fetch Receiver Fix & TDD Tests](./phase-01-glm-fetch-fix-tdd.md) | Pending |
| 2 | [Phase 2: Review, Quality Gates & Dual-Stage Ship](./phase-02-review-and-dual-stage-ship.md) | Pending |

## Success Criteria

- [x] Unit test mới FAIL đúng chuỗi `GLM network error: Illegal invocation: function called with incorrect \`this\` reference.` trước khi sửa code sản phẩm (RED), và PASS 100% sau khi sửa (GREEN).
- [x] Cả `createGlmReadingIllustrationGenerator` và `createGlmVocabImageGenerator` gọi `globalThis.fetch` thành công với receiver `globalThis` qua cả `POST` và `GET`.
- [ ] `pnpm exec biome check .`, `pnpm check-types`, `CI=1 pnpm test`, `pnpm build` đều pass trên cả nhánh beta và nhánh stable.
- [ ] Beta PR merge vào `develop` với CI + Deploy Staging xanh; Stable PR cherry-pick đúng fix + bump version + `CHANGELOG.md` (không chứa `#1257`) merge vào `main` với CI + 6-shard E2E + Deploy Production xanh và có POT comment trên GitHub issue.

## Red Team Review

- **Pha tải ảnh bị nuốt lỗi (`glm-vocab-image.ts:566` & `681-686`):** Nếu chỉ sửa `opts.fetchImpl` ở `requestGlmImageForPrompt` (`769`) mà bỏ sót `downloadGeneratedImageAttempt` (`566`), `TypeError: Illegal invocation` trong pha `GET` sẽ bị `catch` bọc thành `RetryableDownloadError`, lặp 3 lần retry tốn 9.5s rồi trả `"Failed to download generated image"`. Test bắt buộc phải phủ cả luồng `url` + `302` redirect + `404` retry.
- **Arrow function làm test giả:** Stub `globalThis.fetch` bằng arrow function không bind `this`, khiến test pass giả trên code lỗi. Bắt buộc dùng regular `async function (this: unknown, ...)` kiểm `this !== globalThis` và khôi phục `globalThis.fetch` trong `finally`.
- **Rò rỉ `opts.apiKey` qua `this`:** Gọi `opts.fetchImpl(...)` trước đây khiến một custom `fetchImpl` (hàm thường) nhận `this === opts` chứa `apiKey`. `invokeFetch` gọi bare `fetchImpl(input, init)` nên `this === undefined` (trừ khi caller tự `.bind(...)`).
- **Xung đột kiểu Node vs Workers (`@types/node` vs `@cloudflare/workers-types`):** Dùng `Parameters<typeof fetch>[0]`, `Parameters<typeof fetch>[1]`, `ReturnType<typeof fetch>` trong `invokeFetch` và kiểm tra `pnpm check-types` toàn monorepo.
- **Bẫy `--both` với `origin/main` local cũ & `#1257` trên `develop`:** `origin/main` local từng đứng ở `0.0.45` trong khi remote `main` đã lên `0.0.46` (`#1255`), và `origin/develop` có `#1257`. Bắt buộc `git fetch origin main develop`, nhánh stable trực tiếp từ `origin/main`, cherry-pick đúng commit của issue này, kiểm tra `git diff origin/main --stat`, rồi mới bump patch version và thêm `### Fixed` dưới `## 2026-12-10` trong `CHANGELOG.md`.

<!-- slug: fix-glm-image-illegal-invocation -->
