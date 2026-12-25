# Đặc tả Sản phẩm (PO Spec): Ghi âm Nhận xét Song song Văn bản khi Chấm bài Speaking & Writing

- **Tính năng:** Cho phép giáo viên ghi âm trực tiếp phần nhận xét khi chấm bài Speaking & Writing; nếu có thêm nhận xét văn bản thì bắt buộc hiển thị cả 2 rõ ràng ở cả cổng giáo viên lẫn cổng học viên
- **Nhánh làm việc:** `feat/grading-audio-feedback` (nền `origin/develop` @ `ab1efd30`)
- **Ngày lập:** 2026-12-16
- **Product Owner:** Thảo (Product Owner)
- **Trạng thái:** Ready for UX Spec (`ux-spec.md`) & Tech Spec (`tech-spec.md`)

---

## Cây Ticket (Initiative → Epic → Story)

- **Initiative:** Nâng cấp Trải nghiệm Phản hồi Đa phương tiện khi Chấm bài Writing & Speaking trên Teacher OS
  - **Epic:** Nhận xét bằng Ghi âm Song song Văn bản trên Cổng Giáo viên (`/grading/$attemptId`) & Cổng Học viên (`AttemptGradeCard`, `WritingReview`)
    - **Story 1:** Ghi âm trực tiếp, Nghe lại, Ghi lại & Xoá nhận xét giọng nói trong Form Chấm bài (`AC-01` .. `AC-08`)
    - **Story 2:** Lưu nháp, Ẩn với Học viên, Phân quyền (`canReviewGrade` vs `canPublishGrade`) & Tương thích Công cụ Chấm bài (`AC-09` .. `AC-14`)
    - **Story 3:** Xác nhận Gửi điểm (`PublishGradeConfirmModal`) & Cập nhật Bản ghi âm sau khi Đã công bố (`AC-15` .. `AC-20`)
    - **Story 4:** Hiển thị 4 Tổ hợp Nhận xét & Phát Audio Đa thiết bị trên Toàn bộ Cổng Học viên (`AC-21` .. `AC-27`)

---

## Phần 1: Bối cảnh, Mục tiêu, Phạm vi & 4 Tổ hợp Hiển thị

### 1.1 Bối cảnh & Khảo sát Codebase hiện có

Qua khảo sát trực tiếp mã nguồn trên worktree `feat/grading-audio-feedback`:

1. **Cổng giáo viên (`/grading/$attemptId`):**
   - `apps/web/src/routes/_auth/grading/$attemptId.tsx` + `apps/web/src/components/grading/grade-form.tsx`: hiện chỉ hỗ trợ nhận xét văn bản (`feedback` / `#grade-feedback`, tối đa `QUIZ_FEEDBACK_MAX = 5000` ký tự) kết hợp `AiCommentSuggester` (`✨ Gợi ý nhận xét AI`), `appendFeedbackRef` (nút **"Chèn vào nhận xét"** từ `SpeakingTranscriptPanel`), và cơ chế tự động lưu nháp `useGradingAutoSave` (`apps/web/src/hooks/use-grading-auto-save.ts`) có backup `localStorage` và khóa xung đột `409 E-selfomy-alignment-011`.
   - `apps/web/src/components/grading/publish-grade-confirm-modal.tsx`: hiện chỉ kiểm tra `payload.feedback.trim().length > 0`; nếu trống sẽ hiện *"Chưa có nhận xét tổng cho học viên."* — cần nâng cấp để phản ánh chính xác cả 4 tổ hợp có/không có audio và text.
   - Phân quyền chuẩn tại `packages/auth/src/role.ts`:
     - `canReviewGrade`: `teacher`, `owner`, `admin`, `class_teacher`, `ta` (xem, lưu nháp, dùng AI gợi ý nhận xét).
     - `canPublishGrade`: `teacher`, `owner`, `admin`, `class_teacher` (chốt trả bài & cập nhật kết quả chính thức; `ta` bị chặn `403 GRADE_PUBLISH_FORBIDDEN`).
2. **Backend & Lưu trữ:**
   - `packages/db/src/schema/quiz-attempt.ts`: lưu kết quả chính thức đã công bố cho học viên (`gradeScores`, `gradeScale`, `gradeFeedback`, `gradedAt`).
   - `packages/db/src/schema/ai-grading-draft.ts`: tách biệt dữ liệu nháp (`ai_grading_draft`) khỏi `quiz_attempt` để dữ liệu nháp ẩn với học viên theo cấu trúc.
   - `apps/server/src/lib/media-response.ts`: chuẩn hóa phát audio/video từ R2 `MEDIA` qua `mediaObjectResponse` kèm hỗ trợ `Range` / `Content-Type` / `nosniff`.
   - `apps/student/src/lib/placement-test-helpers.ts` (`pickSupportedRecorderMime`): đã có kinh nghiệm xử lý `MediaRecorder` và nhận diện trình duyệt/WebView hạn chế quyền micro.
3. **Cổng học viên (tất cả điểm hiển thị điểm chấm giáo viên):**
   - `apps/student/src/components/quiz/attempt-grade-card.tsx`: dùng tại 3 vị trí — trang kết quả Speaking (`apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx`, `scrollable={false}`), trang kết quả Writing chia 2 khung (`$attemptId.tsx`, `scrollable={true}` sticky) / không chia khung, và phần Writing của bài hybrid trong trang chi tiết (`apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx`). Hiện `AttemptGradeCard` chưa nhận `attemptId` và chỉ render `grade.feedback`.
   - `apps/student/src/components/history/writing-review.tsx`: mở inline từ `HistoryList` (`/history`, `apps/student/src/components/history/history-list.tsx`) cho bài Writing và hybrid Writing đã chấm. Hiện tự render khối điểm & `“{grade.feedback}”` độc lập với `AttemptGradeCard` — bắt buộc cập nhật đồng bộ để hiển thị audio + text.

### 1.2 Mục tiêu sản phẩm

- **Tăng tốc độ & sắc thái phản hồi của giáo viên:** Cho phép giáo viên ghi âm trực tiếp lời nhận xét (phát âm, ngữ điệu, góp ý bài viết/bài nói) ngay trong `GradeForm` mà không cần công cụ ngoài.
- **Hiển thị đầy đủ cả 2 kênh nhận xét:** Khi giáo viên dùng cả ghi âm lẫn nhận xét văn bản (tự gõ, chèn từ `SpeakingTranscriptPanel` hoặc `✨ Gợi ý nhận xét AI`), hệ thống **bắt buộc hiển thị cả 2 rõ ràng, độc lập** ở cả cổng giáo viên lẫn toàn bộ màn xem điểm của học viên.
- **Tuyệt đối an toàn dữ liệu nháp & cập nhật sau chốt điểm:** Không rò rỉ bản ghi âm nháp hay bản ghi chờ cập nhật sang học viên trước khi giáo viên bấm chốt/cập nhật; giữ đúng ranh giới quyền của Trợ giảng (`ta`).
- **Tương thích mượt đa thiết bị & bài cũ:** Học viên nghe ổn định trên cả Desktop & Mobile (Chrome, Safari macOS/iOS, Edge, Firefox), không ảnh hưởng dữ liệu bài đã chấm trước khi tính năng ra mắt.

### 1.3 Phạm vi In-Scope

| Hạng mục | Quyết định phạm vi (v1) |
| :--- | :--- |
| **Màn hình Giáo viên** | Trang chấm bài `/grading/$attemptId` (`$attemptId.tsx`, `GradeForm`, `PublishGradeConfirmModal`). |
| **Đối tượng bài nộp** | **Tất cả bài Writing & Speaking đã nộp** (`status === "submitted"`): bài giao theo lớp (`mode = "assignment"`), bài tự luyện (`mode = "practice"`, kể cả đề nhiều phần `promptParts`), và **bài hybrid Writing** (Reading/Listening/Grammar kèm phần Writing `writingPart !== null`), trên **cả 2 thang chấm**: IELTS (`ielts`, Band 0–9) và Giao tiếp (`communication_100`, 0–100). |
| **Màn hình Học viên** | Toàn bộ màn hình xem kết quả chấm của giáo viên:<br>1. `AttemptGradeCard` trên trang kết quả `/learn/quizzes/attempt/$attemptId` (Speaking, Writing split-screen `scrollable`, Writing thường).<br>2. `AttemptGradeCard` trên trang chi tiết bài làm `/learn/quizzes/attempt/$attemptId/detail` (phần hybrid Writing).<br>3. `WritingReview` mở inline trong Lịch sử `/history` (`HistoryList`) cho bài Writing & hybrid Writing đã chấm. |
| **Phương thức thu âm** | Ghi âm trực tiếp trên trình duyệt qua `MediaRecorder` (Bắt đầu, Dừng, Huỷ phiên đang ghi, Nghe lại, Ghi lại, Xoá). |
| **Thông số mặc định chốt cho toàn team** | - **Thời lượng tối đa:** `5 phút` (`300 giây`), tự động dừng & bảo toàn bản ghi khi chạm mốc `05:00`, cảnh báo nhẹ khi còn `≤ 30 giây`.<br>- **Thời lượng tối thiểu:** `1 giây` (chặn bản ghi rỗng/`< 1s`).<br>- **Dung lượng trần server:** `15 MB` (`15.728.640` bytes) — đủ dư cho 5 phút audio trình duyệt trên cả WebM/Opus lẫn MP4/AAC.<br>- **Số lượng:** Tối đa `1` bản ghi âm nhận xét trên mỗi attempt (thay mới bằng **"Ghi lại"** hoặc gỡ bằng **"Xoá"**). |

### 1.4 Phạm vi Out-of-Scope (v1)

- **Placement Test** (`/leads`, trang chấm kiểm tra đầu vào): không thuộc phạm vi v1.
- **Bài tự chấm (`kind: "auto"`)**: Reading, Listening, Grammar thuần, Shadowing, Classify (không dùng `GradeForm`).
- **Tự động chuyển giọng giáo viên sang văn bản (STT / Transcript cho audio nhận xét):** v1 chỉ phát trực tiếp giọng nói của giáo viên; `✨ Gợi ý nhận xét AI` không nghe/transcribe bản ghi âm nhận xét của giáo viên.
- **Upload file audio từ máy (file picker / drag-and-drop):** **Giữ gọn v1 chỉ ghi âm trực tiếp.** *Lý do:* (1) Giảm thao tác cho giáo viên ngay tại màn chấm, không cần thu bằng app ngoài rồi chọn file; (2) Tránh rủi ro định dạng/codec ngoại lai (`.amr`, `.wma`, `.m4a` không chuẩn) không phát được trên Safari/Chrome mobile của học viên; (3) Giảm diện tích kiểm tra bảo mật & phức tạp UI ở v1. Có thể cân nhắc mở rộng ở v2 nếu phát sinh nhu cầu thực tế.
- **Nhiều clip ghi âm trên một bài hoặc ghi âm gắn riêng từng highlight bài viết:** v1 chỉ có 1 bản ghi âm nhận xét tổng cho mỗi attempt.
- **Cắt ghép/chỉnh sửa sóng âm (audio trimming) hoặc tạm dừng ghi âm giữ qua reload trang.**
- **Tạo panel xem lại Speaking mở rộng mới trong bảng `/history` (`HistoryList`):** bài Speaking đã chấm tiếp tục xem đầy đủ điểm, nhận xét text & audio trên trang kết quả `/learn/quizzes/attempt/$attemptId` (đi từ Bài tập, Tự luyện hoặc Thông báo trả điểm); `/history` giữ nguyên phạm vi mở inline `WritingReview` cho Writing & hybrid Writing (có bổ sung đầy đủ audio + text).

### 1.5 Ma trận 4 Tổ hợp Hiển thị Nhận xét (Yêu cầu Cốt lõi)

Mọi giao diện hiển thị nhận xét phải tuân thủ tuyệt đối 4 tổ hợp sau (với `hasText = feedback.trim().length > 0` và `hasAudio = có bản ghi âm hiệu lực`):

| Tổ hợp | Ghi âm (`hasAudio`) | Văn bản (`hasText`) | `GradeForm` (Giáo viên) | `PublishGradeConfirmModal` (Xác nhận gửi/cập nhật) | Cổng Học viên (`AttemptGradeCard` & `WritingReview`) |
| :---: | :---: | :---: | :--- | :--- | :--- |
| **(a) Chỉ text** | Không | Có | Hiện ô văn bản có chữ + khối ghi âm ở trạng thái chưa ghi (nút **"Ghi âm nhận xét"**). | Hiện nội dung nhận xét văn bản (cuộn được nếu dài); không hiện khối audio. | Hiện khối **Nhận xét** chỉ gồm văn bản như hiện hành. **Không** hiển thị trình phát audio rỗng. |
| **(b) Chỉ ghi âm** | Có | Không | Hiện trình phát nghe lại + thời lượng (`mm:ss`) + nút **"Ghi lại"** / **"Xoá"** + ô văn bản trống placeholder. | Hiện rõ trạng thái **có bản ghi âm nhận xét** (kèm thời lượng `mm:ss`); **TUYỆT ĐỐI KHÔNG** hiện dòng *"Chưa có nhận xét tổng cho học viên."* gây hiểu nhầm. | Hiện khối **Nhận xét** gồm trình phát **Nhận xét bằng giọng nói** (kèm thời lượng). **Không** hiện đoạn text rỗng hay dấu ngoặc kép trống `“”` (đặc biệt lưu ý `WritingReview`). |
| **(c) Cả ghi âm và text** | **Có** | **Có** | Hiện đồng thời **cả 2 độc lập**: khối trình phát bản ghi âm (nghe lại/ghi lại/xoá) **VÀ** ô văn bản có nội dung. | Hiện đầy đủ & tách bạch **cả 2**: thông tin/trình phát bản ghi âm nhận xét (kèm thời lượng) **VÀ** nội dung nhận xét văn bản. | **BẮT BUỘC hiển thị đồng thời cả 2 rõ ràng, tách bạch thị giác** trong vùng Nhận xét: trình phát **Nhận xét bằng giọng nói** **VÀ** đoạn **Nhận xét bằng văn bản** (giữ nguyên xuống dòng). Cấm ẩn, gộp hoặc thay thế một trong hai. |
| **(d) Không có cả 2** | Không | Không | Ô văn bản trống + khối ghi âm chưa có bản ghi. Vẫn cho phép bấm **"Gửi điểm"** / **"Cập nhật điểm"** khi đủ 4 tiêu chí. | Hiện dòng *"Chưa có nhận xét tổng cho học viên."* như hiện tại; vẫn cho phép xác nhận gửi/cập nhật điểm. | **Không** hiển thị vùng Nhận xét (ẩn heading *"Nhận xét"*, không player, không khối text trống) — giữ đúng hành vi hiện tại. |

---

## Phần 2: Phân rã User Stories & Acceptance Criteria (Chuẩn EARS)

### Story 1 — Ghi âm trực tiếp, Nghe lại, Ghi lại & Xoá nhận xét giọng nói trong Form Chấm bài

> **Là** giáo viên (hoặc trợ giảng ở trạng thái nháp) chấm bài Writing/Speaking trên `/grading/$attemptId`, **tôi muốn** ghi âm trực tiếp lời nhận xét ngay trong `GradeForm`, nghe lại kiểm tra, ghi lại hoặc xoá nếu chưa ưng ý, **để** phản hồi cho học viên nhanh chóng, tự nhiên và giàu sắc thái hơn so với chỉ gõ chữ.

#### Máy trạng thái Khối Ghi âm Nhận xét (`AudioFeedbackRecorder`)

1. `idle` — Chưa có bản ghi âm; hiển thị nút **"Ghi âm nhận xét"** cùng ghi chú thời lượng tối đa `5 phút`.
2. `requesting_permission` — Đang chờ trình duyệt cấp quyền Micro (chống bấm trùng).
3. `recording` — Đang ghi âm; hiển thị chỉ báo đang ghi + đồng hồ `mm:ss / 05:00` + nút **"Dừng ghi"** + nút **"Huỷ"**.
4. `uploading` — Đã dừng ghi hợp lệ, đang tải bản ghi lên máy chủ; hiển thị tiến trình/spinner rõ ràng.
5. `upload_error` — Tải lên thất bại; **giữ nguyên bản ghi cục bộ trong bộ nhớ** để nghe lại, kèm nút **"Thử tải lên lại"** và nút **"Huỷ bản ghi này"** (trả về trạng thái trước đó nếu có bản cũ).
6. `ready` — Đã có bản ghi âm hợp lệ (đã lưu nháp trên server, hoặc đã công bố, hoặc đang ở trạng thái chờ "Cập nhật điểm"); hiển thị trình phát nghe lại + thời lượng `mm:ss` + nút **"Ghi lại"** + nút **"Xoá"**.
7. `pending_delete` *(chỉ xuất hiện khi bài đã công bố `isPublished === true`)* — Giáo viên đã bấm xoá bản ghi đã công bố nhưng chưa bấm **"Cập nhật điểm"**; hiển thị trạng thái *"Bản ghi âm sẽ bị gỡ khi bạn bấm 'Cập nhật điểm'"* kèm nút **"Hoàn tác"** và nút **"Ghi âm mới"**.
8. `unsupported` — Trình duyệt/thiết bị không hỗ trợ `MediaRecorder` hoặc `getUserMedia`; hiển thị ghi chú nhẹ và giữ nguyên 100% phần nhập điểm + nhận xét text.

#### Acceptance Criteria (Story 1)

- **`AC-01` (Phạm vi hiển thị khối ghi âm trong `GradeForm`):**
  **Khi** nhân sự có quyền `canReviewGrade` mở trang `/grading/$attemptId` của bất kỳ bài **Writing** hoặc **Speaking** đã nộp nào (gồm giao lớp, tự luyện, hybrid Writing, thang IELTS 0–9 và thang Giao tiếp 0–100), **hệ thống phải** hiển thị khối **Nhận xét bằng giọng nói** ngay cạnh/kề ô **Nhận xét cho học viên** (`#grade-feedback`) trong `GradeForm`; **hệ thống không được** hiển thị khối này cho bài tự chấm (`kind: "auto"`).
- **`AC-02` (Bắt đầu ghi âm & Đồng hồ thời lượng trực quan):**
  **Khi** người dùng có quyền chỉnh sửa bấm **"Ghi âm nhận xét"** và cấp quyền Micro thành công, **hệ thống phải** bắt đầu thu âm qua `MediaRecorder`, hiển thị trạng thái đang ghi trực quan (có dấu hiệu ngoài màu sắc + text *"Đang ghi âm"*), đồng hồ đếm thời gian tăng từng giây dạng `mm:ss / 05:00` (`tabular-nums`), và 2 nút hành động rõ ràng: **"Dừng ghi"** và **"Huỷ"**.
- **`AC-03` (Giới hạn tối đa `5 phút` & Cảnh báo trước khi dừng):**
  **Trong khi** đang ghi âm, **khi** thời lượng còn lại `≤ 30 giây` (từ `04:30` trở đi), **hệ thống phải** hiển thị nhắc nhở trực quan sắp chạm giới hạn 5 phút. **Khi** đồng hồ đạt đúng `05:00` (`300 giây`), **hệ thống phải** tự động dừng ghi âm, giải phóng luồng micro (`MediaStream` tracks), **giữ trọn đoạn ghi `05:00`** để chuyển sang bước tải lên/nghe lại (tuyệt đối không huỷ mất bản ghi) và hiển thị thông báo ngắn đã đạt thời lượng tối đa 5 phút.
- **`AC-04` (Chặn bản ghi quá ngắn / rỗng & Chặn file vượt trần):**
  **Nếu** người dùng dừng ghi khi thời lượng `< 1 giây` hoặc dữ liệu âm thanh thu được rỗng (`0 bytes`), **hệ thống phải** không tải lên server, hiển thị thông báo tiếng Việt thân thiện (ví dụ *"Bản ghi quá ngắn (tối thiểu 1 giây). Vui lòng thử lại."*), và giữ nguyên bản ghi trước đó (nếu có). **Nếu** tệp gửi lên vượt trần `15 MB` (`15.728.640` bytes) hoặc có MIME/magic bytes không thuộc định dạng audio hợp lệ, **hệ thống phía server phải** từ chối (`413` hoặc `400`) và **UI phải** báo lỗi rõ ràng mà không ghi đè bản ghi hiện có.
- **`AC-05` (Nghe lại bản ghi đã thu & Hiển thị thời lượng chính xác):**
  **Khi** đã có bản ghi âm ở trạng thái `ready`, **hệ thống phải** hiển thị trình phát audio hoạt động trực tiếp trong `GradeForm` (Play/Pause, thanh tua thời gian, hiển thị thời gian hiện tại & tổng thời lượng `mm:ss`), cho phép giáo viên nghe kiểm tra trước và sau khi lưu/công bố, đồng thời tự động giải phóng `ObjectURL` khi thay bản mới hoặc rời trang.
- **`AC-06` (Ghi lại không làm mất bản cũ khi huỷ hoặc lỗi):**
  **Khi** đã có bản ghi âm và người dùng bấm **"Ghi lại"**, **hệ thống phải** cho phép bắt đầu phiên ghi âm mới; **nếu** người dùng bấm **"Huỷ"** trong lúc đang ghi lại, hoặc bị từ chối quyền Micro, hoặc bản ghi mới `< 1 giây`, hoặc người dùng huỷ khi tải lên lỗi, **hệ thống phải** giữ nguyên bản ghi trước đó mà **không** xoá mất. Chỉ khi bản ghi mới hoàn tất ghi & tải lên thành công thì mới thay thế bản trước đó trong trạng thái làm việc hiện tại.
- **`AC-07` (Xoá bản ghi âm có bảo vệ thao tác nhầm):**
  **Khi** người dùng bấm **"Xoá"** trên một bản ghi âm nhận xét đang có, **hệ thống phải** hiển thị bước xác nhận ngắn (inline hoặc dialog gọn) để tránh xoá nhầm; sau khi xác nhận:
  - Ở trạng thái chưa công bố (`isPublished === false`): xoá bản ghi nháp trên server và đưa khối ghi âm về `idle`.
  - Ở trạng thái đã công bố (`isPublished === true`): chuyển sang trạng thái chờ gỡ `pending_delete` (chi tiết tại `AC-18`), **chưa** gỡ khỏi kết quả học viên cho đến khi bấm **"Cập nhật điểm"**.
- **`AC-08` (Tránh phát chồng âm thanh & Giải phóng Micro an toàn):**
  **Khi** giáo viên bấm bắt đầu ghi âm trên bài Speaking trong lúc trình phát bài nói học viên (`SubmissionMediaPlayer`) hoặc trình phát nhận xét đang chạy, **hệ thống phải** tạm dừng các trình phát `<audio>`/`<video>` khác trong vùng chấm bài để tránh lọt âm vào micro. **Khi** dừng ghi, huỷ ghi, gặp lỗi hoặc rời trang (`unmount`), **hệ thống phải** dừng toàn bộ `MediaStreamTrack` (`track.stop()`) để tắt biểu tượng micro của trình duyệt/hệ điều hành ngay lập tức.

---

### Story 2 — Lưu nháp, Ẩn với Học viên, Phân quyền & Tương thích Công cụ Chấm bài

> **Là** giáo viên / trợ giảng / chủ trung tâm, **tôi muốn** bản ghi âm nháp được lưu bền vững nhưng tuyệt đối ẩn với học viên trước khi chốt điểm, trợ giảng chỉ được thao tác ở giai đoạn nháp, và khối ghi âm hoạt động trơn tru cùng `Lưu nháp tự động`, `✨ Gợi ý nhận xét AI` và `Speaking Transcript`, **để** quy trình chấm bài nhiều người phối hợp luôn an toàn và không mất công sức.

#### Acceptance Criteria (Story 2)

- **`AC-09` (Lưu nháp bền vững qua reload & Không mất dữ liệu khi mất mạng):**
  **Khi** giáo viên hoặc trợ giảng hoàn tất ghi âm ở trạng thái chưa công bố (`isPublished === false`), **hệ thống phải** tự động tải bản ghi lên lưu ở vùng nháp phía server (R2 + metadata nháp). **Khi** người dùng tải lại trang `/grading/$attemptId` (hoặc đồng nghiệp có quyền `canReviewGrade` mở cùng bài), **hệ thống phải** hiển thị lại đầy đủ bản ghi âm nháp đó để nghe lại, ghi lại hoặc xoá. **Không** lưu dữ liệu nhị phân audio vào `localStorage`.
- **`AC-10` (Cô lập tuyệt đối bản ghi nháp khỏi cổng học viên — `BR-AUDIO-01`):**
  **Trong khi** bài chưa công bố điểm (`grade === null`), **hệ thống phải** đảm bảo bản ghi âm nháp **tuyệt đối không xuất hiện** trong bất kỳ phản hồi API nào của cổng học viên (`GET /api/student/attempts/:attemptId`, `GET /api/student/attempts/:attemptId/detail`, `/api/student/history*`), và mọi truy cập trực tiếp vào endpoint tải/stream audio nhận xét phía học viên khi `grade === null` phải bị từ chối bằng HTTP `404`.
- **`AC-11` (Phân quyền chặt chẽ cho Trợ giảng `ta` và chống IDOR):**
  **Hệ thống phải** thực thi phân quyền thống nhất trên cả UI và mọi API endpoint đọc/ghi/xoá/stream audio nhận xét:
  1. Vai trò thuộc `canReviewGrade` (gồm `ta`, `teacher`, `class_teacher`, `admin`, `owner`) được phép ghi âm, nghe lại, ghi lại và xoá bản ghi **nháp** khi bài chưa chốt điểm (`grade === null`).
  2. Riêng `ta` (`!canPublishGrade`) **bị chặn** chốt trả bài (`POST /api/grading/:attemptId/grade` trả `403 GRADE_PUBLISH_FORBIDDEN`), và **khi bài đã chốt điểm (`grade !== null`)**, `ta` chỉ được nghe lại bản ghi âm ở chế độ chỉ đọc — mọi nút ghi âm/ghi lại/xoá bị ẩn hoặc khoá trên UI và mọi API sửa/tải lên/xoá audio nhận xét của `ta` khi `grade !== null` phải trả HTTP `403` (`GRADE_PUBLISH_FORBIDDEN`).
  3. Tài khoản `student` gọi API ghi/xoá audio phía giáo viên bị chặn (`401`/`403`); nhân sự thuộc `orgId` khác nhận `404`; người chưa đăng nhập nhận `401`.
- **`AC-12` (Không gây xung đột giả `409 E-selfomy-alignment-011` với Auto-save & Tương thích `Lưu nháp`):**
  **Khi** giáo viên hoặc trợ giảng tải lên, ghi lại hoặc xoá bản ghi âm nháp xen kẽ với việc kéo điểm 4 tiêu chí và gõ `#grade-feedback`, **hệ thống phải**:
  1. **Không** làm mất điểm số hoặc văn bản giáo viên đang nhập dở trong `GradeForm` (không remount `GradeForm`).
  2. **Không** gây lỗi xung đột phiên bản giả (`409 E-selfomy-alignment-011`) cho luồng `useGradingAutoSave` / `PATCH /api/grading/:attemptId/draft`.
  3. Khi người dùng bấm **"Khôi phục"** trên `GradingDraftRecoveryBanner` (khôi phục backup điểm/text từ `localStorage`), **không** xoá hay ghi đè bản ghi âm nháp đang có trên server.
  4. Nếu giáo viên chỉ mới có bản ghi âm nháp (chưa kéo điểm, chưa gõ text), trạng thái nháp vẫn được phản ánh rõ trên UI (bản ghi đã lưu nháp — chưa gửi học viên).
- **`AC-13` (Tương thích hoàn toàn với `✨ Gợi ý nhận xét AI` & `Speaking Transcript`):**
  **Khi** giáo viên sử dụng `AiCommentSuggester` (tạo gợi ý, bấm **Áp dụng** hoặc **Chèn thêm**) hoặc bấm **"Chèn vào nhận xét"** từ thẻ lỗi ngữ pháp / gợi ý ý tưởng của `SpeakingTranscriptPanel`, **hệ thống phải** chỉ cập nhật ô nhận xét văn bản `#grade-feedback` và **tuyệt đối không** xoá, không reset, không làm gián đoạn bản ghi âm nhận xét đang có hoặc đang phát. `POST /api/grading/:attemptId/suggest-comment` tiếp tục hoạt động bình thường trên điểm và ngữ cảnh văn bản hiện có.
- **`AC-14` (Cảnh báo rời trang & Chặn chốt điểm khi đang ghi hoặc đang tải lên):**
  **Trong khi** khối ghi âm đang ở trạng thái `recording` (đang thu), `uploading` (đang tải lên), `upload_error` (có bản ghi cục bộ chưa tải xong), hoặc có thay đổi audio chưa cập nhật ở bài đã chốt (`isPublished === true`), **hệ thống phải**:
  1. Kích hoạt cảnh báo xác nhận rời trang (`beforeunload` + router `useBlocker`) để tránh giáo viên vô tình đóng tab/đổi trang làm mất bản ghi.
  2. Vô hiệu hoá nút **"Gửi điểm" / "Cập nhật điểm"** (và **"Lưu nháp"**) trong lúc `recording`, `uploading` hoặc `upload_error`, kèm ghi chú ngắn giải thích (ví dụ *"Dừng ghi âm trước khi gửi điểm"* / *"Đang tải lên bản ghi âm…"* / *"Bản ghi âm chưa tải lên được — thử lại hoặc huỷ trước khi gửi điểm"*).

---

### Story 3 — Xác nhận Gửi điểm (`PublishGradeConfirmModal`) & Cập nhật Audio sau khi Đã công bố

> **Là** giáo viên đứng lớp (`canPublishGrade`), **tôi muốn** xem trước chính xác cả nhận xét giọng nói lẫn văn bản trong hộp thoại xác nhận trước khi gửi, và sau khi đã trả bài vẫn có thể bổ sung, ghi lại hoặc gỡ bỏ bản ghi âm nhận xét một cách an toàn mà không làm học viên nghe bản dở dang trước khi tôi bấm **"Cập nhật điểm"**, **để** mọi thay đổi gửi tới học viên đều được kiểm soát chặt chẽ.

#### Acceptance Criteria (Story 3)

- **`AC-15` (Hộp thoại `PublishGradeConfirmModal` phản ánh chính xác cả 4 tổ hợp nhận xét):**
  **Khi** giáo viên bấm **"Gửi điểm"** hoặc **"Cập nhật điểm"** để mở `PublishGradeConfirmModal`, **hệ thống phải** hiển thị mục **Nhận xét cho học viên** theo đúng 4 tổ hợp tại Mục 1.5:
  - **(a) Chỉ text:** hiển thị nội dung văn bản (cuộn được khi dài), không hiển thị khối audio.
  - **(b) Chỉ ghi âm:** hiển thị khối tóm tắt/nghe kiểm tra bản ghi âm nhận xét kèm thời lượng `mm:ss` (ví dụ nhãn *"Nhận xét bằng giọng nói · 01:24"* + trình phát nhỏ nếu sẵn sàng), và **không** hiển thị dòng *"Chưa có nhận xét tổng cho học viên."*.
  - **(c) Cả ghi âm và text:** hiển thị **cả 2 rõ ràng, tách bạch** — khối bản ghi âm nhận xét (kèm thời lượng) **VÀ** toàn bộ nội dung nhận xét văn bản.
  - **(d) Không có cả 2:** hiển thị dòng *"Chưa có nhận xét tổng cho học viên."* như hiện tại và vẫn cho phép xác nhận gửi/cập nhật điểm.
- **`AC-16` (Chốt điểm lần đầu chuyển bản ghi âm nháp sang công bố nguyên tử):**
  **Khi** giáo viên xác nhận **"Xác nhận gửi điểm"** (`POST /api/grading/:attemptId/grade`), **hệ thống phải** chốt công bố đồng bộ điểm 4 tiêu chí, nhận xét văn bản, và bản ghi âm nhận xét hiện có (nếu có) thành kết quả chính thức của học viên. Nếu yêu cầu thất bại (lỗi mạng, `409 E-selfomy-alignment-011`, `5xx`), **hệ thống không được** làm mất bản ghi âm nháp hiện có của giáo viên.
- **`AC-17` (Thêm mới hoặc Ghi lại audio sau khi đã công bố — Cơ chế Staging an toàn):**
  **Khi** giáo viên (`canPublishGrade`) mở một bài **đã công bố điểm** (`isPublished === true`) rồi ghi âm thêm mới (bài cũ chưa có audio) hoặc bấm **"Ghi lại"** để thay thế bản ghi cũ (Audio v1 → Audio v2):
  1. Bản ghi mới (Audio v2) được lưu ở vùng **tạm chờ cập nhật (staged)**, hiển thị nhãn trạng thái rõ ràng cho giáo viên (ví dụ *"Bản ghi mới — bấm 'Cập nhật điểm' để gửi cho học viên"*) kèm nút **"Hoàn tác về bản cũ"** (nếu trước đó đã có Audio v1).
  2. **Trước khi** giáo viên bấm **"Cập nhật điểm"** và xác nhận trong modal, **học viên tuyệt đối vẫn chỉ nghe Audio v1** (hoặc chưa thấy audio nếu bài trước đó không có audio).
  3. **Khi** giáo viên xác nhận **"Xác nhận cập nhật"**, hệ thống chuyển kết quả chính thức sang Audio v2 một cách nhất quán; học viên mở/tải lại trang sẽ nghe ngay Audio v2.
- **`AC-18` (Xoá audio sau khi đã công bố — Chờ xác nhận "Cập nhật điểm"):**
  **Khi** giáo viên (`canPublishGrade`) bấm **"Xoá"** bản ghi âm trên bài **đã công bố điểm** (`isPublished === true`) và xác nhận muốn gỡ trong bước xác nhận xoá:
  1. Khối ghi âm chuyển sang trạng thái chờ gỡ (`pending_delete`), thông báo rõ *"Bản ghi âm sẽ bị gỡ khỏi kết quả học viên sau khi bạn bấm 'Cập nhật điểm'"*, kèm nút **"Hoàn tác"** (khôi phục lại Audio v1) và nút **"Ghi âm mới"**.
  2. **Trước khi** giáo viên xác nhận **"Xác nhận cập nhật"**, **học viên vẫn nghe bình thường Audio v1**.
  3. **Khi** giáo viên xác nhận **"Xác nhận cập nhật"**, bản ghi âm bị gỡ khỏi kết quả chính thức; học viên không còn thấy trình phát audio nữa (nếu còn text thì chuyển sang tổ hợp (a), nếu không còn text thì chuyển sang tổ hợp (d)).
- **`AC-19` (Huỷ / Rời trang khi chưa "Cập nhật điểm" bảo toàn nguyên vẹn bản cũ):**
  **Nếu** trên bài đã công bố, giáo viên đã ghi bản mới (Audio v2) hoặc đánh dấu xoá Audio v1, nhưng sau đó bấm **"Huỷ"** ở `PublishGradeConfirmModal`, tải lại trang, hoặc rời trang mà **không** xác nhận **"Cập nhật điểm"**, **hệ thống phải** giữ nguyên kết quả đã công bố (Audio v1) trên máy chủ cho học viên. (Khi giáo viên mở lại trang chấm sau reload, giao diện hiển thị đúng bản Audio v1 đang công bố để tránh nhầm lẫn với dữ liệu thực tế học viên đang thấy.)
- **`AC-20` (Ghi chú rõ thay đổi audio trong `PublishGradeConfirmModal` khi cập nhật):**
  **Khi** `PublishGradeConfirmModal` mở ở chế độ `isUpdate === true` và có sự thay đổi về audio so với bản đang công bố (thêm mới / thay thế bản mới / gỡ bỏ bản cũ), **hệ thống phải** thể hiện trạng thái cập nhật đó rõ ràng (ví dụ *"Nhận xét bằng giọng nói (bản mới) · 01:15"* hoặc *"Đã gỡ nhận xét bằng giọng nói"*), giúp giáo viên kiểm tra đúng trước khi ghi đè kết quả học viên.

---

### Story 4 — Hiển thị 4 Tổ hợp Nhận xét & Phát Audio Đa thiết bị trên Toàn bộ Cổng Học viên

> **Là** học viên xem lại bài Writing hoặc Speaking đã được giáo viên chấm điểm, **tôi muốn** nghe trực tiếp nhận xét bằng giọng nói của giáo viên — và đọc song song đầy đủ nhận xét văn bản nếu giáo viên có viết thêm — trên cả máy tính lẫn điện thoại ở mọi màn hình xem điểm, **để** tiếp thu trọn vẹn góp ý của giáo viên.

#### Acceptance Criteria (Story 4)

- **`AC-21` (Hiển thị đúng 4 tổ hợp trên `AttemptGradeCard` — Trang Kết quả & Chi tiết Hybrid):**
  **Khi** học viên xem bài đã được giáo viên chấm điểm trên `AttemptGradeCard` (`apps/student/src/components/quiz/attempt-grade-card.tsx`) — áp dụng cho tất cả nhánh:
  - Trang kết quả Speaking `/learn/quizzes/attempt/$attemptId` (`scrollable={false}`),
  - Trang kết quả Writing chia 2 khung (`scrollable={true}`) và không chia khung (`scrollable={false}`),
  - Phần Writing của bài hybrid trên `/learn/quizzes/attempt/$attemptId/detail`,
  **hệ thống phải** hiển thị chính xác cả 4 tổ hợp tại Mục 1.5; đặc biệt khi **có cả ghi âm và text (tổ hợp c)**, **bắt buộc hiển thị cả 2 rõ ràng, tách bạch** trong cùng mục Nhận xét (trình phát **Nhận xét bằng giọng nói** kèm thời lượng `mm:ss` **VÀ** nội dung **Nhận xét bằng văn bản** plain-text an toàn không `dangerouslySetInnerHTML`, giữ nguyên xuống dòng).
- **`AC-22` (Hiển thị đúng 4 tổ hợp trên `WritingReview` — Lịch sử `/history`):**
  **Khi** học viên mở **"Xem nhận xét"** trên một dòng bài Writing hoặc hybrid Writing đã chấm trong Lịch sử (`/history`, `HistoryList` → `WritingReview`), **hệ thống phải** hiển thị chính xác cả 4 tổ hợp nhận xét (a, b, c, d):
  - Tổ hợp **(b) Chỉ ghi âm**: hiển thị trình phát nhận xét bằng giọng nói; **không** hiển thị dấu ngoặc kép rỗng `“”`.
  - Tổ hợp **(c) Cả ghi âm và text**: hiển thị **đồng thời cả trình phát nhận xét bằng giọng nói lẫn đoạn nhận xét văn bản** rõ ràng, không tràn khung.
  - Tổ hợp **(a) Chỉ text** và **(d) Không có cả 2**: giữ hành vi gọn sạch như hiện tại.
- **`AC-23` (Phân biệt rõ ràng với "Bài nói của bạn" trên màn kết quả Speaking & Tránh phát chồng):**
  **Khi** học viên xem kết quả bài **Speaking** có cả bài nói học viên đã nộp (`QuizMediaPlayer`) và nhận xét giọng nói của giáo viên (`AttemptGradeCard`), **hệ thống phải** đặt tiêu đề/nhãn rõ ràng để học viên phân biệt ngay (ví dụ *"Bài nói của bạn"* vs *"Nhận xét bằng giọng nói của giáo viên"*). **Khi** học viên bấm phát một trong hai trình phát, khuyến nghị/yêu cầu tạm dừng trình phát còn lại để tránh 2 luồng tiếng chạy chồng lên nhau.
- **`AC-24` (Tương thích phát âm thanh Desktop & Mobile — Chrome, Safari macOS, iOS Safari, Edge, Firefox):**
  **Hệ thống phải** đảm bảo bản ghi âm nhận xét phát được ổn định trên cả Desktop và Mobile (bao gồm Chrome, Edge, Firefox, Safari macOS và iOS Safari):
  1. Phía ghi âm ưu tiên định dạng có độ tương thích phát chéo cao nhất được trình duyệt hỗ trợ (ưu tiên `audio/mp4` / AAC khi `MediaRecorder.isTypeSupported` hỗ trợ, fallback `audio/webm;codecs=opus` / `audio/webm` / `audio/ogg`).
  2. Endpoint phát/stream audio nhận xét phía server phải trả đúng `Content-Type`, hỗ trợ HTTP `Range` (`Accept-Ranges: bytes`, `206 Partial Content`, `Content-Range`) — bắt buộc để Safari/iOS phát & tua được — cùng `Cache-Control: private, no-store` (hoặc revalidation an toàn) để cập nhật bản ghi mới không bị kẹt cache cũ.
  3. Nếu trình duyệt học viên vẫn không giải mã được codec, trình phát phải hiện thông báo thân thiện kèm liên kết/nút tải file audio về thiết bị (giống `QuizMediaPlayer`).
- **`AC-25` (Bảo mật & Quyền truy cập Audio Nhận xét phía Học viên):**
  **Khi** có yêu cầu tải/stream audio nhận xét từ cổng học viên (ví dụ `GET /api/student/attempts/:attemptId/grade-feedback-audio`), **hệ thống phải** xác thực đầy đủ:
  - Phiên học viên hợp lệ (`401` nếu chưa đăng nhập/hết hạn);
  - Attempt thuộc đúng `studentId` và `orgId` của học viên đang đăng nhập (`404` nếu của người khác hoặc org khác — chống IDOR);
  - Bài đã nộp và **đã công bố điểm** (`gradedAt !== null && gradeScores !== null`) và không thuộc trường hợp legacy bị ẩn điểm lớp Giao tiếp (`404` nếu chưa chốt điểm hoặc chưa có audio công bố).
- **`AC-26` (Xử lý lỗi tải audio êm ái phía Học viên):**
  **Nếu** quá trình tải audio nhận xét phía học viên thất bại do rớt mạng hoặc thiếu object trên R2, **hệ thống phải** hiển thị thông báo lỗi gọn bằng tiếng Việt ngay tại vị trí trình phát kèm nút **"Thử lại"**, **không** làm lỗi trang kết quả và vẫn hiển thị đầy đủ điểm số, bảng tiêu chí, highlight bài viết và nhận xét văn bản (nếu có).
- **`AC-27` (Tương thích ngược Bài cũ & Wire Contract `.strict()`):**
  **Đối với** mọi bài đã chấm từ trước khi tính năng ra mắt (không có audio nhận xét), **hệ thống phải** giữ nguyên hành vi hiển thị và không phát sinh lỗi parse hoặc gọi request audio thừa. Mọi trường dữ liệu mới trên wire contract (`QuizAttemptGrade`, `TeacherSubmission`, `QuizAttemptSummary`, `QuizAttemptDetail`) phải tuân thủ nguyên tắc tương thích ngược (chỉ gửi key audio khi bài thực sự có audio nhận xét, tránh làm vỡ `.strict()` trên bundle cũ trong lúc rolling deploy giữa `serverWorker` và `lmsWorker`).

---

## Phần 3: Tổng hợp Edge Cases, Ma trận Phân quyền, Ghi chú Đồng bộ & Tiêu chí Nghiệm thu

### 3.1 Bảng tổng hợp Edge Cases (`EC-01` .. `EC-20`)

| Mã | Tình huống biên (Edge Case) | Điều kiện kích hoạt | Hành vi mong đợi (UI & API/DB) | AC liên kết |
| :--- | :--- | :--- | :--- | :--- |
| `EC-01` | **Từ chối quyền Micro** | Người dùng bấm Block/Deny (`NotAllowedError`) khi trình duyệt hỏi quyền Micro | Hiển thị hướng dẫn tiếng Việt cách bật lại quyền Micro trong trình duyệt + nút thử lại; không khoá nhập điểm/nhận xét text; giữ nguyên bản ghi cũ nếu đang bấm "Ghi lại". | `AC-02`, `AC-06` |
| `EC-02` | **Không có Micro hoặc Micro đang bận** | Máy không gắn mic (`NotFoundError`) hoặc app khác chiếm quyền (`NotReadableError`) | Thông báo lỗi rõ nguyên nhân; dừng mượt về trạng thái trước đó; chấm điểm và nhận xét text vẫn hoạt động bình thường. | `AC-02`, `AC-06` |
| `EC-03` | **Trình duyệt không hỗ trợ `MediaRecorder` / không phải HTTPS / In-app WebView** | `typeof MediaRecorder !== "function"` hoặc thiếu `navigator.mediaDevices.getUserMedia` | Hiển thị thông báo nhẹ *"Trình duyệt không hỗ trợ ghi âm trực tiếp — bạn vẫn có thể nhập nhận xét bằng văn bản"* thay vì nút ghi lỗi; tuyệt đối không crash `GradeForm`. | `AC-01`, `AC-24` |
| `EC-04` | **Mất mạng / 5xx / timeout khi upload audio** | Rớt mạng hoặc server trả `5xx`/timeout ngay sau khi dừng ghi | **Giữ nguyên audio Blob trong bộ nhớ** để giáo viên nghe lại được; hiện lỗi rõ + nút **"Thử tải lên lại"** + nút **"Huỷ bản ghi này"**; khoá nút Gửi/Cập nhật điểm tới khi tải lên xong hoặc huỷ. | `AC-09`, `AC-14` |
| `EC-05` | **Hết phiên đăng nhập (`401`) khi ghi/upload/xoá/phát audio** | Cookie phiên hết hạn trong lúc thao tác audio ở cổng GV hoặc HV | Kích hoạt luồng `reauth()` chuẩn của ứng dụng, không treo trạng thái loading vô hạn. | `AC-11`, `AC-25` |
| `EC-06` | **Rời trang / đóng tab / chuyển route khi đang ghi âm hoặc chưa cập nhật** | Giáo viên bấm Back, click link khác hoặc đóng tab khi `recording`, `uploading`, `upload_error`, hoặc có staged audio chưa "Cập nhật điểm" | Bật xác nhận rời trang (`beforeunload` + `useBlocker`); nếu đồng ý rời trang thì lập tức `track.stop()` tất cả `MediaStreamTrack`, `abort()` request upload đang chạy, và `URL.revokeObjectURL`. | `AC-08`, `AC-14`, `AC-19` |
| `EC-07` | **Ghi âm chạm mốc tối đa `5 phút` (`05:00`)** | Đồng hồ ghi âm đạt đúng `300 giây` | Cảnh báo nhẹ từ `04:30`; đến `05:00` tự động dừng ghi, tắt micro, giữ nguyên vẹn đoạn ghi `05:00` chuyển sang tải lên/nghe lại kèm thông báo đã đạt giới hạn tối đa. | `AC-03` |
| `EC-08` | **Bản ghi quá ngắn (`< 1 giây`) hoặc Blob rỗng (`0 bytes`)** | Nhấn Dừng ngay lập tức sau Bắt đầu hoặc lỗi driver thu âm | Không gọi API upload; báo *"Bản ghi quá ngắn (tối thiểu 1 giây)"*; khôi phục nguyên bản ghi trước đó (nếu đang "Ghi lại"). | `AC-04`, `AC-06` |
| `EC-09` | **File vượt `15 MB` hoặc giả mạo Content-Type** | Request upload `> 15.728.640` bytes hoặc payload không khớp magic bytes audio | Server chặn `413`/`400`, không ghi R2 và không sửa DB; UI báo lỗi rõ, giữ nguyên bản ghi cũ. | `AC-04` |
| `EC-10` | **Bấm "Ghi lại" rồi bấm "Huỷ" giữa chừng** | Đã có bản ghi (nháp hoặc đã công bố) → bấm "Ghi lại" → bấm "Huỷ" | Huỷ luồng ghi mới, tắt micro, **giữ nguyên bản ghi cũ** mà không cần ghi lại từ đầu. | `AC-06` |
| `EC-11` | **Bài đã chốt: sửa/thêm/xoá audio nhưng huỷ hoặc reload chưa bấm "Cập nhật điểm"** | `isPublished === true`, GV ghi bản mới hoặc đánh dấu xoá rồi đóng modal / F5 / rời trang | Bản công bố trên server giữ nguyên không đổi; học viên tiếp tục nghe bản cũ (hoặc chưa thấy audio nếu bài cũ không có); GV reload thấy đúng bản đang công bố. | `AC-17`, `AC-18`, `AC-19` |
| `EC-12` | **Trợ giảng (`ta`) thao tác trước & sau khi bài chốt** | Tài khoản `role = "ta"` mở bài `grade === null` vs `grade !== null` | Khi `grade === null`: TA ghi âm/nghe lại/ghi lại/xoá nháp được, nút Gửi điểm bị khoá (`403`). Khi `grade !== null`: TA chỉ nghe ở chế độ read-only, mọi API ghi/xoá audio trả `403`. | `AC-11` |
| `EC-13` | **Chống rò rỉ nháp & IDOR phía học viên / org khác** | HV gọi API audio khi `grade === null`, gọi bài HV khác, hoặc nhân sự org khác gọi API | Trả `404` (hoặc `401`/`403` đúng chuẩn phân quyền); tuyệt đối không lộ URL/key R2 hay nội dung bản ghi nháp. | `AC-10`, `AC-11`, `AC-25` |
| `EC-14` | **Phát audio trên iOS Safari / Mobile `375×812` & Writing Split-Screen sticky** | HV mở bài trên iPhone Safari, Chrome Android, hoặc Writing chia 2 khung Desktop | Server hỗ trợ `Range`/`206` cho Safari tua/phát; fallback link tải nếu codec không hỗ trợ; player gọn trong card `scrollable` sticky & bảng `/history` `WritingReview`, không tràn ngang, nút chạm ≥ 44px. | `AC-21`, `AC-22`, `AC-24` |
| `EC-15` | **Bài cũ đã chấm trước khi có tính năng** | Attempt đã chấm từ trước không có metadata audio trong DB | Cổng HV và GV hoạt động bình thường không lỗi, không gọi request audio 404, không vỡ `.strict()` client cũ; GV mở bài cũ vẫn có thể ghi âm bổ sung và bấm "Cập nhật điểm". | `AC-17`, `AC-27` |
| `EC-16` | **Phát chồng audio trên bài Speaking (cả GV & HV)** | GV bấm ghi âm khi đang mở `SubmissionMediaPlayer`; hoặc HV mở đồng thời bài nói & nhận xét GV | Bắt đầu ghi âm tự động dừng trình phát media đang chạy trên trang chấm; phía HV phân biệt rõ nhãn *"Bài nói của bạn"* vs *"Nhận xét bằng giọng nói của giáo viên"* và tự dừng player còn lại khi bấm phát. | `AC-08`, `AC-23` |
| `EC-17` | **Dùng `✨ Gợi ý nhận xét AI`, `Speaking Transcript` & Auto-save cùng lúc có audio** | GV bấm Áp dụng/Chèn thêm AI comment, bấm "Chèn vào nhận xét", hoặc khôi phục backup `localStorage` | Chỉ tác động lên text `#grade-feedback` và điểm số; **không** xoá/reset audio nhận xét; upload/xoá audio nháp **không** gây lỗi xung đột giả `409 E-selfomy-alignment-011`. | `AC-12`, `AC-13` |
| `EC-18` | **Thiếu object audio trên R2 hoặc rớt mạng khi học viên nghe** | Object bị xoá/lỗi R2 (`404`/`5xx`) hoặc HV mất mạng lúc bấm nghe | Trình phát hiển thị thông báo lỗi nhẹ + nút **"Thử lại"**, không làm vỡ trang kết quả, giữ nguyên điểm số và nhận xét text. | `AC-26` |
| `EC-19` | **Chuyển liên tiếp giữa nhiều bài chấm / nhiều dòng Lịch sử (SPA navigation)** | GV chấm bài A xong chuyển sang bài B; HV mở rồi đóng liên tiếp nhiều dòng `WritingReview` | Reset sạch state ghi âm & revoke toàn bộ `ObjectURL` cũ khi `attemptId` đổi hoặc component unmount; tuyệt đối không lộ audio của bài A trên bài B. | `AC-05`, `AC-22` |
| `EC-20` | **Bấm Gửi điểm / Cập nhật điểm trong lúc đang ghi âm hoặc đang upload** | GV chưa dừng ghi hoặc file vừa dừng đang upload lên server | Nút **"Gửi điểm" / "Cập nhật điểm"** và **"Lưu nháp"** bị vô hiệu hoá kèm chỉ dẫn rõ; tránh chốt điểm thiếu audio vừa thu. | `AC-14` |

---

### 3.2 Ma trận Phân quyền (RBAC & Ranh giới Dữ liệu)

| Hành động / API | `owner`, `admin`, `teacher`, `class_teacher` | `ta` (Trợ giảng) | `student` (Học viên) | Nhân sự org khác / Chưa đăng nhập |
| :--- | :--- | :--- | :--- | :--- |
| Ghi âm, nghe lại, ghi lại, xoá audio **nháp** (`grade === null`) | **Được phép** | **Được phép** | **Bị chặn** (`401`/`403`; API HV trả `404` & không chứa dữ liệu nháp — `BR-AUDIO-01`) | **Bị chặn** (`401` / `404`) |
| Mở `PublishGradeConfirmModal` & Chốt trả bài (`POST /grade`) | **Được phép** (`canPublishGrade`) | **Bị chặn (`403 GRADE_PUBLISH_FORBIDDEN`)** | **Bị chặn** | **Bị chặn** |
| Nghe lại audio nhận xét đã công bố (`grade !== null`) | **Được phép** | **Được phép (chỉ đọc)** | **Được phép** *(chỉ bài của chính mình thuộc đúng org, khi đã công bố)* | **Bị chặn** (`401` / `404`) |
| Thêm / Ghi lại / Xoá audio nhận xét sau khi đã công bố (`grade !== null`) & **"Cập nhật điểm"** | **Được phép** *(staged trước khi xác nhận "Cập nhật điểm")* | **Bị chặn** (UI chỉ đọc; API trả `403 GRADE_PUBLISH_FORBIDDEN`) | **Bị chặn** (`401`/`403`) | **Bị chặn** (`401` / `404`) |

---

### 3.3 Ghi chú Đồng bộ Thiết kế gửi Khoa (`tech-spec.md`) & Linh (`ux-spec.md`)

1. **Gửi Khoa (System Architect — `tech-spec.md`):**
   - **Tách rạch ròi Audio Nháp/Staged vs Audio Đã công bố:** Đảm bảo 2 bất biến cốt lõi: (i) khi `grade === null`, audio nháp không bao giờ lộ qua `/api/student/*` (`BR-AUDIO-01`); (ii) khi `grade !== null`, việc thêm/ghi lại/xoá audio phải ở trạng thái staged (hoặc chỉ commit khi `POST /api/grading/:attemptId/grade` thành công), nên nếu GV huỷ/reload thì học viên vẫn nghe nguyên bản cũ. Dọn rác object R2 cũ/mồ côi an toàn sau khi commit thành công hoặc khi huỷ.
   - **Cô lập `ai_grading_draft.version`:** Thao tác upload/xoá audio nháp không được làm hỏng optimistic locking (`409 E-selfomy-alignment-011`) của `useGradingAutoSave` trong `GradeForm`.
   - **Tương thích Safari/iOS & Rolling Deploy:** Hỗ trợ HTTP `Range` (`206 Partial Content`, `Accept-Ranges: bytes`) trên cả endpoint stream phía giáo viên lẫn phía học viên; kiểm tra magic bytes audio server-side; trên wire contract (`QuizAttemptGrade` / `TeacherSubmission` / `QuizAttemptSummary` / `QuizAttemptDetail`), **chỉ đính kèm field audio khi thực sự có bản ghi** để giữ tương thích `.strict()` khi rolling deploy.
   - **Lớp Giao tiếp chấm legacy IELTS:** Tôn trọng logic ẩn `teacherGrade` hiện có tại `apps/server/src/routes/student.ts` (khi `classType === "communication" && gradeScale !== "communication_100"` thì endpoint audio phía học viên cũng trả `404`).
   - **`AttemptGradeCard` prop:** Hiện `AttemptGradeCard` chưa nhận `attemptId` — cần truyền `attemptId` (hoặc callback/URL tải audio) tại đủ 4 nơi gọi trong `$attemptId.tsx` (3 chỗ) và `$attemptId.detail.tsx` (1 chỗ).
2. **Gửi Linh (UX Designer — `ux-spec.md`):**
   - **4 tổ hợp hiển thị rõ ràng:** Thiết kế phân cấp thị giác rõ giữa **Nhận xét bằng giọng nói** và **Nhận xét bằng văn bản** khi hiển thị đồng thời cả 2 (tổ hợp `c`) trong cả 4 bề mặt: `GradeForm`, `PublishGradeConfirmModal`, `AttemptGradeCard` (kể cả chế độ `scrollable` sticky của Writing), và `WritingReview` (inline trong bảng `/history`).
   - **Tránh trùng chữ/nhãn trên Speaking:** Phân biệt trực quan giữa **"Bài nói của bạn"** và **"Nhận xét bằng giọng nói của giáo viên"** ở cổng học viên.
   - **Trạng thái rõ ràng trong `GradeForm`:** Đặc biệt thiết kế gọn nhẹ các trạng thái `recording` (có cảnh báo `≤ 30s`), `uploading`, `upload_error` (cho nghe lại + thử lại + huỷ), `staged` (bài đã chốt có bản ghi mới chờ "Cập nhật điểm"), `pending_delete` (chờ gỡ kèm nút Hoàn tác), và `read-only` cho `ta` khi bài đã chốt.

---

### 3.4 Tiêu chí Kiểm thử & Nghiệm thu E2E

1. **Unit & Contract Tests:**
   - Schema validate metadata audio nhận xét (duration `1..300s`, size `<= 15 MB`, MIME allowlist, backward-compatible optional field với `.strict()`).
   - Helper chọn MIME `MediaRecorder` tương thích đa trình duyệt & state machine của `AudioFeedbackRecorder` (`idle → recording → uploading → ready`, auto-stop `300s`, `< 1s` reject, huỷ khi ghi lại giữ nguyên bản cũ, `upload_error` retry/discard, `pending_delete` + undo).
2. **Server Integration Tests:**
   - Upload / stream (có HTTP `Range` `206`) / delete audio nháp khi `grade === null` cho cả Writing, Speaking, hybrid Writing, `assignment` & `practice`, `ielts` & `communication_100`.
   - `BR-AUDIO-01`: xác minh `/api/student/attempts/:id`, `/detail` và endpoint stream audio phía học viên trả không có audio / `404` khi `grade === null`.
   - Luồng chốt điểm (`POST /grade`) promote audio nháp sang công bố; luồng cập nhật sau chốt (thêm / ghi lại / xoá) giữ nguyên bản cũ cho học viên tới khi `POST /grade` xác nhận; huỷ không đổi bản công bố.
   - Không gây xung đột giả `409 E-selfomy-alignment-011` khi thao tác audio xen kẽ `PATCH /draft` và `POST /grade`.
   - Ma trận RBAC & IDOR đầy đủ (`teacher`/`owner`/`admin`/`class_teacher` vs `ta` trước & sau publish vs `student` vs org khác vs chưa đăng nhập), cùng reject file `> 15 MB` và MIME giả mạo.
3. **Web & Student Component Tests:**
   - `GradeForm`: đủ 4 tổ hợp, đầy đủ trạng thái ghi/nghe/ghi lại/xoá/lỗi mic/không hỗ trợ `MediaRecorder`/mất mạng upload, tương thích `AiCommentSuggester` & `appendFeedbackRef` (`SpeakingTranscriptPanel`), chặn Gửi/Cập nhật khi đang ghi/upload, read-only cho `ta` khi `isPublished`.
   - `PublishGradeConfirmModal`: kiểm tra đủ 4 tổ hợp `(a)` Chỉ text, `(b)` Chỉ ghi âm (KHÔNG hiện *"Chưa có nhận xét tổng cho học viên."*), `(c)` Cả ghi âm & text (hiện rõ cả 2), `(d)` Không có cả 2, và trạng thái cập nhật (bản mới / đã gỡ).
   - `AttemptGradeCard` (cả `scrollable={false}` và `scrollable={true}`) & `WritingReview`: kiểm tra đủ 4 tổ hợp (đặc biệt tổ hợp `(b)` không hiện `“”` và tổ hợp `(c)` hiển thị đồng thời cả trình phát audio + text), trạng thái lỗi tải audio + nút Thử lại, và bài cũ không có audio.
4. **Kịch bản Nghiệm thu E2E (Spec lẻ trên Playwright với mock `MediaRecorder` / audio fixture xác định):**
   - **Luồng 1 (Tổ hợp c — Cả ghi âm + text, Speaking & Writing):** GV mở `/grading/$attemptId` → ghi âm nhận xét + nhập text (hoặc chèn từ AI/Transcript) → reload kiểm tra bản nháp còn nguyên → kiểm tra phía HV chưa thấy điểm/audio (`BR-AUDIO-01`) → GV bấm **"Gửi điểm"**, xác minh `PublishGradeConfirmModal` hiển thị đủ cả audio lẫn text → xác nhận → HV mở `/learn/quizzes/attempt/$attemptId` (và `/history` `WritingReview` đối với Writing; `/detail` đối với hybrid Writing) thấy & phát được **cả audio lẫn text**.
   - **Luồng 2 (Tổ hợp b — Chỉ ghi âm & Tổ hợp a/d):** GV chấm bài chỉ có ghi âm (text trống) → modal xác nhận không báo thiếu nhận xét → chốt điểm → HV thấy trình phát audio sạch (không khối text rỗng). Kiểm tra thêm bài cũ không có audio (tổ hợp a & d) vẫn hiển thị bình thường.
   - **Luồng 3 (Cập nhật sau công bố & Huỷ giữa chừng):** Trên bài đã chốt, GV bấm **"Ghi lại"** tạo Audio v2 nhưng **chưa** bấm Cập nhật (hoặc bấm Huỷ modal) → xác minh HV vẫn nghe Audio v1 → GV bấm **"Cập nhật điểm"** → xác minh HV nghe Audio v2 → GV bấm **"Xoá"** audio + xác nhận **"Cập nhật điểm"** → xác minh HV không còn thấy audio.
   - **Luồng 4 (Phân quyền Trợ giảng `ta`):** TA ghi âm nháp trên bài chưa chốt thành công, nút Gửi điểm bị khoá; sau khi GV chốt điểm, TA mở lại thấy chế độ chỉ đọc (không có quyền ghi lại/xoá).
   - **Luồng 5 (Edge cases & Responsive 3 viewport):** Từ chối quyền Micro / không hỗ trợ `MediaRecorder` vẫn chấm tay bình thường; kiểm tra giao diện sạch đẹp, không tràn ngang trên cả 3 viewport (`1440×900`, `768×1024`, `375×812`) ở cả cổng giáo viên lẫn cổng học viên.

---

### 3.5 Định nghĩa Done (Definition of Done)

Tính năng được xem là hoàn thành khi đạt toàn bộ điều kiện sau:

1. Đáp ứng 100% tiêu chí chấp nhận `AC-01` .. `AC-27`, đủ 4 tổ hợp nhận xét (a, b, c, d) và toàn bộ 20 Edge Cases `EC-01` .. `EC-20` trên Writing, Speaking, hybrid Writing, bài giao lớp & tự luyện, thang IELTS 0–9 & Giao tiếp 0–100.
2. Xác minh bằng test tự động: `BR-AUDIO-01` (không rò rỉ bản nháp/staged sang học viên), phân quyền `ta` trước/sau chốt điểm, tương thích `AiCommentSuggester` + `SpeakingTranscriptPanel` + `useGradingAutoSave`, và không hồi quy bài cũ đã chấm.
3. Đạt toàn bộ gate kỹ thuật của repo:
   - `pnpm exec biome check .` sạch lỗi.
   - `pnpm check-types` pass toàn workspace.
   - `pnpm test` (unit + integration) pass đầy đủ.
   - Spec E2E lẻ liên quan pass ở local kèm Proof of Test (POT) và ảnh chụp kiểm tra 3 viewport (`1440×900`, `768×1024`, `375×812`) trên cả cổng giáo viên lẫn cổng học viên (không chạy full E2E suite ở local).
