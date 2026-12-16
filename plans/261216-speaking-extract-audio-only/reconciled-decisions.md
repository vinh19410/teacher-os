# Quyết định Hợp nhất Đặc tả (Reconciled Decisions) — Tách riêng Audio cho Bài nộp Speaking

- **Worktree:** `/data/projects/teacher-os-fix-speaking-audio-only`
- **Nhánh:** `fix/speaking-extract-audio-only` (`origin/develop` @ `ab1efd30`)
- **Ngày chốt:** 2026-12-16
- **Mục đích:** Giải quyết toàn bộ điểm lệch giữa `tech-spec.md` (Khoa), `po-spec.md` (Thảo) và `ux-spec.md` (Linh). **Tài liệu này là nguồn chân lý cao nhất** khi có khác biệt giữa 3 bản đặc tả; mọi phần không xung đột tiếp tục tuân theo 3 bản spec gốc.

---

## 1. Giới hạn dung lượng Speaking & Khóa API `PUT /api/student/attempts/:attemptId/media`

1. **Giữ nguyên hằng số dùng chung của Vocab / Library / Magic-byte để không hồi quy:**
   - **Tuyệt đối giữ nguyên** `QUIZ_MEDIA_MAX_BYTES = 50 * 1024 * 1024` và `QUIZ_MEDIA_TYPES` (12 MIME) trong `packages/api/src/contracts.ts`.
   - Không làm thay đổi Vocab Audio (`50 MB`), Library Audio (`50 MB`), Materials (`95 MB`), `media-magic.ts`, hay Placement Test.
2. **Các hằng số Speaking mới trong `packages/api/src/contracts.ts`:**
   - `SPEAKING_AUDIO_MAX_BYTES = 25 * 1024 * 1024` *(chuẩn thống nhất — thay cho `SPEAKING_AUDIO_EXTRACT_MAX_BYTES` trong `tech-spec.md`; dùng chung cho trần audio input phía client, trần audio sau tách, trần upload `PUT /api/student/attempts/:attemptId/media`, và đồng bộ `SPEAKING_ANALYSIS_AUDIO_MAX_BYTES` ở server)*.
   - `SPEAKING_VIDEO_INPUT_MAX_BYTES = 200 * 1024 * 1024` (trần video đầu vào trên trình duyệt học viên).
   - `SPEAKING_VIDEO_WEBAUDIO_FALLBACK_MAX_BYTES = 100 * 1024 * 1024` (trần video cho nhánh fallback Web Audio decode trên browser).
3. **Helper allowlist audio Speaking trong `packages/api/src/lib/quiz-media.ts`:**
   - Bổ sung `isAllowedSpeakingAudioMediaType(type: string): boolean`:
     ```ts
     export function isAllowedSpeakingAudioMediaType(raw: string): boolean {
     	return isAllowedQuizMediaType(raw) && !isVideoMediaType(raw);
     }
     ```
     *(khớp đúng 9 MIME audio của `QUIZ_MEDIA_TYPES`: `audio/mpeg`, `audio/mp4`, `audio/x-m4a`, `audio/aac`, `audio/wav`, `audio/x-wav`, `audio/wave`, `audio/webm`, `audio/ogg`).*
4. **Khóa `PUT /api/student/attempts/:attemptId/media` trong `apps/server/src/routes/student.ts`:**
   - Đổi ngưỡng dung lượng từ `QUIZ_MEDIA_MAX_BYTES` sang `SPEAKING_AUDIO_MAX_BYTES` (`25 MB`; `size > SPEAKING_AUDIO_MAX_BYTES` trả `413` `{ error: "payload too large" }`).
   - Vẫn kiểm tra `isAllowedQuizMediaType(contentTypeRaw)` và giữ chuẩn hóa tương thích Safari/OS cũ (`contentType === "video/mp4" && name.toLowerCase().endsWith(".m4a")` → `contentType = "audio/mp4"`).
   - **Sau bước chuẩn hóa đó**, kiểm `!isAllowedSpeakingAudioMediaType(contentType)`: nếu là `video/*` (kể cả `video/mp4`, `video/quicktime`, `video/webm`), hủy stream `c.req.raw.body?.cancel().catch(() => undefined)` và trả HTTP `415` (`{ error: "unsupported media type" }`).
   - **Giữ nguyên** `GET /api/student/attempts/:attemptId/media` và `GET /api/grading/:attemptId/media` phục vụ đầy đủ `QUIZ_MEDIA_TYPES` (bao gồm video cũ đã chốt điểm theo `BR-002` hoặc video cũ tách audio thất bại).
   - **Cập nhật `apps/server/src/routes/student-quiz-media.test.ts`:** xác nhận `PUT` chấp nhận đủ 9 MIME audio `≤ 25 MB` (gồm `.m4a` kèm `video/mp4`), từ chối `video/mp4`, `video/quicktime`, `video/webm` (`415`) và audio `> 25 MB` (`413`); đồng thời giữ/bổ sung test `GET` phát lại legacy `video/*` được seed trực tiếp vào DB + `MediaStore`.
5. **Cấu hình Dropzone & `Thay file` trong `apps/student`:**
   - Truyền `maxBytes={SPEAKING_AUDIO_MAX_BYTES}` (`25 MB`) và `videoMaxBytes={SPEAKING_VIDEO_INPUT_MAX_BYTES}` (`200 MB`) cho cả `<MediaDropzone>` và `handlePickedFiles` ở nút `Thay file`.

---

## 2. Chuẩn hóa 3 Mã lỗi Terminal mới trong `SPEAKING_ANALYSIS_ERROR_CODES`

1. **Bổ sung đúng 3 mã mới vào `SPEAKING_ANALYSIS_ERROR_CODES` (`packages/api/src/contracts.ts`):**
   - `NO_AUDIO_TRACK: "SPEAKING_ANALYSIS_NO_AUDIO_TRACK"` — khi extractor trả `no_audio_track` (video câm).
   - `AUDIO_EXTRACT_FAILED: "SPEAKING_ANALYSIS_AUDIO_EXTRACT_FAILED"` — khi extractor trả `unsupported_container` / `corrupt_container`, hoặc MIME video ngoài tập hỗ trợ tách.
   - `AUDIO_TOO_LARGE: "SPEAKING_ANALYSIS_AUDIO_TOO_LARGE"` — khi extractor trả `audio_too_large` hoặc raw legacy video `> QUIZ_MEDIA_MAX_BYTES` (`50 MB`).
   - *(Lưu ý: mã `aborted` do vượt budget `22_000 ms` trên server ánh xạ sang `SPEAKING_ANALYSIS_ERROR_CODES.TIMEOUT` — retryable).*
2. **Bất biến non-retryable & chống lặp vô hạn:**
   - Cả 3 mã mới **KHÔNG** thuộc `SPEAKING_ANALYSIS_RETRYABLE_ERROR_CODES` (`isSpeakingAnalysisRetryableError(...) === false`).
   - Cả 3 mã mới **KHÔNG** thuộc `LEGACY_VIDEO_AUTO_RECOVERY_ERROR_CODES` (auto-recovery chỉ nhận đúng `MEDIA_TOO_LARGE` và `UNSUPPORTED_MEDIA` khi bài là `video/*` chưa chốt điểm).
3. **Hiển thị & Microcopy trên `apps/web/src/components/grading/speaking-transcript-panel.tsx`:**
   - Cả 3 mã mới dùng `tone: "warn"` (`border-warn/50 bg-warn-soft`), chấm badge header `bg-warn`, **không** gắn `role="alert"`, `data-retryable="false"`, **ẩn nút `Thử lại`**.
   - **Câu chữ chuẩn (`errorCopyFor`):**
     - `NO_AUDIO_TRACK`: `"Tệp video bài nộp không có âm thanh nên không thể tách audio và tạo transcript tự động. Vui lòng kiểm tra trực tiếp tệp bài nói qua trình phát phía trên."`
     - `AUDIO_EXTRACT_FAILED`: `"Không thể tách phần âm thanh từ tệp video này (tệp có thể bị lỗi hoặc codec chưa hỗ trợ). Vui lòng xem hoặc tải tệp gốc qua trình phát phía trên để chấm thủ công."`
     - `AUDIO_TOO_LARGE`: `"Phần âm thanh của bài nói (sau khi tách khỏi video) vẫn vượt quá giới hạn 25 MB để tạo transcript tự động. Vui lòng nghe trực tiếp bài nói qua trình phát phía trên để chấm."`
     - `UNSUPPORTED_MEDIA` *(tinh chỉnh)*: `"Định dạng tệp bài nói hiện chưa được hỗ trợ chuyển văn bản tự động. Vui lòng dùng trình phát phía trên hoặc tải tệp về để chấm."`

---

## 3. Bảo vệ BR-002 (Bất biến bài đã chốt điểm) cả trong CAS `quiz_attempt` & Race Condition

1. **Trong `runClaimedSpeakingAnalysis` (`apps/server/src/lib/speaking-analysis/service.ts`):**
   - `SELECT` trên `quizAttempt` bổ sung `mediaName: quizAttempt.mediaName` và `gradedAt: quizAttempt.gradedAt`.
   - Nếu `params.mode === "full" && attemptRow.gradedAt !== null && attemptRow.mediaType && isVideoMediaType(attemptRow.mediaType)`:
     - **Tuyệt đối không** tách audio, không ghi/xóa R2, không sửa `quiz_attempt`.
     - Cập nhật `speaking_transcript_analysis` (fenced bởi `casWhere`) sang `status: "failed"`, `errorCode: SPEAKING_ANALYSIS_ERROR_CODES.LOCKED`, `aiResponseId: null`, `updatedAt: getNow(deps)`, rồi `return`.
   - Khi thay thế video → audio sau `store.put(newKey)`:
     - Câu `UPDATE quiz_attempt` **BẮT BUỘC** có điều kiện:
       ```ts
       and(
       	eq(quizAttempt.id, params.attemptId),
       	eq(quizAttempt.orgId, params.orgId),
       	eq(quizAttempt.mediaKey, oldKey),
       	isNull(quizAttempt.gradedAt),
       )
       ```
     - Chỉ `.set({ mediaKey: newKey, mediaName: nextName, mediaType: extracted.mime, mediaSize: replacementBytes.byteLength })` — **giữ nguyên `mediaUploadedAt`**.
   - **Nếu CAS thắng (`updatedAttempt.length > 0`):**
     - Đồng bộ `speaking_transcript_analysis.mediaKey = newKey` (fenced bởi `casWhere`).
     - Xóa `oldKey` nền best-effort qua `deps.runInBackground?.(store.delete(oldKey).catch(() => {}))`.
   - **Nếu CAS thua (`updatedAttempt.length === 0`):**
     - Lập tức xóa bù `newKey` qua `deps.runInBackground?.(store.delete(newKey).catch(() => {}))` (**tuyệt đối không xóa `oldKey`**).
     - Đọc lại `quiz_attempt` (`gradedAt`, `mediaKey`): nếu `gradedAt !== null`, cập nhật `speaking_transcript_analysis` (fenced bởi `casWhere`) sang `status: "failed"`, `errorCode: SPEAKING_ANALYSIS_ERROR_CODES.LOCKED`, `aiResponseId: null`; rồi `return` sạch (không chạy STT trùng).
2. **Trong `resolveSpeakingAnalysisForGrading` (`apps/server/src/lib/speaking-analysis/service.ts` & `apps/server/src/routes/grading.ts`):**
   - `grading.ts` truyền thêm `mediaType: loaded.row.mediaType` vào `attempt`.
   - Auto-recovery 1 lần chỉ kích hoạt khi đồng thời thỏa 6 điều kiện:
     1. `existing.status === "failed"`
     2. `existing.errorCode !== null && LEGACY_VIDEO_AUTO_RECOVERY_ERROR_CODES.includes(existing.errorCode)` (`MEDIA_TOO_LARGE` hoặc `UNSUPPORTED_MEDIA`)
     3. `attempt.mediaType !== undefined && attempt.mediaType !== null && isVideoMediaType(attempt.mediaType)`
     4. `attempt.gradedAt === null`
     5. `options?.autoTrigger !== false`
     6. `Boolean(deps.getSpeakingTranscriptAnalyzer?.())`
   - Thực hiện CAS update `speaking_transcript_analysis` về `status: "processing"`, `errorCode: null`, `startedAt: now` và gọi `scheduleSpeakingAnalysisTask(..., { mode: "full" })`.

---

## 4. React `key` 4-tuple & Bảo toàn Focus cho Media Players

1. **React `key` chuẩn 4 thành phần `` `${media.uploadedAt}:${media.type}:${media.size}:${media.name}` ``** trên:
   - `<SubmissionMediaPlayer>` tại `apps/web/src/components/grading/submission-view.tsx`
   - `<QuizMediaPlayer>` tại `apps/student/src/components/quiz/speaking-submission-panel.tsx` và `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx`
2. **Bảo vệ focus & chống gián đoạn trên trang chấm (`apps/web/src/components/grading/submission-view.tsx`):**
   - Theo `ux-spec.md` §2.1.1: chỉ phục hồi focus sang nút `"Nghe bài nói"` nếu `document.activeElement` ngay trước thời điểm remount nằm bên trong media wrapper; tuyệt đối không cướp focus từ `GradeForm`, không remount `GradeForm`, không `autoplay` và không `scrollIntoView`.
   - Thêm `data-testid="submission-media-container"` (`data-media-kind="audio|video"`), `data-testid="submission-media-meta"`, ghi chú `data-testid="submission-media-converted-note"` khi chuyển từ `video/*` → `audio/*` trong phiên, và phát `aria-live="polite"` 1 lần qua `speaking-transcript-live-status`.

---

## 5. Khóa chuỗi E2E/Unit Test sẵn có, Copy tiếng Việt & Design System v2 / A11y

1. **GIỮ NGUYÊN các chuỗi đang bị khóa bởi E2E/unit test:**
   - `apps/student/src/components/quiz/quiz-take-view.tsx` `uploadBlocker` title: giữ `"Đang tải file bài nói"` (cập nhật `description`: `"Rời trang bây giờ sẽ hủy việc xử lý và tải file bài nói. Bạn có chắc muốn rời trang?"`).
   - `resolveSubmitDisabledReason` trong `quiz-take-view.tsx`: khi `mediaUploading: true` vẫn trả `"Đang tải file bài nói lên — vui lòng chờ hoàn tất."`; thêm tham số tùy chọn `mediaExtracting?: boolean` trả `"Đang tách âm thanh từ video — vui lòng chờ hoàn tất."`.
   - Giữ nguyên: `"Tải file bài nói lên để nộp bài."`, nút `"Nghe lại bài nói"`, nút `"Nghe bài nói"`, footer `"Đã tải file bài nói"`.
2. **Bỏ hoàn toàn `"50 MB"` và `"720p"` khỏi mọi copy Speaking trong `apps/student`:**
   - `rejectMessage("size")` cho **video > 200 MB**:
     `` `Video ${formatMediaSize(file?.size ?? 0)} vượt quá giới hạn 200 MB. Hãy cắt ngắn video hoặc chọn file ghi âm (tối đa 25 MB).` ``
   - `rejectMessage("size")` cho **audio > 25 MB**:
     `` `File âm thanh ${formatMediaSize(file?.size ?? 0)} vượt quá giới hạn 25 MB. Hãy cắt ngắn bài nói hoặc lưu ở định dạng nhẹ hơn (MP3/M4A).` ``
   - Các copy khác ở Start Gate (`quiz-take-view.tsx`), Practice Intro (`practice-intro-screen.tsx`), Dropzone (`speaking-submission-panel.tsx`), `uploadFailure` `413`/`415`, trạng thái `extracting`, `speaking-extracted-hint`, `mediaIsVideo` trên `SpeakingTranscriptPanel` và bảng `data-testid` thực hiện theo `ux-spec.md` §1–§4.
3. **Bắt buộc sửa đủ 6 mục Design System v2 & A11y trong `ux-spec.md` §3.1:**
   - Thay token chết `bg-line` trong `speaking-submission-panel.tsx` → `bg-muted` (kèm `ring-1 ring-border/70 ring-inset`).
   - Truyền `className="whitespace-normal break-words text-destructive"` cho `<AttachmentDescription role="alert">` khi `state="error"`, và `className="whitespace-normal break-words"` khi `extracting`/`uploading`.
   - Nâng cấp hộp `notice` reject trong `speaking-submission-panel.tsx` sang `mb-2 rounded-lg border border-destructive/40 bg-destructive-soft px-3 py-2 text-foreground text-sm`.
   - Ánh xạ màu chấm badge trên `SpeakingTranscriptPanel` theo `failedMeta.tone` (`warn` → `bg-warn`, `neutral` → `bg-muted-foreground`, `destructive` → `bg-destructive`).
   - Thêm focus ring chuẩn v2 cho link `"Tải file về"` trong `quiz-media-player.tsx` và `submission-media-player.tsx`.
   - Giữ đúng 1 live region `aria-live="polite"` mỗi panel; `role="progressbar"` bỏ `aria-valuenow` khi indeterminate.

---

## 6. Chi tiết Client Extractor (`speaking-video-audio-extractor.ts` & `speaking-upload-state.ts`)

1. `AudioExtractResult` lỗi `audio_too_large` (trong `packages/api/src/lib/media-audio-extract.ts`) và `ClientVideoAudioExtractFailure` trả kèm `extractedSize?: number` (khi biết từ `stsz` hoặc WAV fallback) để UI hiển thị đúng dung lượng audio sau tách trong thông báo lỗi (`ux-spec.md` §1.4A).
2. `SpeakingUploadState` trong `apps/student/src/components/quiz/speaking-upload-state.ts`:
   - Hỗ trợ `extracting` (`{ kind: "extracting"; file: File; type: string; progress?: number | null }`),
   - Hỗ trợ `extractedFrom?: { name: string; size: number }` trên `uploading`, `processing`, `error`, và preview `done` (cho `speaking-extracted-hint`, tự ẩn khi reload/thay file audio thuần/xóa),
   - Hỗ trợ `retryFile?: File; retryType?: string` trên `error` (khi bước upload lỗi mạng sau khi tách xong, bấm `Thử lại` chỉ upload lại file audio đã tách).
3. Quy tắc `retryable` & `aborted`:
   - `retryable: false` cho `no_audio_track`, `audio_too_large`, `unsupported_container`/`corrupt_container`/`decode_failed`.
   - `retryable: true` cho lỗi runtime/timeout bất ngờ trong quá trình tách (`extract_failed`/`extract_timeout`).
   - `aborted` đưa panel về `{ kind: "idle" }` sạch, không hiện lỗi, không gọi `refetch()`, và giữ nguyên file đã lưu nếu đang ở luồng `Thay file`.

---

## 7. Lưu ý kỹ thuật nhị phân Pure-TS Extractor & 0 DB Migration

1. **WebM header ≤ 64 byte:** Đầu ra `audio/webm` phải có EBML header gọn (~31 byte) bảo đảm `DocType` (`0x42 0x82 0x84 "webm"`) nằm trọn trong 64 byte đầu để vượt qua `matchesQuizMediaMagic("audio/webm", head, size)`.
2. **Self-Verification Gate bắt buộc:** Mọi đầu ra `{ ok: true }` (`audio/mp4`, `audio/webm`, `audio/wav`, `audio/mpeg`) đều phải qua kiểm tra `0 < bytes.byteLength <= maxOutputBytes` và `matchesQuizMediaMagic(mime, bytes.subarray(0, QUIZ_MEDIA_MAGIC_PEEK_BYTES), bytes.byteLength) === true`.
3. **0 DB Schema Migration:** Tuyệt đối không chỉnh sửa `packages/db/src/schema/*` hay `packages/db/src/migrations/*`.
