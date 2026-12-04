---
phase: 1
title: "Asset WebP, API Contracts & DB Migrations 0115/0116"
status: todo
priority: P1
effort: "2h"
dependencies: []
---

# Phase 1: Asset WebP, API Contracts & DB Migrations 0115/0116

## Goal

Tạo ảnh minh hoạ WebP cho bài Buổi 1 Disney, cập nhật API contracts (`packages/api`), mở rộng schema `study_pack_exercise` kèm migrations `0115`/`0116`, cập nhật seed/promote/audit pipelines và các unit tests tầng `api` + `db`.

## Files to Create / Modify

- Create: `packages/ui/src/assets/study-pack-images/first-step-gt2/b01-disney-middle-east.webp`
- Modify: `packages/api/src/contracts.ts`
- Modify: `packages/api/src/library-contracts.ts`
- Modify: `packages/api/src/study-pack-seed.contracts.test.ts`
- Modify: `packages/db/src/schema/study-pack.ts`
- Create: `packages/db/src/migrations/0115_study_pack_exercise_image_url.sql`
- Create: `packages/db/src/migrations/meta/0115_snapshot.json`
- Create: `packages/db/src/migrations/0116_backfill_disney_reading_illustration.sql`
- Create: `packages/db/src/migrations/meta/0116_snapshot.json`
- Modify: `packages/db/src/migrations/meta/_journal.json`
- Modify: `packages/db/seed-data/study-packs/first-step-gt2.json`
- Modify: `packages/db/src/seed/study-packs.ts`
- Modify: `packages/db/scripts/seed-study-packs.ts`
- Modify: `packages/db/src/seed/promote-study-packs.ts`
- Modify: `packages/db/src/audit/study-pack-materialized-prompts.ts`
- Modify: `packages/db/src/seed/r2-audio.test.ts`
- Modify: `packages/db/src/seed/study-packs.test.ts`
- Modify: `packages/db/src/seed/promote-study-packs.test.ts`
- Modify: `packages/db/src/audit/study-pack-materialized-prompts.test.ts`

## Tasks & Steps

### Task 1.1 — Sinh và tối ưu ảnh minh hoạ WebP cho Buổi 1
- **Goal:** Có tệp WebP 16:9 (`960×540`, `≤ 90 KB`), không chữ/logo/watermark tại `packages/ui/src/assets/study-pack-images/first-step-gt2/b01-disney-middle-east.webp`.
- **Target files and symbols:** `packages/ui/src/assets/study-pack-images/first-step-gt2/b01-disney-middle-east.webp`
- **Steps:**
  1. Gọi subagent `image-generator` sinh ảnh minh hoạ phong cách editorial (công viên giải trí lâu đài cổ tích bên vịnh nước ngọc lam và hàng cọ đảo Yas, Abu Dhabi / UAE lúc hoàng hôn, tuyệt đối không chữ, không số, không logo/watermark). Nếu `image-generator` lỗi, dùng fallback SVG 1280×720 rasterize qua Playwright Chromium.
  2. Dùng Python Pillow crop/resize chuẩn 16:9 (`960×540`) và lưu WebP (`quality=82, method=6`) vào `packages/ui/src/assets/study-pack-images/first-step-gt2/b01-disney-middle-east.webp`.
  3. Dùng `read_file` kiểm tra trực quan ảnh kết quả: xác nhận không có chữ/số/watermark/logo và tỉ lệ 16:9 cân đối.
- **Success criteria:** Tệp WebP tồn tại, kích thước `≤ 90 KB`, tỉ lệ `960×540`, sạch chữ và thương hiệu.
- **Verify:** `python3 -c "import os; from PIL import Image; p='packages/ui/src/assets/study-pack-images/first-step-gt2/b01-disney-middle-east.webp'; im=Image.open(p); print(im.size, os.path.getsize(p)); assert im.size==(960,540) and os.path.getsize(p)<=92160"` exits 0.

### Task 1.2 — Cập nhật API Contracts (`packages/api`)
- **Goal:** Cho phép cả HTTPS URL và canonical `/study-pack-images/...` trong `isAssignmentImageUrl`, giữ `library-contracts.ts` HTTPS-only, tách `imageUrl` optional cho `libraryExerciseUpdateSchema`, và cập nhật `LibraryExerciseView`.
- **Target files and symbols:**
  - `packages/api/src/contracts.ts` (`STUDY_PACK_IMAGE_PATH_PATTERN`, `isExternalAssignmentImageUrl`, `isStudyPackImagePath`, `isAssignmentImageUrl`, `libraryExerciseCreateSchema`, `libraryExerciseUpdateSchema`, `LibraryExerciseView`)
  - `packages/api/src/library-contracts.ts` (`validateLibraryPartReady`)
  - `packages/api/src/study-pack-seed.contracts.test.ts` (and contract unit tests)
- **Steps:**
  1. Thêm `STUDY_PACK_IMAGE_PATH_PATTERN`, `isExternalAssignmentImageUrl`, `isStudyPackImagePath` và cập nhật `isAssignmentImageUrl` trong `packages/api/src/contracts.ts`.
  2. Tách schema gốc cho `libraryExerciseCreateSchema` (`imageUrl` `.default("")`) và `libraryExerciseUpdateSchema` (`imageUrl` `.optional()`), kiểm định hợp lệ qua helper dùng chung.
  3. Thêm `imageUrl: string` vào `LibraryExerciseView`.
  4. Cập nhật `packages/api/src/library-contracts.ts` dùng `isExternalAssignmentImageUrl(part.imageUrl)`.
  5. Thêm/cập nhật unit tests trong `packages/api/src/` cho schema mới và kiểm tra file ảnh tồn tại cho mọi `/study-pack-images/...` trong seed JSON.
- **Success criteria:** Toàn bộ tests và typecheck trong `packages/api` pass.
- **Verify:** `pnpm --filter @teacher-os/api test && pnpm --filter @teacher-os/api check-types` exits 0.

### Task 1.3 — Cập nhật DB Schema, Migrations (`0115`, `0116`), Seed, Promote & Audit
- **Goal:** Thêm cột `study_pack_exercise.image_url`, backfill `sysex-first-step-gt2-b01` và các `assignment_prompt` đã materialize, đồng bộ toàn bộ pipeline seed/promote/audit.
- **Target files and symbols:**
  - `packages/db/src/schema/study-pack.ts` (`libraryExercise.imageUrl`)
  - `packages/db/src/migrations/0115_study_pack_exercise_image_url.sql`, `0116_backfill_disney_reading_illustration.sql`, `meta/0115_snapshot.json`, `meta/0116_snapshot.json`, `meta/_journal.json`
  - `packages/db/seed-data/study-packs/first-step-gt2.json` (`sysex-first-step-gt2-b01`)
  - `packages/db/src/seed/study-packs.ts`, `packages/db/scripts/seed-study-packs.ts`, `packages/db/src/seed/promote-study-packs.ts`, `packages/db/src/audit/study-pack-materialized-prompts.ts`
  - `packages/db/src/seed/r2-audio.test.ts`, `study-packs.test.ts`, `promote-study-packs.test.ts`, `study-pack-materialized-prompts.test.ts`
- **Steps:**
  1. Thêm `imageUrl: text("image_url").notNull().default("")` vào `libraryExercise`.
  2. Chạy `pnpm --filter @teacher-os/db run db:generate -- --name study_pack_exercise_image_url` tạo `0115`.
  3. Chạy `pnpm --filter @teacher-os/db run db:generate -- --custom --name backfill_disney_reading_illustration` tạo `0116` và điền 2 câu `UPDATE` có guard chặt (giữ `TRIM(image_url) = ''`, `skill = 'reading'`, `type <> 'diagram'`, `SUBSTR(..., 1, 53)`).
  4. Thêm `"imageUrl": "/study-pack-images/first-step-gt2/b01-disney-middle-east.webp"` vào riêng `sysex-first-step-gt2-b01` trong `first-step-gt2.json`.
  5. Cập nhật `study-packs.ts` (schema, upsert SQL, content hash, parity check), `seed-study-packs.ts` (`assertLocalSchemaReady`), `promote-study-packs.ts` (đủ 10 vị trí), và `study-pack-materialized-prompts.ts` (`MATERIALIZED_PROMPTS_AUDIT_SQL`).
  6. Cập nhật `r2-audio.test.ts` (PRAGMA & mock row) và bổ sung test cho `study-packs.test.ts`, `promote-study-packs.test.ts`, `study-pack-materialized-prompts.test.ts`.
- **Success criteria:** Tất cả tests và typecheck trong `packages/db` pass, chuỗi `0114 -> 0115 -> 0116` nối `prevId` liền mạch.
- **Verify:** `pnpm --filter @teacher-os/db test && pnpm --filter @teacher-os/db check-types` exits 0.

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
