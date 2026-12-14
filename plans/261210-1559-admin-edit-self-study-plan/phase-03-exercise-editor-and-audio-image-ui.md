---
title: "Phase 3: Exercise Editor, Audio & Reading Image UI"
status: done
---

# Phase 3: Exercise Editor, Audio & Reading Image UI

## Goal
Xây dựng bộ component chỉnh sửa toàn diện cho từng bài tập `study_pack_exercise` (`ShadowingQuestionsEditor`, `ExerciseAudioPanel`, `ExerciseReadingImagePanel`, `LibraryExerciseEditor`, `LibraryExerciseEditorDialog`) tuân thủ `DESIGN.md`, xử lý kín các quy tắc `audioUrl` vs R2 `audioKey`, ảnh Reading `#1241` và bài Listening tạo mới 3 bước.

## Files to Create / Modify
- Create: `apps/admin/src/components/library/shadowing-questions-editor.tsx`
- Create: `apps/admin/src/components/library/shadowing-questions-editor.test.tsx`
- Create: `apps/admin/src/components/library/exercise-audio-panel.tsx`
- Create: `apps/admin/src/components/library/exercise-audio-panel.test.tsx`
- Create: `apps/admin/src/components/library/exercise-reading-image-panel.tsx`
- Create: `apps/admin/src/components/library/library-exercise-editor.tsx`
- Create: `apps/admin/src/components/library/library-exercise-editor.test.tsx`
- Create: `apps/admin/src/components/library/library-exercise-editor-dialog.tsx`

## Tasks & Steps

### Task 3.1 — `ShadowingQuestionsEditor` cho Listening Shadowing
- **Goal:** Cho phép chỉnh sửa danh sách câu shadowing (stem ≤ 500 ký tự, dịch tiếng Việt `translation` ≤ 500 ký tự, lên/xuống, thêm/xoá 1..40 câu) với dữ liệu đầu ra chuẩn schema (`answer: "PASS"`, `type: "shadowing"`, `opts: null`, `alts: ""`).
- **Target files and symbols:** `apps/admin/src/components/library/shadowing-questions-editor.tsx` (`ShadowingQuestionsEditor`), `shadowing-questions-editor.test.tsx`.
- **Steps:**
  1. Tạo component controlled nhận `questions`, `onChange`, `showErrors`.
  2. Hỗ trợ thêm câu, xoá câu (giữ tối thiểu 1 câu hoặc báo lỗi khi `ready`), di chuyển lên/xuống, sửa `stem` và `translation` (xoá key `translation` khi chuỗi rỗng sau trim).
  3. Viết unit test kiểm tra thêm/xoá/di chuyển câu, chuẩn hoá `PASS`/`shadowing`, và validation độ dài/trống.
- **Success criteria:** Unit test cho `ShadowingQuestionsEditor` pass 100%.
- **Verify:** `pnpm --filter admin test src/components/library/shadowing-questions-editor.test.tsx` exits 0.

### Task 3.2 — `ExerciseAudioPanel` (R2 upload, `<audio>` preview, external URL, delete guard)
- **Goal:** Quản lý audio cho bài Listening ở cả 2 chế độ: edit (tải R2 tức thời qua XHR có progress + abort, nghe trực tiếp qua `<audio controls>`, nhập URL HTTPS allowlist, xoá khi `draft`) và create (chọn file tạm để chạy chuỗi 3 bước khi submit).
- **Target files and symbols:** `apps/admin/src/components/library/exercise-audio-panel.tsx` (`ExerciseAudioPanel`), `exercise-audio-panel.test.tsx`.
- **Steps:**
  1. Validate client-side định dạng (`resolveLibraryAudioMimeType`) và trần 50 MB (`LIBRARY_AUDIO_MAX_BYTES` từ `@teacher-os/api/library-contracts`, KHÔNG nhầm với hằng 5 MB trong `contracts.ts`), báo lỗi inline rõ ràng khi reject.
  2. Ở chế độ edit: hiển thị trạng thái hiện tại (`R2` / `Link ngoài` / `Chưa có audio`), `<audio controls preload="none" src={adminLibraryExerciseAudioUrl(exerciseId, updatedAt)} />`, nút Tải lên / Thay file audio gọi `uploadAdminLibraryExerciseAudio`, và nút Xoá audio gọi `deleteAdminLibraryExerciseAudio` (khoá khi `status === "ready"` kèm tooltip giải thích).
  3. Khi upload R2 thành công, gọi callback cập nhật cache và bắt buộc reset `audioUrl` local về `""` để lần Lưu sau không gửi URL cũ ghi đè file R2.
  4. Ở chế độ create: cho phép chọn file local (lưu vào state `pendingAudioFile`) hoặc nhập `audioUrl` allowlist (mutual exclusion: chọn file thì xoá text `audioUrl`, gõ `audioUrl` thì xoá `pendingAudioFile`).
  5. Viết unit test verify upload thành công reset `audioUrl`, reject file sai loại/quá 50MB, và khoá nút Xoá khi `ready`.
- **Success criteria:** Unit test `exercise-audio-panel.test.tsx` pass 100%.
- **Verify:** `pnpm --filter admin test src/components/library/exercise-audio-panel.test.tsx` exits 0.

### Task 3.3 — `ExerciseReadingImagePanel` & `LibraryExerciseEditor` + `LibraryExerciseEditorDialog`
- **Goal:** Tạo form biên tập bài tập thư viện hoàn chỉnh tích hợp `QuestionKeyEditor`, `ShadowingQuestionsEditor`, `ExerciseAudioPanel`, và `ExerciseReadingImagePanel` (tái dùng `#1241`).
- **Target files and symbols:** `apps/admin/src/components/library/exercise-reading-image-panel.tsx`, `apps/admin/src/components/library/library-exercise-editor.tsx` (`LibraryExerciseEditor`), `apps/admin/src/components/library/library-exercise-editor.test.tsx`, `apps/admin/src/components/library/library-exercise-editor-dialog.tsx` (`LibraryExerciseEditorDialog`).
- **Steps:**
  1. Xây `ExerciseReadingImagePanel` cho bài Reading non-diagram ở chế độ edit: preview 16:9, tạo/tạo lại ảnh AI với gợi ý mô tả tuỳ chọn (nhãn UI chỉ ghi "AI", không hard-code "GLM" theo `#1261`), tải ảnh PNG/JPG/WebP ≤ 5MB, sửa/xoá URL thủ công, cập nhật `ADMIN_LIBRARY_EXERCISES_QUERY_KEY` + detail cache và hiện toast kèm `propagatedCount`.
  2. Xây `LibraryExerciseEditor` hỗ trợ `mode: "create" | "edit"`, `exerciseId` / `initialExercise`, `skillLocked`, `onSaved`, `onDirtyChange`:
     - Metadata: `title`, `skill` (disabled khi `skillLocked`), `part` (`ASSIGNMENT_PART_TYPES[skill].parts`), `type` (`libraryExerciseAllowedTypes(skill)`), `band` (`ASSIGNMENT_BANDS`), `level` (`STUDY_PACK_LEVELS` + option custom nếu legacy), `status` (`ready`/`draft`).
     - Nội dung: `passage` (`RichTextEditor`, bắt buộc khi `reading`), `transcript` (`RichTextEditor` luôn hiển thị cho `listening` kể cả `shadowing`), `note` (`RichTextEditor`), `ExerciseAudioPanel` (khi `listening`), `ExerciseReadingImagePanel` (chỉ khi edit và `isReadingExerciseIllustrationEligible({ skill, type, questions })` là `true`).
     - Câu hỏi: `ShadowingQuestionsEditor` + `intro` `RichTextEditor` khi `listening` + `shadowing`; ngược lại dùng `QuestionKeyEditor` với `showExplanation={true}`, `qStartOverride={1}`, `maxBank={LIBRARY_OPTION_BANK_MAX}`, `libraryMode={skill === "reading" || skill === "listening"}` (tuyệt đối KHÔNG `true` cho `grammar`/`vocabulary`), `allowedTypesOverride={libraryExerciseAllowedTypes(skill).filter((t) => t !== "mcq_many" && t !== "shadowing")}`, `collapsibleRows={true}`. Khi chuyển `type` sang `"shadowing"`: chuẩn hoá `questions` (`opts: null, alts: "", answer: "PASS", type: "shadowing"`) và đặt `optionBank: []`; khi chuyển từ `"shadowing"` sang dạng khác: đặt `type: null` trên từng câu để `AnswerKeyGrid` không giữ rác shadowing.
     - Quy tắc `imageUrl` khi submit `PUT /exercises/:id`: bỏ hẳn `imageUrl` (`undefined`) khi `isReadingExerciseIllustrationEligible({ skill, type, questions })` là `true` (ở chế độ edit); nếu đổi `skill` từ `reading` sang `grammar`/`vocabulary` (không phải `map`), gửi `imageUrl: ""` để dọn URL ảnh cũ; các trường hợp `diagram`/`map` giữ nguyên `imageUrl` qua `QuestionKeyEditor`.
     - Quy tắc tạo mới Listening có `pendingAudioFile`: chạy 3 bước `POST (draft, audioUrl: "")` → `PUT /audio` → nếu muốn `ready` thì `PUT (ready)`. Nếu Bước 2 HOẶC Bước 3 lỗi, chuyển editor sang chế độ edit của bài vừa tạo (cập nhật cả cache/audio R2 vừa upload nếu Bước 2 đã xong) để bấm Lưu thử lại chỉ gọi `PUT /exercises/:id`, không tạo trùng draft hay upload lại file.
  3. Tạo `LibraryExerciseEditorDialog` (role="dialog", Escape/backdrop đóng có confirm nếu dirty, scrollable body) theo `DESIGN.md`.
  4. Viết unit tests `library-exercise-editor.test.tsx` kiểm tra edit Reading không gửi `imageUrl`, Grammar không rơi về Reading types, Listening upload R2 3 bước và reset `audioUrl`, hiển thị `propagatedCount`.
- **Success criteria:** Toàn bộ tests trong `apps/admin/src/components/library/` đều pass.
- **Verify:** `pnpm --filter admin test src/components/library/` exits 0.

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
