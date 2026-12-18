# Quyết định Hợp nhất Đặc tả (Reconciled Decisions) — Nộp Nhiều File Bài Nói Speaking (1..10 File, Tối đa 50 MB/File)

- **Worktree:** `/data/projects/teacher-os-feat-speaking-multi-upload`
- **Nhánh:** `feat/speaking-multi-upload` (`origin/develop` @ `6e964515`)
- **Ngày chốt:** `2026-12-17`
- **Mục đích:** Giải quyết toàn bộ điểm lệch giữa `po-spec.md` (Thảo), `ux-spec.md` (Linh) và `tech-spec.md` (Khoa). **Tài liệu này là nguồn chân lý cao nhất** khi có khác biệt giữa 3 bản đặc tả; mọi phần không xung đột tiếp tục tuân theo 3 bản spec gốc.

---

## 1. Hằng số, Giới hạn Dung lượng & Phạm vi Cô lập (`packages/api/src/contracts.ts`, `apps/server/src/lib/speaking-analysis/media.ts`)

1. **`SPEAKING_MEDIA_MAX_FILES = 10`** *(mới)* — tối đa 10 file bài nói cho mỗi attempt Speaking.
2. **`SPEAKING_AUDIO_MAX_BYTES = 50 * 1024 * 1024`** (`50 MB`, nâng từ `25 MB`) — áp dụng cho audio đầu vào client, audio sau tách từ video ở client, và trần upload `POST`/`PUT /api/student/attempts/:attemptId/media` (`413` nếu vượt).
3. **`SPEAKING_STT_MAX_BYTES = 25 * 1024 * 1024`** (`25 MB`, mới) — tách cứng trong `apps/server/src/lib/speaking-analysis/media.ts`: `SPEAKING_ANALYSIS_AUDIO_MAX_BYTES = SPEAKING_STT_MAX_BYTES` (`25 MB`). Khi server tự tách video legacy trong `media.ts`, truyền tường minh `maxOutputBytes: SPEAKING_ANALYSIS_AUDIO_MAX_BYTES` (`25 MB`), không để ăn theo default `50 MB` của `packages/api/src/lib/media-audio-extract.ts`.
4. **`SPEAKING_VIDEO_INPUT_MAX_BYTES = 200 * 1024 * 1024`** — **GIỮ NGUYÊN `200 MB`** theo `ux-spec.md` Phương án A & `tech-spec.md` ADR-002 (**ghi đè** Phương án A `50 MB` của `po-spec.md`). Quyết định này bảo toàn tính năng `#1294` cho video quay điện thoại `60–180 MB` (phần audio tách ra chỉ `~2–10 MB ≤ 50 MB`), kết hợp chạy tách video tuần tự nghiêm ngặt `SPEAKING_VIDEO_EXTRACT_CONCURRENCY = 1` và nhả reference `File` video ngay sau tách để tránh OOM mobile. Mọi file gửi lên R2 tuyệt đối chỉ là audio `≤ 50 MB`. *(Giữ tách biệt hai hằng số `SPEAKING_AUDIO_MAX_BYTES` và `SPEAKING_VIDEO_INPUT_MAX_BYTES` để dễ điều chỉnh về sau nếu cần.)*
5. **`SPEAKING_VIDEO_WEBAUDIO_FALLBACK_MAX_BYTES = 100 * 1024 * 1024`** — giữ nguyên.
6. **`SPEAKING_TRANSCRIPT_MAX = 40_000`** — nâng từ `20_000` để chứa đủ transcript của tối đa 10 file, kèm phân bổ ngân sách ký tự công bằng theo từng file khi vượt trần.
7. **Giữ nguyên tuyệt đối (Zero Regression):** `QUIZ_MEDIA_MAX_BYTES = 50 MB`, `QUIZ_MEDIA_TYPES` (12 MIME), `QUIZ_MEDIA_NAME_MAX = 200`, `LIBRARY_AUDIO_MAX_BYTES`, `PLACEMENT_SPEAKING_MEDIA_MAX_BYTES`, `GRADING_FEEDBACK_AUDIO_MAX_BYTES`, Materials (`95 MB`), Vocab Audio (`vocab-teacher.ts`, `vocab-word-row.tsx`).
8. **Copy hiển thị dung lượng (Phương án A):** Start Gate, Practice Intro, Dropzone & thông báo lỗi validate dung lượng dùng **Phương án A** của `ux-spec.md` §1.2–§1.5 (`Tối đa 10 file · âm thanh tối đa 50 MB/file hoặc video tối đa 200 MB/file`).

---

## 2. Quy tắc xử lý Batch, Vượt trần `10` file & Chống trùng (`validateQuizMediaBatch`)

**Chốt Partial Acceptance theo `ux-spec.md` & `tech-spec.md` (ghi đè quy tắc reject-all-batch ở `po-spec.md` `BR-MULTI-03`/`AC-6`):**

1. Validate từng file trước (`name` → `type` → `empty` → `size`) và lọc trùng dấu vân tay `${file.name}\0${file.size}\0${file.lastModified}` so với hàng đợi đang chạy & các file đã tải trong cùng phiên hiện tại (vẫn cho phép 2 file trùng tên nếu khác `size` hoặc `lastModified`). File lỗi/trùng tuyệt đối không chiếm slot của file hợp lệ đứng sau.
2. `occupiedSlots = savedCount + activeInFlightCount` (thẻ `error` **không** chiếm slot); `remainingSlots = Math.max(0, 10 - occupiedSlots)`.
3. Nếu `remainingSlots === 0`: không nhận thêm file nào, hiện `speaking-batch-notice` (`destructive`): `"Đã đạt tối đa 10 file. Hãy xoá bớt file trước khi thêm file mới."`.
4. Nếu `validFiles.length > remainingSlots`: **chấp nhận đúng `remainingSlots` file hợp lệ đầu tiên** theo thứ tự chọn đưa vào hàng đợi, đánh dấu phần dư `reason: "limit"` (`limitExceeded: true`) và hiện `speaking-batch-notice` (`warn`) nêu rõ số file đã nhận, số file dư bị bỏ qua và tên tối đa 3 file dư đầu tiên (+ `và X file khác` nếu nhiều hơn).
5. Batch hỗn hợp (`≥ 2` file) có file lỗi + file hợp lệ: nhận các file hợp lệ trong `remainingSlots`, hiển thị các file lỗi dưới dạng dòng `error` (`retryable: false`) kèm lý do cụ thể (khi `savedCount === 0` và chỉ chọn 1 file duy nhất bị reject → hiển thị gọn qua `speaking-batch-notice` ngay trên Dropzone để chọn lại trong 1 bước).

---

## 3. Bảo toàn Thứ tự File (`BR-MULTI-05` & `AC-8`) & Hàng đợi 2 tầng (`apps/student/src/lib/speaking-upload-queue.ts`)

**Quyết định đồng bộ hóa thứ tự (giải quyết xung đột giữa `po-spec.md` `AC-8` và `tech-spec.md` `SPEAKING_UPLOAD_CONCURRENCY = 2`):**

1. **Tầng 1 — Video Extraction (`SPEAKING_VIDEO_EXTRACT_CONCURRENCY = 1`):** tách tuần tự từng video theo thứ tự chọn (FIFO), nhả reference `File` video gốc ngay sau khi tách xong, và **chạy gối đầu (prefetch)** tách video kế tiếp trong khi file đứng trước đang upload ở Tầng 2.
2. **Tầng 2 — Network Upload (`SPEAKING_UPLOAD_CONCURRENCY = 1`, Strict FIFO theo thứ tự chọn):** upload từng file non-error đứng đầu hàng đợi theo đúng thứ tự chọn (nếu phần tử đứng đầu là video đang `extracting`, Tầng 2 chờ đúng phần tử đó tách xong rồi mới upload để server cấp `position` chuẩn xác `1 → 2 → 3`; nếu phần tử đứng đầu lỗi tách/lỗi upload hoặc bị Hủy → lập tức chuyển sang phần tử kế tiếp để không bao giờ chặn cả đợt!).
3. Khi bấm **Thử lại** trên thẻ lỗi sau khi các file đứng sau đã lưu: kiểm tra `remainingSlots > 0`; nếu video đã tách audio thành công ở lần trước thì dùng lại `preparedFile` không tách lại; server cấp `position = MAX + 1` (nhất quán ADR-001 không re-index `position`).
4. Server vẫn giữ nguyên phòng vệ atomic `INSERT ... SELECT ... WHERE COUNT < 10` trong `db.batch` (ADR-004) cho đa tab / gọi API song song.

---

## 4. Database Schema `0138`, Dual-Read/Dual-Write Mirror, REST API, Mã lỗi & R2 Cleanup

Theo `tech-spec.md` §2 & §4:

1. **DB Schema & Migration `0138`:**
   - Tạo `packages/db/src/schema/quiz-attempt-media.ts` (export theo alphabet trong `packages/db/src/schema/index.ts`), `packages/db/src/migrations/0138_quiz_attempt_media.sql`, cập nhật `packages/db/src/migrations/meta/_journal.json` (`idx: 138`), thêm `fileResultsJson: text("file_results_json")` vào `speaking_transcript_analysis`, cập nhật comment `quiz-attempt.ts`.
   - Kiểm chứng `/readyz` schema objects (`+4`) & columns (`+10`) khớp 100% với Drizzle schema.
2. **Helper Dual-Read / Dual-Write (`apps/server/src/lib/attempt-media.ts`):**
   - Triển khai `loadAttemptMediaList`, `loadAttemptMediaBatch`, `buildPromoteLegacyMediaStmt`, `buildSyncAttemptMediaMirrorStmt`, `toQuizAttemptMediaItem`, `computeSpeakingMediaFingerprint`.
3. **Chuẩn hóa mã lỗi vượt 10 file:**
   - HTTP **`409`**, body `{ error: "media limit exceeded", code: "MEDIA_LIMIT_EXCEEDED" }` dùng `STUDENT_MEDIA_ERROR_CODES.MEDIA_LIMIT_EXCEEDED = "MEDIA_LIMIT_EXCEEDED"` (**ghi đè** `400` ở `ux-spec.md` và `SPEAKING_MEDIA_LIMIT_EXCEEDED` ở `po-spec.md`).
4. **Endpoints mới & Route Legacy:**
   - `POST /api/student/attempts/:attemptId/media` (`201 Created`, atomic 3-statement `db.batch` + xóa bù R2 khi thua race).
   - `DELETE /api/student/attempts/:attemptId/media/:mediaId` (`200 OK`, idempotent).
   - `GET /api/student/attempts/:attemptId/media/:mediaId` & `GET /api/grading/:attemptId/media/:mediaId` (hỗ trợ `200`/`206 Range`).
   - Giữ nguyên route legacy `PUT/DELETE/GET .../media` (cũng hỗ trợ `Range` và đồng bộ 2 bảng).
5. **Deploy-skew safety (ADR-003):**
   - Giữ nguyên `quizAttemptMediaSchema` `.strict()`; thêm `mediaItems` `.optional()` vào 4 DTO (`StudentQuizDetail.attempt`, `QuizAttemptSummary`, `QuizAttemptDetail`, `TeacherSubmission`) và **chỉ gắn key `mediaItems`** khi `skill === "speaking"` và `(c.req.query("mediaV") === "2" || items.length > 1)`.
6. **Security Middleware:**
   - Mở rộng `createQuizWriteGuard` (`apps/server/src/routes/student.ts`) chỉ cho 2 pattern collection/item media (`^\/api\/student\/attempts\/[^/]+\/media$` cho `PUT`/`POST`/`DELETE` và `^\/api\/student\/attempts\/[^/]+\/media\/[^/]+$` cho `DELETE`), giữ chặt `Origin` CSRF allowlist và JSON/bodyLimit cho mọi route khác.
   - Đăng ký `Cross-Origin-Resource-Policy: same-site` & `Referrer-Policy: no-referrer` trong `apps/server/src/app.ts` **TRƯỚC** `secureHeaders` cho cả `/api/student/attempts/:attemptId/media/:mediaId` và `/api/grading/:attemptId/media/:mediaId`.
7. **R2 Cleanup bắt buộc ở đủ 5 điểm:**
   - `apps/server/src/routes/student.ts` (upload race fallback, `PUT`, `DELETE`, `DELETE /:mediaId`).
   - `apps/server/src/lib/assignments/class-assignment-service.ts#recallClassAssignment`.
   - `apps/server/src/routes/kernel.ts` (`DELETE /enrollments/:enrollmentId` nhánh `active`).
   - `apps/server/src/routes/grading.ts` (`DELETE /demo-sample`).
   - `apps/server/src/lib/speaking-analysis/service.ts` (legacy video auto-replacement).
   - Ở các điểm xóa `quiz_attempt`, **bắt buộc** `DELETE FROM quiz_attempt_media ... RETURNING media_key` **TRƯỚC** `DELETE FROM quiz_attempt` trong cùng `db.batch`.

---

## 5. Speaking Transcript Analysis & AI Grading (`apps/server/src/lib/speaking-analysis/*` & `run-grading.ts`)

Theo `tech-spec.md` ADR-005, ADR-006 & §5:

1. `SPEAKING_ANALYSIS_AUDIO_MAX_BYTES = SPEAKING_STT_MAX_BYTES = 25 MB` (pre-skip audio `> 25 MB` không gọi `store.get`, `0 byte` RAM Workers).
2. Semaphore `STT_CONCURRENCY = 2`, `STT_MAX_INFLIGHT_BYTES = 26 MB`; checkpoint `file_results_json` multi-pass (`18_500 ms` soft budget, tối đa `6` pass, auto-resume qua `finalizeSpeakingAnalysis`).
3. **Zero-PII transcript:** `1` file giữ nguyên raw text; `>= 2` file ghép `[File ${ordinal}]\n${text}` cách bởi `\n\n` (dùng `ordinal = 1..N` theo danh sách nộp, tuyệt đối không đưa `mediaName` lên OpenAI). `wordCount` chỉ đếm lời nói thực (loại trừ nhãn `[File N]`).
4. **`speakingAnalysisSkippedFileSchema` (bổ sung `ordinal`):**
   - Schema `.strict()`: `{ mediaId, position, ordinal, name, size, reason }` với `ordinal: z.number().int().min(1)` khớp chính xác số thứ tự hiển thị `File k` kể cả khi `position` có khoảng trống sau khi xóa file ở giữa.
   - Server chỉ gắn key `skippedFiles` khi mảng khác rỗng.
5. Cập nhật prompt `openai-analyzer.ts` (không trích `[File N]` làm `quote`/`targetQuote`) và `run-grading.ts` (đọc đủ `mediaKeys[]`).
6. Giữ chặt `BR-001` (không lộ bất kỳ thông tin transcript/AI/`> 25 MB STT` sang học viên) và `BR-002` (bài đã chốt điểm bất biến hoàn toàn).

---

## 6. Shared UI & Student UI Contracts (`packages/ui`, `apps/student`)

1. **Bỏ nút `"Thay file"` (`speaking-replace-input`)** trong UI mới của `apps/student`, thống nhất dùng dropzone compact `"Thêm file"` + `"Xoá"` từng file; cập nhật đồng bộ unit/E2E test cũ (`speaking-submission-panel.test.tsx`, `student-quiz-take-review.spec.ts`).
2. **`MediaDropzone` (`packages/ui/src/components/quiz/media-dropzone.tsx`):** giữ mặc định `multiple = false` (không đổi `VocabWordRow`), bổ sung optional props `multiple?: boolean`, `onFiles?: (files: File[]) => void`, `variant?: "default" | "compact"`, `actionLabel?: string`, `draggingLabel?: string`, `ariaLabel?: string`, `promptLabel?: ReactNode`.
3. **`QuizSpeakingFooter` (`packages/ui/src/components/quiz/quiz-speaking-footer.tsx`):**
   - Props: `{ hasMedia: boolean; mediaCount?: number; inFlightCount?: number }` (giữ `data-testid="navigator-progress"`).
   - Copy chốt (bảo toàn chuỗi test khóa):
     - `savedCount === 0 && inFlightCount === 0`: `"Chưa tải file bài nói"`
     - `inFlightCount > 0 && savedCount === 0`: `` `Đang tải lên ${inFlightCount} file…` ``
     - `inFlightCount > 0 && savedCount > 0`: `` `Đang tải lên (${savedCount}/${SPEAKING_MEDIA_MAX_FILES} file đã xong)…` ``
     - `savedCount > 0 && inFlightCount === 0`: nếu `mediaCount === undefined` giữ `"Đã tải file bài nói"`, ngược lại `` `Đã tải file bài nói (${savedCount}/${SPEAKING_MEDIA_MAX_FILES})` `` (giữ substring `"Đã tải file bài nói"`!).
4. **Nhãn trạng thái `processing`:** giữ **`"Đang xử lý…"`** (khớp test `speaking-submission-panel.test.tsx:144-148`).
5. Giữ nguyên 100% nhóm chuỗi bị test khóa ở `ux-spec.md` §5.2 Nhóm A.
6. **Màn xem lại bài nộp (`/learn/quizzes/attempt/$attemptId`):** hỗ trợ `1..10` file đánh số `File 1..N`, `attempt-speaking-summary-meta`, lazy `<QuizMediaPlayer mediaId={item.id} />`, nút `Tải về` dùng fetch kèm `x-student-org-id` (`attempt-speaking-download-btn`).
7. React `key` 5-tuple `` `${item.id}:${item.uploadedAt}:${item.type}:${item.size}:${item.name}` `` và revoke blob URL theo `mediaId` khi xóa hoặc unmount.

---

## 7. Teacher Grading UI (`apps/web`) — Sticky Audio Dock 2 lớp & `SpeakingTranscriptPanel` phân đoạn theo file

1. **`SubmissionMediaPlayer`:** thêm `mediaId?: string` (overload tương thích ngược trên `fetchSubmissionMediaObjectUrl`) và **bắt buộc** gắn `onPlay={(e) => pauseOtherMediaElements(e.currentTarget)}` trên `<audio>` và `<video>`.
2. **`SubmissionView` (chọn thiết kế `ux-spec.md` §3.1 — Sticky Audio Dock 2 lớp, ghi đè danh sách phẳng không sticky ở `tech-spec.md` §6.4.3):**
   - `1` file: giữ nguyên layout sticky hiện tại + nút `Tải về` gọn.
   - `2..10` file: **Sticky Audio Dock 2 lớp** (`lg:sticky lg:top-3`, cao `~132–176px`), gồm thanh switcher `[‹] [File 1..N] [›]` (`submission-media-tab`, chấm `bg-warn` cho file `> 25 MB`/skip), metadata `File k/N` + badge `Không có transcript (> 25 MB)` + nút `Tải về` + `<SubmissionMediaPlayer>` cho `activeFile` (blob cache theo `mediaId` ở lớp cha, thu hồi khi đổi `attemptId`/unmount, không `autoplay`, bảo toàn `hadFocusInMediaRef` không cướp focus `GradeForm`), cộng nút `Xem danh sách cả N file` (`submission-media-list-toggle`) mở `submission-media-all-list` bên ngoài sticky.
3. **`SpeakingTranscriptPanel` (hợp nhất backend merged transcript + per-file UX của `ux-spec.md` §3.2):**
   - `1` file: giữ nguyên 100%.
   - `2..10` file: nhận thêm optional `mediaItems?: readonly QuizAttemptMediaItem[]` và `onSelectMediaFile?: (index: number) => void` từ `SubmissionView`.
   - Parse `[File k]\n` blocks trên `transcriptText` đối chiếu `mediaItems` và `analysis.skippedFiles` bằng helper thuần `parseMultiFileTranscriptSections` (fallback hiển thị raw segments + banner cảnh báo nếu không khớp định dạng `[File k]\n`).
   - Render phân đoạn `speaking-transcript-file-section` cho `File 1..N`: header `speaking-transcript-file-header` (`select-none`, `data-transcript-chrome="true"`) kèm nút `Nghe` (`speaking-transcript-play-file-btn`) chuyển Sticky Dock sang file đó; các text span bên trong giữ nguyên `data-start={seg.start}` gốc trên `transcriptText`.
   - Cập nhật `domPointToOffset` (`apps/web/src/components/leads/placement-error-utils.ts`) bỏ qua node nằm trong `[data-transcript-chrome="true"]`; trong `readSelection` chặn bôi đen vượt ranh giới giữa 2 file (`"Vui lòng chỉ bôi đen văn bản trong cùng một file bài nói."`).
   - Hiện `speaking-transcript-partial-warning` banner `tone: "warn"`, badge `Đã phân tích (${transcribedCount}/${N} file)` (`data-partial="true"`), nút `Thử lại file lỗi` (`speaking-transcript-retry-failed-btn` gọi `onTriggerAnalysis("full")`) nếu có file lỗi retryable (`failed` / `no_transcript`), pill `File k` (`speaking-item-file-badge`) trên thẻ grammar/idea, và format `Sao chép` theo từng file.

---

## 8. Design System v2, A11y & `data-testid` Contract

- Tuân thủ toàn bộ bảng token Light/Dark (WCAG AA), 4 viewport (`1440×900`, `768×1024`, `375×812`, `320px`), `prefers-reduced-motion`, 1 `aria-live="polite"` mỗi panel, `role="alert"` chỉ gắn 1 lần trên header tổng khi `errorCount >= 2`, và toàn bộ bảng `data-testid` trong `ux-spec.md` §5.1.
