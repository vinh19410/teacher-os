# Phase 1: API Contracts & GLM Reading 16:9

## Goal

Cung cấp hợp đồng Zod, mã lỗi trung tính, hàm kiểm tra điều kiện bài Reading hợp lệ và helper gọi GLM Image API tỉ lệ 16:9 (`1728x960`) tái dùng hạ tầng chống SSRF/retry/magic-bytes của `glm-vocab-image.ts` với đầy đủ unit test TDD.

## Files to Create or Modify

- `packages/api/src/lib/glm-vocab-image.ts`
- `packages/api/src/lib/glm-reading-image.ts` (create)
- `packages/api/src/contracts.ts`
- `packages/api/src/lib/glm-reading-image.test.ts` (create)
- `packages/api/src/assignment-question-schema.test.ts`

## Tasks & Steps

### Task 1.1 — Mở rộng `parseGlmImageSize` và chia sẻ helper gọi GLM từ `glm-vocab-image.ts`
- **Goal:** `glm-reading-image.ts` dùng lại trọn vẹn cơ chế gọi GLM, kiểm tra SSRF, retry CDN 404 và magic-bytes của `glm-vocab-image.ts` mà không nhân bản code, đồng thời hỗ trợ kích thước mặc định 16:9 (`1728x960`).
- **Target files and symbols:** `packages/api/src/lib/glm-vocab-image.ts` (`parseGlmImageSize`, `requestGlmImageForPrompt` hoặc `generateGlmImageWithFallback`).
- **Steps:**
  1. Cập nhật chữ ký `parseGlmImageSize(raw?: string | null, defaultSize: string = GLM_IMAGE_DEFAULT_SIZE): string` để dùng `defaultSize` khi input rỗng/sai định dạng/không chia hết cho 32.
  2. Export helper `executeGlmImageGeneration(opts: { primaryPrompt: string; fallbackPrompt?: string; options: GlmVocabImageOptions; defaultSize?: string }): Promise<GlmVocabImageResult>` thực thi `requestGlmImageForPrompt` (và fallback 1 lần sang `fallbackPrompt` chỉ khi `options.enableContentBlockFallback !== false` và lỗi là `IMAGE_GEN_CONTENT_BLOCKED`).
  3. Refactor `generateGlmVocabImage` dùng `executeGlmImageGeneration` để giữ nguyên 100% hành vi hiện tại của vocab.
- **Success criteria:** Các unit test hiện có trong `packages/api/src/lib/glm-vocab-image.test.ts` vẫn pass nguyên vẹn.
- **Verify:** `pnpm --filter @teacher-os/api test -- src/lib/glm-vocab-image.test.ts` exits 0.

### Task 1.2 — Viết test trước cho `glm-reading-image.ts` và contracts mới (TDD Red)
- **Goal:** Khóa đặc tả kích thước `1728x960`, làm sạch HTML/prefix tiêu đề, chính sách 1301 fallback (auto bật / custom tắt), và rule `isReadingExerciseIllustrationEligible` + schemas bằng test thất bại trước khi viết implementation.
- **Target files and symbols:** `packages/api/src/lib/glm-reading-image.test.ts`, `packages/api/src/assignment-question-schema.test.ts`.
- **Steps:**
  1. Tạo `packages/api/src/lib/glm-reading-image.test.ts` kiểm:
     - `parseGlmImageSize(undefined, GLM_READING_IMAGE_DEFAULT_SIZE)` trả `"1728x960"`.
     - `stripReadingTitlePrefix` bỏ `"Buổi 1 — ..."`, `"Day 2: ..."`.
     - `buildReadingIllustrationPrompt` rút plain text từ HTML `passage`, giữ negative rules cấm chữ/watermark, ưu tiên `customPrompt` khi có.
     - `generateGlmReadingIllustration` gửi `size: "1728x960"`; auto prompt retry 1 lần khi GLM 1301; `customPrompt` ném ngay `IMAGE_GEN_CONTENT_BLOCKED` sau đúng 1 lần gọi `fetch` (không fallback).
  2. Mở rộng `packages/api/src/assignment-question-schema.test.ts` cho `isReadingExerciseIllustrationEligible`, `libraryExerciseImagePatchSchema`, `libraryExerciseImageGenerateSchema`.
- **Success criteria:** Test mới chạy và fail đúng lý do thiếu symbol/module (TDD Red).
- **Verify:** `pnpm --filter @teacher-os/api test -- src/lib/glm-reading-image.test.ts` exits non-zero (Red state expected).

### Task 1.3 — Triển khai `glm-reading-image.ts` và contracts trong `packages/api` (TDD Green)
- **Goal:** Hoàn thiện module tạo ảnh Reading 16:9 và các schema/error code dùng chung cho server và admin UI.
- **Target files and symbols:** `packages/api/src/lib/glm-reading-image.ts`, `packages/api/src/contracts.ts` (`EXERCISE_IMAGE_ERROR_CODES`, `EXERCISE_IMAGE_CUSTOM_PROMPT_MAX_LENGTH`, `libraryExerciseImagePatchSchema`, `libraryExerciseImageGenerateSchema`, `isReadingExerciseIllustrationEligible`, `AdminLibraryExerciseImageResponse`).
- **Steps:**
  1. Tạo `packages/api/src/lib/glm-reading-image.ts` export `GLM_READING_IMAGE_DEFAULT_SIZE = "1728x960"`, `ReadingIllustrationPromptInput`, `stripReadingTitlePrefix`, `buildReadingIllustrationPrompt`, `buildSafeFallbackReadingPrompt`, `generateGlmReadingIllustration`.
  2. Trong `generateGlmReadingIllustration`: khi `input.customPrompt?.trim()` khác rỗng, ép `enableContentBlockFallback = false` khi gọi `executeGlmImageGeneration`; khi rỗng, cho phép fallback sang `buildSafeFallbackReadingPrompt(input)`.
  3. Trong `packages/api/src/contracts.ts`: khai báo `EXERCISE_IMAGE_ERROR_CODES`, `EXERCISE_IMAGE_CUSTOM_PROMPT_MAX_LENGTH = 600`, `libraryExerciseImagePatchSchema`, `libraryExerciseImageGenerateSchema`, `isReadingExerciseIllustrationEligible` (kiểm `skill === "reading"` và không phải `isImageBasedType("reading", ...)` ở `type`, `questions[].type`, `questions[].pin`, `groups[].type`), và `AdminLibraryExerciseImageResponse`.
- **Success criteria:** Toàn bộ test và typecheck của `packages/api` xanh.
- **Verify:** `pnpm --filter @teacher-os/api test && pnpm --filter @teacher-os/api check-types` exits 0.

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
