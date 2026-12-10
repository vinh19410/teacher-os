---
phase: 1
title: "Phase 1: GLM Fetch Receiver Fix & TDD Tests"
status: done
priority: P1
effort: "30m"
dependencies: []
---

# Phase 1: GLM Fetch Receiver Fix & TDD Tests

## Goal
Tái hiện chính xác lỗi `Illegal invocation` của Cloudflare Workers bằng test TDD trước, sau đó sửa triệt để cách gọi `fetch` trong `packages/api/src/lib/glm-vocab-image.ts` và xác minh cả `packages/api` lẫn `apps/server`.

## Files to Create / Modify
- Modify: `packages/api/src/lib/glm-vocab-image.test.ts`
- Modify: `packages/api/src/lib/glm-reading-image.test.ts`
- Create: `apps/server/src/lib/study-pack/reading-image-generator.test.ts`
- Create: `apps/server/src/lib/vocab/image-generator.test.ts`
- Modify: `packages/api/src/lib/glm-vocab-image.ts`

## Tasks & Steps

### Task 1.1 — Add Workers-strict `globalThis.fetch` TDD tests in `@teacher-os/api` (RED)
- Goal: Tạo test tái hiện lỗi `Illegal invocation: function called with incorrect \`this\` reference.` trên cả pha `POST` và pha `GET` khi bỏ trống hoặc truyền `globalThis.fetch`, đồng thời kiểm tra receiver `this` của custom `fetchImpl`.
- Target files and symbols:
  - `packages/api/src/lib/glm-vocab-image.test.ts` (describe `"glm-vocab-image"`)
  - `packages/api/src/lib/glm-reading-image.test.ts` (describe `"glm-reading-image"`)
- Steps:
  1. Trong `glm-vocab-image.test.ts`, viết helper tạo regular `async function strictWorkersFetch(this: unknown, input: RequestInfo | URL, init?: RequestInit)` kiểm tra `if (this !== globalThis) throw new TypeError("Illegal invocation: function called with incorrect \`this\` reference. See https://developers.cloudflare.com/workers/observability/errors/#illegal-invocation-errors for details.");`.
  2. Thay tạm `globalThis.fetch` trong khối `try { ... } finally { globalThis.fetch = originalFetch; }` và viết test phủ 4 kịch bản: (a) omitted `fetchImpl` qua `1301` fallback retry + `302` redirect + `404` CDN retry (`downloadRetryDelaysMs: [0]`) + `200 PNG`; (b) explicit `fetchImpl: globalThis.fetch` trên `POST` và `GET`; (c) custom non-global regular `function` `fetchImpl` nhận `this === undefined` trên `POST` và `GET`; (d) bound custom `fetchImpl` giữ nguyên `this`.
  3. Trong `glm-reading-image.test.ts`, thêm test dùng regular `function` `strictWorkersFetch` gắn vào `globalThis.fetch` (restore trong `finally`) gọi `generateGlmReadingIllustration` khi bỏ trống `fetchImpl`, kiểm tra cả `POST` (`1728x960`) và `GET` tải ảnh.
- Success criteria: Hai file test mới phản ánh chính xác hành vi `workerd` và fail trước khi sửa code sản phẩm.
- Verify: `pnpm --filter @teacher-os/api test src/lib/glm-vocab-image.test.ts src/lib/glm-reading-image.test.ts` exits non-zero and prints `GLM network error: Illegal invocation: function called with incorrect`.

### Task 1.2 — Add server factory tests for Reading and Vocab GLM generators (RED)
- Goal: Bao phủ factory tầng server (`createGlmReadingIllustrationGenerator` và `createGlmVocabImageGenerator`) với Workers-strict `globalThis.fetch` stub và `AbortSignal`.
- Target files and symbols:
  - `apps/server/src/lib/study-pack/reading-image-generator.test.ts` (`createGlmReadingIllustrationGenerator`)
  - `apps/server/src/lib/vocab/image-generator.test.ts` (`createGlmVocabImageGenerator`)
- Steps:
  1. Tạo `apps/server/src/lib/study-pack/reading-image-generator.test.ts`: kiểm tra `createGlmReadingIllustrationGenerator({})` trả `undefined`; kiểm tra instance từ `{ GLM_API_KEY: "glm-secret" }` gọi `generate(..., controller.signal)` đi qua `POST` (`1728x960`) và `GET` trên `globalThis.fetch` strict-receiver stub (restore trong `finally`).
  2. Tạo `apps/server/src/lib/vocab/image-generator.test.ts`: kiểm tra `createGlmVocabImageGenerator({})` trả `undefined`; kiểm tra instance từ `{ GLM_API_KEY: "glm-secret" }` gọi `generate(..., controller.signal)` đi qua `POST` (`1280x1280`) và `GET` trên `globalThis.fetch` strict-receiver stub (restore trong `finally`).
- Success criteria: Cả hai file test tồn tại và fail đúng lỗi `Illegal invocation` trước khi sửa `glm-vocab-image.ts`.
- Verify: `pnpm --filter server test src/lib/study-pack/reading-image-generator.test.ts src/lib/vocab/image-generator.test.ts` exits non-zero and prints `GLM network error: Illegal invocation: function called with incorrect`.

### Task 1.3 — Implement `invokeFetch` in `packages/api/src/lib/glm-vocab-image.ts` (GREEN)
- Goal: Loại bỏ việc gọi `opts.fetchImpl(...)` với receiver là `opts`; luôn gọi `globalThis.fetch(input, init)` cho global fetch và bare call cho custom `fetchImpl`.
- Target files and symbols:
  - `packages/api/src/lib/glm-vocab-image.ts`: helper nội bộ `invokeFetch`, `downloadGeneratedImageAttempt`, `downloadGeneratedImage`, `requestGlmImageForPrompt`, `executeGlmImageGeneration`.
- Steps:
  1. Thêm hàm nội bộ `invokeFetch(fetchImpl: typeof fetch | undefined, input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): ReturnType<typeof fetch>` kiểm tra `if (!fetchImpl || fetchImpl === globalThis.fetch) return globalThis.fetch(input, init); return fetchImpl(input, init);`.
  2. Đổi kiểu `fetchImpl` thành `fetchImpl?: typeof fetch` ở tham số của `downloadGeneratedImageAttempt`, `downloadGeneratedImage`, và `requestGlmImageForPrompt`.
  3. Thay `opts.fetchImpl(...)` ở `downloadGeneratedImageAttempt` và `requestGlmImageForPrompt` bằng `invokeFetch(opts.fetchImpl, ...)`.
  4. Trong `executeGlmImageGeneration`, bỏ `const fetchImpl = options.fetchImpl ?? fetch;` và truyền `fetchImpl: options.fetchImpl` trực tiếp.
- Success criteria: Toàn bộ test ở `@teacher-os/api` và server factory test pass.
- Verify: `pnpm --filter @teacher-os/api test src/lib/glm-vocab-image.test.ts src/lib/glm-reading-image.test.ts && pnpm --filter server test src/lib/study-pack/reading-image-generator.test.ts src/lib/vocab/image-generator.test.ts` exits 0.

## Verification
- `pnpm --filter @teacher-os/api test` exits 0.
- `pnpm --filter server test src/lib/study-pack/reading-image-generator.test.ts src/lib/vocab/image-generator.test.ts src/routes/admin-library.test.ts src/routes/vocab-teacher.test.ts` exits 0.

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
