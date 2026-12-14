---
title: "Phase 1: Contracts & Server API (TDD)"
status: done
---

# Phase 1: Contracts & Server API (TDD)

## Goal
Hoàn thiện contracts `@teacher-os/api` và toàn bộ endpoint `/api/admin/library/exercises/:id*` trên `apps/server` (GET detail, GET/PUT/DELETE audio, PUT update kèm propagation an toàn và CAS chống race), có test TDD bao phủ cả 3 bất biến red-team của `kongming`.

## Files to Create / Modify
- Modify: `packages/api/src/contracts.ts`
- Modify: `packages/api/src/assignment-question-schema.test.ts`
- Modify: `packages/api/src/study-pack-seed.contracts.test.ts`
- Modify: `apps/admin/src/routes/_auth/library/packs.test.tsx` (cập nhật 5 fixture `LibraryExerciseView` giữ `check-types` xanh)
- Modify: `apps/server/src/app.ts`
- Modify: `apps/server/src/routes/admin-library.ts`
- Modify: `apps/server/src/routes/admin-library.test.ts`

## Tasks & Steps

### Task 1.1 — Contracts cho `libraryExerciseUpdateSchema`, `LibraryExerciseView` và error codes
- **Goal:** Mở đường cập nhật mọi bài Listening dùng R2 `audioKey` (vốn có `audioUrl: ""`), thống nhất danh sách `type` hợp lệ theo skill, và bổ sung metadata audio an toàn lên `LibraryExerciseView`.
- **Target files and symbols:** `packages/api/src/contracts.ts` (`libraryExerciseAllowedTypes`, `validateLibraryExercise`, `libraryExerciseCreateSchema`, `libraryExerciseUpdateSchema`, `LibraryExerciseView`, `EXERCISE_AUDIO_ERROR_CODES`, `AdminLibraryExerciseUpdateResponse`, `AdminLibraryExerciseAudioResponse`).
- **Steps:**
  1. Export `libraryExerciseAllowedTypes(skill: LibraryExerciseSkill): readonly string[]` trả về danh sách `type` duy nhất theo `ASSIGNMENT_PART_TYPES[skill].types` cộng thêm `["mcq_many", "fill_blank", "match_names", "matching"]` cho `reading` và `["mcq_many", "shadowing"]` cho `listening`. Gọi hàm này bên trong `validateLibraryExercise`.
  2. Thêm tham số `options: { requireAudioUrlForListeningReady?: boolean } = {}` vào `validateLibraryExercise`: `libraryExerciseCreateSchema` truyền `{ requireAudioUrlForListeningReady: true }`, còn `libraryExerciseUpdateSchema` truyền `{ requireAudioUrlForListeningReady: false }`. Với `requireAudioUrlForListeningReady === false`, vẫn bắt buộc `isAllowedStudyPackAudioUrl` nếu `audioUrl.trim() !== ""` và vẫn cấm `audioUrl` khác rỗng ở các skill khác `listening`.
  3. Bổ sung vào `LibraryExerciseView`: `hasAudio: boolean; audioName: string; audioSource: "none" | "r2" | "external";`, và cập nhật 5 fixture `LibraryExerciseView` trong `apps/admin/src/routes/_auth/library/packs.test.tsx` để `pnpm check-types` tiếp tục xanh.
  4. Export `AdminLibraryExerciseUpdateResponse`, `AdminLibraryExerciseAudioResponse`, và `EXERCISE_AUDIO_ERROR_CODES` (`EXERCISE_NOT_FOUND`, `EXERCISE_AUDIO_REQUIRED`, `EXERCISE_AUDIO_NOT_SUPPORTED`, `EXERCISE_AUDIO_READY_LOCKED`, `EXERCISE_CHANGED`, `SKILL_IMMUTABLE`, `AUDIO_CHANGED`, `INVALID_AUDIO`, `AUDIO_TOO_LARGE`, `UNSUPPORTED_AUDIO_TYPE`, `LIBRARY_AUDIO_DISABLED`). (Lưu ý: KHÔNG tái dùng `NOT_READY` của `LIBRARY_ERROR_CODES` vì `library-error.ts` map mã đó sang thông báo publish bộ đề.)
- **Success criteria:** `libraryExerciseUpdateSchema` parse thành công toàn bộ 73 bài `first-step-gt2.json` (không cần placeholder `audioUrl`) và 69 bài `foun-gt1-discipline.json`, trong khi `libraryExerciseCreateSchema` vẫn giữ chặt như cũ.
- **Verify:** `pnpm --filter @teacher-os/api test` exits 0.

### Task 1.2 — Security middleware & DI wiring trong `apps/server/src/app.ts`
- **Goal:** Bảo vệ stream audio admin với `Cross-Origin-Resource-Policy: same-site` + `Referrer-Policy: no-referrer` và cấp `fetchExternalAudio` cho `adminLibraryRoutes`.
- **Target files and symbols:** `apps/server/src/app.ts` (middleware path list ~lines 386–416, `adminLibraryRoutes` call ~lines 547–556), `apps/server/src/routes/admin-library.ts` (`AdminLibraryDeps`).
- **Steps:**
  1. Thêm `"/api/admin/library/exercises/:id/audio"` vào mảng route CORP/Referrer trong `apps/server/src/app.ts`.
  2. Thêm `fetchExternalAudio?: typeof fetch;` vào `AdminLibraryDeps` và truyền `fetchExternalAudio: deps.fetchExternalAudio` khi mount `adminLibraryRoutes`.
- **Success criteria:** Response từ `/api/admin/library/exercises/:id/audio` luôn mang header `Cross-Origin-Resource-Policy: same-site` và `Referrer-Policy: no-referrer`.
- **Verify:** Covered by Task 1.5 integration tests (`pnpm --filter server test src/routes/admin-library.test.ts` exits 0).

### Task 1.3 — Server endpoints audio cho bài tập (`GET /exercises/:id`, `GET/PUT/DELETE /exercises/:id/audio`) & cleanup khi xoá bài
- **Goal:** Cho phép Admin nghe trước audio (cả `draft` và `ready`), tải file audio lên R2 (≤ 50 MB, magic-byte peek, CAS), xoá audio khi `draft`, và thu dọn R2 theo ref-count trên cả 3 bảng chỉ cho prefix `study-packs/admin-exercises/`.
- **Target files and symbols:** `apps/server/src/routes/admin-library.ts` (`isRawBinaryUpload`, `toLibraryExerciseView`, `cleanupUnreferencedManagedExerciseAudio`, `scheduleManagedAudioCleanup`, routes `GET /exercises/:id`, `GET /exercises/:id/audio`, `PUT /exercises/:id/audio`, `DELETE /exercises/:id/audio`, `DELETE /exercises/:id`).
- **Steps:**
  1. Mở `isRawBinaryUpload` cho `RAW_EXERCISE_AUDIO_UPLOAD_PATH_RE = /^(?:\/api\/admin\/library)?\/exercises\/[^/]+\/audio$/`.
  2. Cập nhật `toLibraryExerciseView`: tính `audioSource` (`r2` / `external` / `none`), `hasAudio`, `audioName = hasAudio ? extractAudioName(audioUrl || audioKey) : ""`.
  3. Viết `MANAGED_EXERCISE_AUDIO_KEY_RE = /^study-packs\/admin-exercises\/[a-zA-Z0-9_-]{1,120}\/[0-9a-f-]{36}\.[a-z0-9]{2,5}$/` và `cleanupUnreferencedManagedExerciseAudio` kiểm tra ref-count trên `study_pack_exercise.audio_key`, `assignment_prompt.audio_key`, `library_test_part.audio_key` (`LIMIT 1`) trước khi gọi `store.delete(oldAudioKey)`. Tuyệt đối không xoá seed key.
  4. Implement `GET /exercises/:id` (404 nếu thiếu) và `GET /exercises/:id/audio` (chạy được cho cả `draft` lẫn `ready`, truyền `Range` và `If-None-Match` vào `serveStudyPackAudio`).
  5. Implement `PUT /exercises/:id/audio`: check `store`, `Content-Length`, `LIBRARY_AUDIO_MIME`, `LIBRARY_AUDIO_MAX_BYTES` (`@teacher-os/api/library-contracts`, 50 MB), `X-File-Name`, load exercise (404 / 422 nếu không phải `listening`), `peekStream` + `matchesLibraryAudioMagic`, tạo `safeId = id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120) || "ex"`, put R2 tại `study-packs/admin-exercises/${safeId}/${uuid}.${ext}`. Tính `nextUpdatedAt = new Date(Math.max(Date.now(), existing.updatedAt.getTime() + 1))` (`nextUpdatedAtMs = nextUpdatedAt.getTime()`). Chạy `db.batch`: Statement 1 CAS update `libraryExercise` (`audioKey`, `audioUrl: ""`, `updatedAt: nextUpdatedAt`) với `WHERE` kiểm tra đủ `id`, `skill = 'listening'`, `(existing.audioKey === null ? isNull(audioKey) : eq(audioKey, existing.audioKey))`, `eq(audioUrl, existing.audioUrl)`, `eq(updatedAt, existing.updatedAt)`; Statement 2 propagate sang `assignmentPrompt` (`audioKey`, `audioUrl: ""`, `audioName: extractAudioName(newKey)`) với điều kiện `EXISTS (SELECT 1 FROM study_pack_exercise WHERE id = :id AND audio_key = :newKey AND status = 'ready' AND updated_at = :nextUpdatedAtMs)`. On 0 rows: huỷ object mới, trả 404 hoặc 409 `AUDIO_CHANGED`. On success: schedule cleanup `existing.audioKey`, trả `{ exercise, propagatedCount }`.
  6. Implement `DELETE /exercises/:id/audio`: 503 nếu thiếu store, 404 nếu thiếu bài, 422 nếu không phải `listening`, 409 `EXERCISE_AUDIO_READY_LOCKED` nếu `status === "ready"`, idempotent 200 nếu đã không có audio, CAS update trên `status = 'draft'` + `COALESCE(audio_key, '')` + `audio_url` + `updated_at = :oldUpdatedAtMs`, schedule cleanup `existing.audioKey`.
  7. Cập nhật `DELETE /exercises/:id` để select thêm `audioKey` và gọi `scheduleManagedAudioCleanup(existing.audioKey)` sau khi xoá row.
- **Success criteria:** Upload audio cập nhật R2 + `assignment_prompt` nguyên tử với `audioName` khớp 100% `buildDesiredExercisePrompt`, không bao giờ xoá nhầm seed key, và `GET /exercises/:id/audio` hỗ trợ seek `206 Partial Content`.
- **Verify:** `pnpm --filter server test src/routes/admin-library.test.ts` exits 0.

### Task 1.4 — Nâng cấp `PUT /exercises/:id` với khóa `skill`, CAS chặt và propagation an toàn
- **Goal:** Sửa nội dung bài tập an toàn dưới concurrent edits, bảo toàn toàn vẹn `quiz_attempt` cũ khi đổi `type`, bảo toàn `#1241` và cột giáo viên/hybrid trên `assignment_prompt`.
- **Target files and symbols:** `apps/server/src/routes/admin-library.ts` (handler `PUT /exercises/:id`).
- **Steps:**
  1. Nếu `body.data.skill !== existing.skill`: kiểm tra tham chiếu ở `study_pack_item` và `assignment_prompt` (exact + `@superseded:`); nếu có → trả `409 SKILL_IMMUTABLE`.
  2. Tính `trimmedAudioUrl = body.data.audioUrl.trim()`, `effectiveAudioKey = body.data.skill !== "listening" ? null : trimmedAudioUrl ? null : (existing.audioKey?.trim() || null)`. Nếu `listening` + `ready` mà thiếu cả `trimmedAudioUrl` và `effectiveAudioKey` → `400 EXERCISE_AUDIO_REQUIRED`. Tính `effectiveAudioName` bằng `extractAudioName`.
  3. Tính `nextUpdatedAt = new Date(Math.max(Date.now(), existing.updatedAt.getTime() + 1))`. Statement 1 CAS trên `id`, `imageUrl = existing.imageUrl`, `updatedAt = existing.updatedAt`, và `audioKey` khớp `existing.audioKey`.
  4. Khi `body.data.status === "ready"`: Statement 2 update `assignmentPrompt` khớp `(library_ref = 'library_exercise:<id>' OR SUBSTR(library_ref, 1, len) = 'library_exercise:<id>@superseded:') AND skill = :skill AND EXISTS (SELECT 1 FROM study_pack_exercise WHERE id = :id AND updated_at = :nextUpdatedAtMs) AND (${assignmentPrompt.type} = ${body.data.type} OR NOT EXISTS (SELECT 1 FROM class_assignment ca INNER JOIN quiz_attempt qa ON qa.assignment_id = ca.id WHERE ca.prompt_id = assignment_prompt.id))` (guard SQL này luôn chạy ở mọi lần sửa, tránh mở khoá prompt bị skip ở lần sửa #2!). Không đụng `writing_*`, `word_bank`, `groups`, `cue_*`, `source`, `prompt`, `status`. Giữ nguyên rule `#1241` cho `imageUrl` (omitted → giữ nguyên; Reading eligible → SQL `CASE` chỉ bọc riêng cột `image_url`, vẫn update các cột nội dung còn lại; diagram/map → ghi thẳng).
  5. Khi `body.data.status === "ready" && body.data.title !== existing.title`: thêm Statement 3 đồng bộ `class_assignment.title` cho `class_study_pack_id IS NOT NULL AND title = existing.title` kèm gate `prompt_id IN (SELECT id FROM assignment_prompt WHERE <exact-or-superseded-ref> AND (${assignmentPrompt.type} = ${body.data.type} OR NOT EXISTS (... quiz_attempt ...))) AND EXISTS (SELECT 1 FROM study_pack_exercise WHERE id = :id AND updated_at = :nextUpdatedAtMs)`.
  6. Nếu Statement 1 trả 0 rows → reread phân biệt `404` vs `409` (`IMAGE_CHANGED` / `AUDIO_CHANGED` / `EXERCISE_CHANGED`). On success: cleanup ảnh/audio cũ nếu đổi và trả `200 { exercise, propagatedCount }`.
- **Success criteria:** Thua CAS trả `409` và 0 row `assignment_prompt`/`class_assignment` bị sửa; đổi `type` không phá điểm/review của `quiz_attempt` đã nộp; sửa typo/đáp án/passage đồng bộ đúng tất cả lớp đã gán mà giữ nguyên ảnh tuỳ biến và đề gộp Writing.
- **Verify:** `pnpm --filter server test src/routes/admin-library.test.ts` exits 0.

### Task 1.5 — TDD Tests cho 3 Kongming Red-Team Invariants
- **Goal:** Viết test cơ học phủ đủ 3 bất biến red-team trước/song song implementation để chứng minh tính đúng đắn trên SQLite/libsql thật.
- **Target files and symbols:** `packages/api/src/study-pack-seed.contracts.test.ts`, `packages/api/src/assignment-question-schema.test.ts`, `apps/server/src/routes/admin-library.test.ts`.
- **Steps:**
  1. Thêm test contract round-trip 100% bài tập `first-step-gt2.json` và `foun-gt1-discipline.json` qua `libraryExerciseUpdateSchema` không cần placeholder `audioUrl`.
  2. Thêm integration test trong `admin-library.test.ts` cho Invariant #1 (round-trip 142 bài seed, mutual exclusion `audioUrl`/`audioKey`, `isExercisePromptSynced` === true sau `PUT /audio`, seed key không bị xoá dù đổi audio `b02`, ref-count 3 bảng cho `study-packs/admin-exercises/`, cleanup audio khi `DELETE /exercises/:id`).
  3. Thêm integration test cho Invariant #2 (ma trận 6 `assignment_prompt`, giữ `quiz_attempt` review `gradeQuiz` khi đổi `type` VÀ tiếp tục giữ nguyên ở lần sửa #2 chỉ đổi `title`/`passage`, `class_assignment.title` sync, `SKILL_IMMUTABLE` 409, CAS race 409 với 0 row propagated).
  4. Thêm integration test cho Invariant #3 (CORP `same-site`, `Referrer-Policy: no-referrer`, `Range` 206, preview `draft`, 403 non-admin/CSRF, 415 polyglot magic bytes, 413 >50MB, 409 `EXERCISE_AUDIO_READY_LOCKED` cho `DELETE /audio` khi `ready`).
- **Success criteria:** Tất cả unit & integration tests trong `@teacher-os/api` và `server` pass hoàn toàn.
- **Verify:** `pnpm --filter @teacher-os/api test && pnpm --filter server test src/routes/admin-library.test.ts` exits 0.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same failure evidence to the user. Never continue by self-reasoning.
