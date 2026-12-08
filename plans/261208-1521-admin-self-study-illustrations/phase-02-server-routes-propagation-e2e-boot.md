# Phase 2: Server Routes, Atomic Propagation & E2E Boot

## Goal

Tích hợp `ReadingIllustrationGenerator` (thật & fake 16:9), bổ sung 3 endpoint quản lý/upload/tạo ảnh AI cho `library_exercise` trong `/api/admin/library`, đồng bộ nguyên tử sang `assignment_prompt` trong cùng một `db.batch`, và dọn R2 theo ref-count an toàn.

## Files to Create or Modify

- `apps/server/src/lib/study-pack/reading-image-generator.ts` (create)
- `apps/server/src/lib/vocab/fake-image-generator.ts`
- `apps/server/src/app.ts`
- `apps/server/src/index.ts`
- `apps/e2e/src/boot.ts`
- `apps/server/src/routes/admin-library.ts`
- `apps/server/src/routes/admin-library.test.ts`

## Tasks & Steps

### Task 2.1 — Tạo `ReadingIllustrationGenerator`, mở rộng fake generator 16:9 và nối DI
- **Goal:** Server có provider tạo ảnh Reading 16:9 độc lập với `GLM_IMAGE_SIZE` của vocab, và E2E boot chạy offline hoàn toàn.
- **Target files and symbols:** `apps/server/src/lib/study-pack/reading-image-generator.ts` (`ReadingIllustrationGenerator`, `createGlmReadingIllustrationGenerator`), `apps/server/src/lib/vocab/fake-image-generator.ts` (`buildDeterministicTestPng`, `createFakeReadingIllustrationGenerator`), `apps/server/src/app.ts` (`AppDeps.getReadingIllustrationGenerator`), `apps/server/src/index.ts`, `apps/e2e/src/boot.ts`.
- **Steps:**
  1. Tạo `reading-image-generator.ts` kiểm `GLM_API_KEY`; chỉ đọc `GLM_READING_IMAGE_SIZE` (mặc định `GLM_READING_IMAGE_DEFAULT_SIZE = "1728x960"`), không đọc `GLM_IMAGE_SIZE`.
  2. Mở rộng `buildDeterministicTestPng(seedText, variant, dimensions?)` hỗ trợ `128×72` (guard buffer ≤ 65535) và thêm `createFakeReadingIllustrationGenerator()` kiểm marker trên `title + customPrompt` (`__glm_rate_limit__`, `__glm_blocked__`, `__glm_timeout__`, `__glm_fail__`).
  3. Nối `getReadingIllustrationGenerator` trong `AppDeps` → `adminLibraryRoutes`, memoize trong `apps/server/src/index.ts`, và truyền `createFakeReadingIllustrationGenerator()` trong `apps/e2e/src/boot.ts`.
- **Success criteria:** Typecheck `apps/server` và `apps/e2e` pass sau khi nối DI.
- **Verify:** `pnpm --filter server check-types` exits 0.

### Task 2.2 — Viết test tích hợp trước cho 3 route ảnh & propagation/R2 GC (TDD Red)
- **Goal:** Bao phủ auth/CSRF, raw upload validation, GLM error mapping, `409 force:false` & CAS conflict, đồng bộ active + `@superseded:`, giữ nguyên ảnh custom giáo viên (INF-03), bỏ qua `diagram`/`pin`/malformed JSON, `propagatedCount` chính xác khi xoá ảnh, và ref-counted R2 delete vs keep.
- **Target files and symbols:** `apps/server/src/routes/admin-library.test.ts`.
- **Steps:**
  1. Bổ sung test suite cho `PATCH /api/admin/library/exercises/:id/image`, `PUT /api/admin/library/exercises/:id/image`, `POST /api/admin/library/exercises/:id/image/generate`, và kiểm ref-counted R2 cleanup + propagation trên `PUT /exercises/:id` & `DELETE /exercises/:id`.
- **Success criteria:** Test mới fail vì route chưa tồn tại (TDD Red).
- **Verify:** `pnpm --filter server test -- src/routes/admin-library.test.ts` exits non-zero (Red state expected).

### Task 2.3 — Triển khai 3 route ảnh, atomic `db.batch` propagation & ref-counted R2 GC (TDD Green)
- **Goal:** Toàn bộ endpoint ảnh `library_exercise` hoạt động nguyên tử, an toàn concurrency và đúng mọi ràng buộc bảo mật.
- **Target files and symbols:** `apps/server/src/routes/admin-library.ts` (`isRawBinaryUpload`, `safeJsonArraySql`, `buildEligibleAssignmentPromptWhere`, `updateExerciseImageAtomic`, `extractManagedExerciseImageFilename`, `cleanupUnreferencedManagedExerciseImage`, `PATCH /exercises/:id/image`, `PUT /exercises/:id/image`, `POST /exercises/:id/image/generate`, `PUT /exercises/:id`, `DELETE /exercises/:id`).
- **Steps:**
  1. Thay `isRawAudioUpload` bằng `isRawBinaryUpload` dùng regex neo `/^(?:\/api\/admin\/library)?\/tests\/[^/]+\/parts\/[^/]+\/audio$/` và `/^(?:\/api\/admin\/library)?\/exercises\/[^/]+\/image$/`.
  2. Xây dựng `updateExerciseImageAtomic` chạy `db.batch` 2 statement: CAS `UPDATE study_pack_exercise ... WHERE id = ? AND image_url = ? RETURNING *` + `UPDATE assignment_prompt ... WHERE ... AND EXISTS (SELECT 1 FROM study_pack_exercise WHERE id = ? AND image_url = ?) RETURNING id`, dùng nested-CASE `safeJsonArraySql`, `SUBSTR` cho `@superseded:`, INF-03 guard, và `TRIM(image_url) <> TRIM(newUrl)`.
  3. Xây dựng `cleanupUnreferencedManagedExerciseImage` chỉ xoá prefix `library-images/spex-*` khi query 3 bảng (`study_pack_exercise`, `assignment_prompt`, `library_test_part`) trả 0 tham chiếu; fail-safe giữ nguyên nếu lỗi query.
  4. Triển khai `PATCH /exercises/:id/image`, `PUT /exercises/:id/image` (cancel body trên mọi early return, check header rẻ trước DB, `peekStream` + `matchesVocabImageMagic`), `POST /exercises/:id/image/generate` (forward `c.req.raw.signal`, `409` khi `force:false`, `Retry-After` khi `429`), và đồng bộ `PUT /exercises/:id` + `DELETE /exercises/:id`.
- **Success criteria:** Toàn bộ test trong `admin-library.test.ts` và typecheck `server` pass.
- **Verify:** `pnpm --filter server test -- src/routes/admin-library.test.ts && pnpm --filter server check-types` exits 0.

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
