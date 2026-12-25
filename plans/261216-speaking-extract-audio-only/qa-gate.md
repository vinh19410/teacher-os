# Báo cáo Kiểm định Quality Gate — Tách riêng Audio từ Video Speaking

- **Verdict:** **`CONCERNS`** (`0 P0` · `0 P1` · `2 P2` · `2 P3`)
- **Tính năng:** Tách riêng audio từ video Speaking (Client + Server Streaming & Auto-Recovery)
- **Sự cố kích hoạt:** `/teacher/grading/3506f428-dc55-4f42-b271-afe73ac2f06b?from=grading`
- **Worktree:** `/data/projects/teacher-os-fix-speaking-audio-only`
- **Nhánh:** `fix/speaking-extract-audio-only` (base `origin/develop` @ `ab1efd30`)
- **Ngày kiểm định:** `2026-12-16`
- **Người kiểm định:** Quinn (Test Architect — BMAD Quality Gate: `trace` / `test-review` / `nfr` / `gate`)
- **Tài liệu đối chiếu:**
  - `plans/261216-speaking-extract-audio-only/reconciled-decisions.md` *(nguồn chân lý cao nhất)*
  - `plans/261216-speaking-extract-audio-only/tech-spec.md`
  - `plans/261216-speaking-extract-audio-only/po-spec.md`
  - `plans/261216-speaking-extract-audio-only/ux-spec.md`

---

## 1. Tóm tắt Quyết định Gate (`CONCERNS`)

Toàn bộ **7/7 quyết định hợp nhất** (`reconciled-decisions.md`), **25/25 tiêu chí chấp nhận** (`AC-1..AC-25`), **0 DB schema migration**, bảo vệ **BR-001** (không rò rỉ dữ liệu phân tích sang học viên) & **BR-002** (bất biến bài đã chốt điểm kể cả dưới race condition), **6/6 hạng mục Design System v2 & A11y** (`ux-spec.md` §3.1), **5/5 bộ test unit/integration** (`624` lượt test file runs, `7.325` lượt test, `0` lỗi) và **2/3 spec E2E** (`teacher-speaking-transcript.spec.ts` `8/8`, `media-upload-magic-bytes.spec.ts` `5/5`) đều **PASS**.

Gate chốt **`CONCERNS`** (không `FAIL`, chưa cấp `PASS` tuyệt đối) vì 2 vấn đề **P2** đã được ghi nhận bằng bằng chứng trực tiếp:
1. **`P2-1` (Pre-existing E2E Spec Drift trên `origin/develop`):** `apps/e2e/specs/student-quiz-take-review.spec.ts` fail `2/12` tại `:1154` và `:1396` (`TimeoutError: waiting for getByRole('link', { name: 'Thoát' })`) do PR #1272 (`83fd5ee1`) trên `origin/develop` đã đổi nhãn nút thoát thành `"Danh sách bài tập"` mà chưa cập nhật spec. Dù không phải hồi quy do nhánh `fix/speaking-extract-audio-only` gây ra, lỗi này làm phần kiểm chứng E2E cho `uploadBlocker` + `Hủy` + `retry` ở Test 11 dừng trước khi click thoát và sẽ làm đỏ workflow `.github/workflows/e2e.yml` khi merge lên `main` / deploy.
2. **`P2-2` (Biên hiếm gặp trong fMP4 parser):** `packages/api/src/lib/media-audio-extract.ts:2161` (`parseMoofAudioSpans`) trả về sớm khi gặp non-audio `traf` trước khi cập nhật `prevTrafEnd`, ảnh hưởng trường hợp fMP4 hiếm không đặt `base_data_offset` (`0x000001`) lẫn `default-base-is-moof` (`0x020000`).

---

## 2. Đối chiếu 7 Quyết định Bắt buộc (`reconciled-decisions.md`)

| # | Hạng mục đối chiếu | Kết quả | Bằng chứng kiểm chứng trực tiếp (`file:line`) |
| :--- | :--- | :---: | :--- |
| **QĐ 1** | Giữ `QUIZ_MEDIA_MAX_BYTES = 50 MB` & `QUIZ_MEDIA_TYPES`; khóa `PUT /api/student/attempts/:attemptId/media` audio-only `≤ 25 MB`; giữ `GET .../media` phát video cũ; không hồi quy Vocab / Library / Materials / Placement | **PASS** | • `packages/api/src/contracts.ts:3602-3628`: giữ `QUIZ_MEDIA_MAX_BYTES = 50 * 1024 * 1024` & 12 MIME `QUIZ_MEDIA_TYPES`; thêm `SPEAKING_AUDIO_MAX_BYTES = 25 * 1024 * 1024`, `SPEAKING_VIDEO_INPUT_MAX_BYTES = 200 * 1024 * 1024`, `SPEAKING_VIDEO_WEBAUDIO_FALLBACK_MAX_BYTES = 100 * 1024 * 1024`.<br>• `packages/api/src/lib/quiz-media.ts:86-88`: `isAllowedSpeakingAudioMediaType` khớp đúng 9 MIME audio (`isAllowedQuizMediaType && !isVideoMediaType`).<br>• `apps/server/src/routes/student.ts:3120-3153`: chặn `size > SPEAKING_AUDIO_MAX_BYTES` (`413`), giữ chuẩn hóa `.m4a` + `video/mp4` → `audio/mp4` (`:3143-3145`), hủy stream `c.req.raw.body?.cancel()` và trả `415` khi `!isAllowedSpeakingAudioMediaType` (`:3146-3149`).<br>• `apps/server/src/routes/student.ts:3335-3356`, `apps/server/src/routes/grading.ts:1922`, `apps/server/src/lib/media-response.ts:39-48`: `GET .../media` tiếp tục phục vụ cả `audio/*` lẫn `video/*` legacy kèm `nosniff`, `CSP sandbox`, `private, no-store`.<br>• Không hồi quy: `apps/server/src/routes/vocab-teacher.ts:2067` và `packages/api/src/lib/media-magic.ts` giữ `QUIZ_MEDIA_MAX_BYTES`; `packages/api/src/library-contracts.ts:55` giữ `LIBRARY_AUDIO_MAX_BYTES = 50 MB`.<br>• `apps/student/src/components/quiz/speaking-submission-panel.tsx:354-355,793-796`: Dropzone & `Thay file` dùng `maxBytes={SPEAKING_AUDIO_MAX_BYTES}` và `videoMaxBytes={SPEAKING_VIDEO_INPUT_MAX_BYTES}`. |
| **QĐ 2** | 3 mã lỗi terminal (`NO_AUDIO_TRACK`, `AUDIO_EXTRACT_FAILED`, `AUDIO_TOO_LARGE`) non-retryable, không thuộc auto-recovery, không lặp vô hạn | **PASS** | • `packages/api/src/contracts.ts:3976-3994`: 3 mã mới KHÔNG nằm trong `SPEAKING_ANALYSIS_RETRYABLE_ERROR_CODES`.<br>• `apps/server/src/lib/speaking-analysis/media.ts:283-307`: ánh xạ `no_audio_track` → `NO_AUDIO_TRACK`, `audio_too_large` & raw video `> 50 MB` (`:271-276,401-409`) → `AUDIO_TOO_LARGE`, `aborted` → `TIMEOUT` (retryable), `unsupported_container`/`corrupt_container` → `AUDIO_EXTRACT_FAILED`.<br>• `apps/server/src/lib/speaking-analysis/service.ts:52-55`: `LEGACY_VIDEO_AUTO_RECOVERY_ERROR_CODES` chỉ gồm `MEDIA_TOO_LARGE` và `UNSUPPORTED_MEDIA`.<br>• `apps/web/src/components/grading/speaking-transcript-panel.tsx:149-172,1059-1066,1275-1307`: đúng nguyên văn microcopy cho cả 3 mã mới + `UNSUPPORTED_MEDIA` tinh chỉnh, `tone: "warn"`, chấm badge `bg-warn`, không `role="alert"`, `data-retryable="false"`, ẩn nút `Thử lại`. |
| **QĐ 3** | Bảo vệ `BR-002` cả trong CAS `quiz_attempt` (`isNull(gradedAt)`) & race condition (xóa bù `newKey`, không xóa `oldKey`, giữ `mediaUploadedAt`) + Auto-recovery 6 điều kiện | **PASS** | • `apps/server/src/lib/speaking-analysis/service.ts:495-503`: `SELECT` bổ sung `mediaName` và `gradedAt`.<br>• `service.ts:535-551` & `:568-579`: early guard & post-extract guard chặn mọi R2 put/delete và DB mutation khi `gradedAt !== null`, ghi `LOCKED` (fenced `casWhere`).<br>• `service.ts:613-629`: CAS `UPDATE quiz_attempt` đủ `eq(id)`, `eq(orgId)`, `eq(mediaKey, oldKey)`, `isNull(gradedAt)`; chỉ `.set({ mediaKey, mediaName, mediaType, mediaSize })` — giữ nguyên `mediaUploadedAt`.<br>• `service.ts:635-672`: thua CAS → `scheduleStoreDeleteBestEffort(..., newKey)` (tuyệt đối không xóa `oldKey`), đọc lại `gradedAt` để set `LOCKED` và `return` sạch (0 STT trùng); thắng CAS → cập nhật `speaking_transcript_analysis.mediaKey = newKey` (fenced `casWhere`) và xóa nền `oldKey`.<br>• `apps/server/src/routes/grading.ts:1657` & `service.ts:1008-1063`: truyền `mediaType`, kiểm đủ 6 điều kiện auto-recovery và CAS reset nguyên tử sang `processing`. |
| **QĐ 4** | Bảo vệ `BR-001` (không lộ `speakingAnalysis` ra cổng học viên) | **PASS** | • Rà soát `apps/student/src` và `apps/server/src/routes/student.ts`: 0 trường `speakingAnalysis`, transcript, highlight hay errorCode lộ ra API/UI học viên.<br>• Kiểm chứng thực thi tại `apps/server/src/routes/grading-speaking-analysis.test.ts:1287-1295` và `apps/e2e/specs/teacher-speaking-transcript.spec.ts` Test 1. |
| **QĐ 5** | React `key` 4-tuple `` `${media.uploadedAt}:${media.type}:${media.size}:${media.name}` `` & bảo toàn focus `GradeForm` | **PASS** | • Đủ 3 vị trí dùng 4-tuple key: `apps/web/src/components/grading/submission-view.tsx:77-79,433`, `apps/student/src/components/quiz/speaking-submission-panel.tsx:342`, `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx:228`.<br>• `submission-view.tsx:93-130,404-455`: bảo toàn focus qua `hadFocusInMediaRef` + `focusLostToBodyOrMedia` (không cướp focus khỏi `GradeForm`, `focus({ preventScroll: true })`, không `autoplay`/`scrollIntoView`), đủ `submission-media-container` (`data-media-kind`), `submission-media-meta`, `submission-media-converted-note`, phát `aria-live="polite"` 1 lần qua `speaking-transcript-live-status`.<br>• `apps/web/src/routes/_auth/grading/$attemptId.tsx:681-686`: `formKey` không phụ thuộc `data.media` hay `data.speakingAnalysis`. |
| **QĐ 6** | Khóa chuỗi test sẵn có, bỏ `"50 MB"`/`"720p"`, sửa đủ 6 mục Design System v2 & A11y (`ux-spec.md` §3.1) | **PASS** | • Giữ nguyên chuỗi khóa: `"Đang tải file bài nói"` (`quiz-take-view.tsx:1311`), `"Đang tải file bài nói lên — vui lòng chờ hoàn tất."` + optional `mediaExtracting` (`quiz-take-view.tsx:168-172`), `"Tải file bài nói lên để nộp bài."`, `"Nghe lại bài nói"`, `"Nghe bài nói"`, `"Đã tải file bài nói"`.<br>• 0 xuất hiện `"50 MB"`, `"720p"`, `"bg-line"` trong toàn bộ luồng Speaking `apps/student/src` & `apps/web/src/components/grading/`.<br>• Đủ 6/6 sửa §3.1: (1) `bg-line` → `bg-muted ring-1 ring-border/70 ring-inset` (`speaking-submission-panel.tsx:160,212`); (2) `<AttachmentDescription>` `whitespace-normal break-words text-destructive` khi error và `whitespace-normal break-words` khi extracting/uploading (`:145,201,250-251`); (3) hộp `notice` dùng `border-destructive/40 bg-destructive-soft text-foreground text-sm` (`:393`); (4) chấm badge theo `failedMeta.tone` (`speaking-transcript-panel.tsx:1059-1066`); (5) focus ring v2 trên `"Tải file về"` (`quiz-media-player.tsx:129`, `submission-media-player.tsx:125`); (6) đúng 1 `aria-live="polite"` mỗi panel (`speaking-submission-panel.tsx:804`, `speaking-transcript-panel.tsx:988`) và bỏ `aria-valuenow` khi indeterminate (`speaking-submission-panel.tsx:154`). |
| **QĐ 7** | Chi tiết Client Extractor (`extractedSize?`, `SpeakingUploadState`, `retryFile`, `aborted`), WebM header ≤ 64 B, Self-Verification Gate & 0 DB Schema Migration | **PASS** | • `extractedSize?` có mặt trên `AudioExtractResult` (`media-audio-extract.ts:65`) & `ClientVideoAudioExtractFailure` (`speaking-video-audio-extractor.ts:38,140-148,173-181`).<br>• `SpeakingUploadState` (`speaking-upload-state.ts:15-46`) đủ `extracting`, `extractedFrom?`, `retryFile?`, `retryType?`; `aborted` đưa về `idle` sạch không `refetch()` (`speaking-submission-panel.tsx:637-651`).<br>• WebM header 36 byte (`media-audio-extract.ts:2846-2853`, `"webm"` nằm trong 64 byte đầu); Self-Verification Gate bắt buộc (`media-audio-extract.ts:3592-3622`).<br>• `git status --porcelain packages/db` trống hoàn toàn — **0 DB schema migration**. |

---

## 3. Bằng chứng Lệnh chạy thật

> Toàn bộ bộ test unit/integration và Playwright E2E bên dưới được chạy tuần tự với `--maxWorkers=1 --no-file-parallelism` / `--workers=1` ngay trên `/data/projects/teacher-os-fix-speaking-audio-only` (2 lệnh lint & typecheck giữ nguyên kết quả đã xác minh sẵn từ brief để tiết kiệm RAM VPS).

| # | Lệnh kiểm định | Trạng thái | Exit Code | Chi tiết kết quả quan sát trực tiếp |
| :---: | :--- | :---: | :---: | :--- |
| 1 | `pnpm exec biome check .` *(xác minh sẵn theo brief)* | **PASS** | `0` | Xác nhận sẵn trước gate (không chạy lại theo chỉ thị tiết kiệm RAM) |
| 2 | `pnpm exec turbo run check-types --concurrency=1` *(xác minh sẵn theo brief)* | **PASS** | `0` | `14/14` tasks successful (không chạy lại theo chỉ thị tiết kiệm RAM) |
| 3 | `pnpm --filter @teacher-os/api exec vitest run --maxWorkers=1 --no-file-parallelism` | **PASS** | `0` | `69/69` test files passed · `861 passed \| 1 skipped (862)` · `42.96s` |
| 4 | `pnpm --filter student exec vitest run --maxWorkers=1 --no-file-parallelism` | **PASS** | `0` | `98/98` test files passed · `1016 passed (1016)` · `219.86s` |
| 5 | `pnpm --filter web exec vitest run --maxWorkers=1 --no-file-parallelism` | **PASS** | `0` | `257/257` test files passed · `3051 passed (3051)` · `677.50s` |
| 6 | `pnpm --filter server exec vitest run --maxWorkers=1 --no-file-parallelism src/routes/student-quiz-media.test.ts src/lib/speaking-analysis/service.test.ts src/routes/grading-speaking-analysis.test.ts` | **PASS** | `0` | `3/3` test files passed · `36 passed (36)` · `41.47s` |
| 7 | `pnpm --filter server exec vitest run --maxWorkers=1 --no-file-parallelism` | **PASS** | `0` | `197/197` test files passed · `2361 passed \| 1 expected fail (2362)` · `1082.17s` |
| 8 | `pnpm --filter e2e exec playwright test --workers=1 specs/teacher-speaking-transcript.spec.ts` | **PASS** | `0` | `8/8 passed` · `1.5m` (gồm Test 7 client extraction trước `PUT /media` & Test 8 server auto-recovery xóa `oldKey`) |
| 9 | `pnpm --filter e2e exec playwright test --workers=1 specs/student-quiz-take-review.spec.ts` | **FAIL** | `1` | `10 passed / 2 failed` · `2.5m` — Test 7 (`:1154`) & Test 11 (`:1396`) timeout tìm `getByRole('link', { name: 'Thoát' })` (nút thực tế là `"Danh sách bài tập"`, drift sẵn có từ PR #1272 `83fd5ee1`) |
| 10 | `pnpm --filter e2e exec playwright test --workers=1 specs/media-upload-magic-bytes.spec.ts` | **PASS** | `0` | `5/5 passed` · `1.1m` (chống polyglot / magic-byte trên stack Node + `FsMediaStore`) |

---

## 4. Ma trận Truy xuất Yêu cầu (`AC-1` .. `AC-25`)

> Lưu ý đồng bộ chuẩn: `reconciled-decisions.md` §2 đã chuẩn hóa tên mã lỗi thứ 3 thành `SPEAKING_ANALYSIS_AUDIO_TOO_LARGE` (thay cho tên đề xuất cũ `EXTRACTED_AUDIO_TOO_LARGE` trong `po-spec.md`).

| AC | Mô tả tóm tắt (`po-spec.md`) | Thực thi (`file:line`) | Bằng chứng kiểm thử | Trạng thái |
| :--- | :--- | :--- | :--- | :---: |
| `AC-1` | Chấp nhận audio `≤ 25 MB` & video `≤ 200 MB` (kể cả MIME rỗng/`octet-stream`) | `packages/api/src/lib/quiz-media.ts:284-307`; `apps/student/src/components/quiz/speaking-submission-panel.tsx:354-355,793-796` | `packages/api/src/lib/quiz-media.test.ts:467-494` | **PASS** |
| `AC-2` | Upload trực tiếp cho audio thuần `≤ 25 MB` không qua bước tách | `apps/student/src/components/quiz/speaking-submission-panel.tsx:624-627` | `apps/student/test/speaking-submission-panel.test.tsx`; E2E `teacher-speaking-transcript` Test 1 | **PASS** |
| `AC-3` | Tự động tách audio trên trình duyệt cho video `≤ 200 MB`, chỉ `PUT` audio, hint & blob audio cục bộ | `apps/student/src/lib/speaking-video-audio-extractor.ts:78-229`; `speaking-submission-panel.tsx:325-346,623-670` | `speaking-video-audio-extractor.test.ts:55-102`; `speaking-submission-panel.test.tsx:284-342`; E2E Test 7 | **PASS** |
| `AC-4` | Khóa nút `Nộp bài` & bật `beforeunload` / `uploadBlocker` suốt `extracting`/`uploading`/`processing` | `apps/student/src/components/quiz/speaking-submission-panel.tsx:448-503`; `quiz-take-view.tsx:168-174,1186,1309-1312` | `apps/student/test/quiz-take-view.test.tsx:1365-1378` (Unit PASS; E2E Test 11 dừng tại `:1396` do drift nút thoát `P2-1`) | **PASS (Unit) / PARTIAL (E2E)** |
| `AC-5` | Bấm `Hủy` khi đang tách dừng qua `AbortController`, không `PUT`, đưa panel về `idle` sạch (không `refetch`) | `speaking-submission-panel.tsx:637-651,759`; `speaking-video-audio-extractor.ts:84-101,124-126` | `speaking-video-audio-extractor.test.ts:169-185`; `speaking-submission-panel.test.tsx:344-455` (Unit PASS; E2E Test 11 dừng tại `:1396` do `P2-1`) | **PASS (Unit) / PARTIAL (E2E)** |
| `AC-6` | Video không có âm thanh (`no_audio_track`) → dừng không `PUT`, `retryable = false`, ẩn `Thử lại` | `speaking-video-audio-extractor.ts:128-135,165-172`; `speaking-submission-panel.tsx:257-277` | `speaking-video-audio-extractor.test.ts:104-122`; `speaking-submission-panel.test.tsx` | **PASS** |
| `AC-7` | Từ chối video `> 200 MB`, audio `> 25 MB`, và audio sau tách `> 25 MB` (kèm dung lượng sau tách) | `speaking-upload-state.ts:144-153`; `speaking-video-audio-extractor.ts:57-61,138-149,173-181` | `speaking-upload-state.test.ts:93-128`; `speaking-video-audio-extractor.test.ts:124-167` | **PASS** |
| `AC-8` | Video hỏng / codec không đọc được bắt lỗi sạch, fallback Web Audio `<= 100 MB`, `retryable = false` | `speaking-video-audio-extractor.ts:137-228`; `packages/api/src/lib/media-audio-extract.ts:3502-3656` | `media-audio-extract.test.ts:990-1072`; `speaking-video-audio-extractor.test.ts:80-102` | **PASS** |
| `AC-9` | `Thay file` lỗi/Hủy giữ nguyên file đã lưu; `Xoá` gọi `DELETE`; lỗi mạng upload bấm `Thử lại` chỉ upload lại file đã tách | `speaking-submission-panel.tsx:285-287,605-614,760-771` | `speaking-submission-panel.test.tsx:227-236,284-342` | **PASS** |
| `AC-10` | `PUT /api/student/attempts/:id/media` khóa 9 MIME audio `≤ 25 MB`, giữ `.m4a` + `video/mp4`, chặn `video/*` `415`, `> 25 MB` `413` | `apps/server/src/routes/student.ts:3101-3261`; `packages/api/src/lib/quiz-media.ts:86-88` | `apps/server/src/routes/student-quiz-media.test.ts:510-520,893-1003` | **PASS** |
| `AC-11` | `GET /api/student/attempts/:id/media` & `GET /api/grading/:id/media` phát cả audio mới và video cũ | `apps/server/src/routes/student.ts:3335-3356`; `grading.ts:1922`; `media-response.ts:39-109` | `apps/server/src/routes/student-quiz-media.test.ts:893-1003` | **PASS** |
| `AC-12` | Không hồi quy Vocab Audio (`50 MB`), Library Audio (`50 MB`), Materials (`95 MB`), Placement Test | `packages/api/src/contracts.ts:3602`; `vocab-teacher.ts:2067`; `library-contracts.ts:55`; `media-magic.ts` | `@teacher-os/api` (`69/69`), `server` (`197/197`), E2E `media-upload-magic-bytes.spec.ts` (`5/5`) | **PASS** |
| `AC-13` | Video đã tải lúc `in_progress` trước phát hành khi `POST /submit` sau phát hành nộp bình thường & tách audio nền | `apps/server/src/routes/student.ts:3366-3423`; `service.ts:427-469` | `apps/server/src/routes/grading-speaking-analysis.test.ts:1480-1525` | **PASS** |
| `AC-14` | Mở `GET /api/grading/:attemptId` tự CAS recover 1 lần cho bài video cũ lỗi `MEDIA_TOO_LARGE`/`UNSUPPORTED_MEDIA` hoặc chưa có row | `apps/server/src/routes/grading.ts:1643-1671`; `service.ts:982-1114` | `grading-speaking-analysis.test.ts:1191-1296,1298-1333`; E2E `teacher-speaking-transcript` Test 8 | **PASS** |
| `AC-15` | Put `newKey` → CAS `quiz_attempt` (giữ `mediaUploadedAt`) → cập nhật `analysis.mediaKey` → xóa nền `oldKey` → STT trực tiếp từ RAM | `apps/server/src/lib/speaking-analysis/service.ts:587-676` | `service.test.ts:917-1089`; `grading-speaking-analysis.test.ts:1191-1296`; E2E Test 8 | **PASS** |
| `AC-16` | Bảo vệ `BR-002`: bài đã chốt điểm bất biến; race khi `POST /grade` chạy song song xóa bù `newKey`, giữ `oldKey` & điểm | `apps/server/src/lib/speaking-analysis/service.ts:535-551,568-579,613-662,1015` | `service.test.ts:1091-1327`; `grading-speaking-analysis.test.ts:1418-1446` | **PASS** |
| `AC-17` | 3 lỗi terminal (`NO_AUDIO_TRACK`, `AUDIO_EXTRACT_FAILED`, `AUDIO_TOO_LARGE`) giữ nguyên R2/DB gốc, F5 không lặp lại, ẩn `Thử lại` | `service.ts:52-55,1011`; `media.ts:259-307`; `speaking-transcript-panel.tsx:149-166` | `service.test.ts:1329-1427`; `grading-speaking-analysis.test.ts:1334-1391`; `speaking-transcript-panel.test.tsx` | **PASS** |
| `AC-18` | Audio thuần cũ `> 25 MB` (`MEDIA_TOO_LARGE`) không auto-recover; lỗi nhất thời (`TIMEOUT`/`FAILED`) giữ `Thử lại` chạy `mode = "full"` | `service.ts:1008-1018`; `contracts.ts:3988-4003`; `speaking-transcript-panel.tsx:1126-1140` | `grading-speaking-analysis.test.ts:1393-1417`; `packages/api/src/lib/speaking-analysis.test.ts:511-530` | **PASS** |
| `AC-19` | Polling đổi `video/*` → `audio/*` cùng `uploadedAt` remount player sang sticky `<audio>`, không remount `GradeForm`, giữ `ai_grading_draft.version` | `submission-view.tsx:76-130,432-455`; `grading/$attemptId.tsx:681-686` | `apps/web/src/components/grading/submission-view.test.tsx:390-515`; `grading-speaking-analysis.test.ts:1280-1285` | **PASS** |
| `AC-20` | Thiếu `OPENAI_API_KEY` hoặc `?autoAnalyze=0` fail-closed không auto-recover, không 500 | `service.ts:1016-1017,1072-1079` | `apps/server/src/routes/grading-speaking-analysis.test.ts:1447-1478` | **PASS** |
| `AC-21` | Nhất quán câu chữ tiếng Việt trên cổng học viên (bỏ `50 MB` & `720p`) | `quiz-take-view.tsx:959-982`; `practice-intro-screen.tsx:79,126`; `speaking-submission-panel.tsx:360-369`; `speaking-upload-state.ts:94-153` | `practice-intro-screen.test.tsx:188,258`; `quiz-take-view.test.tsx:545`; `speaking-upload-state.test.ts` | **PASS** |
| `AC-22` | Nhất quán thông điệp trạng thái video `processing` & 3 lỗi mới tone `warn` trên `SpeakingTranscriptPanel` | `apps/web/src/components/grading/speaking-transcript-panel.tsx:149-172,1027-1029,1239-1241,1267-1269` | `apps/web/src/components/grading/speaking-transcript-panel.test.tsx` | **PASS** |
| `AC-23` | Phân quyền RBAC & chống IDOR theo `orgId` (`student`, `teacher`, `ta`, `admin`, org khác) | `apps/server/src/routes/student.ts:3102,3155`; `apps/server/src/routes/grading.ts:1623,1683-1698` | `server` (`197/197` files passed) | **PASS** |
| `AC-24` | Bảo vệ `BR-001`: 0 lộ `speakingAnalysis` ra `/api/student/*` hoặc `apps/student`; summary hiển thị bình thường audio mới | `apps/server/src/routes/student.ts`; `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx:227-231` | `grading-speaking-analysis.test.ts:1287-1295`; E2E `teacher-speaking-transcript` Test 1 & Test 7 | **PASS** |
| `AC-25` | Bao phủ đồng nhất `assignment` & `practice`, `ielts` & `communication_100` | `practice-intro-screen.tsx`; `quiz-take-view.tsx`; `service.ts:263-396`; `grading.ts` | `student` (`98/98`), `web` (`257/257`), `server` (`197/197`) | **PASS** |

---

## 5. Đánh giá NFR, Bảo mật, Hiệu năng & Chất lượng Test

- **RAM, Subrequests Cloudflare Workers & Chống DoS (`tech-spec.md` §3.6):**
  - `packages/api/src/lib/media-audio-extract.ts:68-78,2846-2853,3592-3622` áp đặt đầy đủ guardrail: `DEFAULT_MAX_METADATA_BYTES = 8 MB`, `MAX_TOP_LEVEL_BOXES = 4_096`, `MAX_BOX_DEPTH = 16`, `MAX_AUDIO_SAMPLES = 2_000_000`, `MAX_CHUNKS = 500_000`, `MAX_EBML_ELEMENTS = 1_000_000`, `MAX_SUBREQUEST_BATCHES = 12`, `SPEAKING_AUDIO_MAX_BYTES = 25 MB`, `AbortSignal` xuyên suốt và **Self-Verification Gate** (`matchesQuizMediaMagic`).
  - Test Virtual 48 MB interleaved (`packages/api/src/lib/media-audio-extract.test.ts:850-988`) xác nhận: chế độ Workers (`cheapRangeReads: false`) dùng `<= 15` lệnh đọc và chuyển sang đúng `1` sequential stream (`streamCalls === 1`); chế độ Browser (`cheapRangeReads: true`) chỉ đọc `< 1 MB` trên file `48 MB`; trường hợp `audio_too_large` fail-fast đọc `0` byte `mdat`; `stsz.sampleCount = 0xFFFFFFFF` bị chặn an toàn không gây OOM.
- **Bảo mật, Anti-Polyglot, PII & Concurrency:**
  - `PUT /api/student/attempts/:attemptId/media` chỉ nhận 9 MIME audio `≤ 25 MB`, kiểm khớp đuôi file + chữ ký nhị phân 64 byte đầu (`matchesQuizMediaMagic`) + `enforceDeclaredSize`, hủy body stream khi từ chối `415`.
  - `speakingAudioFilename` (`apps/server/src/lib/speaking-analysis/media.ts:77-83`) ẩn danh mọi tên file thành `speaking.<ext>` trước khi gửi OpenAI STT (chống rò rỉ PII trong tên file).
  - Bảng `ai_grading_draft` (`version`/`status`) không bị thay đổi khi auto-recovery (`grading-speaking-analysis.test.ts:1280-1285`), không gây `409 E-selfomy-alignment-011`.
  - Không thay đổi DB schema (`git status --porcelain packages/db` trống), tương thích rolling deploy.
- **Accessibility & Design System v2:**
  - Đã kiểm tra trực tiếp cả 6 hạng mục `ux-spec.md` §3.1: hết token chết `bg-line`, tương phản chữ lỗi (`text-destructive` và hộp `bg-destructive-soft`), màu chấm badge `failedMeta.tone` (`bg-warn` / `bg-muted-foreground` / `bg-destructive`), focus ring `focus-visible:shadow-[var(--focus-ring)]` trên `"Tải file về"`, duy nhất 1 `aria-live="polite"` mỗi panel, bỏ `aria-valuenow` khi indeterminate, và hỗ trợ `motion-reduce:animate-none`.
- **Chất lượng Test (`test-review`):**
  - Bộ test mới phủ sâu ở cả 4 tầng (nhị phân round-trip + fuzz/DoS, client state/UI + focus/cancel/retry, server DB/R2 CAS + race + auto-recovery guardrails, và 2 kịch bản E2E đầy đủ intercept network + kiểm chứng xóa `oldKey` trên `FsMediaStore`).

---

## 6. Danh sách Lỗi / Rủi ro Phát hiện (`P0` / `P1` / `P2` / `P3`)

- **P0 (Blocker):** `0`
- **P1 (Critical):** `0`

### P2-1 — Pre-existing E2E Spec Drift trên `apps/e2e/specs/student-quiz-take-review.spec.ts`
- **Vị trí:** `apps/e2e/specs/student-quiz-take-review.spec.ts:1154` (Test 7 - Writing) và `apps/e2e/specs/student-quiz-take-review.spec.ts:1396` (Test 11 - Speaking), đối chiếu `apps/student/src/lib/quiz-exit-target.ts:102,105`.
- **Bằng chứng:** Chạy trực tiếp `pnpm --filter e2e exec playwright test --workers=1 specs/student-quiz-take-review.spec.ts` trả exit code `1` (`10 passed / 2 failed`, `TimeoutError: waiting for getByRole('link', { name: 'Thoát' })`). Snapshot tại `error-context.md` xác nhận nút thoát đang render là `link "Danh sách bài tập"` (được đổi từ PR #1272 commit `83fd5ee1` trên `origin/develop`, trong khi spec được sửa lần cuối ở `2c4339b9`).
- **Tác động:** Không phải hồi quy của `fix/speaking-extract-audio-only`, nhưng làm đỏ `.github/workflows/e2e.yml` khi merge lên `main`/deploy và làm bước xác minh E2E cho `uploadBlocker` + `Hủy` + `retry` của Speaking ở Test 11 dừng trước khi click nút thoát.
- **Khuyến nghị:** Cập nhật selector ở `student-quiz-take-review.spec.ts:1154,1396` (nút `"Danh sách bài tập"` / `quiz-exit-button`) để xanh 100% E2E.

### P2-2 — Biến thể fMP4 đa `traf` không có `default-base-is-moof` và không có `base_data_offset`
- **Vị trí:** `packages/api/src/lib/media-audio-extract.ts:2161` (`parseMoofAudioSpans`).
- **Mô tả:** Khi một `moof` chứa `traf` video đứng trước `traf` audio, nhánh `if (tfhdTrackId !== audioTrackId) return;` thoát sớm trước khi cộng dồn `prevTrafEnd`. Với tệp fMP4 hiếm hoi không khai báo cả `base_data_offset` (`0x000001`) lẫn `default-base-is-moof` (`0x020000`) mà dựa vào offset nối tiếp `traf` trước, `runningOffset` sẽ neo nhầm tại `moofFileOffset` thay vì `prevTrafEnd`.
- **Giảm thiểu & Khuyến nghị:** Các encoder hiện đại (ffmpeg/MediaRecorder/MSE/iOS) đều phát `default-base-is-moof` hoặc `base_data_offset`, trình duyệt còn nhánh fallback Web Audio (`<= 100 MB`), và Self-Verification Gate chặn xuất file lỗi. Nên tính `prevTrafEnd` cho cả non-audio `traf` ở đợt bảo trì tiếp theo.

### P3-1 — Quan sát biên khi thua CAS `quiz_attempt` nhưng `gradedAt === null`
- **Vị trí:** `apps/server/src/lib/speaking-analysis/service.ts:635-662`.
- **Mô tả:** Khi worker thua CAS `quiz_attempt` nhưng đọc lại thấy `rereadAttempt.gradedAt === null`, hàm xóa bù `newKey` và `return` sạch mà chưa cập nhật trạng thái row `speaking_transcript_analysis` (row đang ở `processing` sẽ tự timeout sau 90 giây qua `SPEAKING_ANALYSIS_MISSING_ID_STALE_MS`). Trong thực tế khó xảy ra do `submitted` đã khóa `PUT /media` và `speaking_transcript_analysis` có CAS riêng.

### P3-2 — Chưa lưu screenshot POT 3 viewport riêng cho các trạng thái UI mới
- **Vị trí:** `apps/e2e/specs/teacher-speaking-transcript.spec.ts:698-817` (Test 7 & Test 8).
- **Mô tả:** Test 6 đã kiểm không tràn ngang 3 viewport (`1440×900`, `768×1024`, `375×812`) trên trang chấm, nhưng Test 7 & Test 8 chưa chụp screenshot 3 viewport riêng cho trạng thái `extracting`, `speaking-extracted-hint` và `submission-media-converted-note`.

---

## 7. Đề xuất Bước tiếp theo cho Chief of Staff

- **Option A (Khuyến nghị):** Giao Hải cập nhật 2 dòng selector pre-existing trong `apps/e2e/specs/student-quiz-take-review.spec.ts:1154,1396` (hoặc tạo hotfix PR riêng vào `develop`) để chạy lại `student-quiz-take-review.spec.ts` xanh `12/12` và chốt Gate **`PASS`** trước khi mở PR lên `main`.
- **Option B:** Nếu cần phát hành gấp để xử lý ngay sự cố `/teacher/grading/3506f428-dc55-4f42-b271-afe73ac2f06b?from=grading` trên `develop`/`staging`, Chief of Staff có thể ghi nhận **waive có điều kiện** cho `P2-1` (drift sẵn có trên `origin/develop`) và `P2-2` (biên fMP4 hiếm, đã có fail-closed gate) và tạo task theo dõi tách biệt ngay sau khi deploy.
