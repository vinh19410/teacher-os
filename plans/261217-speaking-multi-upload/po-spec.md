# Đặc tả Sản phẩm (PO Spec): Nộp bài Speaking Nhiều File (1..10 File, Tối đa 50 MB/File)

- **Tính năng:** Cho phép học viên nộp nhiều file cho bài Speaking (`1..10` file mỗi lượt nộp, mỗi file tối đa `50 MB`)
- **Yêu cầu gốc:** *"Nộp speaking bây giờ sẽ cho phép học viên upload nhiều file 1 lượt (giới hạn 10 file) mỗi file tối đa 50 mb"*
- **Nhánh làm việc:** `feat/speaking-multi-upload` (worktree `/data/projects/teacher-os-feat-speaking-multi-upload`, nền `origin/develop` @ `6e964515`)
- **Ngày lập:** `2026-12-17`
- **Product Owner:** Thảo (Product Owner)
- **Trạng thái:** Ready for UX Spec (`ux-spec.md`) & Tech Spec (`tech-spec.md`)

---

## Cây Ticket (Initiative → Epic → Story)

- **Initiative:** Nâng cấp trải nghiệm nộp và chấm bài Speaking đa tệp trên Teacher OS
  - **Epic:** Speaking Multi-File Submission (`feat/speaking-multi-upload`)
    - **Story 1:** Học viên tải lên nhiều file bài nói Speaking (chọn/kéo-thả 1 lượt batch và bổ sung nhiều lượt, trần 10 file & 50 MB/file, giữ tách audio video trên trình duyệt) (`AC-1` .. `AC-10`)
    - **Story 2:** Học viên quản lý danh sách file (trạng thái độc lập từng file, hủy/thử lại/xoá 1 file), khoá nộp bài an toàn, đóng băng sau nộp & xem lại bài đã nộp (`AC-11` .. `AC-18`)
    - **Story 3:** Kiểm soát giới hạn 10 file & 50 MB/file, bảo toàn thứ tự, tương thích ngược bài cũ & dọn dẹp R2 phía Server (`AC-19` .. `AC-24`)
    - **Story 4:** Giáo viên xem & nghe danh sách nhiều file theo thứ tự, Speaking Transcript & Phân tích AI cho bài nhiều file / file `> 25 MB .. 50 MB`, bảo vệ `BR-001` & `BR-002` (`AC-25` .. `AC-32`)

---

## Phần 1: Bối cảnh, Mục tiêu, Phạm vi & Đối chiếu Hiện trạng

### 1.1 Bối cảnh & Bài toán sản phẩm

1. **Hiện trạng giới hạn 1 file & 25 MB sau `#1294` (`cd92c1de`):**
   - Mỗi lượt làm bài Speaking (`quiz_attempt`) hiện chỉ lưu được **1 file duy nhất** trên các cột đơn `media_key`, `media_name`, `media_type`, `media_size`, `media_uploaded_at`.
   - Trần upload audio Speaking phía server và input audio phía học viên hiện là `25 MB` (`SPEAKING_AUDIO_MAX_BYTES = 25 * 1024 * 1024`), trong khi input video trên trình duyệt là `200 MB` (`SPEAKING_VIDEO_INPUT_MAX_BYTES`) với cơ chế tách riêng phần âm thanh ngay trên trình duyệt trước khi tải lên R2.
2. **Nhu cầu thực tế của lớp học Speaking:**
   - Nhiều đề Speaking (IELTS Part 1 / Part 2 / Part 3, đề ghép nhiều `promptParts`, hoặc bài luyện gồm nhiều câu hỏi phản xạ) khiến học viên thường ghi âm hoặc quay thành nhiều đoạn tách rời. Trước đây, học viên buộc phải tự dùng phần mềm ngoài ghép thành 1 file trước khi nộp.
   - Ngoài ra, một số file ghi âm chất lượng cao (WAV, M4A dài) có dung lượng nằm trong khoảng `25 MB .. 50 MB` đang bị từ chối ngay khi tải lên.
3. **Định hướng sản phẩm mới:**
   - Nâng cấp toàn bộ luồng nộp bài Speaking để học viên có thể chọn/kéo-thả **nhiều file trong 1 lượt** HOẶC **tải bổ sung qua nhiều lượt**, tối đa **10 file / lượt nộp**, mỗi file tối đa **50 MB**.
   - Tiếp tục phát huy các thành quả đã có từ `#1294` (tách riêng audio từ video phía client, chỉ giữ audio trên R2) và `f9c2ffdf` (Speaking Transcript & Phân tích AI), đồng thời giải quyết an toàn các bài có nhiều file hoặc có file từ `> 25 MB` đến `50 MB` vượt trần OpenAI STT API.

### 1.2 Mục tiêu sản phẩm

- **Tăng tính linh hoạt cho học viên:** Học viên chọn/kéo-thả `1..10` file (hỗ trợ cả audio lẫn video) trong 1 lần hoặc nhiều lần tải bổ sung, mỗi file tối đa `50 MB`, không phải tự ghép file bên ngoài.
- **Giữ nguyên tính nhất quán & thứ tự bài nói:** Thứ tự `File 1..N` được bảo toàn từ lúc học viên tải lên qua lúc reload, màn xem lại bài nộp và trang chấm của giáo viên.
- **Trải nghiệm chấm bài mượt mà & thông minh cho giáo viên:** Giáo viên xem và nghe lần lượt từng file theo đúng thứ tự (tải lazy khi bấm nghe, phát độc quyền không chồng tiếng); Speaking Transcript & AI phân tích tự động hỗ trợ bài nhiều file và xử lý minh bạch trường hợp file `> 25 MB .. 50 MB` mà không làm kẹt chấm thủ công.
- **Tương thích ngược & an toàn tuyệt đối:** Toàn bộ bài Speaking cũ 1 file (cả audio lẫn legacy video) tiếp tục hoạt động bình thường; giữ nguyên `BR-001` (không lộ dữ liệu AI sang học viên) và `BR-002` (bài đã chốt điểm bất biến); không phát sinh rác R2 hay hồi quy các luồng media khác.

### 1.3 Phạm vi In-scope

| Hạng mục | Quyết định phạm vi |
| :--- | :--- |
| **Chế độ bài tập** | Toàn bộ bài **Speaking** ở cả **bài giao theo lớp** (`mode = 'assignment'`) và **bài tự luyện** (`mode = 'practice'`), trên cả 2 thang chấm (`ielts` 0–9 và `communication_100` 0–100), áp dụng cho cả đề 1 phần lẫn đề nhiều `promptParts`. |
| **Cổng học viên (`apps/student`)** | Start Gate bài giao lớp (`quiz-take-view.tsx`), Practice Intro (`practice-intro-screen.tsx`), panel nộp bài (`speaking-submission-panel.tsx`, `speaking-upload-state.ts`, `MediaDropzone`), trình phát nghe lại (`quiz-media-player.tsx`), footer (`QuizSpeakingFooter`), logic khóa nộp & xác nhận nộp (`resolveSubmitDisabledReason`, `resolveSubmitDialogCopy`, `uploadBlocker`), màn xem lại sau nộp (`AttemptSummaryBody` tại `$attemptId.tsx`). |
| **API, Contracts & Database (`packages/api`, `packages/db`, `apps/server`)** | Hằng số giới hạn Speaking (`10` file, `50 MB/file`), schema & migration lưu nhiều file theo thứ tự, API tải lên / thêm file Speaking (`audio-only ≤ 50 MB`), API xóa từng file theo `mediaId`, API phát lại từng file cho học viên & giáo viên (giữ tương thích route cũ cho bài 1 file/legacy), `POST /api/student/attempts/:attemptId/submit`, payload `GET` của student & grading, pipeline `speaking-analysis/*` (STT nhiều file, bỏ qua file `> 25 MB` an toàn), `hasSpeakingMedia` / `run-grading.ts`, và dọn dẹp R2 toàn bộ file khi gỡ học viên (`kernel.ts`) hoặc thu hồi bài giao (`class-assignment-service.ts`). |
| **Trang chấm giáo viên (`apps/web`)** | Trang `/teacher/grading/$attemptId` (`apps/web/src/routes/_auth/grading/$attemptId.tsx`), `SubmissionView`, `SubmissionMediaPlayer`, `SpeakingTranscriptPanel`. |

### 1.4 Phạm vi Out-of-scope (Non-goals) & Ràng buộc Không Hồi Quy

- **Giữ nguyên Placement Test:** Luồng Placement Test (`placement-speaking-step.tsx`, `public-placement-test.ts`, `student-placement-test.ts`) ghi âm trực tiếp qua micro và có luồng chấm riêng — không thay đổi.
- **Giữ nguyên Vocab Audio, Library Audio, Materials & Ghi âm nhận xét giáo viên:**
  - Không làm thay đổi giới hạn hay hành vi của **Vocab Audio** (`QUIZ_MEDIA_MAX_BYTES = 50 MB`, `vocab-teacher.ts`, `vocab-deck-editor.tsx`, `vocab-word-row.tsx`), **Library Audio** (`LIBRARY_AUDIO_MAX_BYTES = 50 MB`), **Materials** (`95 MB`, multi-upload `#938`), và **Teacher Audio Feedback** (`feedbackAudio*`, `#1295`).
- **Không đổi hành vi các kỹ năng khác:** Bài Writing, Reading, Listening, Shadowing, Classify, Hybrid Writing, bài tự chấm (`kind: "auto"`) giữ nguyên 100%.
- **Không hỗ trợ kéo-thả sắp xếp lại thứ tự (drag-to-reorder) trong v1:** Thứ tự file cố định theo thứ tự học viên thêm/tải lên. Nếu cần đổi thứ tự, học viên xóa file và tải lại.
- **Không gán file thủ công theo từng Part của đề (per-part slot mapping) trong v1:** Danh sách file là danh sách phẳng `1..10` file gắn với toàn bộ lượt nộp (`attempt`).
- **Không chạy batch migration ép chuyển đổi hay sửa bài đã chốt điểm (`BR-002`):** Dữ liệu cũ giữ nguyên cấu trúc hoặc được đọc tương thích mượt mà; bài đã chốt điểm tuyệt đối chỉ đọc.
- **Không thay đổi ranh giới hiển thị học viên (`BR-001`):** Không gửi `speakingAnalysis`, transcript, ghi chú AI hay thông báo file `> 25 MB` vượt ngưỡng STT xuống API/UI học viên.
- **Không chạm `ai_grading_draft.version`/`status` và ví Credit (`credit_wallet`):** Pipeline Speaking Transcript & AI nhiều file tiếp tục chạy độc lập với `ai_grading_draft` (tránh `409 E-selfomy-alignment-011`) và không trừ thêm Credit.

### 1.5 Đối chiếu hiện trạng Codebase & Lưu ý Kỹ thuật sớm

| Nhóm | File hiện có trong `/data/projects/teacher-os-feat-speaking-multi-upload` | Hiện trạng & Điểm cần mở rộng / lưu ý |
| :--- | :--- | :--- |
| **Contracts & Shared Lib** | `packages/api/src/contracts.ts`<br>`packages/api/src/lib/quiz-media.ts`<br>`packages/api/src/lib/media-audio-extract.ts` | Hiện chỉ có `quizAttemptMediaSchema` đơn; `SPEAKING_AUDIO_MAX_BYTES = 25 MB`, `SPEAKING_VIDEO_INPUT_MAX_BYTES = 200 MB`, chưa có `SPEAKING_MEDIA_MAX_FILES = 10`; `validateQuizMediaFiles` đang từ chối `multiple` khi `files.length > 1`. |
| **DB Schema** | `packages/db/src/schema/quiz-attempt.ts`<br>`packages/db/src/schema/speaking-transcript-analysis.ts` | `quiz_attempt` mới lưu 1 bộ cột `mediaKey / mediaName / mediaType / mediaSize / mediaUploadedAt`; `speaking_transcript_analysis` khóa theo `attemptId` và gắn 1 `mediaKey`. |
| **Student Routes & Cleanup** | `apps/server/src/routes/student.ts`<br>`apps/server/src/routes/student-practice.ts`<br>`apps/server/src/routes/kernel.ts`<br>`apps/server/src/lib/assignments/class-assignment-service.ts`<br>`apps/server/src/lib/media-response.ts` | `PUT /attempts/:attemptId/media` đang ghi đè cột đơn và chặn `> 25 MB`; `POST /submit` kiểm `isNotNull(quizAttempt.mediaKey)`; `kernel.ts` (gỡ học viên) và `class-assignment-service.ts` (thu hồi bài tập) mới thu gom `quizAttempt.mediaKey` đơn khi xóa R2. |
| **Grading & Analysis** | `apps/server/src/routes/grading.ts`<br>`apps/server/src/lib/speaking-analysis/media.ts`<br>`apps/server/src/lib/speaking-analysis/service.ts`<br>`apps/server/src/lib/speaking-analysis/analyzer.ts`<br>`apps/server/src/lib/speaking-analysis/openai-analyzer.ts`<br>`apps/server/src/lib/ai-grading/run-grading.ts` | `media.ts` dòng 20 gán `SPEAKING_ANALYSIS_AUDIO_MAX_BYTES = SPEAKING_AUDIO_MAX_BYTES`; `service.ts` & `analyzer.ts` xử lý 1 file và `budget = 22_000 ms` trong `waitUntil`; `grading.ts` dùng `toQuizAttemptMedia(row)` và `loaded.row.mediaKey !== null`. |
| **Student UI** | `packages/ui/src/components/quiz/media-dropzone.tsx`<br>`packages/ui/src/components/quiz/quiz-speaking-footer.tsx`<br>`apps/student/src/components/quiz/speaking-submission-panel.tsx`<br>`apps/student/src/components/quiz/speaking-upload-state.ts`<br>`apps/student/src/components/quiz/quiz-take-view.tsx`<br>`apps/student/src/components/quiz/practice-intro-screen.tsx`<br>`apps/student/src/components/quiz/quiz-media-player.tsx`<br>`apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx`<br>`apps/student/src/lib/repos/quiz.ts` | `MediaDropzone` thiếu `multiple`; `SpeakingSubmissionPanel` giữ state đơn `SpeakingUploadState`, có nút `"Thay file"` thay vì danh sách nhiều file + thêm bổ sung; copy hiện ghi `"1 file"`, `"25 MB"`, `"200 MB"`; `QuizMediaPlayer` đã có `pauseOtherMediaElements`. |
| **Teacher UI** | `apps/web/src/components/grading/submission-view.tsx`<br>`apps/web/src/components/grading/submission-media-player.tsx`<br>`apps/web/src/components/grading/speaking-transcript-panel.tsx`<br>`apps/web/src/routes/_auth/grading/$attemptId.tsx` | `SubmissionView` & `SubmissionMediaPlayer` mới render 1 `sub.media` (khối sticky có thể che panel dưới nếu chứa 10 player) và `SubmissionMediaPlayer` chưa gọi `pauseOtherMediaElements`; `SpeakingTranscriptPanel` cần thêm hiển thị cảnh báo nếu bài có file `> 25 MB` bị bỏ qua STT. |

> [!WARNING]
> **4 điểm kỹ thuật trọng yếu phát hiện từ codebase cần UX Spec & Tech Spec xử lý ngay từ đầu:**
> 1. **Tách rời hằng số OpenAI STT (`25 MB`) khỏi hằng số upload Speaking (`50 MB`):** Trong `apps/server/src/lib/speaking-analysis/media.ts`, `SPEAKING_ANALYSIS_AUDIO_MAX_BYTES` đang alias trực tiếp sang `SPEAKING_AUDIO_MAX_BYTES`. Khi nâng `SPEAKING_AUDIO_MAX_BYTES` lên `50 MB`, **bắt buộc** giữ `SPEAKING_ANALYSIS_AUDIO_MAX_BYTES = 25 * 1024 * 1024` (trần cứng của OpenAI Audio Transcriptions API), tuyệt đối không gửi file `> 25 MB` sang OpenAI.
> 2. **Phát độc quyền trên cổng giáo viên (`SubmissionMediaPlayer`):** `QuizMediaPlayer` (cổng học viên) đã dùng `pauseOtherMediaElements(e.currentTarget)`, nhưng `SubmissionMediaPlayer` (cổng giáo viên) hiện chưa gắn. Khi một bài có tới 10 file (cộng thêm trình phát audio nhận xét giáo viên `#1295`), bắt buộc gắn `pauseOtherMediaElements` để tránh phát chồng nhiều âm thanh cùng lúc.
> 3. **Dọn sạch R2 toàn bộ danh sách file khi xóa/thu hồi:** `kernel.ts` (gỡ học viên khỏi lớp) và `class-assignment-service.ts` (thu hồi bài giao) hiện chỉ đọc cột đơn `quizAttempt.mediaKey`. Khi hỗ trợ nhiều file, cả hai nơi phải thu gom và xóa toàn bộ R2 object keys của mọi file thuộc các attempt bị xóa.
> 4. **Budget 22 giây Cloudflare Workers `waitUntil` (`SPEAKING_ANALYSIS_BACKGROUND_BUDGET_MS = 22_000`):** Khi STT tới 10 file trong một lượt chạy nền, Tech Spec cần thiết kế cơ chế gọi song song có giới hạn (bounded concurrency) hoặc chia bước/checkpoint phù hợp để tránh timeout và giữ đúng thứ tự ghép transcript.

---

## Phần 2: Business Rules, Giới hạn & Phân tích Chốt Phương án

### 2.1 Quy tắc nghiệp vụ cốt lõi (Business Rules)

| Mã quy tắc | Mô tả quy tắc nghiệp vụ |
| :--- | :--- |
| **`BR-001`** *(kế thừa)* | **Ranh giới dữ liệu học viên:** Tuyệt đối không lộ `speakingAnalysis`, transcript, highlight, gợi ý ý tưởng, trạng thái phân tích hay thông báo file `> 25 MB` vượt ngưỡng STT sang bất kỳ API `/api/student/*` hay giao diện `apps/student` nào. Học viên chỉ thấy danh sách metadata các file đã nộp và điểm/nhận xét sau khi giáo viên công bố. |
| **`BR-002`** *(kế thừa & mở rộng)* | **Bất biến bài đã chốt điểm:** Mọi bài nộp đã chốt điểm (`gradedAt !== null && gradeScores !== null`) là bất biến hoàn toàn về danh sách media (1 hoặc nhiều file), các object trên R2 và bản ghi `speaking_transcript_analysis` — hệ thống **không** tự tách audio video legacy, **không** thêm/sửa/xóa file, và **không** retrigger/patch phân tích (`409 SPEAKING_ANALYSIS_LOCKED`), kể cả khi phát sinh race condition lúc giáo viên bấm gửi điểm. |
| **`BR-MULTI-01`** | **Số lượng `1..10` file mỗi lượt nộp Speaking:** Mỗi lượt làm bài Speaking cho phép nộp tối thiểu `1` và tối đa `10` file (`SPEAKING_MEDIA_MAX_FILES = 10`). Học viên có thể chọn/kéo-thả nhiều file trong 1 lượt HOẶC chọn thêm nhiều lượt trước khi bấm **"Nộp bài"**, miễn tổng `savedCount + activeInFlightCount ≤ 10`. |
| **`BR-MULTI-02`** | **Trần `50 MB / file` thống nhất & Chính sách Audio-Only trên R2:** Mọi file đầu vào (audio thuần lẫn video — theo Phương án A ở §2.3) có dung lượng hợp lệ `0 < size ≤ 50 MB` (`52.428.800` bytes). Với file video `≤ 50 MB`, trình duyệt tự động tách riêng phần âm thanh theo cơ chế `#1294` rồi **chỉ tải lên file audio (`≤ 50 MB`)**. Server upload tiếp tục khóa cứng **audio-only** (9 MIME audio thuộc `QUIZ_MEDIA_TYPES` + ngoại lệ `.m4a` kèm `video/mp4` → `audio/mp4`, từ chối `video/*` bằng `415`, `> 50 MB` bằng `413`, kiểm tra tên `≤ 200` ký tự sau `sanitizeMediaFileName`, khớp đuôi file và magic-byte 64 byte đầu). |
| **`BR-MULTI-03`** | **Quy tắc kiểm tra Batch 2 bước (Partial Acceptance cho lỗi tệp, Upfront Guard cho vượt trần 10):** Khi học viên chọn hoặc kéo-thả 1 nhóm file (batch):<br>1. Kiểm tra từng file (tên hợp lệ `≤ 200` ký tự, định dạng audio/video hợp lệ, `size > 0`, `size ≤ 50 MB`) và lọc các bản trùng y hệt đang chạy hoặc vừa tải trong phiên (`BR-MULTI-04`), phân thành `validFiles` và `rejectedFiles`.<br>2. Tính `remainingSlots = 10 - (savedCount + activeInFlightCount)` *(thẻ `error` chưa lưu trên server KHÔNG chiếm slot)*.<br>- Nếu `validFiles.length > remainingSlots`: **từ chối toàn bộ `validFiles` của batch vượt trần đó** (không tự ý cắt xén bài nói của học viên), giữ nguyên các file hiện có, báo rõ số slot còn lại và kèm tóm tắt `rejectedFiles` (nếu có).<br>- Nếu `0 < validFiles.length <= remainingSlots`: **chấp nhận xử lý/tải lên toàn bộ `validFiles`**, đồng thời hiển thị cảnh báo liệt kê rõ từng file trong `rejectedFiles` kèm lý do.<br>- Nếu `validFiles.length === 0`: không thêm hàng đợi mới, hiển thị chi tiết lý do từng file bị từ chối. |
| **`BR-MULTI-04`** | **Chính sách file trùng tên & chống chọn nhầm trùng tệp:**<br>- **Cho phép nộp nhiều file trùng tên** nếu là các tệp khác nhau (ví dụ học viên ghi âm 2 đoạn bằng iPhone đều tên `New Recording.m4a` nhưng khác dung lượng hoặc `lastModified`), vì mỗi file lưu với định danh (`id`), thứ tự (`#1..#N`) và R2 key độc lập.<br>- **Chống lặp vô ý trong cùng phiên:** Nếu một file được chọn khớp chính xác bộ ba `name + size + lastModified` với một file đang nằm trong hàng đợi/đang xử lý hoặc đã tải lên thành công trong phiên hiện tại (trước khi tải lại trang) → tự động bỏ qua bản trùng đó kèm thông báo nhẹ và tiếp tục xử lý các file hợp lệ khác trong batch. |
| **`BR-MULTI-05`** | **Bảo toàn thứ tự hiển thị & đánh số liên tục:** Danh sách file luôn hiển thị theo đúng thứ tự học viên đã thêm (lượt trước đứng trước lượt sau; các file trong cùng 1 batch giữ nguyên đúng thứ tự danh sách được chọn, không bị xáo trộn nếu file nhỏ hoàn thành tải trước file lớn). Thứ tự này được giữ nhất quán tại màn làm bài học viên, màn xem lại bài nộp, màn chấm giáo viên và thứ tự ghép transcript. Khi học viên xóa một file ở giữa, các file còn lại giữ nguyên thứ tự tương đối và đánh số lại liên tục `1..K`. |
| **`BR-MULTI-06`** | **Trạng thái độc lập từng file & Thao tác Hủy / Thử lại / Xóa:** Mỗi item trong phiên làm việc có trạng thái riêng (`queued` \| `extracting` \| `uploading` \| `processing` \| `saved` \| `error`) và `AbortController` riêng:<br>- Lỗi ở 1 file (tách video lỗi, lỗi mạng, lỗi 4xx/5xx) không làm dừng hay hủy các file hợp lệ khác.<br>- Bấm **Hủy** trên 1 file đang `queued`/`extracting`/`uploading` chỉ hủy đúng file đó.<br>- Bấm **Thử lại** trên thẻ `error` (`retryable = true`) chỉ tải lại đúng file đó (nếu đã tách audio từ video xong ở lần trước thì ưu tiên tải lại ngay audio đã tách), và phải kiểm tra lại `remainingSlots > 0` (đã lưu + đang chạy `< 10`) trước khi chạy.<br>- Bấm **Xoá** trên file đã lưu phải mở hộp thoại xác nhận nêu rõ tên file; sau khi xác nhận sẽ xóa đúng item đó trên DB/cache và xóa object R2 ở nền (idempotent khi double-delete). |
| **`BR-MULTI-07`** | **Quy tắc khóa nút "Nộp bài", cảnh báo thẻ lỗi & rời trang:**<br>- Khóa nút **"Nộp bài"** khi: (a) có ít nhất 1 file đang `extracting`, HOẶC (b) có ít nhất 1 file đang `queued`/`uploading`/`processing`, HOẶC (c) `savedCount === 0` (chưa có file nào tải lên thành công).<br>- Khi `savedCount ≥ 1` và không còn file nào đang chạy nhưng vẫn còn thẻ `error` chưa dọn (`failedCount > 0`): nút **"Nộp bài"** được mở, nhưng hộp thoại **"Xác nhận nộp bài"** chuyển sang mức cảnh báo (`tone: "danger"`) nêu rõ sẽ chỉ nộp `savedCount` file đã tải thành công và bỏ qua `failedCount` file đang lỗi.<br>- Cảnh báo rời trang (`beforeunload` và `uploadBlocker`) bật khi có bất kỳ file nào đang `queued`/`extracting`/`uploading`/`processing`. Nếu học viên xác nhận rời trang, hủy sạch các tác vụ đang chạy nhưng **giữ nguyên các file đã lưu thành công trên server**. |
| **`BR-MULTI-08`** | **Đóng băng tuyệt đối sau khi nộp:** Khi học viên bấm xác nhận nộp (`POST /api/student/attempts/:attemptId/submit`), server kiểm tra atomic điều kiện có ít nhất `1` file Speaking đã lưu (`savedCount ≥ 1`, nếu `0` trả `400 MEDIA_REQUIRED`). Ngay khi trạng thái lật sang `submitted`, toàn bộ danh sách `1..N` file bị đóng băng vĩnh viễn: mọi request thêm/xóa file đến sau (kể cả từ tab khác hoặc request upload đang dở) bị từ chối với `409 ATTEMPT_SUBMITTED` (và server xóa bù object R2 nếu vừa put). |
| **`BR-MULTI-09`** | **Cưỡng chế giới hạn `10` file & Zero-Orphan R2 phía Server:** Server tuyệt đối không tin tưởng kiểm đếm phía client; ở thời điểm gắn file mới vào attempt (tương ứng DB commit), server kiểm tra atomic tổng số file hiện có `< 10` (`SPEAKING_MEDIA_MAX_FILES`). Nếu request thứ 11 (do đa tab hoặc gọi API trực tiếp) vượt ngưỡng `10`, server trả `409` (`SPEAKING_MEDIA_LIMIT_EXCEEDED`) và **xóa bù ngay object R2 vừa ghi** ở nền để không tạo file mồ côi. |
| **`BR-MULTI-10`** | **Tương thích ngược 100% bài Speaking cũ 1 file:** Mọi bài Speaking cũ (đang làm `in_progress`, đã nộp chờ chấm, đã chấm điểm, kể cả bài còn lưu `video/*` legacy) hiển thị và phát lại trơn tru như danh sách `1` file. API phát lại dạng cũ `GET /api/student/attempts/:attemptId/media` và `GET /api/grading/:attemptId/media` (không truyền `mediaId`) tiếp tục hoạt động bình thường cho bài cũ/file đầu tiên, bên cạnh endpoint stream theo từng `mediaId`. Bài video cũ chưa chốt điểm giữ nguyên cơ chế tự phục hồi tách audio phía server của `#1294`. |
| **`BR-MULTI-11`** | **Hiển thị & nghe bài nói ở cổng giáo viên:** Trang chấm hiển thị tổng số file (`N file`) và danh sách `File 1..N` theo đúng thứ tự học viên nộp. Mỗi file chỉ tải blob khi giáo viên bấm `"Nghe bài nói"` (lazy-load, không tự tải đồng loạt cả 10 file lúc mở trang). **Bắt buộc** áp dụng phát độc quyền (`pauseOtherMediaElements`) giữa tất cả trình phát bài nói và trình phát audio nhận xét giáo viên (`#1295`). Giao diện danh sách nhiều file không được che khuất `SpeakingTranscriptPanel` hoặc `GradeForm`, và không được làm remount hoặc mất dữ liệu đang nhập trong `GradeForm` khi polling/phát media. |
| **`BR-MULTI-12`** | **Speaking Transcript & Phân tích AI cho nhiều file (`1..10`) và file `> 25 MB .. 50 MB`:**<br>- Giữ **1 bản ghi `speaking_transcript_analysis` hợp nhất** cho mỗi attempt (1 bộ highlight/gợi ý gắn chặt với 1 bảng điểm Speaking toàn bài, tránh phân mảnh và tiết kiệm chi phí LLM).<br>- Giữ cứng trần gửi OpenAI Audio Transcriptions là **`25 MB / file`** (`SPEAKING_ANALYSIS_AUDIO_MAX_BYTES = 25 * 1024 * 1024`), tách rời khỏi trần upload `50 MB`.<br>- **Bài 1 file:** giữ nguyên định dạng transcript thuần (không thêm tiền tố `[File 1]`).<br>- **Bài nhiều file (`2..10`):** STT từng file đủ điều kiện (`≤ 25 MB`) theo đúng thứ tự gốc (`File 1..N`), sử dụng tên ẩn danh (`speaking-1.<ext>`, …) theo chuẩn Zero-PII; ghép kết quả theo đúng thứ tự gốc bằng mốc trung tính `[File <số_thứ_tự>]\n<nội dung>` ngăn cách bởi dòng trống; `wordCount` đếm trên tổng số từ nói thực (không đếm nhãn `[File i]`) để ngưỡng `< 15 từ` luôn chính xác.<br>- **Partial Transcription khi có file `> 25 MB .. 50 MB`:** Nếu trong bài có cả file `≤ 25 MB` và file `> 25 MB .. 50 MB`, pipeline **vẫn tạo transcript & phân tích AI** trên tập các file `≤ 25 MB` (tuyệt đối không nhồi thông báo lỗi tiếng Việt vào nội dung transcript gửi LLM), đồng thời truyền thông tin để UI giáo viên hiển thị banner cảnh báo `tone: "warn"` nêu rõ file số mấy / tên file nào vượt `25 MB` bị bỏ qua để giáo viên nghe trực tiếp. Nếu **tất cả** các file (hoặc file duy nhất) đều `> 25 MB`, không gọi OpenAI và chuyển sang `status = "failed"`, `errorCode = SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE` (`tone: "warn"`, ẩn nút `Thử lại`). |

### 2.2 Bảng giới hạn, hằng số & allowlist MIME

| Tham số / Hằng số | Giá trị chuẩn đề xuất | Phạm vi áp dụng |
| :--- | :--- | :--- |
| **`SPEAKING_MEDIA_MAX_FILES`** *(Mới)* | **`10`** file / attempt | Validate batch & slot phía client (`apps/student`), cưỡng chế atomic phía server (`apps/server`) |
| **`SPEAKING_AUDIO_MAX_BYTES`** *(Nâng từ `25 MB` → `50 MB`)* | **`50 MB`** (`52.428.800` bytes) | Validate audio đầu vào client, kiểm tra audio sau tách, trần upload API Speaking (`413` nếu vượt) |
| **`SPEAKING_VIDEO_INPUT_MAX_BYTES`** *(Điều chỉnh từ `200 MB` → `50 MB`)* | **`50 MB`** (`52.428.800` bytes) | Validate video đầu vào trên trình duyệt học viên (Dropzone & input chọn thêm file — xem §2.3) |
| **`SPEAKING_ANALYSIS_AUDIO_MAX_BYTES`** *(Tách độc lập)* | **`25 MB`** (`26.214.400` bytes) | Trần cứng của OpenAI Audio Transcriptions API — **tuyệt đối không nâng theo `SPEAKING_AUDIO_MAX_BYTES`** |
| **`QUIZ_MEDIA_MAX_BYTES`** *(Giữ nguyên)* | **`50 MB`** (`52.428.800` bytes) | Giữ nguyên cho Vocab Audio, `media-magic.ts` và guardrail đọc video legacy trên server |
| **`QUIZ_MEDIA_NAME_MAX`** *(Giữ nguyên)* | **`200`** ký tự (sau `sanitizeMediaFileName`) | Tên file gốc đầu vào và tên file audio sinh ra sau tách video |
| **MIME đầu vào chấp nhận trên trình duyệt** | **Audio (9 MIME):** `audio/mpeg`, `audio/mp4`, `audio/x-m4a`, `audio/aac`, `audio/wav`, `audio/x-wav`, `audio/wave`, `audio/webm`, `audio/ogg` (đuôi `.mp3`, `.m4a`, `.aac`, `.wav`, `.wave`, `.weba`, `.ogg`, `.oga`, `.opus`)<br>**Video (3 MIME):** `video/mp4`, `video/quicktime`, `video/webm` (đuôi `.mp4`, `.mov`, `.qt`, `.webm`) | Vùng kéo-thả & nút chọn file / chọn thêm file trên `apps/student` |
| **MIME chấp nhận ghi lên R2 (Upload API)** | **Chỉ 9 MIME `audio/*`** nêu trên *(giữ ngoại lệ `.m4a` kèm `video/mp4` → `audio/mp4`)* | Endpoint upload Speaking trong `apps/server/src/routes/student.ts` |
| **MIME cho phép phát lại (`GET .../media`)** | Toàn bộ `QUIZ_MEDIA_TYPES` (`9` audio + `3` video legacy) | Phát lại các file audio mới lẫn video cũ bất biến hoặc lỗi tách |

### 2.3 Phân tích & Chốt chính sách dung lượng cho File Video (`50 MB` vs `200 MB`)

Hiện tại sau `#1294`, học viên được phép chọn video tối đa `200 MB` trên trình duyệt (với tầng fallback Web Audio ở mức `100 MB`), trình duyệt tự tách riêng phần âm thanh và chỉ tải file audio lên R2. Khi có yêu cầu mới: *"Nộp speaking bây giờ sẽ cho phép học viên upload nhiều file 1 lượt (giới hạn 10 file) mỗi file tối đa 50 mb"*, có 2 phương án thiết kế cho ngưỡng **file video đầu vào**:

| Tiêu chí so sánh | Phương án A *(Đề xuất chốt)*: Trần đầu vào thống nhất **50 MB / file** cho cả Audio & Video (vẫn tách audio client-side) | Phương án B *(Đối sánh)*: Audio **50 MB**, vẫn giữ Video đầu vào client **200 MB** (miễn audio sau tách ≤ 50 MB) |
| :--- | :--- | :--- |
| **Độ khớp yêu cầu người dùng** | **Khớp 100% nguyên văn** *"mỗi file tối đa 50 mb"* — không gây hiểu nhầm khi người dùng/QA test upload file video 60–150 MB. | Lệch kỳ vọng chữ viết *"mỗi file tối đa 50 mb"* (dễ bị QA hoặc người dùng hiểu nhầm là lọt bug trần dung lượng). |
| **An toàn bộ nhớ trình duyệt khi upload nhiều file** | **Rất cao.** Ngay cả khi học viên chọn đồng thời 10 video kịch trần, tổng khối lượng đầu vào tối đa là `500 MB`, và mỗi file `≤ 50 MB` luôn nằm gọn dưới ngưỡng `SPEAKING_VIDEO_WEBAUDIO_FALLBACK_MAX_BYTES = 100 MB`, giảm hẳn nguy cơ crash tab / tràn RAM trên điện thoại. | **Rủi ro OOM cao.** Học viên chọn 5–10 video `150–200 MB` cùng lúc tương đương `1–2 GB` dữ liệu cần xử lý trên trình duyệt di động; file `> 100 MB` cũng không chạy được fallback Web Audio. |
| **Độ rõ ràng của giao diện & thông báo lỗi** | **Đơn giản, nhất quán:** chỉ 1 con số dung lượng duy nhất ở mọi nơi (*"Tối đa 10 file, mỗi file tối đa 50 MB"*). | Rối thông tin (3 mốc số cùng lúc: `10 file`, `50 MB` cho audio, `200 MB` cho video, `50 MB` sau tách). |
| **Lợi ích từ `#1294` (tách audio)** | **Vẫn giữ nguyên giá trị cốt lõi:** Video `45 MB` tách xong chỉ còn audio `~2–5 MB` → tải lên nhanh gấp ~10 lần, tiết kiệm R2 và luôn nằm dưới `25 MB` để OpenAI STT tạo transcript tự động. | Tận dụng thêm cho các video quay màn hình/camera dài 10–15 phút có video track nặng `60–200 MB`. |
| **Nhược điểm / Đánh đổi** | Video 4K/1080p60 quay một mạch trên iPhone/Android (dễ vượt `50 MB` chỉ sau 1–2 phút) sẽ bị từ chối ở bước chọn file; học viên cần quay từng đoạn ngắn chia nhiều file (đã được hỗ trợ tới 10 file) hoặc dùng ghi âm. | Nếu cần cho video `> 50 MB` về sau thì phải xử lý cẩn trọng hàng đợi tuần tự và thông điệp giải thích rõ giữa dung lượng gốc và dung lượng sau tách. |

> [!IMPORTANT]
> **CHỐT PHƯƠNG ÁN ĐỀ XUẤT — PHƯƠNG ÁN A:**
> Áp dụng trần đầu vào thống nhất **`50 MB / file`** cho **cả file âm thanh lẫn file video** (`SPEAKING_AUDIO_MAX_BYTES = 50 MB` và `SPEAKING_VIDEO_INPUT_MAX_BYTES = 50 MB`), đồng thời **giữ nguyên cơ chế tách riêng phần âm thanh trên trình duyệt (`#1294`)** trước khi tải lên R2.
> *Ghi chú mở rộng:* Nếu sau khi vận hành thực tế, stakeholder muốn nới riêng video đầu vào lên `200 MB`, kiến trúc vẫn giữ tách biệt 2 hằng số `SPEAKING_AUDIO_MAX_BYTES` và `SPEAKING_VIDEO_INPUT_MAX_BYTES` nên có thể điều chỉnh ở lớp cấu hình & copy client mà không ảnh hưởng DB hay API server.

### 2.4 Ma trận quyết định xử lý Batch hỗn hợp, Vượt trần 10 file & Trùng file

| Tình huống thực tế | Kết quả kỳ vọng | Trạng thái danh sách & phản hồi UI |
| :--- | :--- | :--- |
| **1. Batch sạch trong giới hạn:** Đang có `0` file, chọn `4` file hợp lệ (`≤ 50 MB`, đúng định dạng). | **Nhận cả `4` file** theo đúng thứ tự chọn; đưa vào xử lý/tải lên. | Hiện 4 thẻ theo thứ tự `#1..#4`; tổng slot đang chiếm `4/10`. |
| **2. Vượt trần số lượng `10`:** Đang có `8` file (đã lưu hoặc đang chạy), chọn thêm `5` file hợp lệ (`5 > 2` slot trống). | **Từ chối toàn bộ `5` file mới của batch** (không tự cắt lấy 2 bỏ 3). | Giữ nguyên `8` file cũ; alert báo rõ: *"Chỉ có thể thêm tối đa 2 file nữa (hiện đã có 8/10 file). Vui lòng chọn lại tối đa 2 file."* |
| **3. Vượt trần tổng batch nhưng phần hợp lệ vừa đủ slot:** Đang có `8` file, chọn thêm `5` file gồm **`2` hợp lệ + `3` lỗi** (ví dụ 2 MP3 `≤ 50 MB` + 2 PDF + 1 file `60 MB`). | **Nhận `2` file hợp lệ** (vì `validFiles.length = 2 ≤ 2` slot trống), từ chối `3` file lỗi. | `2` file hợp lệ vào hàng đợi tải lên (`10/10`); alert liệt kê rõ tên & lý do của `3` file bị từ chối. |
| **4. Lỗi hỗn hợp trong phạm vi slot:** Đang có `2` file, chọn thêm `4` file gồm **`3` hợp lệ + `1` lỗi** (`> 50 MB`, sai định dạng, `0 B`, hoặc tên `> 200` ký tự). | **Nhận `3` file hợp lệ**, từ chối `1` file lỗi. | `3` file hợp lệ được xử lý & lưu (`5/10`); alert nêu rõ tên file lỗi & nguyên nhân (chỉ rõ là lỗi định dạng / vượt 50 MB / rỗng / tên quá dài). |
| **5. Đã đạt trần `10/10`:** Có `10` file (đã lưu + đang chạy), học viên cố kéo-thả thêm hoặc bấm chọn file. | **Không thêm file nào**; ẩn/vô hiệu hóa dropzone thêm file khi đủ `10/10`. | Nếu kéo-thả qua window hoặc giữ slot đầy: báo *"Đã đạt tối đa 10 file cho lượt nộp bài này. Hãy xoá bớt file nếu muốn thêm file khác."* Khi xoá xuống `9/10`, vùng thêm file mở lại ngay. |
| **6. Thẻ `error` có chiếm slot không?** Đang có `9` file đã lưu + `1` thẻ `error` (chưa lưu server), chọn thêm `1` file hợp lệ. | **Nhận `1` file hợp lệ** (thẻ `error` chưa nằm trên server nên **không chiếm slot**). | Đạt `10/10` file lưu thành công. Nếu sau đó học viên bấm **"Thử lại"** trên thẻ `error` cũ, hệ thống kiểm tra `remainingSlots === 0` và báo đã đạt tối đa 10 file (gợi ý xoá bớt hoặc bấm `Bỏ`). |
| **7. Trùng tên file nhưng khác tệp:** Chọn `New Recording.m4a` (`1,2 MB`, `t1`) và `New Recording.m4a` (`2,4 MB`, `t2`). | **Chấp nhận cả 2 file** theo đúng thứ tự chọn. | Hiển thị rõ `File 1` và `File 2` kèm dung lượng / thời gian tải lên để phân biệt. |
| **8. Trùng chính xác tệp trong cùng phiên:** File có cùng `name + size + lastModified` với file đang chạy hoặc đã tải thành công trong phiên hiện tại. | **Bỏ qua bản trùng**, vẫn xử lý các file mới khác trong batch. | Alert nhẹ nêu tên file đã có sẵn trong danh sách; không nhân bản upload dư thừa. |

### 2.5 Ma trận hành vi Speaking Transcript & Phân tích AI (Trang chấm giáo viên)

| Kịch bản bài nộp Speaking | Hành vi Server (`speaking-analysis`) | Hiển thị trên `SpeakingTranscriptPanel` (Cổng giáo viên) | Chấm điểm & Nghiệp vụ liên quan |
| :--- | :--- | :--- | :--- |
| **1. Bài `1` file audio `≤ 25 MB`** *(mới hoặc legacy)* | Gọi OpenAI STT → chạy AI phân tích (nếu `≥ 15` từ) → `ready`. Giữ nguyên format transcript thuần, **không** gắn `[File 1]`. | Giữ nguyên 100% trải nghiệm hiện có. | Chấm tay + highlight + chèn nhận xét bình thường. |
| **2. Bài `1` file audio `> 25 MB .. 50 MB`** | Không gọi OpenAI STT. Ghi `status = "failed"`, `errorCode = SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE`. | Card `tone: "warn"`, **ẩn nút `Thử lại`**, giải thích file vượt ngưỡng `25 MB` của hệ thống tạo transcript tự động; đề nghị nghe trực tiếp qua trình phát phía trên. | Nghe/tải file và chấm thủ công bình thường; không khóa `GradeForm`. |
| **3. Bài `2..10` file, tất cả đều `≤ 25 MB`** | STT từng file theo đúng thứ tự gốc (tên file ẩn danh Zero-PII `speaking-1.<ext>`, …). Ghép bằng `[File 1]\n<text>\n\n[File 2]\n<text>`. Đếm `wordCount` trên lời nói thực (bỏ qua `[File i]`): `< 15` từ thì `ready` (bỏ qua LLM); `≥ 15` từ thì chạy 1 lượt LLM cho toàn bài → `ready`. *(Nếu mọi file đều rỗng lời nói → `NO_TRANSCRIPT` retryable).* | Hiển thị transcript đầy đủ có phân tách rõ `[File 1]`, `[File 2]`… khớp với danh sách player phía trên; highlight & gợi ý AI hoạt động trên toàn bộ transcript. | `hasSpeakingMedia = true`; giữ nguyên `ai_grading_draft` không bị ảnh hưởng. |
| **4. Bài `2..10` file hỗn hợp (`K ≥ 1` file `≤ 25 MB` và `M ≥ 1` file `> 25..50 MB`)** | Chỉ gửi STT các file `≤ 25 MB` theo đúng số thứ tự gốc (ví dụ `[File 1]`, `[File 3]`). **Tuyệt đối không nhồi câu cảnh báo tiếng Việt vào chuỗi transcript gửi LLM.** Chạy phân tích AI trên phần transcript sạch đó → `ready` *(hoặc `NO_TRANSCRIPT` nếu phần `≤ 25 MB` đều im lặng)*. Trả kèm metadata danh sách file bị bỏ qua do `> 25 MB`. | Hiển thị transcript & gợi ý AI của các file `≤ 25 MB`, **kèm banner cảnh báo `tone: "warn"`** ở đầu panel nêu rõ số thứ tự & tên các file vượt `25 MB` chưa có transcript tự động (ví dụ: *"File 2 (part2.m4a · 34,2 MB) vượt quá giới hạn 25 MB của bộ chuyển văn bản nên không có transcript tự động — vui lòng nghe trực tiếp ở trình phát phía trên."*). | Giáo viên vừa có AI hỗ trợ cho các file nhỏ, vừa biết chính xác file nào cần nghe trực tiếp, không bị hiểu nhầm học viên bỏ sót câu trả lời. |
| **5. Bài `2..10` file, tất cả đều `> 25 MB .. 50 MB`** | Không gọi OpenAI STT. Ghi `status = "failed"`, `errorCode = SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE`. | Card `tone: "warn"`, **ẩn nút `Thử lại`**, nêu rõ tất cả các file bài nói đều vượt quá `25 MB` nên không thể tạo transcript tự động; vui lòng nghe từng file qua danh sách trình phát phía trên. | Giáo viên nghe từng file và chấm thủ công bình thường. |
| **6. Bài legacy `1` file `video/*`** | **Chưa chốt điểm:** giữ nguyên auto-recovery tách audio `#1294` (`≤ 25 MB` gửi STT, và 3 mã lỗi terminal mới `NO_AUDIO_TRACK`, `AUDIO_EXTRACT_FAILED`, `AUDIO_TOO_LARGE`).<br>**Đã chốt điểm (`BR-002`):** giữ nguyên bất biến. | Giữ nguyên 100% hành vi của `#1294`. | Bảo vệ `BR-002` tuyệt đối. |

---

## Phần 3: User Stories, Acceptance Criteria (EARS) & Kịch bản Gherkin

### Story 1 — Học viên chọn & tải lên nhiều file Speaking (`1..10` file, `≤ 50 MB/file`)

> **Là** học viên làm bài Speaking (bài giao theo lớp hoặc bài tự luyện), **tôi muốn** chọn hoặc kéo-thả nhiều file âm thanh/video cùng lúc hoặc tải thêm nhiều lượt tới tối đa 10 file (mỗi file tới 50 MB), **để** nộp trọn vẹn nhiều phần bài nói hay file ghi âm dung lượng lớn mà không phải ghép file bằng công cụ ngoài.

#### Acceptance Criteria (Story 1)

- **`AC-1` (Chọn & kéo-thả nhiều file trong 1 lượt):**
  **Khi** học viên mở bài Speaking ở trạng thái `in_progress` (`mode = 'assignment'` hoặc `mode = 'practice'`), **hệ thống phải** hỗ trợ chọn nhiều file cùng lúc qua hộp thoại file (`<input type="file" multiple>`) và kéo-thả nhiều file vào `MediaDropzone` (áp dụng cả khi danh sách đang trống lẫn khi bấm thêm file ở các lượt sau).
- **`AC-2` (Tải bổ sung nhiều lượt tới trần `10` file):**
  **Khi** học viên đã tải lên `1..9` file thành công (hoặc đang có file trong hàng đợi), **hệ thống phải** giữ nút/vùng **"Thêm file"** khả dụng kèm chỉ báo tiến độ số lượng (ví dụ `3/10 file`); **khi** tổng số file đã lưu và đang xử lý đạt **`10/10`**, **hệ thống phải** ẩn hoặc khóa vùng thêm file kèm thông báo đã đạt giới hạn 10 file, và **phải** mở lại ngay khi học viên xóa bớt một file xuống `< 10`.
- **`AC-3` (Áp dụng trần `50 MB / file` cho cả Audio và Video đầu vào):**
  **Khi** kiểm tra từng file học viên chọn/thả, **hệ thống phải** chấp nhận các định dạng audio hợp lệ (`.mp3`, `.m4a`, `.aac`, `.wav`, `.wave`, `.weba`, `.ogg`, `.oga`, `.opus`, `.webm` audio) và video hợp lệ (`.mp4`, `.mov`, `.qt`, `.webm` video) có dung lượng `0 < size ≤ 50 MB` (`52.428.800` bytes) và tên file hợp lệ (`≤ 200` ký tự sau `sanitizeMediaFileName`); đồng thời **phải** từ chối file `0 B`, `> 50 MB`, sai định dạng, hoặc tên không hợp lệ/quá 200 ký tự.
- **`AC-4` (Giữ tách audio trên trình duyệt cho file video `≤ 50 MB`):**
  **Khi** trong batch có file video hợp lệ (`isVideoMediaType(resolvedType)`, `0 < size ≤ 50 MB`), **hệ thống phải** tự động chạy bước tách phần âm thanh trên trình duyệt (`extracting` + tiến trình + nút **"Hủy"** riêng cho item đó), xác minh file audio tách ra có `0 < size ≤ 50 MB` và magic-byte hợp lệ, rồi **chỉ gửi file audio đã tách lên server** (tuyệt đối không gửi video gốc lên R2), và hiển thị ghi chú tách thành công (`speaking-extracted-hint`) trên đúng item đó trong phiên hiện tại. Nếu video câm (`no_audio_track`), hỏng (`unsupported_container`/`decode_failed`) hoặc audio sau tách vượt `50 MB`, **hệ thống phải** gắn lỗi `retryable = false` cho riêng item đó và không gọi API upload cho item đó.
- **`AC-5` (Partial Acceptance cho batch có lỗi tệp hỗn hợp):**
  **Nếu** một lượt chọn/kéo-thả chứa lẫn cả file hợp lệ và file vi phạm định dạng / vượt `50 MB` / rỗng `0 B` / tên quá `200` ký tự (và số file hợp lệ không vượt số slot còn lại), **hệ thống phải** giữ nguyên việc xử lý/tải lên toàn bộ các file hợp lệ và hiển thị một thông báo cảnh báo liệt kê rõ tên từng file bị từ chối kèm lý do tương ứng.
- **`AC-6` (Upfront Slot Guard khi vượt trần `10` file):**
  **Khi** số file hợp lệ trong batch vừa chọn (`validFiles.length`) lớn hơn số slot trống còn lại (`10 - (savedCount + activeInFlightCount)`), **hệ thống phải** từ chối toàn bộ `validFiles` của batch vượt trần đó (không tự ý cắt xén bỏ phần sau), giữ nguyên danh sách file hiện có, và thông báo rõ số file tối đa còn có thể thêm (ví dụ *"Bạn chỉ có thể thêm tối đa 2 file nữa (hiện có 8/10 file)."*). Lưu ý: thẻ đang ở trạng thái `error` (chưa lưu lên server) **không** bị tính là đang chiếm slot.
- **`AC-7` (Cho phép trùng tên khác tệp & lọc trùng chính xác cùng phiên):**
  - **Khi** học viên tải lên hai tệp có cùng tên file nhưng khác dung lượng hoặc thời điểm sửa (`size` hoặc `lastModified` khác nhau), **hệ thống phải** chấp nhận cả hai như hai file độc lập có số thứ tự riêng.
  - **Nếu** trong batch hoặc danh sách đang hoạt động/đã tải trong phiên có tệp trùng chính xác cả `name + size + lastModified`, **hệ thống phải** bỏ qua bản trùng lặp đó kèm thông báo nhẹ và tiếp tục xử lý các tệp mới khác trong batch.
- **`AC-8` (Bảo toàn thứ tự file theo đúng trình tự thêm):**
  **Trong** suốt quá trình tải song song hoặc nối tiếp trong cùng 1 batch cũng như giữa các lượt bổ sung liên tiếp và sau khi tải lại trang, **hệ thống phải** giữ đúng thứ tự danh sách file theo trình tự học viên đã chọn/thêm (lượt trước đứng trước lượt sau; trong cùng 1 batch giữ đúng thứ tự từ trên xuống dưới bất kể file nào tải xong trước).
- **`AC-9` (Đồng bộ toàn bộ copy giới hạn `10 file` & `50 MB` trên UI học viên):**
  **Hệ thống phải** cập nhật đồng nhất câu chữ sang **"tối đa 10 file, mỗi file tối đa 50 MB"** (và thông báo giữ nguyên cơ chế tự tách âm thanh từ video) tại cả 4 vị trí: Start Gate bài giao lớp (`quiz-take-view.tsx`), Practice Intro (`practice-intro-screen.tsx`), mô tả `MediaDropzone` (`speaking-submission-panel.tsx`), và toàn bộ thông báo lỗi validate/HTTP `413`/`415` (`speaking-upload-state.ts`, `speaking-video-audio-extractor.ts`). Không còn xuất hiện giới hạn cũ `"1 file"`, `"25 MB"`, hay `"200 MB"` ở giao diện học viên.
- **`AC-10` (An toàn kéo-thả ngoài dropzone):**
  **Khi** học viên lỡ kéo-thả file ra ngoài vùng thả file trên trang làm bài Speaking, **hệ thống phải** chặn trình duyệt mở file rời trang và hiển thị nhắc nhở phù hợp với trạng thái hiện tại (đang đầy `10/10` thì báo đã đạt giới hạn, ngược lại nhắc thả vào vùng tải lên hoặc bấm nút thêm file).

#### Kịch bản Gherkin (Story 1)

```gherkin
Feature: Học viên tải lên nhiều file Speaking trong 1 lượt và nhiều lượt

  Scenario: Chọn 3 file hỗn hợp (audio và video <= 50 MB) trong 1 lượt và giữ nguyên thứ tự
    Given học viên đang làm bài Speaking ở trạng thái "in_progress" và chưa có file nào
    When học viên chọn cùng lúc 3 file theo thứ tự:
      | fileName        | type       | size  |
      | part1.mp3       | audio/mpeg | 4 MB  |
      | part2.mov       | video/mp4  | 42 MB |
      | part3-hq.wav    | audio/wav  | 32 MB |
    Then hệ thống hiển thị đủ 3 dòng theo đúng thứ tự #1 "part1.mp3", #2 "part2.mov", #3 "part3-hq.wav"
    And file #2 được tách âm thanh trên trình duyệt trước khi gửi file audio lên server
    And file #3 dung lượng 32 MB (<= 50 MB) được tải lên thành công
    And sau khi cả 3 file hoàn tất, danh sách vẫn giữ đúng thứ tự 1 -> 2 -> 3 kể cả khi file #1 xong trước file #2

  Scenario: Đang có 8 file, chọn thêm 5 file hợp lệ -> từ chối batch vượt trần
    Given học viên đã tải thành công 8 file bài nói
    When học viên chọn thêm 5 file audio hợp lệ trong 1 lượt
    Then hệ thống từ chối cả 5 file mới đó và không gửi request upload nào
    And danh sách vẫn giữ nguyên 8 file ban đầu
    And thông báo lỗi nêu rõ chỉ còn thêm được tối đa 2 file (hiện có 8/10 file)

  Scenario: Đang có 8 file, chọn 5 file gồm 2 hợp lệ và 3 lỗi -> nhận 2 hợp lệ và báo 3 lỗi
    Given học viên đã tải thành công 8 file bài nói
    When học viên chọn thêm 5 file gồm "p9.mp3" (3 MB), "p10.m4a" (4 MB), "notes.pdf" (PDF), "huge.wav" (55 MB), "empty.mp3" (0 B)
    Then hệ thống chấp nhận và tải lên 2 file hợp lệ "p9.mp3" và "p10.m4a" nâng tổng lên 10/10 file
    And hiển thị cảnh báo liệt kê "notes.pdf" (sai định dạng), "huge.wav" (vượt 50 MB) và "empty.mp3" (file rỗng)
    And vùng thêm file chuyển sang trạng thái đã đạt tối đa 10 file
```

---

### Story 2 — Quản lý từng file, Khóa nộp bài, Đóng băng & Xem lại bài nộp

> **Là** học viên, **tôi muốn** theo dõi trạng thái từng file riêng lẻ, hủy hoặc thử lại/xoá một file bất kỳ mà không ảnh hưởng các file khác, được cảnh báo rõ trước khi nộp bài hoặc rời trang, và xem lại đầy đủ các file sau khi nộp, **để** chủ động kiểm soát bài nói của mình mà không bao giờ bị mất công sức đã tải lên.

#### Acceptance Criteria (Story 2)

- **`AC-11` (Trạng thái & xử lý độc lập từng file):**
  **Khi** có nhiều file trong danh sách, **hệ thống phải** hiển thị trạng thái độc lập cho từng thẻ (`Đang chờ`, `Đang tách âm thanh…`, `XX% đã tải`, `Đang xử lý…`, `Đã tải lên`, hoặc `Lỗi` với mô tả cụ thể); **khi** một file gặp lỗi (tách video lỗi, lỗi mạng, `413`/`415`/`400`), **hệ thống tuyệt đối không** được dừng hoặc làm thất bại các file hợp lệ khác trong cùng lượt tải.
- **`AC-12` (Hủy, Thử lại & Bỏ riêng từng file):**
  - **Khi** học viên bấm **"Hủy"** trên một file đang chờ/đang tách/đang tải lên, **hệ thống phải** hủy duy nhất file đó qua `AbortController` riêng và gỡ khỏi hàng đợi mà không ảnh hưởng đến các file đang chạy hoặc đã lưu khác.
  - **Khi** học viên bấm **"Thử lại"** trên một thẻ lỗi `retryable = true`, **hệ thống phải** kiểm tra còn slot trống (`savedCount + activeInFlightCount < 10`); nếu còn slot thì chỉ chạy lại đúng file đó (tái sử dụng file audio đã tách nếu lỗi xảy ra ở bước upload sau tách), nếu đã đủ `10/10` thì từ chối và thông báo đã đạt giới hạn 10 file.
  - **Khi** học viên bấm **"Bỏ"** (hoặc đóng thẻ lỗi), **hệ thống phải** gỡ thẻ lỗi đó khỏi UI mà không tác động đến server.
- **`AC-13` (Xoá từng file đã lưu với xác nhận & giữ trật tự):**
  **Khi** học viên bấm **"Xoá"** trên một file đã lưu, **hệ thống phải** mở hộp thoại xác nhận nêu rõ tên file cần xoá; **khi** học viên xác nhận, **hệ thống phải** xóa đúng `mediaId` đó khỏi server và cache, đánh số lại liên tục `1..K` giữ nguyên thứ tự tương đối của các file còn lại; **nếu** vừa xóa file cuối cùng (`1 → 0`), nút **"Nộp bài"** phải lập tức bị khóa và thông điệp hướng dẫn `"Tải file bài nói lên để nộp bài."` phải hiển thị lại.
- **`AC-14` (Nghe lại từng file & phát độc quyền trên cổng học viên):**
  **Với** mỗi file đã tải lên thành công trên màn làm bài và màn xem lại bài nộp, **hệ thống phải** cung cấp trình phát `<QuizMediaPlayer>` riêng (tự phát ngay qua `localUrl` cho file vừa tải trong phiên hoặc lazy-fetch khi bấm **"Nghe lại bài nói"** sau khi reload) và tự động tạm dừng các trình phát khác đang chạy qua `pauseOtherMediaElements`.
- **`AC-15` (Khóa nút "Nộp bài" & cập nhật Footer trạng thái):**
  **Hệ thống phải** khóa nút **"Nộp bài"** kèm `submitDisabledReason` tương ứng theo ưu tiên:
  1. Nếu có ít nhất 1 file đang `extracting` → khóa với lý do đang tách âm thanh từ video.
  2. Nếu có ít nhất 1 file đang `queued`/`uploading`/`processing` → khóa với lý do đang tải file bài nói lên.
  3. Nếu `savedCount === 0` → khóa với lý do cần tải ít nhất 1 file bài nói lên trước khi nộp bài.
  Đồng thời `QuizSpeakingFooter` (`data-testid="navigator-progress"`) hiển thị `"Chưa tải file bài nói"` khi `0` file và `"Đã tải file bài nói (N/10)"` (hoặc hiển thị rõ số file đã tải) khi `N ≥ 1`.
- **`AC-16` (Cảnh báo rời trang & bảo toàn file đã lưu):**
  **Trong khi** có ít nhất 1 file đang ở trạng thái `queued`, `extracting`, `uploading` hoặc `processing`, **hệ thống phải** bật `beforeunload` (đóng/tải lại tab) và `uploadBlocker` (điều hướng nội bộ) cảnh báo rằng rời trang sẽ hủy các file **đang xử lý/đang tải lên**; **nếu** học viên xác nhận rời trang, hệ thống hủy mọi tác vụ dở dang nhưng giữ nguyên trên server toàn bộ các file đã lưu thành công trước đó để khi quay lại học viên vẫn thấy đủ.
- **`AC-17` (Hộp thoại "Xác nhận nộp bài" cảnh báo khi còn thẻ lỗi & đóng băng sau nộp):**
  - **Khi** học viên bấm **"Nộp bài"** với `savedCount ≥ 1` và không có file đang chạy: nếu không có thẻ lỗi, hộp thoại `tone: "default"` nêu rõ sẽ gửi `N` file bài nói đã tải lên và sau khi nộp không thể thay đổi; **nếu** vẫn còn `failedCount ≥ 1` thẻ lỗi chưa xử lý, hộp thoại **phải** chuyển sang `tone: "danger"` cảnh báo rõ chỉ có `savedCount` file thành công được nộp và `failedCount` file đang lỗi sẽ bị bỏ qua.
  - **Ngay khi** nộp bài thành công (`submitted`), toàn bộ danh sách file bị đóng băng vĩnh viễn và điều hướng sang màn kết quả bài nộp.
- **`AC-18` (Màn xem lại bài nộp Speaking nhiều file):**
  **Khi** học viên xem lại bài nộp tại `/learn/quizzes/attempt/$attemptId`, **hệ thống phải** hiển thị đầy đủ danh sách `1..N` file đã nộp ở chế độ chỉ đọc (không có nút Thêm / Xoá), giữ đúng thứ tự `File 1..N`, hiển thị tên, dung lượng và trình phát nghe lại cho từng file; đồng thời tuyệt đối không hiển thị bất kỳ dữ liệu transcript hay phân tích AI nào (`BR-001`).

#### Kịch bản Gherkin (Story 2)

```gherkin
Feature: Học viên quản lý danh sách nhiều file, khóa nộp bài và xem lại

  Scenario: Một file lỗi mạng trong batch 3 file, 2 file kia vẫn xong và Thử lại thành công
    Given học viên đang tải lên batch 3 file "a.mp3", "b.mp3", "c.mp3"
    When "b.mp3" gặp lỗi mất kết nối mạng trong lúc PUT lên server
    Then "b.mp3" chuyển sang trạng thái lỗi kèm nút "Thử lại" và nút "Bỏ"
    And "a.mp3" và "c.mp3" vẫn tiếp tục tải lên thành công bình thường
    And nút "Nộp bài" được mở khi "a.mp3" và "c.mp3" xong, nhưng bấm "Nộp bài" lúc này hiện cảnh báo đỏ rằng 1 file lỗi sẽ bị bỏ qua
    When học viên bấm "Thử lại" trên thẻ lỗi "b.mp3" và mạng ổn định trở lại
    Then "b.mp3" tải lên thành công và đứng đúng vị trí ban đầu giữa "a.mp3" và "c.mp3"

  Scenario: Xóa file ở giữa và xóa file cuối cùng
    Given học viên đã tải thành công 3 file theo thứ tự #1 "part1.mp3", #2 "part2.mp3", #3 "part3.mp3"
    When học viên bấm "Xoá" trên "part2.mp3" và xác nhận
    Then danh sách còn 2 file hiển thị là #1 "part1.mp3" và #2 "part3.mp3"
    And nút "Nộp bài" vẫn khả dụng
    When học viên tiếp tục xóa cả 2 file còn lại
    Then danh sách rỗng (0 file), dropzone hiển thị lại đầy đủ và nút "Nộp bài" bị khóa
```

---

### Story 3 — Giới hạn `10` file / `50 MB`, Concurrency, Tương thích ngược & Dọn dẹp R2 phía Server

> **Là** hệ thống Teacher OS, **tôi muốn** kiểm soát cứng giới hạn tối đa 10 file và 50 MB/file ở mức API/DB, chống race condition khi upload/xóa/nộp bài song song, tương thích ngược hoàn toàn với dữ liệu 1 file cũ và dọn sạch R2 khi xóa bài, **để** đảm bảo tính toàn vẹn dữ liệu và không bao giờ phát sinh file mồ côi trên lưu trữ đám mây.

#### Acceptance Criteria (Story 3)

- **`AC-19` (Khóa chuẩn Audio-Only `≤ 50 MB` tại API Upload Speaking):**
  **Khi** nhận request tải lên file Speaking cho một attempt `in_progress`, **server phải**:
  1. Kiểm tra `Content-Length` hợp lệ, `0 < size ≤ 50 MB` (`52.428.800` bytes; `size > 50 MB` trả HTTP `413`).
  2. Kiểm tra `X-File-Name` hợp lệ (`≤ 200` ký tự sau `sanitizeMediaFileName`, lỗi trả `400`).
  3. Chuẩn hóa tương thích `video/mp4` kèm đuôi `.m4a` sang `audio/mp4`, sau đó **từ chối mọi `video/*` hoặc MIME ngoài 9 MIME audio hợp lệ** bằng HTTP `415`.
  4. Kiểm tra khớp đuôi file với MIME (`quizMediaExtensionMatches`) và magic-byte 64 byte đầu (`matchesQuizMediaMagic`), từ chối nếu sai lệch trước khi hoàn tất ghi R2.
- **`AC-20` (Cưỡng chế cứng trần `10` file tại DB & Xóa bù R2 khi race condition):**
  **Khi** gắn file mới đã ghi vào R2 (`newKey`) vào attempt trong DB, **server phải** thực hiện kiểm tra atomic điều kiện `attempt.status === 'in_progress'` VÀ số lượng file hiện hữu của attempt `< 10` (`SPEAKING_MEDIA_MAX_FILES`). **Nếu** điều kiện trượt do hai tab tải song song vượt `10` file hoặc bài vừa được nộp, **server phải** xóa bù ngay object `newKey` trên R2 ở nền và trả HTTP `409` với mã lỗi rõ ràng (`SPEAKING_MEDIA_LIMIT_EXCEEDED` hoặc `ATTEMPT_SUBMITTED`).
- **`AC-21` (API Xóa từng file theo `mediaId` an toàn & Idempotent):**
  **Khi** nhận request xóa một file bài nói theo `mediaId`, **server phải** xác thực quyền sở hữu (`studentId`, `orgId`), khóa ghi khi attempt đã `submitted` (`409 ATTEMPT_SUBMITTED`), xóa đúng file có `mediaId` đó (idempotent trả `200 ok` nếu file đã bị tab khác xóa trước đó), trả về danh sách/thứ tự còn lại nhất quán và thực hiện xóa object R2 của file đó ở nền sau khi DB commit thành công.
- **`AC-22` (Atomic Submit yêu cầu ít nhất `1` file & Đóng băng sau nộp):**
  **Khi** nhận `POST /api/student/attempts/:attemptId/submit` cho bài Speaking, **server phải** kiểm tra atomic ở tầng DB rằng attempt có ít nhất `1` file bài nói đã lưu (nếu `0` file → giữ `in_progress` và trả `400 MEDIA_REQUIRED`). Chỉ khi flip thắng sang `submitted` mới kích hoạt `scheduleAiGrading` và `triggerSpeakingAnalysisOnSubmit`.
- **`AC-23` (Tương thích ngược 100% bài Speaking cũ 1 file & Video Legacy):**
  **Hệ thống phải** đọc và trả dữ liệu nhất quán cho mọi bài Speaking cũ đang lưu trên các cột đơn của `quiz_attempt` (cả payload học viên lẫn payload chấm bài giáo viên), bảo đảm các bài 1 file cũ hay bài video legacy vẫn phát lại được qua cả endpoint theo `mediaId` lẫn endpoint cũ không có `mediaId`, `hasSpeakingMedia` (cho gợi ý nhận xét AI) phản ánh đúng `count > 0`, và `run-grading.ts` không bị lỗi với cấu trúc mới.
- **`AC-24` (Dọn dẹp toàn bộ R2 object keys khi gỡ học viên hoặc thu hồi bài giao):**
  **Khi** quản trị/giáo viên gỡ học viên khỏi lớp (xóa attempt `in_progress` trong `apps/server/src/routes/kernel.ts`) hoặc thu hồi bài tập chưa ai nộp (`apps/server/src/lib/assignments/class-assignment-service.ts`), **server phải** thu gom và xóa toàn bộ R2 object keys của **tất cả** `1..10` file media thuộc các attempt bị xóa (bao gồm cả legacy `quizAttempt.mediaKey` nếu có).

#### Kịch bản Gherkin (Story 3)

```gherkin
Feature: Kiểm soát giới hạn 10 file, chống xung đột và dọn dẹp R2 phía Server

  Scenario: Hai tab cùng tải lên file thứ 10 và thứ 11 song song
    Given attempt Speaking "att-1" đang ở trạng thái "in_progress" và đã lưu 9 file
    When Tab A và Tab B đồng thời gửi request upload file hợp lệ lên server
    Then chỉ 1 request thắng atomic check trên DB để lưu file thứ 10
    And request còn lại bị từ chối với HTTP 409 (SPEAKING_MEDIA_LIMIT_EXCEEDED)
    And object R2 của request thua cuộc được xóa bù ngay, DB lưu đúng 10 file

  Scenario: Thu hồi bài tập hoặc gỡ học viên khi attempt có 4 file Speaking
    Given học viên đã tải 4 file audio vào attempt "att-2" ở trạng thái "in_progress"
    When giáo viên thu hồi bài tập chưa ai nộp đó (hoặc gỡ học viên khỏi lớp)
    Then toàn bộ 4 object key trên R2 của "att-2" đều được đưa vào danh sách xóa nền
```

---

### Story 4 — Cổng giáo viên chấm bài, Nghe nhiều file, Speaking Transcript & AI

> **Là** giáo viên chấm bài Speaking, **tôi muốn** xem và nghe lần lượt tất cả các file bài nói theo đúng thứ tự học viên nộp mà không bị chồng tiếng, có transcript gộp và phân tích AI chuẩn xác cho bài nhiều file (kể cả khi một phần file vượt 25 MB), và bài đã chốt điểm luôn bất biến, **để** chấm bài chính xác và tiết kiệm thời gian.

#### Acceptance Criteria (Story 4)

- **`AC-25` (Hiển thị danh sách `1..N` file theo thứ tự trên trang chấm giáo viên):**
  **Khi** giáo viên mở `/teacher/grading/$attemptId` của một bài Speaking có `N` file (`1 ≤ N ≤ 10`), **hệ thống phải** hiển thị rõ tổng số file (ví dụ `3 file` khi `N > 1`), danh sách đầy đủ `File 1..N` theo đúng thứ tự học viên nộp, mỗi dòng/thẻ có số thứ tự, tên file, dung lượng, nút `"Nghe bài nói"` (hoặc `"Xem bài nói"` đối với legacy video) và liên kết tải file về khi trình duyệt không phát được.
- **`AC-26` (Lazy-load từng file, Revoke sạch & Phát độc quyền Playback):**
  - **Hệ thống chỉ** tải blob media của một file qua API `/api/grading/:attemptId/media...` khi giáo viên bấm nút nghe của chính file đó (không tải đồng loạt 10 file lúc mới mở trang).
  - **Khi** giáo viên bấm phát một file bài nói bất kỳ, **hệ thống phải** tự động tạm dừng mọi trình phát `<audio>`/`<video>` khác đang phát trên trang (bao gồm các file bài nói khác và trình phát audio nhận xét giáo viên `#1295`).
  - Toàn bộ blob URL đã nạp phải được revoke sạch khi unmount hoặc chuyển sang bài chấm khác.
- **`AC-27` (Bảo toàn bố cục trang chấm & Dữ liệu đang nhập trong `GradeForm`):**
  **Khi** hiển thị danh sách lên tới `10` file bài nói trên cả màn hình desktop (`≥ 1024px`) và mobile (`375px`), **hệ thống phải** giữ bố cục gọn gàng không che khuất `SpeakingTranscriptPanel` hay `GradeForm` (không sticky nguyên khối quá cao làm choáng màn hình), đồng thời khi polling trạng thái phân tích hoặc nạp/phát các file media **tuyệt đối không** làm remount `<GradeForm>` hay mất điểm/nhận xét giáo viên đang gõ dở.
- **`AC-28` (Speaking Transcript & AI cho bài nhiều file `≤ 25 MB`):**
  **Khi** bài nộp có `N` file (`2 ≤ N ≤ 10`) và tất cả đều `≤ 25 MB`:
  1. Pipeline STT chuyển văn bản lần lượt/kiểm soát song song toàn bộ `N` file theo đúng thứ tự gốc, chỉ gửi tên file ẩn danh (`speaking-1.<ext>`, …) theo chuẩn Zero-PII.
  2. Ghép transcript theo đúng thứ tự gốc dạng `[File 1]\n<transcript_1>\n\n[File 2]\n<transcript_2>` *(bỏ qua file có kết quả STT rỗng nếu ít nhất 1 file khác có lời; nếu tất cả rỗng lời thì trả `NO_TRANSCRIPT` retryable)*.
  3. Tính `wordCount` trên **nội dung lời nói thực tế** (loại trừ các nhãn mốc `[File i]` trước khi đếm từ) để áp dụng chính xác ngưỡng `SPEAKING_ANALYSIS_MIN_WORDS_FOR_AI = 15`.
  4. Chạy 1 lượt phân tích AI (grammar issues + idea suggestions) trên transcript gộp, lưu vào `speaking_transcript_analysis` và hỗ trợ giáo viên xem highlight, sửa/thêm ghi chú, chèn nhận xét như hiện tại.
- **`AC-29` (Partial Transcription khi bài nhiều file có lẫn file `> 25 MB .. 50 MB`):**
  **Khi** bài nộp có `2..10` file trong đó có `K ≥ 1` file `≤ 25 MB` và `M ≥ 1` file `> 25 MB .. 50 MB`:
  1. Pipeline chỉ gọi OpenAI STT cho `K` file `≤ 25 MB`, gắn nhãn đúng số thứ tự gốc của từng file (ví dụ `[File 1]` và `[File 3]` nếu File 2 vượt `25 MB`).
  2. Nội dung transcript lưu và gửi lên LLM phải giữ sạch, **không** chèn thông báo lỗi tiếng Việt vào giữa transcript.
  3. Response của `speakingAnalysis` và `SpeakingTranscriptPanel` phải hiển thị **banner cảnh báo `tone: "warn"`** nêu rõ số thứ tự và tên các file vượt quá `25 MB` chưa có transcript tự động để giáo viên nghe trực tiếp ở danh sách trình phát phía trên.
- **`AC-30` (Toàn bộ file `> 25 MB .. 50 MB` — Fail-Safe không gọi OpenAI & Chấm tay bình thường):**
  **Khi** bài nộp có `1` file `> 25..50 MB` HOẶC tất cả `N` file đều `> 25..50 MB`:
  **Hệ thống phải** bỏ qua bước gọi OpenAI STT, ghi nhận `status = "failed"`, `errorCode = SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE`; UI hiển thị thẻ cảnh báo `tone: "warn"`, `data-retryable="false"`, **ẩn nút `"Thử lại"`**, và giữ nguyên đầy đủ chức năng nghe/tải từng file cùng form chấm điểm thủ công.
- **`AC-31` (Tương thích ngược Transcript 1 file, Legacy Video & Fail-closed):**
  - **Nếu** bài nộp chỉ có `1` file `≤ 25 MB` (mới hoặc legacy), transcript **không** thêm tiền tố `[File 1]` (giữ 100% tương thích dữ liệu & test hiện tại).
  - Bài legacy `1` file `video/*` chưa chốt điểm tiếp tục chạy auto-recovery tách audio như `#1294`.
  - Thiếu `OPENAI_API_KEY` hoặc `?autoAnalyze=0` tiếp tục fail-closed (`SPEAKING_ANALYSIS_DISABLED` / `null`) không lỗi 500.
- **`AC-32` (Bảo vệ `BR-002`, `BR-001` & RBAC/Tenant Isolation):**
  - Mọi bài đã chốt điểm (`gradedAt !== null && gradeScores !== null`) khóa hoàn toàn việc sửa/phân tích lại (`409 SPEAKING_ANALYSIS_LOCKED`) và giữ nguyên transcript/media.
  - Mọi thao tác xem/nghe/phân tích/chấm ở cổng giáo viên kiểm tra chặt `orgId` và quyền `canReviewGrade`.
  - Cổng học viên tuyệt đối không nhận bất kỳ dữ liệu transcript hay phân tích nào (`BR-001`).

#### Kịch bản Gherkin (Story 4)

```gherkin
Feature: Giáo viên nghe nhiều file bài nói và xem Speaking Transcript / Phân tích AI

  Scenario: Giáo viên chấm bài Speaking gồm 3 file đều <= 25 MB
    Given học viên đã nộp bài Speaking có 3 file audio: "p1.mp3" (2 MB), "p2.m4a" (4 MB), "p3.mp3" (3 MB)
    When giáo viên mở trang "/teacher/grading/:attemptId"
    Then giao diện hiển thị tổng "3 file" và danh sách File 1, File 2, File 3 đúng thứ tự
    And giáo viên bấm "Nghe bài nói" của File 1 rồi bấm phát File 2 -> File 1 tự động tạm dừng
    And khung "Transcript bài nói" hiển thị đầy đủ nội dung theo mốc "[File 1]", "[File 2]", "[File 3]" kèm gợi ý ngữ pháp và ý tưởng

  Scenario: Giáo viên chấm bài 3 file có File 2 dung lượng 34 MB (vượt 25 MB STT)
    Given học viên đã nộp bài Speaking gồm File 1 (3 MB), File 2 (34 MB), File 3 (5 MB)
    When hệ thống chạy pipeline Speaking Transcript
    Then chỉ File 1 và File 3 được gửi sang OpenAI STT; File 2 không được gửi sang OpenAI
    And khung Transcript hiển thị "[File 1]" và "[File 3]" kèm phân tích AI bình thường
    And đầu khung Transcript hiện banner cảnh báo màu vàng nêu rõ File 2 (34 MB) vượt giới hạn 25 MB nên cần nghe trực tiếp ở trình phát phía trên

  Scenario: Giáo viên chấm bài 1 file dung lượng 42 MB
    Given học viên đã nộp bài Speaking gồm 1 file "full-speaking.wav" dung lượng 42 MB
    When giáo viên mở trang chấm bài
    Then trình phát phía trên vẫn tải và nghe được "full-speaking.wav" bình thường
    And khung Transcript hiển thị cảnh báo "tone: warn" vượt quá 25 MB, ẩn nút "Thử lại", và giáo viên chấm điểm thủ công bình thường
```

---

## Phần 4: Edge Cases, Ảnh hưởng Test & Ghi chú Bàn giao

### 4.1 Danh mục Edge Cases chi tiết

| # | Tình huống biên (Edge case) | Hành vi kỳ vọng & Cơ chế bảo vệ |
| :---: | :--- | :--- |
| 1 | **Đa tab upload vượt trần `10` file** | Tab A & Tab B cùng gửi file thứ 10 → DB check atomic `< 10` chỉ cho 1 request thắng; request thứ 11 trả `409 SPEAKING_MEDIA_LIMIT_EXCEEDED` và xóa bù ngay object R2 vừa put. |
| 2 | **Tab A bấm Nộp bài trong lúc Tab B đang upload hoặc xóa file** | Server flip sang `submitted` atomic; request upload/delete của Tab B nhận `409 ATTEMPT_SUBMITTED` (kèm xóa bù R2 nếu vừa put) và UI Tab B chuyển sang màn kết quả đã nộp. |
| 3 | **Double-click hoặc đa tab bấm Xóa cùng một `mediaId`** | Request xóa đầu tiên commit và xóa R2 nền; request thứ hai thấy `mediaId` không còn trên attempt `in_progress` → trả idempotent `200 ok`, không ném lỗi 404/500 giả. |
| 4 | **F5 / tải lại trang hoặc rớt mạng khi batch đang tải dở** | Các file đã hoàn tất lưu DB giữ nguyên hiển thị theo thứ tự; hàng đợi đang tách/tải chưa xong bị hủy sạch, không tạo bản ghi dở dang; học viên có thể tải tiếp các file còn lại (trừ số slot đã lưu). |
| 5 | **Hết giờ làm bài (`timeExpired`) trên bài tự luyện có timer** | Học viên vẫn được phép tải thêm/xoá file (khi `status === 'in_progress'`) và bấm Nộp bài bình thường đúng quy tắc hiện tại của timer. |
| 6 | **Video `≤ 50 MB` nhưng câm, file hỏng, hoặc audio WAV fallback sau tách `> 50 MB`** | Bộ tách client dừng trước khi upload, đánh dấu riêng thẻ đó là `error` (`retryable = false`) kèm hướng dẫn cụ thể, không ảnh hưởng các file khác trong batch. |
| 7 | **File audio `> 25 MB .. 50 MB` hợp lệ upload nhưng vượt OpenAI STT** | Học viên tải lên, nghe lại và nộp bài bình thường. Phía giáo viên nghe/tải bình thường; pipeline STT bỏ qua file `> 25 MB` (partial transcript nếu có file khác `≤ 25 MB`, hoặc fail `MEDIA_TOO_LARGE` non-retryable nếu tất cả `> 25 MB`). |
| 8 | **Tổng độ dài transcript của 10 file vượt `SPEAKING_TRANSCRIPT_MAX` (`20.000` ký tự)** | Cắt an toàn ở ngưỡng `20.000` ký tự không làm vỡ ký tự UTF-16 hay crash DB/LLM; vẫn chạy phân tích AI trên phần transcript hợp lệ. |
| 9 | **10 file nói rất ngắn (mỗi file 1 từ) tổng `< 15` từ** | Nhãn `[File 1]..[File 10]` không được tính vào `wordCount` nên bài nói 10 từ vẫn dừng ở `ready` (bỏ qua LLM) theo đúng ngưỡng `< 15` từ, không tiêu tốn LLM vô ích. |
| 10 | **Tên file tiếng Việt có dấu, ký tự đặc biệt, `> 200` ký tự, hoặc bidi override (`U+202E`)** | Client & server qua `sanitizeMediaFileName` chuẩn hóa giống nhau; từ chối tên rỗng / `> 200` ký tự; RFC 8187 `filename*` đảm bảo tải về đúng tên; kiểm tra magic-byte 64 byte đầu chặn giả mạo đuôi. |
| 11 | **Kéo-thả thư mục, văn bản hoặc link thay vì file media (`none`)** | Reject với thông báo hướng dẫn chọn file âm thanh/video, không crash handler batch. |
| 12 | **Bấm `Thử lại` trên thẻ lỗi sau khi đã lấp đầy `10/10` slot** | Kiểm tra `remainingSlots > 0` trước khi chạy lại; nếu đã đủ 10 file đã lưu/đang chạy → không cho chạy, thông báo đã đạt giới hạn 10 file. |
| 13 | **Gỡ học viên khỏi lớp / Thu hồi bài tập khi attempt có `1..10` file** | `kernel.ts` và `class-assignment-service.ts` thu gom toàn bộ key R2 của mọi file thuộc các attempt bị xóa và dọn sạch ở nền. |
| 14 | **Thiếu `OPENAI_API_KEY` hoặc lỗi mạng OpenAI tạm thời trên bài nhiều file** | Thiếu key → `DISABLED` fail-closed. Lỗi mạng/timeout OpenAI (`TIMEOUT` / `FAILED`) → lưu trạng thái lỗi retryable để giáo viên bấm `Thử lại` (kèm cooldown 30s & rate-limit). |

### 4.2 Tác động lên Test E2E & Unit Test hiện có

- **Các `data-testid` và chuỗi nên giữ tương thích để giảm xáo trộn:**
  - `speaking-media-name`, `speaking-upload-attachment`, `speaking-upload-error`, `speaking-cancel-btn`, `speaking-extracted-hint`, `navigator-progress`, `submission-media-container`, `submission-media-meta`, `submission-media-converted-note`.
  - Các chuỗi ở luồng 0 file / phát lại: `"Chưa tải file bài nói"`, `"Tải file bài nói lên để nộp bài."`, `"Nghe bài nói"`, `"Nghe lại bài nói"`, tiêu đề dialog `"Đang tải file bài nói"`.
- **Các bộ test cần cập nhật theo hành vi mới (giao cho Tech & QA):**
  - `apps/e2e/specs/student-quiz-take-review.spec.ts`: hiện đang test kịch bản 1 file với nút `"Thay file"` (`speaking-replace-input`) — cần cập nhật sang thêm nhiều file, xóa từng file, kiểm tra thứ tự và xem lại nhiều file.
  - `apps/student/test/speaking-submission-panel.test.tsx` & `apps/student/test/quiz-take-view.test.tsx`: cập nhật mock/assertion cho đa file, copy `10 file` & `50 MB`, footer & cảnh báo hộp thoại khi còn thẻ lỗi.
  - `apps/server/src/routes/student-quiz-media.test.ts`: cập nhật trần từ `25 MB` sang `50 MB`, bổ sung test nhiều file, vượt trần `10` file (`409` + dọn R2), và xóa theo `mediaId`.

### 4.3 Điểm bàn giao cho UX Spec (`Linh`) và Tech Spec (`Khoa`)

1. **Bàn giao cho `ux-spec.md` (Linh — UX Designer):**
   - Thiết kế danh sách `1..10` file gọn nhẹ trên cả mobile (`375px`) và desktop (`1280px`) ở 3 màn: làm bài học viên (`SpeakingSubmissionView`), xem lại bài nộp (`AttemptSummaryBody`) và trang chấm giáo viên (`SubmissionView`).
   - Lưu ý đặc biệt ở `SubmissionView`: hiện tại block media audio dùng `lg:sticky lg:top-3`. Nếu có 10 thẻ media, sticky cả khối sẽ che hết màn hình — cần thiết kế vùng cuộn tối ưu hoặc bỏ/thu gọn sticky khi `mediaCount > 1` để không đè `SpeakingTranscriptPanel` và `GradeForm`.
   - Thiết kế UI cho trạng thái đã có `1..9` file (nút/vùng thêm file gọn kèm bộ đếm `N/10`) vs `10/10` file (ẩn/khóa rõ ràng), hiển thị cảnh báo lỗi hỗn hợp nhiều dòng dễ đọc, và banner `tone: "warn"` trên `SpeakingTranscriptPanel` khi có file `> 25 MB` bị bỏ qua STT.
2. **Bàn giao cho `tech-spec.md` (Khoa — System Architect):**
   - Thiết kế mô hình lưu trữ nhiều file Speaking theo thứ tự (ví dụ bảng `quiz_attempt_media` có `id`, `attemptId`, `orgId`, `position`/`sortOrder`, `mediaKey`, `mediaName`, `mediaType`, `mediaSize`, `uploadedAt` + atomic limit `< 10` và tương thích đọc/migrate mềm từ cột `quiz_attempt.media_*` cũ).
   - Thiết kế wire contract giữ tương thích rolling deploy (`media` + `mediaItems` trong `studentQuizDetailSchema`, `quizAttemptSummarySchema`, `quizAttemptDetailSchema`, `teacherSubmissionSchema`), endpoint thêm/xóa/stream theo `mediaId` và fallback stream legacy.
   - Thiết kế cơ chế tách `SPEAKING_ANALYSIS_AUDIO_MAX_BYTES = 25 MB` khỏi `SPEAKING_AUDIO_MAX_BYTES = 50 MB`, chiến lược STT nhiều file trong giới hạn `22_000 ms` `waitUntil` của Cloudflare Workers (bounded concurrency hoặc progressive processing), và trường báo danh sách file bị bỏ qua `> 25 MB` trên `speakingTranscriptAnalysisViewSchema` (hoặc metadata đi kèm).
   - Cập nhật đầy đủ R2 cleanup khi xóa attempt/enrollment/assignment tại `kernel.ts` và `class-assignment-service.ts`.

---

## Phần 5: Success Metrics & Verification Checklist

### 5.1 Success Metrics

| Chỉ số đo lường | Mục tiêu đạt được |
| :--- | :--- |
| **Năng lực nộp Speaking mới** | 100% học viên nộp được từ `1` đến `10` file (audio thuần hoặc video tự tách audio), mỗi file tới `50 MB`, trong 1 lượt hoặc nhiều lượt. |
| **Toàn vẹn dữ liệu & Lưu trữ R2** | `0` trường hợp vượt quá `10` file được ghi vào DB; `0` file mồ côi trên R2 khi xóa file, thắng/thua race condition, gỡ học viên hoặc thu hồi bài giao. |
| **Độ tin cậy hàng đợi client** | `100%` file hợp lệ trong batch hỗn hợp vẫn tải xong bình thường; thứ tự hiển thị luôn trùng khớp tuyệt đối với thứ tự chọn/thêm. |
| **An toàn Transcript & AI** | `0` request `> 25 MB` gửi sang OpenAI STT; `100%` bài có ít nhất 1 file `≤ 25 MB` tạo được transcript & phân tích AI (kèm cảnh báo rõ file bị bỏ qua nếu có). |
| **Tuân thủ nghiệp vụ & Không hồi quy** | `100%` tuân thủ `BR-001` và `BR-002`; `0` hồi quy trên bài cũ 1 file, legacy video `#1294`, Placement Test, Vocab Audio, Library Audio, Materials và Audio Feedback `#1295`. |

### 5.2 Verification Checklist (Nghiệm thu Toàn diện)

- **Nhóm A — Cổng học viên: Upload, Validate & Quản lý danh sách**
  - [ ] Start Gate bài giao lớp, Practice Intro bài tự luyện và Dropzone hiển thị đúng giới hạn `tối đa 10 file, mỗi file tối đa 50 MB`, không còn sót chuỗi `1 file`, `25 MB`, `200 MB`.
  - [ ] Chọn/kéo-thả nhiều file trong 1 lượt (`3..10` file gồm cả audio & video `≤ 50 MB`) tải lên thành công, video tự tách audio không gửi video gốc lên server.
  - [ ] Chọn bổ sung qua nhiều lượt (`3 + 4 + 3 = 10`) giữ đúng thứ tự `1..10`; đạt `10/10` thì khóa/ẩn vùng thêm file; xóa xuống `9/10` thì mở lại.
  - [ ] Batch hỗn hợp trong giới hạn slot: tải toàn bộ file hợp lệ, báo chi tiết các file lỗi (`> 50 MB`, sai định dạng, `0 B`, tên `> 200` ký tự, trùng lặp cùng phiên).
  - [ ] Batch vượt slot còn lại (vd `8` file + `5` file hợp lệ): từ chối toàn bộ batch vượt trần, giữ nguyên `8` file cũ, báo rõ chỉ còn `2` slot.
  - [ ] Lỗi 1 file trong batch không làm dừng các file khác; Hủy 1 file chỉ hủy đúng file đó; Thử lại & Bỏ hoạt động đúng trên từng thẻ lỗi; Xóa từng file có confirm tên file và đánh số lại `1..K`.
- **Nhóm B — Nộp bài, Đóng băng & Xem lại**
  - [ ] Nút `Nộp bài` khóa khi có file đang `extracting`/`queued`/`uploading`/`processing` hoặc `savedCount === 0`.
  - [ ] `beforeunload` và `uploadBlocker` bật khi có file đang chạy; rời trang hủy tác vụ dở nhưng giữ file đã lưu.
  - [ ] Còn thẻ lỗi + `savedCount ≥ 1`: bấm `Nộp bài` hiện hộp thoại cảnh báo `tone: "danger"` nêu rõ số file hợp lệ và số file lỗi bị bỏ qua.
  - [ ] Sau khi nộp bài thành công: danh sách `1..N` file đóng băng hoàn toàn; màn xem lại `/learn/quizzes/attempt/$attemptId` hiển thị và nghe lại đủ `N` file theo đúng thứ tự; không lộ dữ liệu AI (`BR-001`).
- **Nhóm C — Server Guardrails, Concurrency & R2 Cleanup**
  - [ ] API upload từ chối `> 50 MB` (`413`), `video/*` trừ `.m4a` (`415`), sai magic-byte/đuôi (`415`), tên lỗi/`0 B` (`400`).
  - [ ] Race condition 2 tab upload file thứ 10 & 11: chỉ 1 thắng, request thứ 11 trả `409` và xóa bù object R2.
  - [ ] Nộp bài khi `0` file trả `400 MEDIA_REQUIRED`; upload/delete sau `submitted` trả `409 ATTEMPT_SUBMITTED`.
  - [ ] Gỡ học viên khỏi lớp (`kernel.ts`) và thu hồi bài giao (`class-assignment-service.ts`) xóa sạch đủ `1..N` R2 objects.
- **Nhóm D — Cổng giáo viên, Nghe nhiều file & Speaking Transcript / AI**
  - [ ] Trang chấm hiển thị tổng số file và danh sách `File 1..N` theo đúng thứ tự; lazy-load khi bấm nghe; phát độc quyền không chồng tiếng giữa mọi file bài nói và audio nhận xét giáo viên.
  - [ ] Danh sách tới `10` file không che khuất `SpeakingTranscriptPanel` / `GradeForm` trên desktop & mobile; không làm mất dữ liệu đang nhập trong `GradeForm`.
  - [ ] `2..10` file `≤ 25 MB`: transcript gộp đúng thứ tự `[File 1]`..`[File N]`, Zero-PII, `wordCount` không đếm nhãn `[File i]`, phân tích AI & chỉnh sửa/chèn nhận xét hoạt động bình thường.
  - [ ] Bài hỗn hợp `≤ 25 MB` và `> 25..50 MB`: vẫn tạo transcript & AI cho các file `≤ 25 MB` (prompt LLM sạch), hiện banner `tone: "warn"` nêu rõ file vượt `25 MB` bị bỏ qua.
  - [ ] Bài chỉ có file `> 25..50 MB` (1 file hoặc tất cả): không gọi OpenAI, trả `MEDIA_TOO_LARGE` (`tone: "warn"`, ẩn `Thử lại`), vẫn nghe & chấm tay bình thường.
- **Nhóm E — Tương thích ngược, Bảo mật & Không hồi quy**
  - [ ] Bài Speaking cũ 1 file (audio & legacy video) hiển thị, phát lại, tự phục hồi (nếu chưa chốt điểm) và giữ nguyên format transcript thuần (không thêm `[File 1]`).
  - [ ] Bài đã chốt điểm (`BR-002`) bất biến hoàn toàn media & transcript; `POST/PATCH speaking-analysis` trả `409 SPEAKING_ANALYSIS_LOCKED`.
  - [ ] Không hồi quy Placement Test, Vocab Audio, Library Audio, Materials và Teacher Audio Feedback (`#1295`).
