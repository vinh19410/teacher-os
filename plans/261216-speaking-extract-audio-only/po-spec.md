# Đặc tả Sản phẩm (PO Spec): Nộp bài Speaking Chỉ Giữ Âm Thanh & Tự Phục Hồi Transcript Cho Video Cũ

- **Tính năng:** Tự động tách riêng phần âm thanh (audio-only) khi học viên nộp video bài Speaking và tự động tách audio + thay thế video cũ trên R2 để phục hồi tạo transcript/gợi ý AI cho các bài chưa chốt điểm
- **Sự cố nguồn:** `/teacher/grading/3506f428-dc55-4f42-b271-afe73ac2f06b?from=grading` báo lỗi vượt giới hạn `25 MB` để tạo transcript tự động vì bài nộp của học viên là file video
- **Nhánh làm việc:** `fix/speaking-extract-audio-only` (worktree `/data/projects/teacher-os-fix-speaking-audio-only`, nền `origin/develop` @ `ab1efd30`)
- **Ngày lập:** 2026-12-16
- **Product Owner:** Thảo (Product Owner)
- **Trạng thái:** Ready for UX Spec (`ux-spec.md`) & Tech Spec (`tech-spec.md`)

---

## Cây Ticket (Initiative → Epic → Story)

- **Initiative:** Chuẩn hoá bài nộp Speaking theo định dạng Audio-Only tương thích tạo Transcript & AI Phân tích trên Teacher OS
  - **Epic:** Speaking Audio-Only Submission & Legacy Video Auto-Extraction (`fix/speaking-extract-audio-only`)
    - **Story 1:** Tách âm thanh ngay trên trình duyệt khi học viên chọn/kéo thả video Speaking (`AC-1` .. `AC-9`)
    - **Story 2:** Khóa chuẩn Audio-Only `≤ 25 MB` phía Server upload & bảo toàn phát lại media cũ (`AC-10` .. `AC-13`)
    - **Story 3:** Tự động tách audio phía Server, thay thế video cũ trên R2 & tự phục hồi Transcript/AI cho bài chưa chốt điểm (`AC-14` .. `AC-20`)
    - **Story 4:** Nhất quán câu chữ UI học viên & giáo viên, Phân quyền RBAC, Bảo vệ BR-001 & BR-002 (`AC-21` .. `AC-25`)

---

## Phần 1: Bối cảnh, Mục tiêu, Phạm vi & Đối chiếu Hiện trạng

### 1.1 Bối cảnh & Nguyên nhân gốc

Khi giáo viên mở bài nộp Speaking tại `/teacher/grading/3506f428-dc55-4f42-b271-afe73ac2f06b?from=grading`, khung `Transcript bài nói` hiển thị lỗi vượt giới hạn `25 MB` (`SPEAKING_ANALYSIS_MEDIA_TOO_LARGE`) và không thể tạo transcript tự động. Nguyên nhân trực tiếp từ độ lệch chính sách giữa luồng upload và luồng tạo transcript hiện tại:

1. **Luồng nộp bài học viên hiện cho lưu nguyên cả video lên R2 tới `50 MB`:**
   - `packages/api/src/contracts.ts` (`QUIZ_MEDIA_MAX_BYTES = 50 * 1024 * 1024`, `QUIZ_MEDIA_TYPES`) và `apps/server/src/routes/student.ts` (`PUT /api/student/attempts/:attemptId/media`) chấp nhận nguyên cả `video/mp4`, `video/quicktime` (`.mov`, `.qt`), `video/webm` tới `50 MB`.
   - Video quay bằng điện thoại dài chỉ 1–2 phút dễ dàng vượt `25 MB` do luồng hình ảnh (video track), trong khi phần âm thanh (audio track) thực tế chỉ vài MB.
2. **Luồng tạo transcript OpenAI STT có trần cứng `25 MB` và không hỗ trợ `.mov`:**
   - `apps/server/src/lib/speaking-analysis/media.ts` (`SPEAKING_ANALYSIS_AUDIO_MAX_BYTES = 25 * 1024 * 1024`, `isTranscribableSpeakingMime`) từ chối ngay file `> 25 MB` (`SPEAKING_ANALYSIS_MEDIA_TOO_LARGE`) và `video/quicktime` (`SPEAKING_ANALYSIS_UNSUPPORTED_MEDIA`) và ghi trạng thái `failed` vĩnh viễn vào `speaking_transcript_analysis`.
3. **Quyết định sản phẩm từ người dùng:**
   - Không cần lưu giữ phần hình ảnh video cho bài Speaking. Học viên vẫn được chọn/kéo thả video quen tay (nhiều học viên quay màn hình hoặc quay camera điện thoại), nhưng hệ thống **chỉ tách riêng phần audio** để lưu trên R2 và phục vụ nghe chấm bài + tạo transcript tự động.
   - Với các bài video cũ đã lưu trong R2 mà **chưa chốt điểm** (đặc biệt những bài đang kẹt `SPEAKING_ANALYSIS_MEDIA_TOO_LARGE` / `SPEAKING_ANALYSIS_UNSUPPORTED_MEDIA`), server tự động tách audio, thay thế file video cũ trên R2 (không giữ lại video) và tự phục hồi pipeline tạo transcript & gợi ý AI ngay khi giáo viên mở trang chấm.

### 1.2 Mục tiêu sản phẩm

- **Chấm dứt tận gốc lỗi `> 25 MB` & `.mov` do video cho mọi bài nộp Speaking mới:** Mọi file bài nói Speaking mới lưu lên R2 đều là **audio thuần `≤ 25 MB`**, đảm bảo 100% tương thích OpenAI STT, tiết kiệm dung lượng R2, tăng tốc độ tải lên và trình phát audio sticky gọn nhẹ trên trang chấm.
- **Giữ nguyên sự tiện lợi cho học viên:** Học viên vẫn chọn/kéo thả được cả file audio lẫn video (`.mp4`, `.mov`, `.qt`, `.webm` tới `200 MB` đầu vào trên trình duyệt) mà không phải tự dùng công cụ bên ngoài để convert.
- **Tự phục hồi không chạm tay cho bài video cũ chưa chốt điểm:** Khi giáo viên mở lại lượt chấm như `3506f428-dc55-4f42-b271-afe73ac2f06b`, hệ thống tự động tách audio ở server, thay thế file video trên R2, cập nhật metadata và chạy lại tạo transcript + gợi ý ngữ pháp/ý tưởng mà không cần thao tác kỹ thuật thủ công.
- **An toàn dữ liệu tuyệt đối & không lặp vô hạn:** Bảo toàn tính bất biến của bài đã chốt điểm (**BR-002**), không làm mất bài nộp nếu video cũ bị hỏng/không tách được, gắn mã lỗi terminal mới để không lặp vô hạn khi tải lại trang chấm, và không rò rỉ dữ liệu phân tích AI sang cổng học viên (**BR-001**).

### 1.3 Phạm vi In-scope

| Hạng mục | Quyết định phạm vi |
| :--- | :--- |
| **Chế độ bài tập** | Toàn bộ bài **Speaking** ở cả **bài giao theo lớp** (`mode = 'assignment'`) và **bài tự luyện** (`mode = 'practice'`, bao gồm đề nhiều `promptParts`), trên cả 2 thang chấm (`ielts` 0–9 và `communication_100` 0–100). |
| **Cổng học viên (`apps/student`)** | Màn Start Gate bài giao lớp (`quiz-take-view.tsx`), màn giới thiệu bài tự luyện (`practice-intro-screen.tsx`), panel nộp bài (`speaking-submission-panel.tsx`, `speaking-upload-state.ts`, `MediaDropzone`), trình phát nghe lại (`quiz-media-player.tsx`), màn kết quả sau nộp (`$attemptId.tsx`). |
| **API & Server (`apps/server`)** | `PUT /api/student/attempts/:attemptId/media` (chỉ nhận audio `≤ 25 MB`), `GET /api/student/attempts/:attemptId/media` & `GET /api/grading/:attemptId/media` (vẫn phát được cả audio mới lẫn video cũ bất biến/lỗi tách), `POST /api/student/attempts/:attemptId/submit`, `GET /api/grading/:attemptId`, `POST /api/grading/:attemptId/speaking-analysis`, và pipeline `apps/server/src/lib/speaking-analysis/*`. |
| **Trang chấm giáo viên (`apps/web`)** | `/teacher/grading/$attemptId` (`apps/web/src/routes/_auth/grading/$attemptId.tsx`), `SubmissionView`, `SubmissionMediaPlayer`, `SpeakingTranscriptPanel`. |
| **Bài nộp hiện hữu trên R2/DB** | Bài Speaking **chưa chốt điểm** (`gradedAt === null || gradeScores === null`) còn đang lưu file `video/*` trên R2 — đặc biệt các bài đang ở trạng thái lỗi `SPEAKING_ANALYSIS_MEDIA_TOO_LARGE` / `SPEAKING_ANALYSIS_UNSUPPORTED_MEDIA`, bài chưa có bản ghi phân tích, hoặc bài video tải lúc `in_progress` trước khi phát hành rồi mới bấm nộp sau phát hành. |

### 1.4 Phạm vi Out-of-scope & Ràng buộc Không Hồi Quy

- **Không đụng Placement Test:** Luồng Placement Test (`student-placement-test.ts`, `public-placement-test.ts`, `placement-test-runner.tsx`, `placement-speaking-step.tsx`) vốn đã ghi âm audio-only theo `LIBRARY_AUDIO_MIME` — giữ nguyên 100%.
- **Không làm thay đổi giới hạn của Vocab / Library Audio / Materials:**
  - *Lưu ý đối chiếu codebase:* Hằng số `QUIZ_MEDIA_MAX_BYTES` (`50 MB`) trong `packages/api/src/contracts.ts` hiện đang được dùng chung bởi Vocab Audio (`apps/server/src/routes/vocab-teacher.ts`, `vocab-deck-editor.tsx`, `vocab-word-row.tsx`) và kiểm tra magic-byte (`packages/api/src/lib/media-magic.ts`), còn `LIBRARY_AUDIO_MAX_BYTES = 50 MB` dùng cho Library Audio và `95 MB` cho Materials. **Tuyệt đối không hạ trực tiếp `QUIZ_MEDIA_MAX_BYTES`** làm hồi quy các tính năng trên; tách hằng số riêng cho Speaking audio upload (`25 MB`) và Speaking video client input (`200 MB`).
- **Không sửa bài đã chốt điểm (`BR-002`):** Các bài Speaking cũ đã công bố điểm (`gradedAt !== null && gradeScores !== null`) giữ nguyên file gốc trên R2/DB và giữ nguyên chế độ chỉ đọc; không chạy batch migration ép đổi media cho bài đã chốt điểm.
- **Không chạy lại AI cho bài đã có transcript `ready`:** Bài video cũ nhỏ `< 25 MB` chưa chốt điểm nhưng đã tạo transcript `ready` từ trước (có thể đã có ghi chú của giáo viên) giữ nguyên trạng thái `ready` và ghi chú giáo viên, không tự chạy lại OpenAI gây tốn chi phí hoặc ảnh hưởng dữ liệu đang chấm.
- **Không đổi hành vi bài Writing, Reading, Listening, Shadowing, Classify, bài tự chấm (`kind: "auto"`).**
- **Không vi phạm ranh giới hiển thị học viên (`BR-001`):** Cổng học viên tuyệt đối không nhận trường `speakingAnalysis`, transcript, mã lỗi tách/phân tích hay gợi ý AI.
- **Không đụng `ai_grading_draft.version`/`status` và ví Credit (`credit_wallet`):** Mọi bước tách audio và tạo transcript chạy độc lập với `ai_grading_draft` (tránh `409 E-selfomy-alignment-011`) và không tiêu trừ Credit.

### 1.5 Đối chiếu file hiện có trong worktree

| Nhóm | File trong `/data/projects/teacher-os-fix-speaking-audio-only` | Vai trò hiện tại & điểm cần điều chỉnh |
| :--- | :--- | :--- |
| **Contracts & Shared Lib** | `packages/api/src/contracts.ts`<br>`packages/api/src/library-contracts.ts`<br>`packages/api/src/lib/quiz-media.ts`<br>`packages/api/src/lib/media-magic.ts` | Bổ sung hằng số trần Speaking audio upload (`25 MB`), trần video input client (`200 MB`), allowlist audio Speaking (khớp 9 MIME audio), helper đặt tên file audio sau tách `≤ 200` ký tự, và 3 mã lỗi mới trong `SPEAKING_ANALYSIS_ERROR_CODES` (không retryable). Giữ `QUIZ_MEDIA_TYPES` cho input dropzone & phát lại media cũ; giữ nguyên `QUIZ_MEDIA_MAX_BYTES = 50 MB` cho Vocab/magic-byte. |
| **Student UI** | `packages/ui/src/components/quiz/media-dropzone.tsx`<br>`apps/student/src/components/quiz/quiz-take-view.tsx`<br>`apps/student/src/components/quiz/practice-intro-screen.tsx`<br>`apps/student/src/components/quiz/speaking-submission-panel.tsx`<br>`apps/student/src/components/quiz/speaking-upload-state.ts`<br>`apps/student/src/components/quiz/quiz-media-player.tsx`<br>`apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx` | Cho phép chọn audio `≤ 25 MB` hoặc video `≤ 200 MB`; thêm bước tách audio client-side (`extracting` + nút `Hủy`) chỉ upload file audio `≤ 25 MB`; xử lý mọi edge case; đồng bộ copy ở Start Gate, Practice Intro, Dropzone, lỗi validate/upload; giữ `QuizMediaPlayer` phát được cả audio mới lẫn video cũ. |
| **Server Upload & Analysis** | `apps/server/src/routes/student.ts`<br>`apps/server/src/routes/grading.ts`<br>`apps/server/src/lib/speaking-analysis/media.ts`<br>`apps/server/src/lib/speaking-analysis/service.ts`<br>`apps/server/src/lib/media-response.ts` | `PUT /attempts/:id/media` khóa audio-only `≤ 25 MB` + magic-byte; `resolveSpeakingAnalysisForGrading` & `runClaimedSpeakingAnalysis` tự động nhận diện và phục hồi video cũ chưa chốt điểm (tách audio → lưu `newKey` → CAS cập nhật `quiz_attempt` với điều kiện `graded_at IS NULL` → xóa `oldKey` nền → STT & AI); chặn lặp vô hạn bằng 3 mã lỗi terminal mới. |
| **Teacher UI** | `apps/web/src/components/grading/speaking-transcript-panel.tsx`<br>`apps/web/src/components/grading/submission-view.tsx`<br>`apps/web/src/components/grading/submission-media-player.tsx`<br>`apps/web/src/routes/_auth/grading/$attemptId.tsx`<br>`apps/web/src/lib/repos/grading.ts` | Hiển thị tiến trình tự xử lý & 3 thông báo lỗi mới (tone `warn`, không nút `Thử lại`, không chặn chấm tay); cập nhật trình phát mượt khi media chuyển từ video sang audio; vẫn cho phép phát lại video cũ đối với bài đã chốt điểm hoặc lỗi tách audio. |

---

## Phần 2: Business Rules, Hằng số & Mã lỗi Chuẩn hóa

### 2.1 Quy tắc nghiệp vụ cốt lõi (Business Rules)

| Mã quy tắc | Mô tả quy tắc nghiệp vụ |
| :--- | :--- |
| **`BR-001`** *(kế thừa)* | **Ranh giới dữ liệu học viên:** Tuyệt đối không lộ `speakingAnalysis`, transcript, highlight, gợi ý ý tưởng, hay trạng thái/mã lỗi tách audio sang bất kỳ API `/api/student/*` hay giao diện `apps/student` nào. Học viên chỉ thấy metadata `media` chuẩn (`name`, `type`, `size`, `uploadedAt`) và điểm/nhận xét sau khi giáo viên chốt điểm. |
| **`BR-002`** *(kế thừa & mở rộng)* | **Bất biến bài đã chốt điểm:** Mọi bài nộp đã chốt điểm (`gradedAt !== null && gradeScores !== null`) là bất biến hoàn toàn về media và bản ghi phân tích — hệ thống **tuyệt đối không** tự tách audio, **không** thay thế/xóa object trên R2, **không** sửa các cột `media_*` của `quiz_attempt`, và **không** chạy lại pipeline transcript/AI (kể cả qua race condition khi giáo viên bấm chốt điểm giữa lúc job nền đang chạy). |
| **`BR-AUDIO-01`** | **Chính sách Audio-Only trên R2 cho mọi bài nộp Speaking mới:** Hệ thống không lưu file video mới cho bài Speaking lên R2. Học viên vẫn chọn/kéo thả được cả audio và video, nhưng video phải được tách riêng phần audio ngay trên trình duyệt rồi chỉ tải file audio lên server. |
| **`BR-AUDIO-02`** | **Hai ngưỡng dung lượng tách biệt phía học viên:** File **audio thuần** đầu vào tối đa **`25 MB`** (`26.214.400` bytes); file **video** đầu vào trên trình duyệt tối đa **`200 MB`** (`209.715.200` bytes); **audio sau khi tách** bắt buộc `> 0 B` và **`≤ 25 MB`** để đảm bảo 100% tương thích OpenAI STT. |
| **`BR-AUDIO-03`** | **Phòng vệ chiều sâu phía Server Upload:** Endpoint `PUT /api/student/attempts/:attemptId/media` chỉ chấp nhận 9 MIME audio hợp lệ (`audio/mpeg`, `audio/mp4`, `audio/x-m4a`, `audio/aac`, `audio/wav`, `audio/x-wav`, `audio/wave`, `audio/webm`, `audio/ogg`), dung lượng `0 < size ≤ 25 MB`, khớp đuôi file và khớp magic-byte 64 byte đầu; từ chối `video/*` (`415`) và `> 25 MB` (`413`). *(Giữ chuẩn hóa ngoại lệ `.m4a` gửi kèm `video/mp4` thành `audio/mp4` để tương thích Safari/OS cũ).* |
| **`BR-AUDIO-04`** | **Tên file audio sau tách an toàn:** Đổi phần đuôi file video sang đuôi định dạng audio thực tế (ví dụ `part2.mov` → `part2.m4a` / `.webm` / `.mp3` / `.wav`), giữ nguyên phần thân tên đã sanitize qua `sanitizeMediaFileName`, tự động cắt gọn phần thân nếu cần để tổng độ dài **không bao giờ vượt `QUIZ_MEDIA_NAME_MAX` (`200` ký tự)**. |
| **`BR-AUDIO-05`** | **Quy tắc an toàn thay thế file trên R2 (Zero Data-Loss):** Cả ở luồng học viên **"Thay file"** lẫn luồng server tự tách audio video cũ, file mới luôn ghi vào object key mới (`newKey`), chỉ sau khi DB commit CAS thành công mới xóa `oldKey` best-effort ở nền. Nếu tách audio thất bại, bị Hủy, hoặc audio sau tách `> 25 MB`, file gốc cũ **phải được giữ nguyên vẹn**. |
| **`BR-AUDIO-06`** | **Điều kiện tự phục hồi video cũ chưa chốt điểm (5 điều kiện đồng thời):** Khi mở `GET /api/grading/:attemptId` (với `autoAnalyze !== "0"`), hệ thống chỉ tự động kích hoạt tách audio + tạo transcript khi đồng thời thỏa: (1) `skill === "speaking"` và `mediaKey !== null`; (2) `isVideoMediaType(mediaType) === true`; (3) chưa chốt điểm (`gradedAt === null || gradeScores === null`); (4) có cấu hình `OPENAI_API_KEY` (`analyzer` khả dụng) và người gọi có quyền xem chấm bài hợp lệ; (5) chưa có dòng `speaking_transcript_analysis` **HOẶC** đang ở `status === "failed"` với `errorCode` thuộc đúng 2 mã legacy `SPEAKING_ANALYSIS_MEDIA_TOO_LARGE` / `SPEAKING_ANALYSIS_UNSUPPORTED_MEDIA`. |
| **`BR-AUDIO-07`** | **Chống lặp vô hạn (No Infinite Reload Loop):** Nếu tách audio từ video cũ thất bại hoặc audio sau tách vẫn `> 25 MB`, hệ thống ghi một trong 3 mã lỗi terminal mới (không nằm trong danh sách auto-recover và không retryable). Tải lại trang chấm nhiều lần sau đó sẽ trả ngay trạng thái lỗi từ DB mà không kích hoạt lại pipeline. Bài cũ vốn là file **audio thuần `> 25 MB`** (`!isVideoMediaType`) cũng không bị auto-recover. |
| **`BR-AUDIO-08`** | **Tương thích ngược Wire Contract & Rolling Deploy:** Giữ nguyên tập 4 giá trị enum `SPEAKING_ANALYSIS_STATUSES` (`processing`, `transcribed`, `ready`, `failed`) trong `speakingTranscriptAnalysisViewSchema` (vì schema dùng `.strict()`). Giai đoạn tách audio phía server dùng trạng thái `processing`; các mã lỗi mới đi qua trường `errorCode: z.string().nullable()` để tương thích ngược tuyệt đối khi rolling deploy giữa `serverWorker` và `lmsWorker`. |

### 2.2 Bảng giới hạn & allowlist MIME cho Speaking

| Tham số | Giá trị chuẩn | Phạm vi áp dụng |
| :--- | :--- | :--- |
| **Trần file audio đầu vào & upload (`SPEAKING_AUDIO_MAX_BYTES`)** | `25 MB` (`26.214.400` bytes) | Validate audio client, validate audio sau tách, trần `PUT /api/student/attempts/:attemptId/media`, trần OpenAI STT |
| **Trần file video đầu vào trên trình duyệt (`SPEAKING_VIDEO_INPUT_MAX_BYTES`)** | `200 MB` (`209.715.200` bytes) | Validate video client trước khi đọc/tách audio (Dropzone & input `Thay file`) |
| **MIME đầu vào chấp nhận trên trình duyệt** | **Audio:** `audio/mpeg`, `audio/mp4`, `audio/x-m4a`, `audio/aac`, `audio/wav`, `audio/x-wav`, `audio/wave`, `audio/webm`, `audio/ogg` (đuôi `.mp3`, `.m4a`, `.aac`, `.wav`, `.wave`, `.weba`, `.ogg`, `.oga`, `.opus`)<br>**Video:** `video/mp4`, `video/quicktime`, `video/webm` (đuôi `.mp4`, `.mov`, `.qt`, `.webm`) | Dropzone & nút `Thay file` / `Chọn file khác` trên `apps/student` |
| **MIME chấp nhận ghi lên R2 (`PUT /api/student/attempts/:attemptId/media`)** | **Chỉ 9 MIME `audio/*`** nêu trên (khớp tập audio của `QUIZ_MEDIA_TYPES` / `LIBRARY_AUDIO_MIME`) | `apps/server/src/routes/student.ts` |
| **MIME cho phép phát lại (`GET .../media`)** | Giữ nguyên toàn bộ `QUIZ_MEDIA_TYPES` (cả 9 MIME audio lẫn 3 MIME video) | Phát lại bài audio mới **và** bài video cũ đã chốt điểm (`BR-002`) hoặc video cũ không tách được audio |
| **Độ dài tên file tối đa (`QUIZ_MEDIA_NAME_MAX`)** | `200` ký tự sau `sanitizeMediaFileName` | Cả tên gốc đầu vào lẫn tên file audio sinh ra sau khi tách |

### 2.3 Bảng mã lỗi chuẩn hóa `SPEAKING_ANALYSIS_ERROR_CODES`

| Mã lỗi (`errorCode`) | Trạng thái | Nguyên nhân | Tự phục hồi khi mở lại? | Nút "Thử lại" (`retryable`) | Tone UI |
| :--- | :--- | :--- | :---: | :---: | :--- |
| `SPEAKING_ANALYSIS_NO_AUDIO_TRACK` *(Mới)* | `failed` | Video cũ trên R2 không có track âm thanh (video câm) | **Không** | **Không** | `warn` |
| `SPEAKING_ANALYSIS_AUDIO_EXTRACT_FAILED` *(Mới)* | `failed` | Không tách được âm thanh từ video cũ (tệp hỏng, cắt cụt hoặc codec không hỗ trợ tách) | **Không** | **Không** | `warn` |
| `SPEAKING_ANALYSIS_EXTRACTED_AUDIO_TOO_LARGE` *(Mới)* | `failed` | Đã tách được audio từ video cũ nhưng bản thân file audio sau tách vẫn `> 25 MB` | **Không** | **Không** | `warn` |
| `SPEAKING_ANALYSIS_MEDIA_TOO_LARGE` *(Hiện có)* | `failed` | Bài cũ lỗi quá `25 MB` trước release (hoặc bài audio thuần cũ `> 25 MB`, hoặc bài đã chốt điểm) | **Có — CHỈ khi bài chưa chốt điểm VÀ `mediaType` là `video/*`** | **Không** | `warn` |
| `SPEAKING_ANALYSIS_UNSUPPORTED_MEDIA` *(Hiện có)* | `failed` | Bài cũ lỗi định dạng (như `.mov` / `video/quicktime`) trước release | **Có — CHỈ khi bài chưa chốt điểm VÀ `mediaType` là `video/*`** | **Không** | `warn` |
| `SPEAKING_ANALYSIS_DISABLED` *(Hiện có)* | `failed` | Chưa cấu hình `OPENAI_API_KEY` | **Không** | **Không** | `neutral` |
| `SPEAKING_ANALYSIS_MEDIA_MISSING` *(Hiện có)* | `failed` | Không tìm thấy object trên R2 | **Không** | **Có** | `destructive` |
| `SPEAKING_ANALYSIS_NO_TRANSCRIPT` *(Hiện có)* | `failed` | STT hoàn tất nhưng không nhận diện được lời nói (rỗng) | **Không** | **Có** | `destructive` |
| `SPEAKING_ANALYSIS_TIMEOUT` *(Hiện có)* | `failed` | Quá thời gian chờ tách/STT/LLM hoặc stale timeout | **Không** | **Có** | `destructive` |
| `SPEAKING_ANALYSIS_FAILED` *(Hiện có)* | `failed` | Lỗi mạng/upstream OpenAI hoặc lỗi nội bộ nhất thời | **Không** | **Có** | `destructive` |
| `SPEAKING_ANALYSIS_RATE_LIMITED` *(Hiện có)* | `failed` | Thao tác chạy lại quá nhanh (`429`) | **Không** | **Có** | `destructive` |
| `SPEAKING_ANALYSIS_LOCKED` *(Hiện có)* | HTTP `409` | Bài đã chốt điểm (`BR-002`) | **Không** | **Không** | `neutral` |

---

## Phần 3: Phân rã Stories, Acceptance Criteria (EARS) & Kịch bản Gherkin

### Story 1 — Tách âm thanh ngay trên trình duyệt khi học viên chọn video Speaking

> **Là** học viên làm bài Speaking (giao theo lớp hoặc tự luyện), **tôi muốn** vẫn có thể chọn hoặc kéo thả file video quay bài nói từ điện thoại/máy tính như bình thường và hệ thống tự động tách lấy riêng phần âm thanh để tải lên, **để** tôi không phải tự cài phần mềm chuyển đổi mà vẫn tải lên nhanh và luôn tạo được transcript cho giáo viên chấm.

#### Acceptance Criteria (Story 1)

- **`AC-1` (Chấp nhận cả audio và video với 2 ngưỡng input riêng biệt):**
  **Khi** học viên chọn hoặc kéo thả 1 file vào `MediaDropzone` hoặc nút **"Thay file"** / **"Chọn file khác"** trên bài Speaking (`mode = 'assignment'` và `mode = 'practice'`), **hệ thống phải** chấp nhận các định dạng audio hợp lệ (`.mp3`, `.m4a`, `.aac`, `.wav`, `.wave`, `.weba`, `.ogg`, `.oga`, `.opus`, `.webm` audio) có dung lượng `0 < size ≤ 25 MB` và các định dạng video hợp lệ (`.mp4`, `.mov`, `.qt`, `.webm` video) có dung lượng `0 < size ≤ 200 MB` (kể cả khi OS/trình duyệt báo `File.type` rỗng hoặc `application/octet-stream`, suy luận qua đuôi file bằng `resolveQuizMediaType`).
- **`AC-2` (Upload trực tiếp cho file audio thuần `≤ 25 MB`):**
  **Khi** học viên chọn file audio thuần hợp lệ (`!isVideoMediaType(resolvedType)`, `0 < size ≤ 25 MB`), **hệ thống phải** tải trực tiếp file audio đó lên `PUT /api/student/attempts/:attemptId/media` mà **không** chạy bước tách audio không cần thiết, giữ nguyên thanh tiến trình `%`, nút **"Hủy"** và trình phát `<audio>` sau khi tải xong.
- **`AC-3` (Tự động tách audio ngay trên trình duyệt cho file video `≤ 200 MB`):**
  **Khi** học viên chọn file video hợp lệ (`isVideoMediaType(resolvedType)`, `0 < size ≤ 200 MB`), **hệ thống phải**:
  1. Chuyển panel sang trạng thái đang tách âm thanh (hiển thị tên file video đang xử lý, mô tả rõ đang tách âm thanh từ video, thanh tiến trình hoặc chỉ báo hoạt động rõ ràng và nút **"Hủy"**).
  2. Thực hiện tách riêng phần audio ngay trên trình duyệt tạo thành file audio hợp lệ (`audio/*` thuộc danh sách server chấp nhận, có magic-byte hợp lệ và tên file đổi sang đuôi audio `≤ 200` ký tự theo `BR-AUDIO-04`).
  3. **Chỉ tải lên file audio đã tách** qua `PUT /api/student/attempts/:attemptId/media` — **tuyệt đối không gửi file video gốc lên server/R2**.
  4. Sau khi tải lên thành công, hiển thị thẻ file audio với biểu tượng âm thanh (`MusicIcon`), tên file audio, dung lượng thực của file audio (nhỏ hơn video gốc) và trình phát `<audio>` **"Nghe lại bài nói"** phát ngay từ blob audio cục bộ (`localUrl` được revoke sạch khi unmount/thay file).
- **`AC-4` (Khóa nút "Nộp bài" & cảnh báo rời trang trong suốt quá trình tách audio và upload):**
  **Trong khi** hệ thống đang tách âm thanh từ video HOẶC đang tải file audio lên HOẶC đang chờ server commit (`processing`), **hệ thống phải** báo trạng thái bận (`onUploadingChange(true)`), **khóa nút "Nộp bài"** kèm lý do giải thích rõ ràng, bật cảnh báo `beforeunload` (khi đóng/tải lại tab) và `uploadBlocker` (khi điều hướng nội bộ trong app), đồng thời hủy sạch tác vụ tách/upload nếu học viên xác nhận rời trang.
- **`AC-5` (Hủy giữa lúc đang tách audio):**
  **Khi** học viên bấm nút **"Hủy"** trong lúc đang tách âm thanh từ video, **hệ thống phải** hủy ngay tác vụ tách (qua `AbortController`/tín hiệu hủy), giải phóng tài nguyên tạm, **không** gửi bất kỳ request `PUT /media` nào kể cả khi callback tách hoàn tất sát thời điểm hủy, và đưa panel về trạng thái `idle` sạch (hiện lại dropzone nếu chưa có file, hoặc hiện lại file cũ đã lưu nếu đang ở luồng **"Thay file"**).
- **`AC-6` (Xử lý video không có âm thanh):**
  **Nếu** file video học viên chọn không chứa track âm thanh hoặc audio tách ra rỗng (`0 B`), **hệ thống phải** dừng trước khi gọi API upload, chuyển panel sang trạng thái `error` (`retryable = false`), hiển thị thông báo tiếng Việt rõ ràng rằng video không có âm thanh, **không** hiển thị nút **"Thử lại"**, và chỉ hiển thị nút **"Chọn file khác"**.
- **`AC-7` (Xử lý video vượt `200 MB`, audio thuần vượt `25 MB`, và audio sau tách vượt `25 MB`):**
  - **Nếu** video đầu vào `> 200 MB`, **hệ thống phải** từ chối ngay trước khi đọc/tách và báo rõ file video vượt `200 MB`.
  - **Nếu** file audio thuần đầu vào `> 25 MB`, **hệ thống phải** từ chối ngay trước khi upload và báo rõ file âm thanh vượt `25 MB`.
  - **Nếu** video đầu vào `≤ 200 MB` nhưng **file audio sau khi tách vẫn `> 25 MB`**, **hệ thống phải** dừng trước khi gọi API upload, chuyển panel sang trạng thái `error` (`retryable = false`), nêu rõ dung lượng audio sau tách vượt quá `25 MB` kèm nút **"Chọn file khác"** (không hiện nút **"Thử lại"**).
- **`AC-8` (Xử lý video hỏng / codec không đọc được):**
  **Nếu** file video bị lỗi, bị cắt cụt, giả mạo đuôi hoặc dùng codec mà trình duyệt/bộ tách audio không thể giải mã, **hệ thống phải** bắt lỗi sạch (không crash trang làm bài), giải phóng tài nguyên tạm, chuyển sang trạng thái `error` (`retryable = false`) với thông báo hướng dẫn học viên chọn file ghi âm (MP3, M4A, WAV…) hoặc video khác, và không gửi request upload.
- **`AC-9` (Luồng "Thay file", "Xoá" & "Thử lại" khi lỗi mạng sau khi tách xong):**
  - **Khi** học viên bấm **"Thay file"** và chọn video mới nhưng quá trình tách audio hoặc upload bị lỗi hoặc bị Hủy, **hệ thống phải** giữ nguyên và hiển thị lại file audio đã lưu trước đó trên server để học viên thấy rõ bài nào sẽ được nộp.
  - **Khi** học viên bấm **"Xoá"** và xác nhận hộp thoại, **hệ thống phải** gọi `DELETE /api/student/attempts/:attemptId/media`, quay về dropzone và khóa nút **"Nộp bài"** cho đến khi có file mới.
  - **Nếu** bước tách audio đã thành công nhưng bước **upload** gặp lỗi mạng/5xx (`retryable = true`), **khi** học viên bấm **"Thử lại"**, hệ thống ưu tiên tải lại ngay file audio đã tách sẵn (không bắt học viên chọn lại file).

#### Kịch bản Gherkin (Story 1)

```gherkin
Feature: Học viên nộp bài Speaking chỉ giữ lại phần âm thanh

  Scenario: Học viên chọn video 45 MB hợp lệ để nộp bài Speaking
    Given học viên đang làm bài Speaking ở trạng thái "in_progress" (giao lớp hoặc tự luyện)
    When học viên chọn tệp video "speaking-part2.mp4" dung lượng 45 MB có chứa âm thanh
    Then hệ thống hiển thị trạng thái "Đang tách âm thanh từ video…" kèm nút "Hủy"
    And nút "Nộp bài" bị khóa trong suốt quá trình tách âm thanh và tải lên
    When quá trình tách âm thanh hoàn tất tạo ra tệp audio dung lượng 3,2 MB
    Then trình duyệt chỉ gửi request PUT "/api/student/attempts/:attemptId/media" với tệp audio "speaking-part2.<audioExt>" và Content-Type "audio/*"
    And server lưu duy nhất tệp audio lên R2 và trả về metadata audio
    And panel hiển thị biểu tượng âm thanh, tên tệp audio, dung lượng "3,2 MB" và trình phát audio "Nghe lại bài nói"
    And nút "Nộp bài" được mở khóa

  Scenario: Học viên chọn video không có âm thanh
    Given học viên đang làm bài Speaking và chưa có tệp nào đã tải lên
    When học viên chọn tệp video "silent-screen.mp4" dung lượng 15 MB không có track âm thanh
    Then hệ thống dừng tách âm thanh và không gửi request upload lên server
    And panel hiển thị thông báo lỗi "Video này không có âm thanh. Hãy chọn video có tiếng hoặc file ghi âm khác."
    And panel chỉ hiển thị nút "Chọn file khác" và ẩn nút "Thử lại"

  Scenario: Học viên bấm Hủy giữa lúc đang tách âm thanh khi Thay file
    Given học viên đã tải lên thành công tệp audio "lan-1.m4a"
    When học viên bấm "Thay file" và chọn tệp video "lan-2.mov" dung lượng 120 MB
    And trong lúc panel đang ở trạng thái tách âm thanh, học viên bấm "Hủy"
    Then tác vụ tách âm thanh bị hủy ngay lập tức và không có request PUT nào được gửi đi
    And tệp "lan-1.m4a" vẫn được giữ nguyên và hiển thị lại cùng trình phát nghe lại

  Scenario: Audio sau khi tách từ video vẫn vượt quá 25 MB
    Given học viên đang làm bài Speaking
    When học viên chọn tệp video "long-talk.mp4" dung lượng 180 MB
    And phần âm thanh tách ra có dung lượng 28,5 MB
    Then hệ thống dừng trước khi gửi lên server
    And panel hiển thị thông báo lỗi rằng âm thanh sau tách (28,5 MB) vượt quá giới hạn 25 MB
    And panel ẩn nút "Thử lại" và chỉ hiển thị nút "Chọn file khác"
```

---

### Story 2 — Khóa chuẩn Audio-Only `≤ 25 MB` phía Server Upload & Bảo toàn Phát lại Media Cũ

> **Là** hệ thống Teacher OS, **tôi muốn** khóa cứng API nhận upload Speaking ở mức chỉ nhận audio `≤ 25 MB` hợp lệ về magic-byte trong khi vẫn đọc/phát được các video cũ đã lưu từ trước, **để** không bao giờ phát sinh thêm bài nộp video hoặc audio vượt ngưỡng STT mới trên R2 mà vẫn không làm hỏng dữ liệu lịch sử.

#### Acceptance Criteria (Story 2)

- **`AC-10` (Khóa Audio-Only & trần `25 MB` tại `PUT /api/student/attempts/:attemptId/media`):**
  **Khi** nhận request `PUT /api/student/attempts/:attemptId/media`, **server phải**:
  1. Từ chối `size > 25 MB` (`26.214.400` bytes) bằng HTTP `413` (`{ error: "payload too large" }`).
  2. Chuẩn hóa trường hợp tương thích cũ `Content-Type: video/mp4` kèm đuôi `.m4a` sang `audio/mp4`, sau đó **từ chối mọi MIME không thuộc tập 9 MIME audio hợp lệ** (bao gồm `video/mp4`, `video/quicktime`, `video/webm`) bằng HTTP `415` (`{ error: "unsupported media type" }`).
  3. Giữ nguyên kiểm tra tên file hợp lệ (`≤ 200` ký tự sau sanitize), khớp đuôi file với MIME audio, kiểm tra chữ ký nhị phân 64 byte đầu (`matchesLibraryAudioMagic` / nhóm audio của `matchesQuizMediaMagic`), `enforceDeclaredSize`, và CAS ghi `newKey` → xóa `oldKey` nền.
- **`AC-11` (Bảo toàn hoàn toàn chức năng phát lại media cũ):**
  **Khi** học viên gọi `GET /api/student/attempts/:attemptId/media` hoặc giáo viên gọi `GET /api/grading/:attemptId/media` trên một bài Speaking cũ vẫn đang lưu `video/mp4`, `video/quicktime`, hoặc `video/webm` (ví dụ bài đã chốt điểm theo `BR-002` hoặc bài lỗi tách audio server-side), **hệ thống phải** tiếp tục phục vụ file đó với đầy đủ header bảo mật (`nosniff`, `CSP sandbox`, `Content-Type` theo allowlist `QUIZ_MEDIA_TYPES`) và cả `QuizMediaPlayer` lẫn `SubmissionMediaPlayer` tiếp tục phát/cho tải file về bình thường.
- **`AC-12` (Không hồi quy Vocab Audio, Library Audio, Materials & Placement Test):**
  **Hệ thống phải** giữ nguyên `QUIZ_MEDIA_MAX_BYTES = 50 MB` (cho Vocab Audio và `media-magic.ts`), `LIBRARY_AUDIO_MAX_BYTES = 50 MB` (cho Library Audio), trần `95 MB` (cho Materials), và toàn bộ luồng upload/chấm Placement Test không thay đổi hành vi.
- **`AC-13` (Xử lý chuyển giao video tải dở trước phát hành):**
  **Nếu** học viên đã tải 1 file video vào attempt `in_progress` **trước** khi bản vá được phát hành và bấm **"Nộp bài"** (`POST /api/student/attempts/:attemptId/submit`) **sau** khi phát hành, **hệ thống phải** cho phép nộp bài thành công bình thường (không làm kẹt học viên) và tự động kích hoạt luồng tách audio phía server ở Story 3 ngay trong tác vụ nền sau nộp bài.

---

### Story 3 — Tự động tách audio phía Server, Thay thế Video Cũ trên R2 & Tự phục hồi Transcript/AI

> **Là** giáo viên / trợ giảng mở chấm một bài Speaking cũ mà học viên từng nộp bằng video (như `/teacher/grading/3506f428-dc55-4f42-b271-afe73ac2f06b?from=grading`), **tôi muốn** hệ thống tự động tách phần âm thanh từ video đó, thay thế file video cũ trên R2 và tự chạy lại quá trình tạo transcript cùng gợi ý lỗi ngữ pháp/mở rộng ý, **để** tôi có ngay transcript hỗ trợ chấm bài mà không phải tải video về tách tay hay yêu cầu học viên nộp lại.

#### Acceptance Criteria (Story 3)

- **`AC-14` (Tự phục hồi ngay khi mở trang chấm cho bài video cũ chưa chốt điểm):**
  **Khi** nhân sự hợp lệ mở trang chấm `/teacher/grading/$attemptId` (gọi `GET /api/grading/:attemptId` với `autoAnalyze !== "0"`) của một bài Speaking thỏa đủ 5 điều kiện `BR-AUDIO-06` — bao gồm bài đang bị lỗi `SPEAKING_ANALYSIS_MEDIA_TOO_LARGE` hoặc `SPEAKING_ANALYSIS_UNSUPPORTED_MEDIA` (như lượt `3506f428-dc55-4f42-b271-afe73ac2f06b`) lẫn bài video cũ chưa có bản ghi phân tích — **hệ thống phải**:
  1. Tự động claim tác vụ 1 lần bằng CAS trên bảng `speaking_transcript_analysis` (chuyển sang `status = "processing"`, `errorCode = null`, `startedAt = now`) để tránh chạy trùng khi nhiều tab mở song song.
  2. Chạy tác vụ nền tách phần âm thanh từ video cũ trên R2, tiếp nối thẳng bằng bước STT và phân tích AI mà **không** yêu cầu giáo viên bấm nút kỹ thuật hay thao tác thủ công nào.
  3. Trả ngay trạng thái `processing` (header `Cache-Control: no-store`) để UI tự động polling mỗi `3 giây` tới khi hoàn tất, và **không** khóa `SubmissionMediaPlayer` hay `GradeForm`.
- **`AC-15` (Thay thế video cũ trên R2 bằng audio mới & xóa video cũ — Không giữ video):**
  **Khi** tác vụ nền phía server tách thành công file audio hợp lệ (`0 < size ≤ 25 MB`, MIME `audio/*` hỗ trợ STT và phát trình duyệt) từ video cũ, **hệ thống phải**:
  1. Ghi file audio mới vào R2 dưới `newKey` mới (không ghi đè tại chỗ `oldKey`).
  2. Thực hiện CAS cập nhật `quiz_attempt` với điều kiện **`id = attemptId AND org_id = orgId AND media_key = oldKey AND graded_at IS NULL`** để cập nhật `mediaKey = newKey`, `mediaName = <tên đổi đuôi audio ≤ 200 ký tự>`, `mediaType = <audio MIME>`, `mediaSize = <kích thước audio mới>`.
  3. Chỉ khi thắng CAS mới cập nhật `speaking_transcript_analysis.mediaKey = newKey` và thực hiện xóa `oldKey` (file video cũ) trên R2 ở nền (best-effort) — đảm bảo không giữ lại video cũ trên R2.
  4. Ngay sau khi thay thế xong, tiếp tục bước STT → phân tích lỗi ngữ pháp & gợi ý ý tưởng (giữ nguyên toàn bộ quy tắc cũ: bài `< 15 từ` chuyển thẳng `ready` bỏ qua LLM; bài `≥ 15 từ` chạy Responses API nền → `ready`; tự động nạp vào `✨ Gợi ý nhận xét AI`).
- **`AC-16` (Bảo vệ BR-002 khi giáo viên chấm & chốt điểm song song với tác vụ nền):**
  - **Khi** mở `/teacher/grading/$attemptId` của bài Speaking **đã chốt điểm** (`gradedAt !== null && gradeScores !== null`), **hệ thống tuyệt đối KHÔNG** tự động tách audio, **KHÔNG** thay thế hay xóa file video cũ trên R2, **KHÔNG** sửa cột `media_*` và **KHÔNG** chạy lại phân tích (kể cả khi `speaking_transcript_analysis` trước đó là `MEDIA_TOO_LARGE`, `UNSUPPORTED_MEDIA` hoặc `null`).
  - **Nếu** giáo viên bấm **"Gửi điểm"** (`POST /api/grading/:attemptId/grade`) trong lúc tác vụ nền đang tách audio một bài video cũ, **hệ thống phải** cho phép chốt điểm thành công ngay lập tức; khi tác vụ tách audio hoàn tất sau đó, câu CAS `AND graded_at IS NULL` phải thất bại (0 dòng cập nhật), server phải **xóa bù `newKey`** trên R2 và giữ nguyên 100% file gốc + điểm đã chốt của bài nộp.
- **`AC-17` (Xử lý lỗi video cũ không tách được hoặc audio sau tách vẫn `> 25 MB` — Zero Data-Loss & Không lặp vô hạn):**
  **Nếu** quá trình tách audio từ video cũ phía server thất bại:
  - Video không có track âm thanh → set `status = "failed"`, `errorCode = "SPEAKING_ANALYSIS_NO_AUDIO_TRACK"`.
  - Video hỏng / định dạng / codec không tách được audio → set `status = "failed"`, `errorCode = "SPEAKING_ANALYSIS_AUDIO_EXTRACT_FAILED"`.
  - Audio sau khi tách vẫn `> 25 MB` → set `status = "failed"`, `errorCode = "SPEAKING_ANALYSIS_EXTRACTED_AUDIO_TOO_LARGE"`.
  Trong cả 3 trường hợp, **hệ thống phải**:
  1. **Giữ nguyên vẹn file gốc trên R2 và các cột `media_*` của `quiz_attempt`** (không xóa bài nộp của học viên).
  2. Lưu mã lỗi terminal mới vào DB; khi giáo viên tải lại (F5) hoặc mở lại trang chấm nhiều lần sau đó, **tuyệt đối KHÔNG tự động chạy lại** pipeline tách audio/STT.
  3. Ẩn nút **"Thử lại"** trên UI, hiển thị cảnh báo tone `warn` rõ ràng và giữ nguyên trình phát media + form chấm tay hoạt động bình thường.
- **`AC-18` (Không tự động lặp vô hạn với file audio thuần cũ `> 25 MB` hoặc lỗi nhất thời):**
  - **Nếu** bài nộp cũ chưa chốt điểm có `mediaType` là **audio thuần** (`!isVideoMediaType(mediaType)`) nhưng `mediaSize > 25 MB` và đang mang `SPEAKING_ANALYSIS_MEDIA_TOO_LARGE`, **hệ thống phải** không kích hoạt lại khi mở trang chấm.
  - **Nếu** tác vụ tách audio hoặc STT gặp lỗi nhất thời (`TIMEOUT`, `MEDIA_MISSING`, `FAILED`), **hệ thống phải** lưu mã lỗi tương ứng, **không** tự chạy lại khi F5, và hiển thị nút **"Thử lại"** (kèm cooldown 30s & rate-limit sẵn có) để giáo viên chủ động thử lại nếu muốn; khi bấm **"Thử lại"** trên bài còn là video, server chạy `mode = "full"` thực hiện tách audio trước khi STT.
- **`AC-19` (Cập nhật mượt trình phát giáo viên & giữ nguyên dữ liệu đang gõ dở trong `GradeForm`):**
  **Khi** server hoàn tất thay thế video cũ bằng audio mới trong lúc trang chấm đang polling:
  - Dữ liệu `media` cập nhật trong cache hiển thị đúng tên file audio mới, dung lượng nhỏ hơn và trình phát `<audio>` sticky (nếu giáo viên chưa bấm phát thì nút chuyển ngay sang **"Nghe bài nói"**; nếu giáo viên đang nghe bản đã nạp sẵn thì không gây lỗi phát lại).
  - **Tuyệt đối không** làm remount `<GradeForm>`, không làm mất nội dung điểm/nhận xét giáo viên đang gõ dở, và không thay đổi `ai_grading_draft.version`/`status` (tránh `409 E-selfomy-alignment-011`).
- **`AC-20` (Fail-closed khi thiếu `OPENAI_API_KEY` & tôn trọng `autoAnalyze=0`):**
  **Nếu** server chưa cấu hình `OPENAI_API_KEY` hoặc request mang query `?autoAnalyze=0`, **hệ thống phải** không tự động kích hoạt tách audio/phân tích trên `GET /api/grading/:attemptId`, không trả HTTP 500, và giữ nguyên hành vi fail-closed `SPEAKING_ANALYSIS_DISABLED` + chấm tay bình thường.

#### Kịch bản Gherkin (Story 3)

```gherkin
Feature: Tự phục hồi bài Speaking video cũ trên trang chấm giáo viên

  Scenario: Bài video cũ đang lỗi MEDIA_TOO_LARGE chưa chốt điểm tự phục hồi khi giáo viên mở trang chấm
    Given bài Speaking "3506f428-dc55-4f42-b271-afe73ac2f06b" ở trạng thái "submitted", chưa chốt điểm (gradedAt = null)
    And "quiz_attempt" đang trỏ tới "old-video-key" kiểu "video/mp4" dung lượng 34 MB trên R2
    And "speaking_transcript_analysis" đang có status "failed" và errorCode "SPEAKING_ANALYSIS_MEDIA_TOO_LARGE"
    When giáo viên mở trang "/teacher/grading/3506f428-dc55-4f42-b271-afe73ac2f06b?from=grading"
    Then server tự động CAS bản ghi phân tích sang "processing" và chạy nền tách âm thanh từ "old-video-key"
    And giao diện hiển thị trạng thái đang xử lý trên panel Transcript trong khi giáo viên vẫn chấm tay được
    When tác vụ nền tách thành công tệp audio 3,8 MB và lưu vào "new-audio-key" trên R2
    Then "quiz_attempt" được cập nhật CAS sang "new-audio-key", kiểu "audio/*", dung lượng 3,8 MB và tên tệp đuôi audio
    And "old-video-key" bị xóa khỏi R2 ở nền
    And pipeline tự động chạy tiếp STT và phân tích lỗi ngữ pháp + gợi ý mở rộng ý sang trạng thái "ready"
    And trang chấm tự động cập nhật hiển thị transcript, highlight và gợi ý ý tưởng mà giáo viên không cần bấm thao tác thủ công nào

  Scenario: Video cũ bị hỏng không tách được âm thanh — chuyển lỗi mới và không lặp khi tải lại trang
    Given một bài Speaking chưa chốt điểm có tệp "broken.mov" (video/quicktime) bị lỗi dữ liệu trên R2
    And "speaking_transcript_analysis" đang có status "failed" và errorCode "SPEAKING_ANALYSIS_UNSUPPORTED_MEDIA"
    When giáo viên mở trang chấm lần đầu sau khi phát hành
    Then server thử tách âm thanh 1 lần, thất bại và giữ nguyên "broken.mov" trên R2
    And "speaking_transcript_analysis" được cập nhật sang status "failed" với errorCode "SPEAKING_ANALYSIS_AUDIO_EXTRACT_FAILED"
    And UI hiển thị cảnh báo tone "warn" giải thích không tách được âm thanh từ video và ẩn nút "Thử lại"
    When giáo viên tải lại trang chấm (F5) lần thứ 2 và lần thứ 3
    Then server trả ngay bản ghi "SPEAKING_ANALYSIS_AUDIO_EXTRACT_FAILED" và KHÔNG khởi chạy lại tác vụ tách audio hay STT

  Scenario: Bài video cũ đã chốt điểm hoàn toàn bất biến (BR-002)
    Given một bài Speaking đã chốt điểm (gradedAt != null và gradeScores != null) vẫn đang lưu "old.mp4" 35 MB trên R2
    And "speaking_transcript_analysis" có errorCode "SPEAKING_ANALYSIS_MEDIA_TOO_LARGE" (hoặc chưa có bản ghi)
    When giáo viên mở trang chấm
    Then server KHÔNG kích hoạt tách audio, KHÔNG sửa "quiz_attempt.media_*", KHÔNG xóa "old.mp4" trên R2 và KHÔNG gọi OpenAI
    And trình phát video vẫn xem/tải lại được "old.mp4" ở chế độ chỉ đọc
```

---

### Story 4 — Nhất quán câu chữ UI, Phân quyền & Bảo vệ BR-001 / BR-002

> **Là** học viên và giáo viên sử dụng Teacher OS, **tôi muốn** mọi hướng dẫn nộp bài, cảnh báo giới hạn dung lượng và thông báo lỗi trạng thái trên cả cổng học viên lẫn trang chấm đều thống nhất, dễ hiểu và đúng thực tế giới hạn `25 MB` audio / `200 MB` video, đồng thời đảm bảo phân quyền chặt chẽ và không rò rỉ dữ liệu nội bộ, **để** không gây nhầm lẫn khi sử dụng.

#### Acceptance Criteria (Story 4)

- **`AC-21` (Nhất quán câu chữ hướng dẫn nộp bài trên cổng học viên):**
  **Hệ thống phải** cập nhật đồng bộ toàn bộ thông điệp trên `quiz-take-view.tsx`, `practice-intro-screen.tsx`, `speaking-submission-panel.tsx` và `speaking-upload-state.ts` theo Bảng kiểm soát câu chữ ở **Phần 4** — **không còn bất kỳ chỗ nào trong luồng Speaking nhắc tới trần cũ `50 MB` hay gợi ý *"quay lại ở 720p"***, đồng thời diễn đạt nhất quán rằng học viên có thể chọn audio (`≤ 25 MB`) hoặc video (`≤ 200 MB`, hệ thống tự tách riêng phần âm thanh `≤ 25 MB`).
- **`AC-22` (Nhất quán thông báo trạng thái & lỗi trên panel transcript giáo viên):**
  **Hệ thống phải** cập nhật `apps/web/src/components/grading/speaking-transcript-panel.tsx` theo Bảng kiểm soát câu chữ ở **Phần 4** để phân biệt rõ 3 mã lỗi tách audio mới (`NO_AUDIO_TRACK`, `AUDIO_EXTRACT_FAILED`, `EXTRACTED_AUDIO_TOO_LARGE`), giữ tone `warn` + ẩn nút **"Thử lại"**, và hiển thị thông điệp pha xử lý dễ hiểu khi bài cũ là video đang được tự tách âm thanh & chuyển văn bản.
- **`AC-23` (Phân quyền chặt chẽ & chống IDOR theo `orgId`):**
  - Chỉ chủ `attemptId` trong đúng `orgId` mới được upload/xóa/nghe file tại `/api/student/attempts/:attemptId/media`.
  - Chỉ nhân sự cổng giáo viên thuộc đúng `orgId` (`owner`, `admin`, `teacher`, `class_teacher`, `ta` có quyền `canReviewGrade`) mới kích hoạt tự phục hồi video cũ trên `GET /api/grading/:attemptId` và bấm **"Thử lại"** trên `POST /api/grading/:attemptId/speaking-analysis`.
  - Nhân sự org khác nhận `404`, người chưa đăng nhập nhận `401`, `student` bị chặn ở `/api/grading/*`, `ta` vẫn bị chặn chốt điểm (`403 GRADE_PUBLISH_FORBIDDEN`).
- **`AC-24` (Chống rò rỉ dữ liệu phân tích sang cổng học viên — BR-001):**
  **Trong mọi trạng thái** (trước và sau khi server tự tách audio video cũ, thành công hay thất bại), các API cổng học viên (`GET /api/student/attempts/:attemptId`, `GET /api/student/attempts/:attemptId/detail` và mọi route trong `student.ts`) **tuyệt đối không** trả về `speakingAnalysis`, transcript, highlight, ý tưởng hay mã lỗi tách audio. Khi học viên mở lại màn kết quả của bài đã được server chuyển sang audio, `AttemptSummaryBody` hiển thị bình thường file audio mới (`MusicIcon` + nút **"Nghe lại bài nói"**).
- **`AC-25` (Bao phủ đồng nhất `assignment` & `practice`, `ielts` & `communication_100`):**
  Toàn bộ luồng tách audio phía học viên, khóa API upload, tự phục hồi video cũ phía server và hiển thị UI hoạt động đồng nhất trên cả `mode = 'assignment'` lẫn `mode = 'practice'`, trên cả lớp IELTS (`ielts`) và lớp Giao tiếp (`communication_100`).

---

## Phần 4: Bảng Kiểm Soát Nhất Quán Câu Chữ (Copy Matrix)

### 4.1 Cổng Học viên (`apps/student`)

| Vị trí (File & Ngữ cảnh) | Câu chữ hiện tại | Câu chữ chuẩn cần áp dụng | Ghi chú nghiệp vụ |
| :--- | :--- | :--- | :--- |
| `quiz-take-view.tsx` (Start Gate bài giao lớp `assignment`, L951–956) | `Bài nói · <part> · nộp 1 file audio/video (tối đa 50 MB)` | `Bài nói · <part> · nộp 1 file audio (tối đa 25 MB) hoặc video (tối đa 200 MB, tự tách âm thanh)` | Bỏ mốc cũ `50 MB`, minh bạch cơ chế chỉ giữ audio |
| `practice-intro-screen.tsx` (`scopeLabel` bài tự luyện `practice`, L126) | `Bài nói · <part> · nộp 1 file audio/video (tối đa 50 MB)` | `Bài nói · <part> · nộp 1 file audio (tối đa 25 MB) hoặc video (tối đa 200 MB, tự tách âm thanh)` | Đồng bộ 100% với `quiz-take-view.tsx` |
| `practice-intro-screen.tsx` (Hướng dẫn chung bài tự luyện Speaking, L79) | `Bạn sẽ tải lên 1 tệp audio/video (tối đa 50 MB) và giáo viên sẽ chấm sau khi nộp.` | `Bạn có thể chọn tệp audio (tối đa 25 MB) hoặc video (tối đa 200 MB); nếu là video, hệ thống sẽ tự tách riêng phần âm thanh (tối đa 25 MB) để tải lên cho giáo viên chấm.` | Không còn lệch hướng dẫn giữa bài tự luyện và bài giao lớp |
| `speaking-submission-panel.tsx` (Hint trong `MediaDropzone`, L240) | `Audio hoặc video · tối đa 50 MB` | `Audio (tối đa 25 MB) hoặc video (tối đa 200 MB — chỉ giữ phần âm thanh)` | Ngắn gọn, hiển thị rõ cả 2 trần ngay tại vùng kéo thả |
| `speaking-submission-panel.tsx` (Trạng thái tách audio mới `extracting`) | *(Chưa có)* | `<dung lượng video> · Đang tách âm thanh từ video…` (hoặc kèm `%` nếu bộ tách báo tiến trình) + nút **`Hủy`** | Phân biệt rõ với pha `uploading` (`<X>% đã tải`) và `processing` (`Đang xử lý…`) |
| `speaking-submission-panel.tsx` (Notice khi kéo thả file ra ngoài vùng lúc đang bận, L373) | `Đang tải file — đợi tải xong rồi thử lại.` | `Đang xử lý hoặc tải file — đợi hoàn tất rồi thử lại.` | Bao phủ cả pha `extracting` lẫn `uploading`/`processing` |
| `quiz-take-view.tsx` (`resolveSubmitDisabledReason` khi đang bận, L167) | `Đang tải file bài nói lên — vui lòng chờ hoàn tất.` | `Đang xử lý hoặc tải file bài nói lên — vui lòng chờ hoàn tất.` | Nhất quán khi học viên hover/xem lý do khóa nút `Nộp bài` lúc đang tách audio |
| `quiz-take-view.tsx` (`QuizDialog` `uploadBlocker` khi rời trang, L1301–1302) | Tiêu đề: `Đang tải file bài nói`<br>Mô tả: `Rời trang bây giờ sẽ hủy việc tải file. Bạn có chắc muốn rời trang?` | Tiêu đề: `Đang xử lý file bài nói`<br>Mô tả: `Rời trang bây giờ sẽ hủy việc tách âm thanh hoặc tải file lên. Bạn có chắc muốn rời trang?` | Chính xác cho cả 2 pha |
| `speaking-upload-state.ts` (HTTP `413` từ server, L72) | `File vượt quá 50 MB.` | `File âm thanh vượt quá giới hạn 25 MB.` | Khớp trần mới của `PUT /media` (`retryable: false`) |
| `speaking-upload-state.ts` (HTTP `415` từ server, L80) | `Định dạng không hỗ trợ.` | `Định dạng không hỗ trợ. Hệ thống chỉ lưu tệp âm thanh cho bài nói.` | `retryable: false` |
| `speaking-upload-state.ts` (`rejectMessage("size")` cho **video** `> 200 MB`, L124) | `File <X> vượt quá 50 MB. Hãy cắt ngắn hoặc quay lại ở 720p.` | `File video <X> vượt quá giới hạn 200 MB. Hãy cắt ngắn video hoặc tải lên file ghi âm (tối đa 25 MB).` | Bỏ lời khuyên cũ *"quay lại ở 720p"* vốn không còn phù hợp |
| `speaking-upload-state.ts` (`rejectMessage("size")` cho **audio** `> 25 MB`, L124) | *(Dùng chung câu 50 MB)* | `File âm thanh <X> vượt quá giới hạn 25 MB. Hãy cắt ngắn hoặc chuyển sang định dạng MP3/M4A.` | Rõ ràng cho file audio thuần |
| `speaking-upload-state.ts` (Lỗi tách audio: video không có âm thanh) | *(Chưa có)* | `Video này không có âm thanh. Hãy chọn video có tiếng hoặc file ghi âm khác.` | `retryable: false`, chỉ hiện nút `Chọn file khác` |
| `speaking-upload-state.ts` (Lỗi tách audio: audio sau tách `> 25 MB`) | *(Chưa có)* | `Âm thanh tách từ video (<X>) vẫn vượt quá giới hạn 25 MB. Hãy cắt ngắn bài nói hoặc tải lên file ghi âm nhẹ hơn.` | `retryable: false`, chỉ hiện nút `Chọn file khác` |
| `speaking-upload-state.ts` (Lỗi tách audio: video hỏng / codec không đọc được) | *(Chưa có)* | `Không tách được âm thanh từ video này (tệp bị lỗi hoặc định dạng chưa hỗ trợ). Hãy chọn file ghi âm (MP3, M4A, WAV…) hoặc video khác.` | `retryable: false`, chỉ hiện nút `Chọn file khác` |

### 4.2 Trang chấm Giáo viên (`apps/web/src/components/grading/speaking-transcript-panel.tsx`)

| Mã lỗi / Trạng thái | Câu chữ chuẩn trên `SpeakingTranscriptPanel` | Tone & Nút hành động |
| :--- | :--- | :--- |
| `status === "processing"` *(khi `media.type` hiện tại là `video/*`)* | Badge: `Đang tách âm thanh & chuyển giọng nói…` (hoặc `Đang xử lý bài nói…`)<br>Bước 1: `1. Tách âm thanh từ video & chuyển giọng nói thành văn bản` | `secondary` + spinner; không khóa player & `GradeForm` |
| `SPEAKING_ANALYSIS_NO_AUDIO_TRACK` *(Mới)* | `Video bài nộp không có âm thanh nên không thể tách audio và tạo transcript tự động. Vui lòng kiểm tra trực tiếp tệp bài nói phía trên.` | Tone `warn`, **ẩn nút `Thử lại`** |
| `SPEAKING_ANALYSIS_AUDIO_EXTRACT_FAILED` *(Mới)* | `Không thể tách âm thanh từ video bài nộp này (tệp có thể bị lỗi hoặc codec chưa hỗ trợ). Vui lòng xem hoặc tải tệp gốc phía trên để chấm thủ công.` | Tone `warn`, **ẩn nút `Thử lại`** |
| `SPEAKING_ANALYSIS_EXTRACTED_AUDIO_TOO_LARGE` *(Mới)* | `Đã tách âm thanh từ video nhưng tệp âm thanh vẫn vượt quá giới hạn 25 MB để tạo transcript tự động. Vui lòng nghe trực tiếp bài nói phía trên để chấm.` | Tone `warn`, **ẩn nút `Thử lại`** |
| `SPEAKING_ANALYSIS_MEDIA_TOO_LARGE` *(Giữ cho bài audio thuần cũ > 25 MB hoặc bài đã chốt điểm)* | `Tệp bài nói vượt quá giới hạn 25 MB để tạo transcript tự động. Vui lòng nghe trực tiếp bài nói qua trình phát phía trên để chấm.` | Tone `warn`, **ẩn nút `Thử lại`** |
| `SPEAKING_ANALYSIS_UNSUPPORTED_MEDIA` *(Giữ cho bài đã chốt điểm hoặc định dạng không hỗ trợ)* | `Định dạng tệp bài nói hiện chưa được hỗ trợ chuyển văn bản tự động. Vui lòng dùng trình phát phía trên hoặc tải tệp về để chấm.` | Tone `warn`, **ẩn nút `Thử lại`** |
| Các mã lỗi khác (`DISABLED`, `NO_TRANSCRIPT`, `MEDIA_MISSING`, `TIMEOUT`, `RATE_LIMITED`, `FAILED`, `LOCKED`) | Giữ nguyên câu chữ & tone hiện hành trong `speaking-transcript-panel.tsx` | Giữ nguyên quy tắc `retryable` hiện hành |

---

## Phần 5: Edge Cases, Ma trận Phân quyền, Tiêu chí Kiểm thử & Định nghĩa Done

### 5.1 Bảng tổng hợp Edge Cases (`EC-01` .. `EC-18`)

| Mã | Tình huống biên (Edge Case) | Điều kiện kích hoạt | Hành vi mong đợi (UI & API/DB/R2) | AC liên kết |
| :--- | :--- | :--- | :--- | :--- |
| `EC-01` | **Học viên chọn video không có âm thanh** | Video `.mp4`/`.mov`/`.webm` chỉ có video track hoặc audio tách ra `0 B` | Dừng ở client, không gọi `PUT /media`; hiện lỗi rõ video không có âm thanh, `retryable = false`, chỉ hiện **"Chọn file khác"**. | `AC-6` |
| `EC-02` | **Học viên chọn video `> 200 MB`** | `isVideoMediaType(type)` và `file.size > 209.715.200` | Từ chối ngay trước khi đọc bộ nhớ/tách; notice báo rõ vượt `200 MB`, gợi ý cắt ngắn hoặc nộp ghi âm `≤ 25 MB`. | `AC-1`, `AC-7` |
| `EC-03` | **Học viên chọn file audio thuần `> 25 MB`** | `!isVideoMediaType(type)` và `file.size > 26.214.400` | Từ chối ngay ở client trước khi upload; notice báo rõ file âm thanh vượt `25 MB`. | `AC-1`, `AC-7` |
| `EC-04` | **Video `≤ 200 MB` nhưng audio sau tách vẫn `> 25 MB`** | Video dài hoặc chứa audio bitrate rất cao khiến file audio tách ra `> 26.214.400` | Dừng ở client, không gọi `PUT /media`; state `error` (`retryable = false`) nêu rõ dung lượng audio sau tách vượt `25 MB`, chỉ hiện **"Chọn file khác"**. | `AC-7` |
| `EC-05` | **Video hỏng / codec lạ / file giả đuôi `.mp4`** | File `.mp4`/`.mov` bị cắt cụt, codec không hỗ trợ giải mã hoặc chứa HTML giả | Bộ tách client bắt lỗi sạch, không crash trang, giải phóng bộ nhớ tạm, hiện lỗi hướng dẫn chọn file ghi âm hoặc video khác (`retryable = false`). | `AC-8` |
| `EC-06` | **Học viên bấm "Hủy" giữa lúc đang tách audio** | Click nút `Hủy` khi `state.kind === "extracting"` (hoặc sát thời điểm tách xong) | Abort ngay lập tức, bỏ qua kết quả nếu hoàn tất sau abort, không gửi `PUT /media`, quay sạch về `idle` (giữ file cũ nếu đang `Thay file`). | `AC-5`, `AC-9` |
| `EC-07` | **Học viên rời trang / đóng tab lúc đang tách audio** | Điều hướng Back/Thoát hoặc đóng/reload tab khi đang tách audio | Bật `uploadBlocker` dialog / `beforeunload`; nếu xác nhận rời trang thì cleanup abort ngay tác vụ tách, không rò rỉ bộ nhớ. | `AC-4`, `AC-5` |
| `EC-08` | **Đổi file (`Thay file`) gặp lỗi hoặc bị Hủy** | Đã có audio `A` đã lưu trên server; chọn video `B` bị lỗi tách / quá `25 MB` / bấm `Hủy` | Không xóa hay ghi đè audio `A` trên server; panel hiển thị lại audio `A` và nút `Nộp bài` vẫn phản ánh đúng audio `A`. | `AC-9` |
| `EC-09` | **Tên file video gốc sát `200` ký tự đổi sang đuôi audio dài hơn** | Tên file gốc 199–200 ký tự `.qt` → đổi sang `.webm`/`.m4a` vượt `200` ký tự | Helper rút gọn phần thân tên file (sau `sanitizeMediaFileName`) để `<stem>.<audioExt>` luôn `≤ 200` ký tự, không bị server trả `400 invalid file name`. | `AC-3`, `AC-10` |
| `EC-10` | **Client cũ / gọi API trực tiếp gửi `video/*` hoặc audio `> 25 MB`** | Request `PUT /api/student/attempts/:id/media` với `video/mp4`, `video/quicktime`, `video/webm` hoặc `size > 25 MB` | Server từ chối ngay `415` (video) hoặc `413` (`> 25 MB`) trước khi ghi R2; ngoại lệ `.m4a` kèm `video/mp4` chuẩn hóa về `audio/mp4` vẫn đi qua kiểm magic-byte bình thường. | `AC-10` |
| `EC-11` | **Học viên tải video vào `in_progress` trước deploy rồi mới bấm Nộp sau deploy** | `POST /submit` thắng CAS khi `quiz_attempt.mediaType` đang là `video/*` | Cho phép nộp bài bình thường (không lỗi), tác vụ nền `triggerSpeakingAnalysisOnSubmit` tự động tách audio trên server → thay R2 → xóa video cũ → STT & AI. | `AC-13`, `AC-15` |
| `EC-12` | **Bài video cũ chưa chốt điểm đang lỗi `MEDIA_TOO_LARGE` / `UNSUPPORTED_MEDIA` (như `3506f428-...`)** | Giáo viên mở `/teacher/grading/$attemptId` | Tự động CAS sang `processing` → tách audio trên server → lưu `newKey` → CAS `quiz_attempt` → xóa `oldKey` nền → STT & phân tích AI → `ready` không cần thao tác tay. | `AC-14`, `AC-15` |
| `EC-13` | **Video cũ trên R2 không có tiếng, hỏng hoặc audio tách ra vẫn `> 25 MB`** | Tách audio phía server thất bại hoặc `extractedSize > 25 MB` | Giữ nguyên file gốc trên R2 & DB; set `failed` + mã lỗi mới (`NO_AUDIO_TRACK` / `AUDIO_EXTRACT_FAILED` / `EXTRACTED_AUDIO_TOO_LARGE`); F5 nhiều lần **không** chạy lại; ẩn nút `Thử lại`. | `AC-17` |
| `EC-14` | **Bài cũ vốn là file audio thuần `> 25 MB` chưa chốt điểm** | `mediaType = 'audio/wav'`, `mediaSize = 35 MB`, `errorCode = MEDIA_TOO_LARGE` | Vì `!isVideoMediaType(mediaType)` nên không auto-recover khi mở trang chấm; giữ nguyên thông báo lỗi `warn`, không lặp vô hạn. | `AC-18` |
| `EC-15` | **Nhiều tab mở cùng lúc bài video cũ chưa chốt điểm** | GV và TA mở `/teacher/grading/$attemptId` đồng thời | CAS trên `speaking_transcript_analysis` chỉ cho đúng 1 request thắng quyền chạy nền; tab còn lại nhận `processing` và poll chung kết quả. | `AC-14` |
| `EC-16` | **Giáo viên bấm "Gửi điểm" đúng lúc server đang tách audio bài video cũ (Race BR-002)** | `POST /grade` thành công khi job nền chưa kịp commit `quiz_attempt` | `POST /grade` không bị chặn; job nền thua CAS `WHERE ... AND graded_at IS NULL` → xóa bù `newKey`, giữ nguyên file gốc và điểm đã chốt theo `BR-002`. | `AC-16` |
| `EC-17` | **Bài video cũ đã chốt điểm (`gradedAt !== null && gradeScores !== null`)** | Mở `/teacher/grading/$attemptId` hoặc học viên xem lại bài đã chấm | Tuyệt đối không tách audio, không xóa/thay video trên R2, không chạy lại phân tích; cả `SubmissionMediaPlayer` và `QuizMediaPlayer` vẫn phát/tải lại video cũ bình thường. | `AC-11`, `AC-16` |
| `EC-18` | **Thiếu `OPENAI_API_KEY` hoặc gọi `?autoAnalyze=0`, hoặc xóa video cũ trên R2 lỗi nhất thời** | Server tắt OpenAI key; hoặc `store.delete(oldKey)` throw sau khi DB đã commit `newKey` | Thiếu key/`autoAnalyze=0` → không auto-trigger tách/STT (fail-closed `DISABLED`, không 500). Lỗi xóa `oldKey` chỉ log cảnh báo không PII, không rollback `newKey` hay làm hỏng bài nộp. | `AC-15`, `AC-20` |

---

### 5.2 Ma trận Phân quyền (RBAC & Ranh giới dữ liệu)

| Hành động / API | `student` (Chủ attempt) | `owner`, `admin`, `teacher`, `class_teacher` | `ta` (Trợ giảng) | Org khác / Chưa đăng nhập |
| :--- | :--- | :--- | :--- | :--- |
| Chọn video/audio, tách audio client & `PUT`/`DELETE /api/student/attempts/:id/media` (`in_progress`) | **Được phép** *(chỉ upload audio `≤ 25 MB`)* | **Bị chặn** (`401`/`403`) | **Bị chặn** (`401`/`403`) | **Bị chặn** (`401`/`404`) |
| Nghe/xem lại media bài nói của mình (`GET /api/student/attempts/:id/media`) | **Được phép** *(audio mới & video cũ)* | **Bị chặn** | **Bị chặn** | **Bị chặn** (`401`/`404`) |
| Tự phục hồi tách audio + transcript khi mở `GET /api/grading/:attemptId` (bài chưa chốt điểm, `video/*`) | **Bị chặn** *(không bao giờ lộ `speakingAnalysis` — **BR-001**)* | **Được phép** (`canReviewGrade`) | **Được phép** (`canReviewGrade`) | **Bị chặn** (`401`/`404`) |
| Nghe/xem media chấm bài (`GET /api/grading/:attemptId/media`) | **Bị chặn** | **Được phép** *(audio mới & video cũ)* | **Được phép** *(audio mới & video cũ)* | **Bị chặn** (`401`/`404`) |
| Bấm **"Thử lại"** phân tích (`POST /api/grading/:attemptId/speaking-analysis`) cho lỗi retryable (`grade === null`) | **Bị chặn** | **Được phép** | **Được phép** | **Bị chặn** (`401`/`403`/`404`) |
| Chốt trả điểm (`POST /api/grading/:attemptId/grade`) | **Bị chặn** | **Được phép** (`canPublishGrade`) | **Bị chặn (`403 GRADE_PUBLISH_FORBIDDEN`)** | **Bị chặn** (`401`/`404`) |
| Thay đổi media hoặc chạy lại phân tích sau khi đã chốt điểm (`grade !== null` — **BR-002**) | **Bị chặn (`409 ATTEMPT_SUBMITTED`)** | **Bị chặn (`409 SPEAKING_ANALYSIS_LOCKED`, không auto-recover)** | **Bị chặn (`409 SPEAKING_ANALYSIS_LOCKED`, không auto-recover)** | **Bị chặn** |

---

### 5.3 Tiêu chí Kiểm thử (Test Criteria)

1. **Unit & Contract Tests (`packages/api`, `apps/student`):**
   - Kiểm tra hằng số mới (`25 MB` audio upload, `200 MB` video client input), 3 mã lỗi mới trong `SPEAKING_ANALYSIS_ERROR_CODES` và khẳng định `isSpeakingAnalysisRetryableError(...) === false` cho cả 3 mã.
   - Kiểm tra helper đặt tên file audio sau tách (đổi đuôi `.mp4`/`.mov`/`.qt`/`.webm` → đuôi audio, cắt gọn an toàn không vượt `200` ký tự, sanitize ký tự điều khiển).
   - Kiểm tra `speaking-upload-state.ts`: chuyển trạng thái `extracting` → `uploading` → `processing` → `idle`/`error`; kiểm tra toàn bộ thông điệp từ chối (`size` video `> 200 MB`, `size` audio `> 25 MB`, `no_audio_track`, `extracted_too_large`, `extract_failed`, `413`, `415`).
   - Kiểm tra không hồi quy `QUIZ_MEDIA_MAX_BYTES = 50 MB` và `LIBRARY_AUDIO_MAX_BYTES = 50 MB` cho Vocab/Library/Placement.
2. **Server Integration Tests (`apps/server`):**
   - `PUT /api/student/attempts/:id/media`: chấp nhận đủ 9 MIME audio `≤ 25 MB` (kể cả ngoại lệ `.m4a` kèm `video/mp4`); từ chối `video/mp4`, `video/quicktime`, `video/webm` (`415`); từ chối audio `> 25 MB` (`413`); vẫn kiểm tra magic-byte chống polyglot.
   - `GET /api/student/attempts/:id/media` & `GET /api/grading/:id/media`: vẫn phát được cả audio mới và video cũ (`video/mp4`, `video/quicktime`, `video/webm`).
   - Tự phục hồi video cũ trên `GET /api/grading/:attemptId` (cả `assignment` lẫn `practice`):
     - Video cũ lỗi `SPEAKING_ANALYSIS_MEDIA_TOO_LARGE` hoặc `SPEAKING_ANALYSIS_UNSUPPORTED_MEDIA` hoặc chưa có row (chưa chốt điểm) → tự động tách audio → lưu `newKey`, CAS `quiz_attempt`, xóa `oldKey` trên R2 → chạy STT + phân tích AI → `ready` (dùng fake extractor & fake OpenAI offline).
     - Video cũ bị lỗi không có tiếng (`NO_AUDIO_TRACK`), video hỏng (`AUDIO_EXTRACT_FAILED`), audio sau tách `> 25 MB` (`EXTRACTED_AUDIO_TOO_LARGE`) → giữ nguyên file gốc trên R2 & DB, lưu mã lỗi mới, **mở lại `GET /api/grading/:attemptId` lần 2 không kích hoạt lại pipeline** (assert số lần gọi extractor = `1`).
     - File audio thuần cũ `> 25 MB` (`MEDIA_TOO_LARGE`) → mở lại không auto-recover.
     - Bài đã chốt điểm (`gradedAt !== null && gradeScores !== null`) → không auto-recover, không sửa R2/DB (**BR-002**).
     - Race condition: chốt điểm giữa lúc job tách audio đang chạy → CAS `graded_at IS NULL` thua, xóa bù `newKey`, file gốc và điểm giữ nguyên (**BR-002**).
     - Concurrent `GET` từ 2 tab song song → chỉ chạy đúng 1 job tách audio.
     - Bài video tải trước deploy nộp qua `POST /submit` → tự động tách audio + thay R2 + STT ở nền.
     - Kiểm tra **BR-001** (không lộ `speakingAnalysis` hay mã lỗi ra `/api/student/*`) và **E-011** (không đổi `ai_grading_draft.version`).
3. **UI Component & Interaction Tests (`apps/student`, `apps/web`):**
   - `SpeakingSubmissionPanel` / `SpeakingSubmissionView`: render trạng thái `extracting` + nút `Hủy`, hủy giữa chừng, các trạng thái lỗi tách audio (`retryable = false`), luồng `Thay file` lỗi vẫn giữ file đã lưu, kiểm tra copy mới ở `QuizTakeView` (Start Gate) và `PracticeIntroScreen`.
   - `SpeakingTranscriptPanel`: render đúng thông điệp tone `warn` và ẩn nút **"Thử lại"** cho cả 3 mã lỗi mới (`NO_AUDIO_TRACK`, `AUDIO_EXTRACT_FAILED`, `EXTRACTED_AUDIO_TOO_LARGE`), và thông điệp đang tách audio/chuyển giọng nói khi `processing` trên media video.
4. **E2E Spec Lẻ (Offline, không gọi mạng thật):**
   - Chạy spec lẻ (`pnpm --filter e2e e2e <spec>`) xác minh 2 luồng end-to-end:
     1. Học viên chọn file video hợp lệ trên bài Speaking → trình duyệt tự tách audio → chỉ upload audio `≤ 25 MB` → nộp bài → giáo viên mở `/teacher/grading/$attemptId` thấy player audio + transcript `ready`, không còn file video trên R2.
     2. Seed bài Speaking video cũ chưa chốt điểm đang lỗi `SPEAKING_ANALYSIS_MEDIA_TOO_LARGE` → giáo viên mở `/teacher/grading/$attemptId` → hệ thống tự tách audio, thay file trên R2 và hiển thị transcript `ready` mà không cần thao tác tay.
   - Kiểm tra hiển thị responsive trên đủ 3 viewport (`1440×900`, `768×1024`, `375×812`) theo `REVIEW.md` + `DESIGN.md`.

---

### 5.4 Định nghĩa Done (Definition of Done)

Tính năng được xem là hoàn thành khi đạt đủ toàn bộ điều kiện sau:

1. Đáp ứng 100% tiêu chí chấp nhận `AC-1` .. `AC-25`, toàn bộ Business Rules (`BR-001`, `BR-002`, `BR-AUDIO-01` .. `BR-AUDIO-08`), bảng Copy Matrix (Phần 4) và toàn bộ Edge Cases `EC-01` .. `EC-18`.
2. Xác minh bằng test tự động:
   - Không có file video mới hay audio `> 25 MB` nào được lưu lên R2 qua bài Speaking mới.
   - Bài video cũ chưa chốt điểm lỗi `MEDIA_TOO_LARGE` / `UNSUPPORTED_MEDIA` tự động tách audio, xóa video cũ trên R2 và phục hồi transcript `ready`; bài lỗi tách/audio sau tách `> 25 MB` giữ nguyên file gốc và **không lặp vô hạn** khi tải lại trang.
   - **BR-002:** Bài đã chốt điểm hoàn toàn bất biến (kể cả dưới race condition).
   - **BR-001:** Không rò rỉ dữ liệu phân tích Speaking ra bất kỳ endpoint/UI học viên nào.
   - Không hồi quy Placement Test, Vocab Audio (`50 MB`), Library Audio (`50 MB`), Materials (`95 MB`), Writing/auto grading và `use-grading-auto-save` (`409 E-selfomy-alignment-011`).
3. Đạt toàn bộ gate kỹ thuật của repo:
   - `pnpm exec biome check .` sạch lỗi.
   - `pnpm check-types` pass toàn workspace.
   - `pnpm test` (unit + integration) pass đầy đủ.
   - Spec E2E lẻ liên quan pass ở local kèm POT (Proof of Test) và screenshot 3 viewport cho phần UI thay đổi theo `AGENTS.md` / `REVIEW.md`.
