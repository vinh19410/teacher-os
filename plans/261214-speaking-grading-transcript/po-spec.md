# Đặc tả Sản phẩm (PO Spec): Hiển thị Transcript, Highlight Lỗi Ngữ pháp & Gợi ý Mở rộng Ý khi Chấm bài Speaking

- **Tính năng:** Hiển thị transcript cho giáo viên khi chấm bài Speaking của học viên, hỗ trợ highlight/gợi ý lỗi ngữ pháp và gợi ý ý tưởng (idea) cách mở rộng ý
- **Nhánh làm việc:** `feat/speaking-grading-transcript` (nền `origin/develop` @ `e94c80b3`)
- **Ngày lập:** 2026-12-14
- **Product Owner:** Thảo (Product Owner)
- **Trạng thái:** Ready for UX Spec (`ux-spec.md`) & Tech Spec (`tech-spec.md`)

---

## Cây Ticket (Initiative → Epic → Story)

- **Initiative:** Trợ lý chấm bài Speaking có Transcript & Phản hồi chuyên sâu trên Teacher OS
  - **Epic:** Speaking Grading Transcript, Grammar Highlights & Idea Expansion (`/grading/$attemptId`)
    - **Story 1:** Transcript Speaking tự động & trên yêu cầu (`AC-1` .. `AC-9`)
    - **Story 2:** Highlight & gợi ý lỗi Ngữ pháp trên Transcript (`AC-10` .. `AC-16`)
    - **Story 3:** Gợi ý Ý tưởng (Idea) & Cách mở rộng ý (`AC-17` .. `AC-21`)
    - **Story 4:** Đồng bộ với `✨ Gợi ý nhận xét AI`, Phân quyền & Trạng thái bài đã chốt điểm (`AC-22` .. `AC-28`)

---

## Phần 1: Bối cảnh, Mục tiêu & Phạm vi

### 1.1 Bối cảnh & Vấn đề cần giải quyết

Hiện tại trên trang chấm bài giáo viên `/grading/$attemptId` (`apps/web/src/routes/_auth/grading/$attemptId.tsx`, `SubmissionView` và `GradeForm`):
1. Khi chấm bài **Speaking**, giáo viên chỉ có trình phát media (`SubmissionMediaPlayer`) để nghe/xem file bài nói và tự nhập điểm 4 tiêu chí + nhận xét `gradeFeedback`. Giáo viên phải tua nghe nhiều lần để bắt từng lỗi ngữ pháp, đối chiếu các ý trong cue card và tự gõ gợi ý cách mở rộng ý cho học viên.
2. Endpoint gợi ý nhận xét tổng quan `POST /api/grading/:attemptId/suggest-comment` (`#1180`, `apps/server/src/lib/comment-suggestion/openai-suggester.ts`) hiện không có transcript và ghi chú chi tiết cho bài Speaking nên đang phải chèn ghi chú fallback *"AI không nghe audio trực tiếp, bám sát điểm và ghi chú của giáo viên"*, khiến chất lượng bản nháp nhận xét cho Speaking kém cụ thể hơn nhiều so với Writing (nơi đã có `essayExcerpt` và `teacherAnnotations`).
3. Trong cùng hệ thống, luồng kiểm tra đầu vào (`/leads`, `PlacementErrorHighlighter`, `placement-ai/openai-grader.ts`) đã chứng minh hiệu quả của việc dùng OpenAI chuyển giọng nói sang văn bản (`gpt-4o-transcribe`) kết hợp phân tích JSON bám nguyên văn (`quote` + định vị offset UTF-16 qua `locatePlacementErrors`).

### 1.2 Mục tiêu sản phẩm

- **Giảm thời gian tua nghe & tăng độ chính xác khi chấm Speaking:** Tự động chuyển bài nói thành transcript rõ ràng, lưu cache DB để mở lại tức thì.
- **Hỗ trợ phản hồi có dẫn chứng cụ thể:** AI đề xuất lỗi ngữ pháp bám đúng trích đoạn trong transcript và gợi ý các hướng mở rộng ý bám sát đề bài Speaking; giáo viên toàn quyền rà soát (sửa/xoá/bỏ qua/tự thêm) và bấm 1 chạm **"Chèn vào nhận xét"**.
- **Nâng chất lượng `✨ Gợi ý nhận xét AI`:** Tự động nạp transcript và các lỗi/ý tưởng giáo viên đang giữ lại vào ngữ cảnh của `suggest-comment`, giữ vững nguyên tắc Human-in-the-Loop.
- **Bảo toàn ranh giới hiển thị & ổn định hạ tầng:** Không làm rò rỉ dữ liệu AI chưa duyệt sang cổng học viên (`BR-001`), không đụng `ai_grading_draft.version`/`status` để tránh xung đột `409 E-selfomy-alignment-011` với `use-grading-auto-save`, và không tiêu trừ Credit tổ chức.

### 1.3 Phạm vi In-scope (theo chốt mặc định toàn team)

| Hạng mục | Quyết định phạm vi |
| :--- | :--- |
| **Màn hình áp dụng** | Trang chấm bài giáo viên `/grading/$attemptId` (`apps/web/src/routes/_auth/grading/$attemptId.tsx`, `SubmissionView`, `GradeForm`). |
| **Đối tượng bài nộp** | **Mọi bài Speaking đã nộp có media** (`status === "submitted"` và `mediaKey !== null`), bao gồm cả bài giao theo lớp (`mode='assignment'`) lẫn tự luyện (`mode='practice'`, kể cả đề nhiều phần `promptParts`), trên cả 2 thang chấm (`ielts` 0–9 và `communication_100` 0–100). |
| **Ranh giới hiển thị (BR-001)** | **Chỉ hiển thị trên cổng giáo viên** (`canReviewGrade`: `owner`, `admin`, `teacher`, `class_teacher`, `ta`). **KHÔNG** thay đổi payload hay UI phía học viên (`apps/server/src/routes/student.ts`). Nội dung chỉ đến tay học viên khi giáo viên chủ động bấm **"Chèn vào nhận xét"** (hoặc tự viết/chỉnh sửa trong `gradeFeedback`) rồi chốt điểm qua `POST /api/grading/:attemptId/grade` (`canPublishGrade`). |
| **Hạ tầng AI & Chi phí** | Dùng hạ tầng OpenAI sẵn có của dự án: `OPENAI_API_KEY`, `OPENAI_TRANSCRIBE_MODEL` (mặc định `gpt-4o-transcribe`), `OPENAI_GRADING_MODEL` (mặc định `gpt-6-luna`), **độc lập hoàn toàn với `AI_ENABLED`** (Workers AI). **Không** tiêu trừ Credit tổ chức (`credit_wallet`). |
| **Kiến trúc lưu trữ** | Lưu ở bảng DB mới riêng biệt (1-1 hoặc liên kết theo `attemptId` + `orgId`). **Tuyệt đối không** sửa cột `version` hoặc `status` của `ai_grading_draft` để không gây lỗi xung đột `409 E-selfomy-alignment-011` cho `use-grading-auto-save`. |
| **Tích hợp sẵn có** | `POST /api/grading/:attemptId/suggest-comment` (`#1180`) tự động nạp `transcriptExcerpt` và các ghi chú ngữ pháp/ý tưởng Speaking đang giữ lại khi bài Speaking đã có transcript. |

### 1.4 Phạm vi Out-of-scope (v1)

- Không hiển thị transcript, highlight ngữ pháp hoặc gợi ý mở rộng ý trên cổng học viên (`apps/student`) hay các API `/api/student/*` (**BR-001**).
- Không tự động chấm điểm / điền hay đề xuất điểm band 4 tiêu chí Speaking, không tích hợp vào ví Credit tổ chức.
- Không hỗ trợ karaoke timestamp (nhấn vào từng từ trên transcript để tua thanh phát media tới đúng giây) trong v1.
- Không cho giáo viên chỉnh sửa trực tiếp nội dung text gốc của transcript trong v1 (transcript là bất biến sau STT để bảo toàn offset UTF-16 cho highlight/neo trích đoạn; giáo viên bổ sung hoặc điều chỉnh nhận định qua highlight và thẻ ý tưởng).
- Không chuyển mã/nén server-side đối với file vượt ngưỡng `25 MB` của OpenAI STT hoặc định dạng không hỗ trợ STT (như `.mov` / `video/quicktime`).
- Không áp dụng cho bài chưa nộp (`in_progress`), bài Speaking không có file (`mediaKey === null`), bài Writing, bài tự chấm (`kind: "auto"`) hoặc bài hybrid Writing.
- Không thay đổi luồng chấm Placement Test (`/leads`, `PlacementErrorHighlighter`); chỉ tái sử dụng kinh nghiệm tương tác và chuẩn định vị offset.

---

## Phần 2: Phân rã Stories & Acceptance Criteria (Chuẩn EARS)

### Story 1 — Transcript Speaking tự động & trên yêu cầu

> **Là** giáo viên / trợ giảng chấm bài Speaking, **tôi muốn** hệ thống tự động chuyển file bài nói của học viên thành văn bản (transcript) ngay sau khi học viên nộp bài — hoặc tự tạo khi tôi mở lại các bài đã nộp từ trước — và lưu cache bền vững, **để** tôi có thể đọc lướt toàn bộ nội dung bài nói ngay trên trang chấm mà không phải tua nghe lại nhiều lần.

#### Quy tắc nghiệp vụ & Máy trạng thái Transcript/Insights

- **Trạng thái xử lý (`status`):**
  1. `none` (chưa có bản ghi hoặc chưa khởi chạy)
  2. `processing` (đang chạy STT và/hoặc phân tích AI)
  3. `ready` (đã có transcript sẵn sàng hiển thị — có thể kèm hoặc không kèm gợi ý AI nếu transcript `< 15 từ`)
  4. `failed` (xử lý thất bại, kèm `errorCode` tường minh)
- **Mã lỗi chuẩn hóa (`errorCode`) & khả năng Thử lại:**

| `errorCode` | Nguyên nhân | Cho phép bấm "Thử lại"? |
| :--- | :--- | :--- |
| `DISABLED` | Thiếu `OPENAI_API_KEY` trên môi trường server | **Không** (chỉ thông báo trạng thái tính năng chưa cấu hình; không chặn chấm tay) |
| `FILE_TOO_LARGE` | File media `> 25 MB` (`26.214.400` bytes — vượt trần upload của OpenAI STT trong khi upload quiz cho phép tối đa `50 MB`) | **Không** (retry cùng file sẽ tiếp tục thất bại) |
| `UNSUPPORTED_MIME` | Định dạng media không thuộc nhóm OpenAI STT hỗ trợ trực tiếp (ví dụ `video/quicktime` / `.mov`; hợp lệ cho STT gồm `audio/*`, `video/mp4`, `video/webm`) | **Không** (retry cùng file sẽ tiếp tục thất bại) |
| `MEDIA_NOT_FOUND` | Không tìm thấy object media tương ứng trong bucket R2 `MEDIA` | **Có** (cho phép thử lại phòng lỗi R2 nhất thời; hoặc kiểm tra lại bài nộp) |
| `NO_SPEECH` | STT hoàn tất nhưng transcript sau trim rỗng / chỉ chứa khoảng trắng hoặc không nhận diện được lời nói | **Có** |
| `TIMEOUT` | Quá thời gian gọi OpenAI hoặc job bị treo quá ngưỡng stale timeout phía server | **Có** |
| `FAILED` | Lỗi mạng, lỗi HTTP upstream (429/5xx) hoặc phản hồi không hợp lệ khi phân tích | **Có** |

- **Ngưỡng transcript tối thiểu để chạy AI phân tích ngữ pháp & ý tưởng:** `15 từ` (đếm bằng helper `countWords` chuẩn của `@teacher-os/api/lib/word-count`). Nếu transcript có `1..14 từ`, transcript vẫn ở trạng thái `ready` để giáo viên đọc và tự highlight thủ công, nhưng bỏ qua bước gọi LLM phân tích tự động để tránh AI bịa lỗi/ý tưởng trên câu nói quá ngắn.

#### Acceptance Criteria (Story 1)

- **`AC-1` (Tự động tạo transcript khi học viên nộp bài Speaking mới):**
  **Khi** học viên nộp thành công bài Speaking có media (`POST /api/student/attempts/:attemptId/submit` thắng CAS chuyển từ `in_progress` sang `submitted` với `mediaKey !== null`, áp dụng cho cả `mode='assignment'` và `mode='practice'`), **hệ thống phải** kích hoạt chạy nền (`runInBackground` / `waitUntil`) pipeline tạo transcript và phân tích gợi ý Speaking mà **không** làm chậm hoặc chặn phản hồi nộp bài của học viên, **không** kích hoạt trùng khi học viên bấm nộp lặp (double-submit), hoạt động độc lập với cờ `AI_ENABLED` của Workers AI, và **không** trừ Credit tổ chức (`credit_wallet`).
- **`AC-2` (Lazy trigger cho bài Speaking cũ đã nộp trước khi tính năng ra mắt):**
  **Khi** nhân sự có quyền `canReviewGrade` mở trang `/grading/$attemptId` (gọi `GET /api/grading/:attemptId`) của một bài Speaking thỏa đồng thời: đã nộp (`status === "submitted"`), có media (`mediaKey !== null`), chưa chấm chốt điểm (`grade === null`), và chưa từng có bản ghi transcript/insights trong DB, **hệ thống phải** tự động khởi tạo bản ghi ở trạng thái `processing` (dùng CAS / ràng buộc duy nhất theo `attemptId` để tránh tạo trùng khi nhiều tab mở đồng thời) và chạy nền pipeline tạo transcript mà không yêu cầu giáo viên bấm nút khởi tạo thủ công.
- **`AC-3` (Cache bền vững & tải tức thì khi mở lại):**
  **Khi** một bài Speaking đã có bản ghi transcript/insights ở trạng thái `ready` trong DB và giáo viên mở lại hoặc tải lại trang `/grading/$attemptId`, **hệ thống phải** trả về ngay dữ liệu đã lưu từ DB (transcript, danh sách lỗi ngữ pháp, danh sách gợi ý ý tưởng còn hiệu lực) mà **không** gọi lại OpenAI STT hay LLM.
- **`AC-4` (Trạng thái `processing` & cơ chế polling an toàn):**
  **Trong khi** bản ghi transcript đang ở trạng thái `processing`, **hệ thống phải** hiển thị chỉ báo tiến trình rõ ràng bằng tiếng Việt tại vùng Transcript trên `/grading/$attemptId` và tự động polling nhẹ (tối đa ngưỡng an toàn phía client, đồng thời có stale sweep phía server chuyển job treo quá hạn sang `failed`/`TIMEOUT`), và **không** được khoá `SubmissionMediaPlayer` hay `GradeForm` — giáo viên vẫn nghe bài nói, nhập điểm và gõ nhận xét bình thường.
- **`AC-5` (Hiển thị khối Transcript khi `ready` & cô lập đúng kỹ năng):**
  **Khi** bản ghi đạt trạng thái `ready`, **hệ thống phải** hiển thị đầy đủ văn bản transcript dưới dạng plain text an toàn (không `dangerouslySetInnerHTML`) ngay tại vùng bài làm Speaking dưới `SubmissionMediaPlayer`, kèm số lượng từ (`<N> từ`) và nút sao chép nhanh transcript; đồng thời **không** hiển thị khối này cho bài Writing, bài tự chấm (`kind: "auto"`), hoặc bài Speaking cũ không có file (`mediaKey === null`).
- **`AC-6` (Xử lý bài không có lời nói & bài nói quá ngắn `< 15 từ`):**
  **Nếu** STT trả về rỗng sau khi trim, **hệ thống phải** đưa bản ghi sang trạng thái `failed` với `errorCode = "NO_SPEECH"` và hiển thị thông báo rõ ràng kèm nút **"Thử lại"**. **Nếu** transcript có nội dung hợp lệ nhưng ít hơn `15 từ` (`1 <= countWords(transcript) < 15`), **hệ thống phải** lưu transcript ở trạng thái `ready`, bỏ qua bước gọi LLM phân tích ngữ pháp/ý tưởng (để danh sách rỗng), hiển thị thông báo giải thích ngắn gọn (ví dụ bài nói quá ngắn để AI phân tích tự động) và vẫn cho phép giáo viên tự bôi đen thêm highlight hoặc tự thêm ý tưởng thủ công.
- **`AC-7` (Xử lý file vượt quá `25 MB` hoặc MIME không hỗ trợ STT):**
  **Nếu** file bài nói của học viên có dung lượng `> 25 MB` (`26.214.400` bytes) hoặc có định dạng không được OpenAI STT hỗ trợ (ví dụ `.mov` / `video/quicktime`), **hệ thống phải** dừng trước khi gọi OpenAI, chuyển trạng thái sang `failed` với `errorCode` tương ứng (`FILE_TOO_LARGE` hoặc `UNSUPPORTED_MIME`), hiển thị thông báo tiếng Việt nêu rõ nguyên nhân, **không** hiển thị nút **"Thử lại"** gây hiểu nhầm, và giữ nguyên `SubmissionMediaPlayer` cùng form chấm tay hoạt động bình thường.
- **`AC-8` (Fail-closed khi thiếu `OPENAI_API_KEY`):**
  **Nếu** server chưa cấu hình `OPENAI_API_KEY`, **hệ thống phải** đánh dấu `errorCode = "DISABLED"` (trạng thái `failed`), **không** trả HTTP 500 trên `GET /api/grading/:attemptId` hoặc `POST /submit`, hiển thị thông báo nhẹ nhàng rằng tính năng transcript AI chưa được bật cho hệ thống, và **không** cản trở quy trình phát media và chấm điểm thủ công.
- **`AC-9` (Xử lý lỗi nhất thời & luồng **"Thử lại"** an toàn):**
  **Khi** quá trình chuyển văn bản hoặc phân tích AI thất bại với `errorCode` cho phép thử lại (`TIMEOUT`, `FAILED`, `NO_SPEECH`, `MEDIA_NOT_FOUND`), **hệ thống phải** hiển thị thông báo lỗi tiếng Việt thân thiện kèm nút **"Thử lại"** cho nhân sự có quyền `canReviewGrade` (khi `grade === null`). **Khi** nhân sự bấm **"Thử lại"**, server phải kiểm CAS chuyển trạng thái về `processing` (chống bấm trùng trả `409`), và nếu trong DB đã lưu sẵn transcript hợp lệ từ bước STT trước (chỉ hỏng bước phân tích LLM) thì chỉ chạy lại bước phân tích AI dựa trên transcript đã lưu để tiết kiệm thời gian và tránh mất ổn định.

---

### Story 2 — Highlight & gợi ý lỗi Ngữ pháp trên Transcript

> **Là** giáo viên / trợ giảng chấm bài Speaking, **tôi muốn** xem các lỗi ngữ pháp do AI phát hiện được tô sáng trực tiếp trên transcript kèm cách sửa và giải thích tiếng Việt, đồng thời có thể chỉnh sửa, bỏ qua, tự bôi đen thêm lỗi mới và chèn nhanh vào ô nhận xét, **để** đưa ra phản hồi ngôn ngữ chính xác mà không tốn công chép tay.

#### Quy tắc dữ liệu & giới hạn (thống nhất convention `PlacementErrorHighlighter`)

- Mỗi lỗi ngữ pháp (`GrammarHighlight`) gồm:
  - `id`: định danh duy nhất ổn định (`≤ 40` ký tự)
  - `source`: `"ai"` | `"teacher"`
  - `quote`: trích đoạn nguyên văn chứa lỗi từ transcript (`1..300` ký tự)
  - `start`, `end`: chỉ số ký tự UTF-16 (`end` loại trừ) trên chuỗi transcript bất biến do **server định vị lại** (khớp chính xác, fallback không phân biệt hoa/thường khi không đổi độ dài chuỗi, bỏ qua vùng đã bị lỗi trước chiếm; `null` nếu không khớp được trên transcript)
  - `correction`: cách diễn đạt tiếng Anh đúng (`0..300` ký tự; khuyến khích có nội dung, giáo viên có thể sửa)
  - `explanation`: giải thích ngắn bằng tiếng Việt (`0..600` ký tự; 1–2 câu dễ hiểu cho học viên)
- **Giới hạn số lượng:** AI đề xuất tối đa `20` lỗi nổi bật nhất trên mỗi bài (không bịa lỗi khi bài nói đúng ngữ pháp); tổng số lỗi lưu trên một bài (AI giữ lại + giáo viên thêm) tối đa `60` lỗi (đồng bộ `PLACEMENT_ERRORS_MAX`).

#### Acceptance Criteria (Story 2)

- **`AC-10` (AI phát hiện lỗi ngữ pháp & server định vị chính xác trích đoạn):**
  **Khi** transcript đạt `≥ 15 từ`, **hệ thống phải** gọi `OPENAI_GRADING_MODEL` (mặc định `gpt-6-luna`) để trích xuất danh sách lỗi ngữ pháp thực sự có trong transcript (tối đa `20` lỗi ưu tiên lỗi ảnh hưởng band điểm nhất; trả mảng rỗng nếu không có lỗi). Mỗi lỗi phải có `quote` nguyên văn, `correction` bằng tiếng Anh và `explanation` ngắn bằng tiếng Việt; phía server phải tự định vị `start`/`end` không chồng lấn trên transcript và sắp xếp danh sách theo thứ tự xuất hiện tăng dần (lỗi không định vị được đặt cuối danh sách).
- **`AC-11` (Hiển thị Highlight & Tương tác 2 chiều Transcript ↔ Danh sách thẻ):**
  **Khi** hiển thị transcript kèm danh sách lỗi ngữ pháp trên `/grading/$attemptId`, **hệ thống phải**:
  1. Tô nền và gạch chân phân biệt cho từng đoạn lỗi định vị được kèm số thứ tự (`①`, `②`, …; từ `21` trở đi dạng `(21)`) khớp 1-1 với thẻ lỗi tương ứng (đảm bảo có dấu hiệu thị giác ngoài màu sắc như kiểu gạch chân + số thứ tự).
  2. Hỗ trợ điều hướng 2 chiều: bấm hoặc nhấn `Enter`/`Space` trên đoạn highlight trong transcript sẽ cuộn mượt và focus tới thẻ lỗi tương ứng; bấm nút số thứ tự trên thẻ lỗi sẽ cuộn và focus ngược về đoạn highlight trên transcript.
  3. Đối với thẻ lỗi có `start === null` (không khớp vị trí trên transcript), vẫn hiển thị thẻ ở cuối danh sách kèm ghi chú rõ ràng rằng đoạn này chưa định vị được trên transcript (không tô trên văn bản).
- **`AC-12` (Sửa & Xoá/Bỏ qua gợi ý lỗi ngữ pháp có lưu bền vững):**
  **Trong khi** bài chưa công bố điểm (`grade === null`) và người dùng có quyền `canReviewGrade`, **hệ thống phải** cho phép sửa nội dung `quote` (server định vị lại offset & kiểm tra không trùng), `correction`, `explanation`, hoặc xoá/bỏ qua bất kỳ thẻ lỗi nào (kể cả lỗi do AI đề xuất lẫn lỗi tự thêm). Mọi thay đổi phải lưu ngay xuống DB, tự động đánh số thứ tự lại, giữ nguyên sau khi tải lại trang, và các mục đã xoá/bỏ qua tuyệt đối **không** tự xuất hiện lại và **không** được đưa vào ngữ cảnh `suggest-comment`.
- **`AC-13` (Giáo viên tự bôi đen trên Transcript để thêm highlight lỗi mới):**
  **Trong khi** bài chưa công bố điểm (`grade === null`) và người dùng có quyền `canReviewGrade`, **khi** người dùng bôi đen một đoạn văn bản trên transcript (chuột, cảm ứng hoặc bàn phím `Shift + mũi tên`), **hệ thống phải** cho phép mở form thêm lỗi ngữ pháp mới với `quote` lấy từ vùng chọn (tự trim khoảng trắng đầu/cuối, chặn nếu `> 300` ký tự, chặn nếu chồng lấn với highlight sẵn có kèm thông báo nêu số thứ tự lỗi bị trùng, hoặc chặn nếu đã đạt trần `60` lỗi), nhập `correction` + `explanation` và lưu bền vững xuống DB với `source = "teacher"`.
- **`AC-14` (Cô lập hoàn toàn khỏi `ai_grading_draft` & `use-grading-auto-save`):**
  **Khi** giáo viên thêm, sửa, xoá hoặc bỏ qua bất kỳ highlight ngữ pháp nào (hoặc mục ý tưởng ở Story 3), **hệ thống phải** lưu vào bảng dữ liệu riêng biệt và **không** được làm tăng hay thay đổi `ai_grading_draft.version` hoặc `ai_grading_draft.status`, đảm bảo tuyệt đối **không** làm mất nội dung giáo viên đang gõ dở trong `GradeForm` và **không** phát sinh lỗi xung đột `409 E-selfomy-alignment-011`.
- **`AC-15` (1 chạm "Chèn vào nhận xét" từ thẻ lỗi ngữ pháp):**
  **Trong khi** bài chưa công bố điểm (`grade === null`) và người dùng có quyền `canReviewGrade`, mỗi thẻ lỗi ngữ pháp phải có nút **"Chèn vào nhận xét"**. **Khi** giáo viên bấm nút này, **hệ thống phải**:
  1. Định dạng đoạn nhận xét súc tích, dễ đọc cho học viên (gồm trích đoạn bị lỗi → cách sửa đúng, kèm giải thích nếu có).
  2. **Nối đuôi (append)** vào nội dung hiện có của ô `gradeFeedback` (ngăn cách bằng xuống dòng phù hợp, **không** ghi đè xoá mất chữ giáo viên đang gõ dở).
  3. Tôn trọng tuyệt đối giới hạn `QUIZ_FEEDBACK_MAX` (`5000` ký tự): nếu ô nhận xét đã chạm trần `5000` ký tự thì vô hiệu hoá hoặc báo rõ không thể chèn thêm; nếu phần chèn vào làm vượt trần thì cắt gọn an toàn tại ranh giới hợp lý kèm thông báo nhẹ cho giáo viên.
  4. Kích hoạt luồng `auto-save` của `GradeForm` như một thay đổi hợp lệ của giáo viên.
- **`AC-16` (An toàn XSS & Chuẩn hoá ký tự hiển thị):**
  **Hệ thống phải** render transcript, trích đoạn, cách sửa và giải thích hoàn toàn qua JSX text node (cấm `dangerouslySetInnerHTML`) và loại bỏ ký tự điều khiển nguy hiểm khi lưu/chuẩn hoá đầu vào.

---

### Story 3 — Gợi ý Ý tưởng (Idea) & Cách mở rộng ý

> **Là** giáo viên / trợ giảng chấm bài Speaking, **tôi muốn** AI đối chiếu câu trả lời (transcript) của học viên với đề bài Speaking để chỉ ra các ý còn mỏng hoặc bị bỏ sót kèm hướng mở rộng ý cụ thể và mẫu diễn đạt tiếng Anh, đồng thời cho phép tôi chỉnh sửa, tự thêm mới và chèn nhanh vào ô nhận xét, **để** hướng dẫn học viên phát triển câu trả lời sâu và đạt band cao hơn.

#### Quy tắc dữ liệu & giới hạn

- Mỗi mục gợi ý ý tưởng (`IdeaSuggestion`) gồm:
  - `id`: định danh duy nhất ổn định (`≤ 40` ký tự)
  - `source`: `"ai"` | `"teacher"`
  - `focusPoint`: điểm ý đang trả lời mỏng hoặc ý trong cue card/đề bài chưa triển khai (`1..200` ký tự)
  - `expansionSuggestion`: hướng dẫn mở rộng ý cụ thể bằng tiếng Việt theo các trục như *lý do (Why), ví dụ cụ thể (Example), trải nghiệm/cảm xúc cá nhân (Personal experience), so sánh/mở rộng (Contrast/Future)* (`1..800` ký tự)
  - `samplePhrasing`: cụm từ hoặc 1–2 câu tiếng Anh mẫu tham khảo để học viên diễn đạt ý mở rộng (`0..400` ký tự, tuỳ chọn)
  - `anchorQuote`: trích đoạn ngắn trong transcript mà ý này gắn vào (`0..300` ký tự, tuỳ chọn; để rỗng nếu là ý học viên bỏ sót hoàn toàn)
  - `anchorStart`, `anchorEnd`: offset UTF-16 do server định vị từ `anchorQuote` (tuỳ chọn; `null` nếu không neo vào transcript)
- **Giới hạn số lượng:** AI đề xuất từ `2..5` gợi ý thực chất nhất (tối đa `8` mục, không kéo dài dàn trải); tổng số mục ý tưởng lưu trên một bài (AI giữ lại + giáo viên thêm) tối đa `20` mục.

#### Acceptance Criteria (Story 3)

- **`AC-17` (AI sinh gợi ý mở rộng ý bám sát đề bài Speaking & Transcript):**
  **Khi** transcript đạt `≥ 15 từ`, **hệ thống phải** gửi ngữ cảnh đề bài Speaking — gồm `prompt`, `cueTopic`, `cuePoints`, `wordBank` (nếu có), và đầy đủ các phần `promptParts` nếu là đề tự luyện nhiều phần — cùng transcript cho `OPENAI_GRADING_MODEL` để sinh các gợi ý ý tưởng còn thiếu hoặc trả lời còn mỏng. Mỗi mục phải có `focusPoint`, `expansionSuggestion` bằng tiếng Việt thực tế/dễ áp dụng, `samplePhrasing` bằng tiếng Anh (khi phù hợp), và `anchorQuote` (nếu liên quan trực tiếp một câu nói cụ thể trong transcript).
- **`AC-18` (Hỗ trợ đề Speaking không có cue card hoặc thuộc lớp Giao tiếp):**
  **Khi** bài Speaking không có `cueTopic`/`cuePoints`/`wordBank` (ví dụ Part 1, Part 3 hoặc bài lớp Giao tiếp thang `communication_100`), **hệ thống phải** linh hoạt đối chiếu transcript với `prompt` và `title` (cùng đặc thù thang chấm `ielts` hoặc `communication_100`) để vẫn sinh được gợi ý mở rộng ý hợp lệ mà không lỗi schema hay tạo nội dung rỗng.
- **`AC-19` (Neo trích đoạn trên Transcript & phân biệt ý chưa đề cập):**
  **Khi** một mục gợi ý ý tưởng có `anchorQuote` định vị được trên transcript (`anchorStart !== null && anchorEnd !== null`), **hệ thống phải** hiển thị nút/liên kết neo cho phép bấm để cuộn tới và làm nổi bật đoạn tương ứng trên transcript; **khi** mục gợi ý là ý học viên chưa nói tới (`anchorQuote` rỗng hoặc không định vị được), **hệ thống phải** hiển thị nhãn phân biệt rõ ràng (ví dụ *"Ý chưa đề cập trong bài"*) và không làm vỡ bố cục thẻ.
- **`AC-20` (Thêm mới, Sửa & Xoá/Bỏ qua mục Ý tưởng có lưu bền vững):**
  **Trong khi** bài chưa công bố điểm (`grade === null`) và người dùng có quyền `canReviewGrade`, **hệ thống phải** cho phép thêm mới thủ công mục gợi ý ý tưởng (`source = "teacher"`, tối đa `20` mục trên mỗi bài), sửa nội dung (`focusPoint`, `expansionSuggestion`, `samplePhrasing`, `anchorQuote`), và xoá/bỏ qua bất kỳ mục nào (AI hoặc tự thêm). Các thay đổi được lưu bền vững xuống DB (độc lập `ai_grading_draft.version`), giữ nguyên sau reload và không tự xuất hiện lại sau khi xoá.
- **`AC-21` (1 chạm "Chèn vào nhận xét" từ thẻ Gợi ý Ý tưởng):**
  **Trong khi** bài chưa công bố điểm (`grade === null`) và người dùng có quyền `canReviewGrade`, mỗi thẻ gợi ý ý tưởng phải có nút **"Chèn vào nhận xét"**. **Khi** giáo viên bấm nút này, **hệ thống phải** định dạng nội dung gợi ý mở rộng (kèm câu/cụm tiếng Anh tham khảo nếu có), **nối đuôi (append)** vào `gradeFeedback` mà không ghi đè văn bản đang có, tôn trọng trần `QUIZ_FEEDBACK_MAX = 5000` ký tự, và kích hoạt auto-save của `GradeForm`.

---

### Story 4 — Đồng bộ với `✨ Gợi ý nhận xét AI`, Phân quyền & Trạng thái bài đã chốt điểm

> **Là** giáo viên chấm bài / chủ trung tâm, **tôi muốn** tính năng `✨ Gợi ý nhận xét AI` tự động tận dụng transcript cùng các lỗi/ý tưởng tôi đang giữ lại, phân quyền rạch ròi giữa rà soát và chốt điểm, bảo vệ bài đã công bố điểm ở trạng thái nhất quán và tuyệt đối không lộ dữ liệu AI chưa duyệt sang học viên, **để** toàn bộ luồng chấm bài Speaking an toàn, liền mạch và tin cậy.

#### Acceptance Criteria (Story 4)

- **`AC-22` (Nạp Transcript, Lỗi ngữ pháp & Ý tưởng vào `suggest-comment`):**
  **Khi** người dùng có quyền `canReviewGrade` bấm `✨ Gợi ý nhận xét AI` (`POST /api/grading/:attemptId/suggest-comment`) trên một bài Speaking đã có transcript (`status === "ready"` và transcript không rỗng), **hệ thống phải**:
  1. Tự động trích xuất `transcriptExcerpt` (cắt gọn an toàn tối đa `2.400` ký tự, không chứa PII học viên) đưa vào ngữ cảnh prompt thay cho thông báo fallback *"AI không nghe audio trực tiếp…"*.
  2. Nạp danh sách các lỗi ngữ pháp **đang được giữ lại** (loại bỏ các lỗi giáo viên đã xoá/bỏ qua; giới hạn tối đa để đảm bảo ngân sách token) và các mục gợi ý mở rộng ý **đang được giữ lại** vào ngữ cảnh prompt để AI viết nhận xét tổng quan bám sát chứng cứ bài nói.
  3. Giữ nguyên hành vi Human-in-the-Loop của `AiCommentSuggester` (preview card, nút `Áp dụng` có xác nhận ghi đè, `Chèn thêm`, `Tạo lại`, rate limit và zero DB mutation).
- **`AC-23` (Fallback an toàn khi `suggest-comment` chạy trước khi có Transcript):**
  **Khi** giáo viên bấm `✨ Gợi ý nhận xét AI` trên bài Speaking đang ở trạng thái `processing`, `failed`, `none` hoặc `mediaKey === null`, **hệ thống phải** fallback an toàn về hành vi hiện tại (dựa trên điểm, tiêu đề đề bài, `aiDraftFeedback` nếu có và `existingFeedback`), không báo lỗi 500 và không chặn thao tác gợi ý nhận xét.
- **`AC-24` (Phân quyền chặt chẽ theo vai trò & Chống IDOR theo `orgId`):**
  **Hệ thống phải** thực thi phân quyền thống nhất cả trên UI và mọi API endpoint của tính năng:
  - Các vai trò thuộc `canReviewGrade` (`owner`, `admin`, `teacher`, `class_teacher`, `ta`) được phép: xem transcript/highlight/ý tưởng, kích hoạt lazy transcript (khi `grade === null`), bấm **"Thử lại"** khi lỗi cho phép retry, thêm/sửa/xoá highlight & mục ý tưởng (khi `grade === null`), bấm **"Chèn vào nhận xét"**, và gọi `suggest-comment`.
  - Riêng `ta` vẫn bị chặn chốt trả bài trên `POST /api/grading/:attemptId/grade` (`403 GRADE_PUBLISH_FORBIDDEN`) theo `canPublishGrade` hiện hành.
  - Tài khoản `student`, vai trò không thuộc `canReviewGrade`, người chưa đăng nhập (`401`), hoặc nhân sự thuộc tổ chức (`orgId`) khác (`404`) phải bị từ chối tuyệt đối trên mọi API đọc/ghi mới.
- **`AC-25` (Chốt hành vi bài đã công bố điểm `grade !== null`):**
  - **Trường hợp A — Bài đã chốt điểm nhưng ĐÃ có bản ghi transcript/insights (`ready` hoặc `failed`):** **Khi** giáo viên mở `/grading/$attemptId`, **hệ thống phải** hiển thị khối transcript, highlight ngữ pháp và gợi ý ý tưởng ở **chế độ chỉ đọc (read-only)** (vẫn cho phép bấm tương tác 2 chiều để đối chiếu hồ sơ, sao chép transcript; **ẩn hoặc khoá** nút thêm/sửa/xoá/bỏ qua, nút **"Thử lại"** và nút **"Chèn vào nhận xét"** — nhất quán với `AiCommentSuggester` đang ẩn khi `isPublished === true`). Mọi API ghi (thêm/sửa/xoá highlight, thêm/sửa/xoá idea, retry) trên bài đã có `grade !== null` phải trả về HTTP `409` (`SPEAKING_INSIGHT_LOCKED`) để giữ tính toàn vẹn bằng chứng đã chốt điểm. Giáo viên có quyền `canPublishGrade` vẫn có thể tự chỉnh ô `gradeFeedback` và bấm **"Cập nhật điểm"** như hiện tại.
  - **Trường hợp B — Bài cũ đã chốt điểm từ trước (`grade !== null`) và CHƯA từng có transcript:** **Khi** mở `/grading/$attemptId`, **hệ thống tuyệt đối KHÔNG tự động gọi OpenAI** (tránh phát sinh chi phí thụ động cho kho bài lịch sử đã hoàn tất chấm), chỉ hiển thị trạng thái gọn không lỗi và giữ nguyên trình phát media + form cập nhật điểm.
- **`AC-26` (Chống rò rỉ dữ liệu sang cổng học viên — BR-001):**
  **Trong mọi trạng thái** (trước khi chấm và sau khi công bố điểm), các API cổng học viên (`GET /api/student/attempts/:attemptId`, `GET /api/student/attempts/:attemptId/detail` và mọi route trong `apps/server/src/routes/student.ts`) **tuyệt đối không** trả về transcript Speaking, highlight ngữ pháp, gợi ý mở rộng ý, hay trạng thái/mã lỗi xử lý AI Speaking. Học viên chỉ nhìn thấy `grade.scores`, `grade.band` và `grade.feedback` chính thức sau khi giáo viên chủ động bấm **"Gửi điểm"** / **"Cập nhật điểm"**.
- **`AC-27` (Bao phủ đồng nhất `assignment` / `practice` & 2 thang chấm `ielts` / `communication_100`):**
  **Hệ thống phải** vận hành đồng nhất tính năng transcript, highlight ngữ pháp, gợi ý ý tưởng và `suggest-comment` cho cả bài giao theo lớp (`mode='assignment'`), bài tự luyện (`mode='practice'`, kể cả đề có nhiều `promptParts`), trên cả lớp IELTS (`ielts`, 0–9) lẫn lớp Giao tiếp (`communication_100`, 0–100).
- **`AC-28` (Tương thích ngược Wire Contract & Không hồi quy luồng khác):**
  **Hệ thống phải** bổ sung field dữ liệu mới theo hướng tương thích ngược (tránh làm lỗi `.strict()` trên bundle cũ khi rolling deploy giữa `serverWorker` và `lmsWorker`) và không làm thay đổi hành vi trang chấm bài Writing, bài tự chấm (`kind: "auto"`), hay demo sample.

---

## Phần 3: Tổng hợp Edge Cases, Ma trận Phân quyền, Tiêu chí Kiểm thử & Định nghĩa Done

### 3.1 Bảng tổng hợp Edge Cases (`EC-01` .. `EC-18`)

| Mã | Tình huống biên (Edge Case) | Điều kiện kích hoạt | Hành vi mong đợi (UI & API/DB) | AC liên kết |
| :--- | :--- | :--- | :--- | :--- |
| `EC-01` | **File bài nói > 25 MB** | `media.size > 26.214.400` bytes (nhưng `<= 50 MB` nên học viên vẫn upload hợp lệ) | Không gửi tới OpenAI; set `status='failed'`, `errorCode='FILE_TOO_LARGE'`; thông báo rõ *"File bài nói vượt quá 25 MB nên không thể chuyển văn bản tự động"*; **không** hiện nút Thử lại; media player & chấm tay bình thường. | `AC-7` |
| `EC-02` | **Định dạng `.mov` / MIME không hỗ trợ STT** | `mediaType = 'video/quicktime'` hoặc MIME ngoài nhóm `audio/*`, `video/mp4`, `video/webm` | Không gửi tới OpenAI; set `status='failed'`, `errorCode='UNSUPPORTED_MIME'`; thông báo định dạng video chưa hỗ trợ tạo transcript; **không** hiện nút Thử lại; giữ nguyên player video. | `AC-7` |
| `EC-03` | **Thiếu object media trên R2** | `mediaKey !== null` trong DB nhưng `store.get(mediaKey)` trả `null` | Set `status='failed'`, `errorCode='MEDIA_NOT_FOUND'`; thông báo không đọc được file bài nói để chuyển văn bản, cho phép **"Thử lại"** (nếu `grade === null`). | `AC-9` |
| `EC-04` | **Audio im lặng / hỏng / không nhận diện lời nói** | STT trả về chuỗi rỗng hoặc toàn khoảng trắng | Set `status='failed'`, `errorCode='NO_SPEECH'`; thông báo không phát hiện được lời nói rõ ràng trong file; hiển thị nút **"Thử lại"**. | `AC-6`, `AC-9` |
| `EC-05` | **Bài nói quá ngắn (`< 15 từ`)** | Transcript sau trim hợp lệ nhưng `countWords(transcript) < 15` | Lưu transcript, set `status='ready'`, **bỏ qua** gọi LLM ngữ pháp & ý tưởng (giữ danh sách rỗng); hiển thị transcript đầy đủ + ghi chú ngắn (*"Bài nói ngắn dưới 15 từ nên không tự động gợi ý lỗi/ý tưởng"*); giáo viên vẫn tự bôi đen/thêm thủ công được. | `AC-6` |
| `EC-06` | **Thiếu `OPENAI_API_KEY` trên môi trường** | `env.OPENAI_API_KEY` rỗng hoặc chưa cấu hình | Fail-closed set `status='failed'`, `errorCode='DISABLED'`; không throw 500 trên submit/GET; ẩn nút Thử lại; hiện banner trung tính và giữ nguyên 100% chấm tay. | `AC-8` |
| `EC-07` | **Bài Speaking cũ chưa từng chấm trước release** | `grade === null`, `mediaKey !== null`, chưa có row transcript | Mở `/grading/$attemptId` kích hoạt lazy trigger 1 lần bằng CAS/unique constraint → `processing` → polling → `ready`; tab thứ 2 mở song song không chạy trùng job OpenAI. | `AC-2`, `AC-4` |
| `EC-08` | **Bài Speaking cũ đã chốt điểm trước release** | `grade !== null`, chưa có row transcript | **Không** gọi OpenAI tự động; hiển thị ghi chú gọn chưa có transcript cho bài đã chấm từ trước; vẫn mở media player và form *"Cập nhật điểm"*. | `AC-25` |
| `EC-09` | **Bài Speaking nộp lỗi / thiếu file** | `skill === 'speaking'` nhưng `mediaKey === null` | Không hiển thị khối Transcript hay gọi AI; giữ nguyên dòng thông báo *"Bài này được nộp khi chưa có file bài nói"*. | `AC-5` |
| `EC-10` | **Double-submit hoặc Mở nhiều tab song song** | Học viên gửi `POST /submit` 2 lần; hoặc GV + TA mở 2 tab cùng lúc | `POST /submit` chỉ trigger ở request thắng CAS flip; lazy trigger & nút Retry dùng CAS `status` ở DB (`WHERE status = 'failed'`), request thua nhận `409` hoặc trạng thái mới nhất, không chạy 2 job song song. | `AC-1`, `AC-2`, `AC-9` |
| `EC-11` | **Job `processing` treo quá lâu (isolate/network chết)** | `status === 'processing'` quá ngưỡng stale timeout | Sweep lười khi `GET /api/grading/:attemptId` (hoặc kết thúc poll) tự chuyển sang `failed` / `TIMEOUT`; UI thoát spinner và hiện nút **"Thử lại"**. | `AC-4`, `AC-9` |
| `EC-12` | **STT thành công nhưng LLM phân tích lỗi/timeout** | Có `transcript` hợp lệ nhưng bước `OPENAI_GRADING_MODEL` lỗi | Không vứt bỏ transcript nếu đã có hoặc lưu transcript đã cache; khi bấm **"Thử lại"** chỉ chạy lại bước phân tích AI từ transcript sẵn có mà không tốn lượt STT lại (hoặc giữ nguyên nguyên tắc không làm mất dữ liệu hợp lệ). | `AC-9` |
| `EC-13` | **AI trả `quote` sai hoa/thường, không khớp, hoặc chồng lấn** | LLM trích `quote` lệch dấu câu hoặc 2 lỗi đè cùng vị trí | Server chạy `locatePlacementErrors`: ưu tiên khớp chính xác rồi case-insensitive không đổi độ dài, bỏ qua vùng đã bị chiếm; lỗi không khớp được giữ `start = end = null` và hiển thị cuối danh sách kèm nhãn *"Không tìm thấy vị trí trên transcript — thẻ vẫn được lưu"*. | `AC-10`, `AC-11` |
| `EC-14` | **Giáo viên bôi đen quá dài, chồng lỗi cũ, hoặc vượt trần** | Chọn `> 300` ký tự, chọn đè highlight khác, hoặc đủ `60` lỗi / `20` ý tưởng | UI chặn nút thêm & báo lỗi inline rõ ràng (kèm số thứ tự lỗi bị trùng khi overlap); server trả `400` (`INVALID_SPAN` / `TOO_MANY_HIGHLIGHTS`) hoặc `409` (`OVERLAP`). | `AC-12`, `AC-13`, `AC-20` |
| `EC-15` | **Chèn vào nhận xét khi đang gõ dở hoặc gần chạm 5000 ký tự** | `gradeFeedback` đã có chữ hoặc `length` gần/bằng `5000` | Luôn **append** sau dấu phân cách dòng, **không** ghi đè mất chữ giáo viên đang gõ; nếu đầy `5000/5000` ký tự thì khoá/báo rõ không chèn thêm; nếu tràn trần thì cắt gọn an toàn vừa khít `5000` ký tự và kích hoạt auto-save `GradeForm`. | `AC-15`, `AC-21` |
| `EC-16` | **Giáo viên chốt điểm trong khi Transcript đang `processing`** | GV nghe audio trực tiếp và bấm **"Gửi điểm"** trước khi AI xong | **Không** chặn GV chốt điểm (`POST /grade` thành công bình thường); kết quả đang chạy nền nếu hoàn tất sau đó không được đổi `grade` đã chốt và khi mở lại trang sẽ ở chế độ read-only (`grade !== null`). | `AC-4`, `AC-25` |
| `EC-17` | **Xung đột auto-save `E-011` khi tương tác Transcript** | GV sửa highlight/idea rồi ngay lập tức gõ `gradeFeedback` hoặc lưu điểm | Thao tác CRUD highlight/idea lưu ở bảng riêng, **không** chạm `ai_grading_draft.version`; `GradeForm` giữ nguyên version đang giữ và không bao giờ dính `409 E-selfomy-alignment-011` oan. | `AC-14` |
| `EC-18` | **Đề Speaking nhiều phần (`practice`) vs Không có cue card** | Đề tự luyện ghép Part 1+2+3 (`promptParts.length > 1`) hoặc lớp Giao tiếp | Prompt AI phân tích ý tưởng nhận đủ tất cả `promptParts` (kèm `cueTopic`/`cuePoints`/`wordBank` nếu có); bài không có cue card dựa vào `prompt` + `title` + `gradingScale`. | `AC-17`, `AC-18`, `AC-27` |

---

### 3.2 Ma trận Phân quyền (RBAC & Ranh giới dữ liệu)

| Hành động / API | `owner`, `admin`, `teacher`, `class_teacher` | `ta` (Trợ giảng) | `student` (Học viên) | Nhân sự org khác / Chưa đăng nhập |
| :--- | :--- | :--- | :--- | :--- |
| Xem Transcript, Grammar Highlights & Idea Suggestions (`GET /api/grading/:attemptId`) | **Được phép** | **Được phép** | **Bị chặn** (`401`/`403`; API `/api/student/*` không bao giờ chứa dữ liệu này — **BR-001**) | **Bị chặn** (`401` / `404`) |
| Kích hoạt lazy transcript khi mở bài chưa có transcript (`grade === null`) | **Được phép** | **Được phép** | **Không** (chỉ kích hoạt tự động ở server khi thắng `POST /submit`) | **Bị chặn** |
| Bấm **"Thử lại"** transcript/AI (`grade === null`, lỗi retryable) | **Được phép** | **Được phép** | **Bị chặn** | **Bị chặn** (`401` / `403` / `404`) |
| Thêm / Sửa / Xoá / Bỏ qua Grammar Highlights & Idea Suggestions (`grade === null`) | **Được phép** | **Được phép** | **Bị chặn** | **Bị chặn** (`401` / `403` / `404`) |
| Bấm **"Chèn vào nhận xét"** & gọi `✨ Gợi ý nhận xét AI` (`grade === null`) | **Được phép** | **Được phép** | **Bị chặn** | **Bị chặn** |
| Lưu nháp điểm & nhận xét (`PATCH /api/grading/:attemptId/draft`) | **Được phép** | **Được phép** | **Bị chặn** | **Bị chặn** |
| Chốt trả điểm cho học viên (`POST /api/grading/:attemptId/grade`) | **Được phép** (`canPublishGrade`) | **Bị chặn (`403 GRADE_PUBLISH_FORBIDDEN`)** | **Bị chặn** | **Bị chặn** |
| Thao tác ghi Highlight / Idea / Retry sau khi đã chốt điểm (`grade !== null`) | **Chỉ đọc (`409` khi gọi API ghi)** *(vẫn tự sửa tay `gradeFeedback` & "Cập nhật điểm")* | **Chỉ đọc (`409` khi gọi API ghi)** *(vẫn bị chặn Publish)* | **Chỉ xem `grade.feedback` đã chốt** (tuyệt đối không thấy transcript/insights nội bộ) | **Bị chặn** |

---

### 3.3 Tiêu chí Kiểm thử (Test Criteria)

1. **Unit & Contract Tests:**
   - Validate đầy đủ schema request/response cho transcript status, grammar highlights (`quote` 1..300, `correction` 0..300, `explanation` 0..600, max `60`), idea suggestions (`focusPoint` 1..200, `expansionSuggestion` 1..800, `samplePhrasing` 0..400, max `20`), và mã lỗi (`DISABLED`, `FILE_TOO_LARGE`, `UNSUPPORTED_MIME`, `MEDIA_NOT_FOUND`, `NO_SPEECH`, `TIMEOUT`, `FAILED`, `SPEAKING_INSIGHT_LOCKED`).
   - Kiểm tra thuật toán định vị `quote` / `anchorQuote` (khớp chính xác, không phân biệt hoa/thường an toàn UTF-16, chống chồng lấn, fallback `null` khi không tìm thấy, sắp xếp tăng dần).
   - Kiểm tra hàm format & append cho **"Chèn vào nhận xét"** ở các ngưỡng `gradeFeedback` rỗng, đang có chữ dở, gần trần và chạm trần `5000` ký tự.
   - Kiểm tra `buildGradingCommentContext` & `buildGradingUserPrompt`: bài Speaking có transcript nạp `transcriptExcerpt` + highlights/ideas đang giữ (bỏ qua câu fallback *"AI không nghe audio trực tiếp"*); bài Speaking chưa có transcript fallback an toàn như cũ.
2. **Server Integration Tests:**
   - Luồng submit Speaking (`assignment` và `practice`) kích hoạt tạo transcript chạy nền (dùng mock/fake OpenAI offline, không gọi mạng thật), không trừ `credit_wallet`, không double-trigger khi double-submit.
   - Luồng lazy trigger cho bài cũ (`grade === null`) và **không** auto-trigger cho bài lịch sử đã chốt điểm (`grade !== null`).
   - Toàn bộ nhánh lỗi (`> 25 MB`, `video/quicktime`, `OPENAI_API_KEY` rỗng, `NO_SPEECH`, `TIMEOUT` + stale sweep + Retry giữ cache transcript).
   - Bảo toàn `ai_grading_draft.version` & `status`: thực hiện thêm/sửa/xoá highlight & idea xen kẽ với `PATCH /draft` và `POST /grade` không gây `409 E-selfomy-alignment-011`.
   - Kiểm tra **RBAC & IDOR**: `ta` làm được CRUD/retry/suggest-comment khi `grade === null` nhưng bị `403` ở `POST /grade`; user khác org nhận `404`; mọi ghi/retry khi `grade !== null` nhận `409`; `GET /api/student/attempts/:attemptId` và `/detail` tuyệt đối không chứa bất kỳ key/dữ liệu AI Speaking nào (**BR-001**).
3. **Web Component & Interaction Tests:**
   - Render 4 trạng thái (`processing`, `ready` bình thường, `ready` `< 15 từ`, `failed` có và không có nút Thử lại).
   - Tương tác 2 chiều Transcript ↔ Thẻ lỗi ngữ pháp & neo trích đoạn ở Thẻ ý tưởng (bao gồm keyboard `Enter`/`Space` và a11y `aria-label`).
   - Bôi đen thêm highlight mới (bao gồm validate overlap, quá dài, chạm trần), sửa/xoá thẻ lỗi & thẻ ý tưởng, và nút **"Chèn vào nhận xét"** giữ nguyên phần chữ đã gõ trong `GradeForm` + kích hoạt auto-save.
   - Trạng thái `grade !== null`: chuyển sang read-only rõ ràng, ẩn/khoá nút sửa/xoá/thêm/thử lại/chèn nhận xét.
4. **E2E Spec Lẻ (Offline Fake OpenAI trong `apps/e2e/src/boot.ts`):**
   - Chạy spec lẻ (`pnpm --filter e2e e2e <spec>`) với fake OpenAI deterministics (không gọi mạng ngoài) kiểm tra trọn luồng: học viên nộp Speaking → giáo viên mở `/grading/$attemptId` thấy transcript + highlight ngữ pháp + gợi ý ý tưởng → bôi đen thêm lỗi + xoá 1 gợi ý + bấm "Chèn vào nhận xét" + bấm `✨ Gợi ý nhận xét AI` → chốt điểm → kiểm tra phía học viên **chỉ** thấy `gradeFeedback` chính thức (BR-001), phía giáo viên reload thấy chế độ read-only.
   - Kiểm tra hiển thị & thao tác trên đủ 3 viewport (`1440×900`, `768×1024`, `375×812`) theo `REVIEW.md` + `DESIGN.md`.

---

### 3.4 Định nghĩa Done (Definition of Done)

Tính năng được xem là hoàn thành khi đạt đủ toàn bộ điều kiện sau:
1. Đáp ứng 100% tiêu chí chấp nhận `AC-1` .. `AC-28` và toàn bộ Edge Cases `EC-01` .. `EC-18` trên cả `mode='assignment'` lẫn `mode='practice'`, trên cả thang `ielts` (0–9) và `communication_100` (0–100).
2. Xác minh **BR-001** bằng test tự động: không có dữ liệu transcript, highlight ngữ pháp, gợi ý ý tưởng hay trạng thái xử lý Speaking nào bị rò rỉ ra bất kỳ endpoint/UI nào của học viên.
3. Xác minh **không hồi quy**: bài chấm Writing, bài tự chấm (`kind: "auto"`), `SubmissionMediaPlayer`, và cơ chế auto-save chống xung đột `409 E-selfomy-alignment-011` (`#1181`) hoạt động ổn định.
4. Đạt toàn bộ gate kỹ thuật của repo:
   - `pnpm exec biome check .` (hoặc `pnpm check` khi sửa lint/format) sạch lỗi.
   - `pnpm check-types` pass trên toàn workspace.
   - `pnpm test` (unit + integration) pass đầy đủ.
   - Spec E2E lẻ liên quan pass ở local kèm POT (Proof of Test) và screenshot 3 viewport cho phần UI theo `AGENTS.md` / `REVIEW.md` (không chạy full E2E suite ở local).
