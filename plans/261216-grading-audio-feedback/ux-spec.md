# Đặc tả UX/UI — Nhận xét ghi âm khi chấm bài Speaking & Writing (hiển thị đồng thời với nhận xét văn bản)

> **Worktree:** `/data/projects/teacher-os-feat-grading-audio-feedback` (nhánh `feat/grading-audio-feedback` từ `origin/develop` @ `ab1efd30`)  
> **Phạm vi tài liệu:** Đặc tả thiết kế giao diện, bố cục, máy trạng thái, xử lý lỗi Micro/Upload/Playback, cảnh báo bảo vệ, copy tiếng Việt, Light/Dark tokens, responsive, accessibility và bảng `data-testid` chuẩn hóa cho cả **cổng giáo viên** (`GradeForm`, `PublishGradeConfirmModal`) và **cổng học viên** (`AttemptGradeCard`, `WritingReview`).  
> **Tài liệu liên kết:** `plans/261216-grading-audio-feedback/po-spec.md` (`AC-01` .. `AC-27`, `EC-01` .. `EC-20`).  
> **Nguồn tham chiếu hệ thống đã khảo sát:**
> - Design system & checklist: `DESIGN.md`, `REVIEW.md`, `packages/ui/src/styles/globals.css`, `packages/ui/src/components/badge.tsx`, `packages/ui/src/components/web-kit/button.tsx`, `packages/ui/src/components/web-kit/field.tsx`
> - Cổng giáo viên: `apps/web/src/routes/_auth/grading/$attemptId.tsx`, `apps/web/src/components/grading/grade-form.tsx`, `apps/web/src/components/grading/grade-form.test.tsx`, `apps/web/src/components/grading/publish-grade-confirm-modal.tsx`, `apps/web/src/components/grading/publish-grade-confirm-modal.test.tsx`, `apps/web/src/components/grading/submission-media-player.tsx`, `apps/web/src/components/grading/ai-comment-suggester.tsx`, `apps/web/src/components/grading/grading-auto-save-status.tsx`, `apps/web/src/hooks/use-grading-auto-save.ts`, `apps/web/src/components/ui/modal.tsx`
> - Cổng học viên: `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx`, `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx`, `apps/student/src/components/quiz/attempt-grade-card.tsx`, `apps/student/src/components/quiz/attempt-grade-card.test.tsx`, `apps/student/src/components/quiz/quiz-media-player.tsx`, `apps/student/src/components/history/writing-review.tsx`, `apps/student/src/components/history/writing-review.test.tsx`, `apps/student/src/components/history/history-list.tsx`, `apps/student/src/components/placement/placement-speaking-step.tsx`

---

## 0. Tổng quan, Phạm vi, Ràng buộc tương thích & Đồng bộ kiến trúc

### 0.1. Phạm vi áp dụng & 4 bề mặt giao diện
- **Đối tượng bài nộp áp dụng:** Tất cả bài chấm tay **Speaking** và **Writing** (`status === "submitted"`), bao gồm:
  - Bài giao theo lớp (`mode = "assignment"`) và bài tự luyện (`mode = "practice"`, kể cả đề nhiều phần `promptParts`).
  - Phần **Writing** của bài kết hợp (**Hybrid**) trên cả trang kết quả lẫn `/learn/quizzes/attempt/$attemptId/detail`.
  - Cả 2 thang điểm hiện hành: **IELTS (`ielts`, Band 0–9)** và **Giao tiếp (`communication_100`, thang điểm 0–100)**.
- **4 bề mặt thiết kế trong đặc tả này:**
  1. **Cổng giáo viên — `GradeForm` (`/grading/$attemptId`):** bổ sung subcomponent `FeedbackAudioRecorder` bên trong vùng **"Nhận xét cho học viên"**.
  2. **Cổng giáo viên — `PublishGradeConfirmModal`:** hiển thị đầy đủ nhận xét ghi âm (thời lượng + nghe thử + trạng thái cập nhật) đồng thời với nhận xét văn bản.
  3. **Cổng học viên — `AttemptGradeCard`:** cả chế độ thường (`scrollable={false}` ở Speaking, Writing thường, Hybrid Writing) lẫn chế độ `scrollable={true}` (sticky 2 cột ở Writing split-view `>= 921px`), dùng subcomponent chia sẻ `FeedbackAudioPlayer`.
  4. **Cổng học viên — `WritingReview` (`/history` trong `HistoryList`):** hiển thị đồng thời nhận xét ghi âm (`FeedbackAudioPlayer` chế độ gọn) và nhận xét văn bản khi học viên bấm `"Xem nhận xét"`.
- **Ngoài phạm vi (Out-of-Scope v1 theo `po-spec.md`):**
  - Bài tự chấm (`AutoSubmissionView` — Reading/Listening/Grammar thuần/Shadowing/Classify).
  - Placement Test (`PlacementSubmissionPanel` ở `/leads` và `/students/$studentId`).
  - Tạo panel xem lại Speaking mới trong bảng `HistoryList` (bài Speaking đã chấm tiếp tục xem qua `/learn/quizzes/attempt/$attemptId` → `AttemptGradeCard`).
  - Upload tệp audio từ máy tính (chỉ ghi âm trực tiếp qua `MediaRecorder`), cắt ghép sóng âm, hoặc tự động STT từ giọng nhận xét giáo viên.

### 0.2. Nguyên tắc 4 tổ hợp nhận xét (Coexistence Rule)
Mọi bề mặt ở cả cổng giáo viên lẫn cổng học viên phải xử lý nhất quán 4 tổ hợp với `hasAudio = có bản ghi âm hợp lệ (không ở trạng thái pending_delete)` và `hasText = feedback.trim().length > 0`:

| Tổ hợp | Ghi âm | Văn bản | Cổng GV (`GradeForm`) | Cổng GV (`PublishGradeConfirmModal`) | Cổng HV (`AttemptGradeCard` & `WritingReview`) |
| :--- | :---: | :---: | :--- | :--- | :--- |
| **(a) Chỉ text** | Không | Có | Ô văn bản có chữ + khối ghi âm ở `idle` | Chỉ hiện hộp văn bản như hiện tại | Chỉ hiện nhận xét văn bản như hiện tại |
| **(b) Chỉ ghi âm** | Có | Không | Trình phát nghe lại + thời lượng + `Ghi lại`/`Xoá` + ô text trống placeholder | Chỉ hiện khối nhận xét ghi âm + thời lượng; **CẤM** hiện *"Chưa có nhận xét tổng cho học viên."* | Chỉ hiện `FeedbackAudioPlayer`; **CẤM** hiện `<p>` rỗng hoặc dấu ngoặc kép rỗng `“”` |
| **(c) Cả ghi âm và text** | **Có** | **Có** | Hiện **cả 2 độc lập**, kèm dòng xác nhận *"Học viên sẽ xem được cả nhận xét văn bản và bản ghi âm."* | Hiện **cả 2 tách bạch** với badge `Ghi âm + Văn bản`: khối ghi âm ở trên, khối văn bản ở dưới | **BẮT BUỘC hiện cả 2 rõ ràng, tách bạch**: khối **Nhận xét ghi âm** ở trên → khối **Nhận xét văn bản** ở dưới |
| **(d) Trống cả 2** | Không | Không | Ô text trống + khối ghi âm `idle` | Hiện *"Chưa có nhận xét tổng cho học viên."* như hiện tại | Ẩn toàn bộ vùng `"Nhận xét"` |

### 0.3. Ràng buộc tương thích ngược & Zero-Regression
1. **Giữ nguyên label của Textarea nhận xét văn bản:** Bộ test `apps/web/src/components/grading/grade-form.test.tsx` truy vấn trực tiếp `screen.getByLabelText("Nhận xét cho học viên")` và `#grade-feedback` ở nhiều test case. Tuyệt đối **giữ nguyên** `<Field label="Nhận xét cho học viên"><Textarea id="grade-feedback" ... /></Field>`; **không** đổi label của `<Textarea>` thành *"Nhận xét văn bản"*. Khối ghi âm đặt ngay bên dưới với `<section aria-label="Nhận xét ghi âm">` độc lập.
2. **Mọi prop & trường wire mới đều Optional:** Các prop mới thêm vào `GradeForm`, `PublishGradeConfirmModal`, `AttemptGradeCard` (vd `attemptId?`, `audioFeedback?`, v.v.) và trường audio trên `QuizAttemptGrade` phải là **optional** để không làm gãy toàn bộ unit test hiện hữu (`grade-form.test.tsx`, `publish-grade-confirm-modal.test.tsx`, `attempt-grade-card.test.tsx`, `writing-review.test.tsx`).
3. **Không remount `GradeForm` khi thao tác audio:** Khi upload, ghi lại, hoặc xoá bản ghi âm cập nhật cache của `useQuery(submissionQueryOptions(attemptId))`, tuyệt đối **không** làm thay đổi `formKey` trong `apps/web/src/routes/_auth/grading/$attemptId.tsx`. Điểm số 4 tiêu chí, nội dung đang gõ trong `#grade-feedback`, preview AI comment và vị trí focus của giáo viên phải được bảo toàn 100%.
4. **Giữ nguyên chuỗi placeholder trống của Modal xác nhận:** Chuỗi `"Chưa có nhận xét tổng cho học viên."` giữ nguyên nguyên văn ở tổ hợp **(d)** để bảo toàn unit test `publish-grade-confirm-modal.test.tsx`.
5. **Tách biệt với auto-save `ai_grading_draft.version`:** Mọi thao tác upload/xoá audio nháp hoặc staged **không** làm hỏng optimistic locking của `useGradingAutoSave` (không gây lỗi `409 E-selfomy-alignment-011`) và không ghi dữ liệu nhị phân audio vào `localStorage`.

### 0.4. Thông số & Điểm đồng bộ đã chốt theo `po-spec.md`
- **Thời lượng tối đa:** `05:00` (`300 giây`); nhắc nhẹ khi chạm mốc `04:30` (còn ≤ `30 giây`); tự động dừng & giữ trọn bản ghi khi đạt `05:00`.
- **Thời lượng tối thiểu:** `1 giây` (chặn ghi `< 1s` hoặc `0 bytes`).
- **Dung lượng tối đa:** `15 MB` (`15.728.640` bytes — hiển thị động từ hằng số contract dùng chung nếu thay đổi).
- **Số lượng tối đa:** `1` bản ghi âm nhận xét trên mỗi `attemptId` (thay thế bằng **Ghi lại**, gỡ bằng **Xoá**).
- **Cơ chế an toàn nháp & sau công bố:**
  - Khi `isPublished === false`: ghi âm tải lên lưu ở trạng thái **nháp** (`Nháp · Chưa gửi học viên`), tuyệt đối ẩn khỏi cổng học viên (`BR-AUDIO-01`). Trợ giảng (`ta`, `canReviewGrade === true`) thao tác đầy đủ ở trạng thái nháp.
  - Khi `isPublished === true`:
    - Chỉ `canPublishGrade` (`teacher`, `owner`, `admin`, `class_teacher`) được thêm/ghi lại/xoá. Mọi thay đổi nằm ở trạng thái **chờ cập nhật** (`staged` hoặc `pending_delete`) và **chỉ áp dụng sang học viên khi bấm "Cập nhật điểm" → xác nhận modal**. Trợ giảng (`ta`) chuyển sang chế độ **chỉ đọc** (chỉ nghe lại bản đã công bố).

---

## 1. Cổng giáo viên — `GradeForm` (`/grading/$attemptId`)

### 1.1. Vị trí & Bố cục vùng "Nhận xét cho học viên"
- **Khung bọc cột phải (`$attemptId.tsx`):** Khuyến nghị điều chỉnh `<Card className="p-6">` bọc `GradeForm` thành `<Card className="min-w-0 p-4 sm:p-6">` để đồng nhất với cột trái và giữ không gian nội dung rộng rãi hơn trên mobile `375px` và `320px`.
- **Thứ tự từ trên xuống trong `GradeForm`:**
  1. Header phương thức chấm + `GradingAutoSaveBadge` + nút `Xem bảng Rubric` (nếu Giao tiếp).
  2. Banner khôi phục `GradingDraftRecoveryBanner` / `legacy-scale-warning` / `draft-status-banner` (nếu có).
  3. 4 hàng tiêu chí chấm điểm (`BandSlider` hoặc `CommunicationScoreInput`).
  4. **Nhóm "Nhận xét cho học viên"** (`<div className="flex flex-col gap-3 border-border border-t pt-4">`):
     - **Khối 4a — Nhận xét văn bản:**
       - `<Field label="Nhận xét cho học viên"><Textarea id="grade-feedback" ... /></Field>` + bộ đếm `{feedback.length}/{QUIZ_FEEDBACK_MAX}` (`tabular-nums`).
       - `AiCommentSuggester` (`✨ Gợi ý nhận xét AI`) + dòng gợi ý transcript Speaking (nếu có).
     - **Khối 4b — Nhận xét ghi âm (`FeedbackAudioRecorder`):**
       - Đặt ngay bên dưới `AiCommentSuggester` (hoặc dưới bộ đếm ký tự nếu `AiCommentSuggester` ẩn khi `isPublished` / `!canSuggestComment`).
       - Dùng `<section aria-label="Nhận xét ghi âm" data-testid="audio-feedback-recorder" className="@container flex flex-col gap-2.5 ...">`.
     - **Khối 4c — Chỉ báo đồng thời (chỉ hiện khi có cả 2: `hasText && hasAudio`):**
       - `<p data-testid="audio-feedback-both-hint" className="flex items-start gap-1.5 text-muted-foreground text-xs">` kèm `<CheckCircle2 aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-success" />` và chữ: *"Học viên sẽ xem được cả nhận xét văn bản và bản ghi âm."*
  5. Cảnh báo chặn hành động khi đang ghi âm / tải lên / lỗi tải lên (xem mục 1.3).
  6. Thông báo lỗi `error` / `draftError` / `grade-saved`.
  7. Hàng nút **`Lưu nháp`** và **`Gửi điểm`** / **`Cập nhật điểm`** + các dòng hint hiện có.

> **Lý do bố cục này không làm chật cột chấm điểm (`~476px` trên desktop):**
> - Ở trạng thái `idle` (chưa ghi âm), `FeedbackAudioRecorder` chỉ là 1 thanh gọn cao ~`56px` (`flex-row items-center justify-between` trên `@[340px]`), không tạo thêm thẻ cao tầng chiếm màn hình.
> - Giữ nguyên `<Textarea id="grade-feedback">` ngay dưới 4 thanh tiêu chí để giáo viên kéo slider xong gõ hoặc bấm `"Chèn vào nhận xét"` từ `SpeakingTranscriptPanel` thấy flash ngay trong tầm mắt.
> - Khi đang ghi âm (`recording`), banner cảnh báo đặt sát ngay trên `Lưu nháp` / `Gửi điểm` giúp ánh mắt liên kết ngay lý do hai nút bị khóa.

### 1.2. Wireframe ASCII — Cổng giáo viên (`GradeForm`)

#### Desktop `1440×900` — Cột phải (~`476px`, nội dung trong card ~`428px`)
```text
(a) Trạng thái idle (chưa có bản ghi âm):
+--------------------------------------------------+
| Phương thức chấm: [IELTS · Band 0–9]  [Đã lưu]   |
|--------------------------------------------------|
| Fluency & Coherence               [===o===] 6.5  |
| Lexical Resource                  [===o===] 6.5  |
| Grammatical Range & Accuracy      [==o====] 6.0  |
| Pronunciation                     [===o===] 6.5  |
|--------------------------------------------------|
| Nhận xét cho học viên                            |
| +----------------------------------------------+ |
| | Tuỳ chọn…                                    | |
| |                                              | |
| +----------------------------------------------+ |
| 0/5000                                           |
| [ ✨ Gợi ý nhận xét AI ]                         |
|                                                  |
| +----------------------------------------------+ |
| | 🎙 Nhận xét ghi âm       [ 🎙 Ghi âm nhận xét ] |
| |    Tuỳ chọn · Tối đa 05:00                   | |
| +----------------------------------------------+ |
|                                                  |
| [      Lưu nháp      ]  [      Gửi điểm      ]   |
+--------------------------------------------------+

(b) Trạng thái recording (đang thu âm):
+--------------------------------------------------+
| ... (4 tiêu chí + Textarea + AI Suggester) ...   |
|                                                  |
| +----------------------------------------------+ |
| | (●) Đang ghi âm                  01:42 / 05:00| |
| | [===========-----------------------------]   | |
| | (Nếu Ghi lại): Bản ghi cũ được giữ nguyên... | |
| | [ ■ Dừng & lưu           ]  [ ✕ Huỷ ]        | |
| +----------------------------------------------+ |
| +----------------------------------------------+ |
| | ! Đang ghi âm nhận xét — bấm Dừng & lưu hoặc | |
| |   Huỷ trước khi lưu nháp hoặc gửi điểm.      | |
| +----------------------------------------------+ |
| [ Lưu nháp (khóa) ]     [ Gửi điểm (khóa) ]      |
+--------------------------------------------------+

(c) Trạng thái ready + có sẵn nhận xét văn bản (hiển thị cả 2):
+--------------------------------------------------+
| Nhận xét cho học viên                            |
| +----------------------------------------------+ |
| | Phát âm cuối từ tốt, cần nối âm tự nhiên hơn.| |
| +----------------------------------------------+ |
| 48/5000                                          |
| [ ✨ Gợi ý nhận xét AI ]                         |
|                                                  |
| +----------------------------------------------+ |
| | 🔊 Nhận xét ghi âm  [• Nháp · Chưa gửi HV]   | |
| |                                   01:24 · 1,3MB|
| | ▶ [====o---------------] 00:32 / 01:24   🔊  | |
| | [ ↺ Ghi lại ]  [ 🗑 Xoá ]                     | |
| +----------------------------------------------+ |
| ✓ Học viên sẽ xem được cả nhận xét văn bản và   |
|   bản ghi âm.                                    |
|                                                  |
| [      Lưu nháp      ]  [      Gửi điểm      ]   |
+--------------------------------------------------+
```

#### Mobile `375×812` & `320px` Reflow (1 cột xếp dọc, nội dung card ~`311px` / `256px`)
```text
+-----------------------------------+
| Nhận xét ghi âm                   |
| Tuỳ chọn · Tối đa 05:00           |
| [     🎙 Ghi âm nhận xét (44px)  ] |  <-- dưới @[340px] xếp nút full-width
+-----------------------------------+

(Khi ở trạng thái ready trên 320px–375px):
+-----------------------------------+
| 🔊 Nhận xét ghi âm                |
| [• Nháp · Chưa gửi HV]  01:24     |
| +-------------------------------+ |
| | ▶ [====o----------] 00:32  🔊 | |  <-- w-full min-w-0 h-11
| +-------------------------------+ |
| [ ↺ Ghi lại (44px) ] [ 🗑 Xoá ]   |  <-- flex-wrap, mỗi nút min-h-11
+-----------------------------------+
```

### 1.3. Máy trạng thái UI của `FeedbackAudioRecorder`

#### Sơ đồ chuyển trạng thái
```text
                         +------------------+
           +------------>|       idle       |<------------+
           |             +------------------+             |
           |                      |                       |
   Huỷ / Từ chối / Lỗi    Bấm "Ghi âm nhận xét"    Xoá nháp xong
   (khi chưa có bản cũ)           |                 / Huỷ bản lỗi
           |                      v                       |
           |             +------------------+             |
           +-------------|  requesting_mic  |             |
           |             +------------------+             |
           |                      | Cấp quyền thành công  |
           |                      v                       |
           |             +------------------+             |
           +-------------|    recording     |             |
           | Huỷ / Lỗi   +------------------+             |
           | (<1s giữ cũ)         | Dừng (>=1s) / Tự dừng |
           |                      | ở 05:00               |
           |                      v                       |
           |             +------------------+             |
           |             |    uploading     |             |
           |             +------------------+             |
           |              /                \              |
           |  Lỗi mạng/5xx/413       Upload thành công    |
           |            v                    v            |
           |   +--------------+      +---------------+    |
           +---| upload_error |----->|     ready     |----+
               +--------------+ Retry+---------------+
                                       |         ^
               (isPublished === true)  | Xoá     | Hoàn tác /
                                       v         | Ghi lại
                              +----------------+ |
                              | pending_delete |-+
                              +----------------+
                                       | Bấm "Cập nhật điểm"
                                       v
                                   (idle)
```

#### Đặc tả chi tiết 9 trạng thái (bao gồm `staged` & `pending_delete` từ `po-spec.md` và `locked/read-only`)

1. **`idle` (Chưa có bản ghi âm)**
   - **Điều kiện:** Không có bản ghi âm trên server (nháp hoặc công bố), không có dữ liệu cục bộ, trình duyệt hỗ trợ `MediaRecorder`.
   - **Khung & Token:** `rounded-lg border border-border bg-muted/25 p-3`.
   - **Nội dung:**
     - Khối trái: `<Mic aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />` + nhãn **"Nhận xét ghi âm"** (`font-medium text-foreground text-sm`) + phụ đề **"Tuỳ chọn · Tối đa 05:00"** (`text-muted-foreground text-xs`).
     - Khối phải: nút **`Ghi âm nhận xét`** (`variant="outline"`, `size="sm"`, `className="min-h-11 w-full @[340px]:w-auto sm:min-h-8 border-input"`).
   - **Lớp khóa:** Khi `aiProcessing` hoặc `isSaving` thì nút `disabled`; nếu là TA trên bài đã chốt (`isPublished && !canPublish`) hoặc `unsupported` thì không hiển thị nút ghi (xem trạng thái `locked` và `unsupported` bên dưới).

2. **`requesting_mic` (Đang xin quyền Micro)**
   - **Khung & Token:** `rounded-lg border border-border bg-muted/30 p-3`, gắn `aria-busy="true"`.
   - **Nội dung:** `<Loader2 aria-hidden="true" className="size-4 shrink-0 text-muted-foreground motion-safe:animate-spin" />` + **"Đang xin quyền Micro…"** (`font-medium text-foreground text-sm`) + mô tả *"Bấm Cho phép trên hộp thoại của trình duyệt."* (`text-muted-foreground text-xs`) + nút phụ **`Huỷ`** (`variant="ghost"`, `size="sm"`, `className="min-h-11 sm:min-h-8"`).
   - **Hành vi:** Chặn bấm trùng; nếu người dùng bấm `Huỷ` hoặc unmount trước khi `getUserMedia` phản hồi, tăng `sessionTokenRef` và lập tức `track.stop()` khi stream về muộn.

3. **`recording` (Đang thu âm)**
   - **Khung & Token:** `rounded-lg border border-destructive/50 bg-destructive-soft p-3.5`.
   - **Hành vi khi bắt đầu:** Tự động gọi `.pause()` trên mọi `<audio>` / `<video>` đang phát trong trang chấm (kể cả `SubmissionMediaPlayer` trên bài Speaking) để không bị lọt âm thanh vào micro (`AC-08`).
   - **Hàng 1 (Header trực tiếp):**
     - Trái: chấm đỏ `size-2.5 shrink-0 rounded-full bg-destructive motion-safe:animate-pulse motion-reduce:ring-2 motion-reduce:ring-destructive/30` (`aria-hidden="true"`) + nhãn **`Đang ghi âm`** (`font-medium text-foreground text-sm` — **dùng `text-foreground` trên `bg-destructive-soft`**, không dùng `text-destructive` để bảo đảm tương phản AA).
     - Phải: đồng hồ **`{mm}:{ss} / 05:00`** (`font-mono font-semibold text-foreground text-sm tabular-nums`, **không** gắn `aria-live` lên đồng hồ đếm từng giây).
   - **Hàng 2 (Thanh tiến độ):**
     - `<div role="progressbar" aria-label="Thời lượng ghi âm" aria-valuemin={0} aria-valuemax={300} aria-valuenow={elapsedSec} className="h-1.5 w-full overflow-hidden rounded-full bg-muted">`
     - Thanh trong: `bg-primary` khi `< 270s` (`04:30`), chuyển sang `bg-warn` khi `>= 270s` (còn ≤ 30 giây).
   - **Nhắc nhở ngữ cảnh (hiện có điều kiện):**
     - Nếu đang **Ghi lại** (đã có bản ghi cũ trước đó): *"Bản ghi cũ vẫn được giữ nguyên cho tới khi bạn bấm Dừng & lưu."* (`text-muted-foreground text-xs`).
     - Khi `elapsedSec >= 270` (`04:30` trở đi): hộp mảnh `rounded-md border border-warn/50 bg-warn-soft px-2.5 py-1.5 text-foreground text-xs`: *"Sắp đạt giới hạn 05:00 — hệ thống sẽ tự dừng và giữ bản ghi."* (đẩy thông báo qua live region **1 lần duy nhất** tại mốc `270s`).
   - **Hàng 3 (Hành động):**
     - Nút chính **`Dừng & lưu`** (`variant="default"`, `size="sm"`, `className="min-h-11 flex-1 sm:min-h-9"`, icon `<Square aria-hidden="true" className="size-3.5 fill-current" />`). Tự động nhận focus khi vào trạng thái `recording` để người dùng bàn phím/mobile có thể dừng nhanh bằng 1 chạm hoặc `Enter`/`Space`.
     - Nút phụ **`Huỷ`** (`variant="outline"`, `size="sm"`, `className="min-h-11 sm:min-h-9 border-input"`, icon `<X aria-hidden="true" className="size-3.5" />`). Bấm `Huỷ` sẽ dừng `MediaRecorder` ở chế độ bỏ chunk, gọi `track.stop()` tắt đèn micro ngay lập tức, và trả về bản ghi cũ (`ready`) nếu đang **Ghi lại**, hoặc về `idle` nếu chưa có bản ghi.
   - **Chạm mốc `05:00` (`300s`) hoặc `< 1s`:**
     - Chạm `300s`: tự động dừng, tắt micro, giữ nguyên vẹn đoạn ghi `05:00`, chuyển sang `uploading`, và hiển thị thông báo nhẹ *"Đã đạt thời lượng tối đa 05:00 — đang lưu bản ghi."* qua live region (và giữ ghi chú ngắn khi lên `ready`: *"Đã dừng tự động ở mức tối đa 05:00."* cho đến thao tác tiếp theo).
     - Dừng khi `< 1 giây` hoặc `blob.size === 0`: **không** gọi API upload; chuyển sang thông báo lỗi `too_short` (giữ lại bản ghi cũ nếu có).

4. **`uploading` (Đang tải bản ghi lên máy chủ)**
   - **Khung & Token:** `rounded-lg border border-border bg-muted/30 p-3.5`, gắn `aria-busy="true"`.
   - **Nội dung:**
     - `<Loader2 aria-hidden="true" className="size-4 shrink-0 text-muted-foreground motion-safe:animate-spin" />` + **"Đang tải bản ghi âm lên…"** (`font-medium text-foreground text-sm`) + thời lượng `{mm}:{ss}` (`font-mono text-muted-foreground text-xs tabular-nums`).
     - Phụ đề: *"Vui lòng giữ trang mở trong giây lát."* (`text-muted-foreground text-xs`).
     - Nút **`Huỷ tải lên`** (`variant="ghost"`, `size="sm"`, `className="min-h-11 sm:min-h-8"`): abort request upload; nếu đang là `Ghi lại`, giữ lại bản cục bộ trong `upload_error` hoặc cho phép quay lại bản cũ.

5. **`upload_error` (Tải lên thất bại — giữ bản ghi cục bộ không mất công sức)**
   - **Khung & Token:** `rounded-lg border border-destructive/50 bg-destructive-soft p-3.5`.
   - **Nội dung:**
     - Banner `role="alert"` gồm `<AlertCircle aria-hidden="true" className="size-4 shrink-0 text-destructive" />` + tiêu đề **"Không tải được bản ghi âm lên máy chủ"** (`font-medium text-foreground text-sm`) + chi tiết nguyên nhân (mất mạng / máy chủ bận / tệp vượt quá `15 MB` / định dạng không hợp lệ) + thời lượng `{mm}:{ss}` (`tabular-nums`).
     - **Nếu nguyên nhân có thể thử lại (mất mạng, timeout, 5xx) và có `localBlobUrl`:** Cho phép giáo viên bấm nghe lại ngay bản ghi vừa thu trong khung (`<audio controls preload="metadata" src={localBlobUrl} aria-label="Bản ghi âm tạm chưa tải lên" className="h-11 w-full sm:h-10" />`) để kiểm tra trước khi bấm tải lại!
     - **Hành động:**
       - **`Thử tải lại`** (`variant="default"`, `size="sm"`, `className="min-h-11 sm:min-h-8"`, chỉ hiện khi lỗi retryable) — gửi lại chính `Blob` đang giữ trong bộ nhớ.
       - **`Ghi lại`** (`variant="outline"`, `size="sm"`, `className="min-h-11 sm:min-h-8 border-input"`).
       - **`Huỷ bản ghi này`** (`variant="ghost"`, `size="sm"`, `className="min-h-11 sm:min-h-8"`): xoá `Blob` tạm, revoke `ObjectURL`, trả về bản ghi cũ (nếu có) hoặc `idle`.

6. **`ready` (Đã có bản ghi âm — gồm Nháp, Đã gửi, và Staged chờ Cập nhật điểm)**
   - **Khung & Token:** `rounded-lg border border-border bg-card p-3.5 shadow-xs`.
   - **Hàng 1 (Header & Trạng thái):**
     - Trái: `<Volume2 aria-hidden="true" className="size-4 shrink-0 text-primary" />` + tiêu đề **"Nhận xét ghi âm"** (`font-medium text-foreground text-sm`) + badge ngữ cảnh (`Badge variant="outline"` với chấm màu + chữ `text-foreground`):
       - Bài chưa publish (`!isPublished`): chấm `bg-warn` + **`Nháp · Chưa gửi học viên`**.
       - Bài đã publish & khớp bản công bố (`isPublished && syncState === "published"`): chấm `bg-success` + **`Đã gửi học viên`**.
       - Bài đã publish & có bản mới chờ cập nhật (`isPublished && syncState === "staged"`): chấm `bg-warn` + **`Bản mới · Chờ cập nhật điểm`**.
     - Phải: thời lượng `{mm}:{ss}` + dung lượng (nếu có, vd `01:24 · 1,3 MB`, `font-mono text-muted-foreground text-xs tabular-nums`).
   - **Hàng 2 (Trình phát nghe lại):**
     - **Trường hợp 1 — Có sẵn `localUrl` (vừa thu xong trong phiên hiện tại):** render ngay `<audio controls preload="metadata" src={localUrl} aria-label="Bản ghi âm nhận xét của giáo viên" className="h-11 w-full min-w-0 sm:h-10" />`.
     - **Trường hợp 2 — Tải từ server sau khi mở lại trang (chưa có `localUrl`):** hiện nút chạm 1 lần **`Nghe lại nhận xét`** (`variant="outline"`, `size="sm"`, `className="min-h-11 w-full sm:min-h-9 sm:w-auto border-input"`, `<Play aria-hidden="true" />` + `mm:ss`) để tránh tự động tải file audio khi giáo viên chỉ mở trang sửa điểm/text. Bấm vào sẽ fetch blob (gắn spinner `"Đang tải…"`), mở `<audio controls>` và tự phát. Nếu lỗi tải: hiện `role="alert"` *"Không tải được bản ghi âm. Thử lại."* + nút **`Thử lại`**. Nếu lỗi giải mã trình duyệt (`onError`): hiện `role="alert"` *"Trình duyệt không phát được định dạng này."* + link **`Tải bản ghi về`**.
   - **Thông báo phụ khi `syncState === "staged"` (`isPublished === true`):**
     - Hộp mảnh `rounded-md border border-warn/50 bg-warn-soft px-2.5 py-1.5 text-foreground text-xs`: *"Học viên vẫn đang nghe bản ghi cũ cho tới khi bạn bấm “Cập nhật điểm”."*
   - **Hàng 3 (Hành động khi `!readOnly`):**
     - **`Ghi lại`** (`variant="outline"`, `size="sm"`, `className="min-h-11 sm:min-h-8 border-input"`, `<RotateCcw aria-hidden="true" />`).
     - **`Hoàn tác về bản cũ`** (chỉ hiện khi `isPublished && syncState === "staged" && hasPublishedPrevious`, `variant="ghost"`, `size="sm"`, `className="min-h-11 sm:min-h-8"`) — hủy bản staged và khôi phục bản đang công bố.
     - **`Xoá`** (`variant="ghost"`, `size="sm"`, `className="min-h-11 sm:min-h-8 text-muted-foreground hover:text-destructive"`, `<Trash2 aria-hidden="true" />`).
   - **Xác nhận xoá inline (khi bấm `Xoá`, không dùng `window.confirm`):**
     - Thay thế/mở ngay dưới hàng 3 bằng hộp `<div role="alertdialog" aria-label="Xác nhận xoá nhận xét ghi âm" data-testid="audio-feedback-delete-confirm" className="flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive-soft p-3 text-foreground text-xs @[360px]:flex-row @[360px]:items-center @[360px]:justify-between">`:
     - Nội dung:
       - Khi `!isPublished`: *"Xoá bản ghi âm nhận xét nháp này?"*
       - Khi `isPublished`: *"Đánh dấu gỡ bản ghi âm này? Bản ghi sẽ bị xoá khỏi kết quả học viên sau khi bạn bấm “Cập nhật điểm”."*
     - Nút: **`Xoá bản ghi`** (`variant="destructive"`, `size="sm"`, `className="min-h-11 sm:min-h-8"`, trạng thái gửi `"Đang xoá…"`) và **`Giữ lại`** (`variant="outline"`, `size="sm"`, `className="min-h-11 sm:min-h-8 border-input bg-background"`). Hỗ trợ phím `Escape` đóng hộp xác nhận và trả focus về nút **`Xoá`**.

7. **`pending_delete` (Chỉ xuất hiện trên bài đã công bố `isPublished === true` khi đã xác nhận gỡ trước lúc bấm "Cập nhật điểm")**
   - **Khung & Token:** `rounded-lg border border-warn/60 bg-warn-soft p-3.5 text-foreground`.
   - **Nội dung:**
     - Icon `<AlertTriangle aria-hidden="true" className="size-4 shrink-0 text-warn" />` + tiêu đề **"Bản ghi âm sẽ bị gỡ sau khi cập nhật"** (`font-medium text-sm`) + mô tả *"Học viên vẫn nghe bản ghi cũ cho đến khi bạn bấm “Cập nhật điểm”."* (`text-xs text-muted-foreground`).
     - Nút hành động (`flex-wrap gap-2`):
       - **`Hoàn tác`** (`variant="outline"`, `size="sm"`, `className="min-h-11 sm:min-h-8 border-input bg-background"`): khôi phục bản công bố về trạng thái `ready`.
       - **`Ghi âm mới`** (`variant="ghost"`, `size="sm"`, `className="min-h-11 sm:min-h-8"`): bắt đầu ghi âm thay thế.

8. **`error` (Bảng 8 tình huống lỗi Micro, Trình duyệt, Độ dài, Dung lượng & Xoá)**

| Mã lỗi nội bộ | Điều kiện kích hoạt | Token khung | Nội dung tiếng Việt cho người dùng | Nút hành động |
| :--- | :--- | :--- | :--- | :--- |
| `permission_denied` | `NotAllowedError` / `PermissionDeniedError` | `border-destructive/40 bg-destructive-soft text-foreground` | *"Bạn chưa cấp quyền sử dụng Micro cho trang này. Hãy bấm biểu tượng ổ khoá trên thanh địa chỉ để cho phép Micro rồi thử lại."* | `Thử lại`, `Đóng` (giữ nguyên bản ghi cũ nếu có) |
| `not_found` | `NotFoundError` / `DevicesNotFoundError` | `border-warn/50 bg-warn-soft text-foreground` | *"Không tìm thấy thiết bị Micro nào trên máy. Vui lòng kiểm tra kết nối Micro rồi thử lại."* | `Thử lại`, `Đóng` |
| `mic_interrupted` | `NotReadableError` / `AbortError` / track `ended` giữa chừng | `border-destructive/40 bg-destructive-soft text-foreground` | *"Kết nối Micro bị gián đoạn hoặc đang được ứng dụng khác (như Zoom/Meet) sử dụng. Kiểm tra lại Micro và thử ghi lại."* | `Thử ghi lại`, `Đóng` |
| `unsupported_browser` | Thiếu `navigator.mediaDevices?.getUserMedia` / `MediaRecorder` hoặc ngữ cảnh không bảo mật | `border-warn/50 bg-warn-soft text-foreground` | *"Trình duyệt hiện tại chưa hỗ trợ ghi âm trực tiếp — bạn vẫn có thể nhập nhận xét bằng văn bản. Hãy dùng Chrome, Safari hoặc Edge (HTTPS) để ghi âm."* *(Nếu `isLikelyInAppBrowser` — Zalo/Facebook/Messenger — thêm dòng: "Nếu đang mở trong trình duyệt tích hợp, hãy chọn Mở bằng Safari / Chrome.")* | **Không** hiện `Thử lại` |
| `too_short` | Thời lượng `< 1s` hoặc blob `0 bytes` | `border-warn/50 bg-warn-soft text-foreground` | *"Bản ghi quá ngắn (tối thiểu 1 giây). Vui lòng giữ nút ghi lâu hơn một chút."* | `Ghi lại`, `Đóng` (giữ nguyên bản cũ nếu có) |
| `file_too_large` | Blob hoặc server trả `413` (`> 15 MB`) | `border-destructive/40 bg-destructive-soft text-foreground` | *"Bản ghi âm vượt quá giới hạn dung lượng 15 MB. Vui lòng ghi ngắn gọn hơn rồi thử lại."* | `Ghi lại`, `Đóng` |
| `delete_failed` | API xoá trả lỗi (`5xx` / mạng / `403` / `409`) | Giữ card `ready` + banner `role="alert"` `bg-destructive-soft` bên trong | *"Không xoá được bản ghi âm. Vui lòng thử lại."* (hoặc thông báo `403`/`409` cụ thể) | `Thử lại`, `Đóng` |
| `session_expired` | Bất kỳ API nào trả `401` | Gọi `reauth()` chuẩn | — (chuyển về trang đăng nhập, không treo spinner) | — |

9. **`locked / read-only` (Ma trận 5 ngữ cảnh khóa thao tác)**

| Ngữ cảnh | `aiProcessing === true` | `isSaving === true` | `ta` xem bài chưa publish (`!isPublished && !canPublish`) | `ta` xem bài đã publish (`isPublished && !canPublish`) | GV xem bài đã publish (`isPublished && canPublish`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Ghi / Ghi lại / Xoá** | **Khóa (`disabled`)** | **Khóa (`disabled`)** | **Cho phép** (chế độ nháp) | **Ẩn hoàn toàn** (chỉ đọc) | **Cho phép** (staged tới khi Cập nhật điểm) |
| **Nghe lại bản ghi có sẵn** | **Cho phép** | **Cho phép** | **Cho phép** | **Cho phép** | **Cho phép** |
| **Thông điệp khóa đi kèm** | *"Đang khoá ghi âm trong lúc AI chấm nháp — chờ vài giây để tiếp tục."* | Thuộc `aria-busy="true"` trên form | Giữ badge `Nháp · Chưa gửi học viên` và gợi ý khóa nút gửi điểm phía dưới | Nếu có audio: badge `Đã gửi học viên` + *"Bài đã chốt điểm — chế độ chỉ xem."* Nếu không có audio: 1 dòng gọn *"Bài đã chốt điểm — không có nhận xét ghi âm."* (`border-border bg-muted/25`) | Badge `Đã gửi học viên` (hoặc `Bản mới · Chờ cập nhật điểm`) |

### 1.4. Cảnh báo bảo vệ (Guardrails) khi đang ghi âm, đang tải lên hoặc chưa cập nhật
1. **Khi đang `recording` hoặc `requesting_mic`:**
   - Vô hiệu hóa nút **`Lưu nháp`** (`save-draft`) và **`Gửi điểm` / `Cập nhật điểm`** (`publish-grade`), đồng thời chặn submit form qua phím `Enter` (nếu đang focus nút trong form mà submit thì chặn và trả focus về `Dừng & lưu`).
   - Hiển thị banner cảnh báo ngay phía trên hàng nút hành động (`data-testid="audio-feedback-action-guard"`, `role="status"`, `rounded-md border border-warn/60 bg-warn-soft px-3 py-2 text-foreground text-xs` kèm `<AlertCircle aria-hidden="true" className="size-3.5 shrink-0 text-warn" />`):
     - Copy: *"Đang ghi âm nhận xét — hãy bấm “Dừng & lưu” hoặc “Huỷ” trước khi lưu nháp hoặc gửi điểm."*
   - Gắn `aria-describedby="audio-feedback-action-guard"` lên nút `Lưu nháp` và `Gửi điểm` khi bị khóa bởi lý do này.
2. **Khi đang `uploading`:**
   - Vô hiệu hóa `save-draft` và `publish-grade`.
   - Copy trong `audio-feedback-action-guard`: *"Đang tải bản ghi âm lên máy chủ — vui lòng đợi hoàn tất trước khi lưu hoặc gửi điểm."*
3. **Khi `upload_error` (có bản ghi cục bộ chưa tải xong):**
   - Vô hiệu hóa `publish-grade` (và `save-draft` để tránh hiểu nhầm rằng bản ghi lỗi đã được lưu server).
   - Banner `role="alert"` (`data-testid="audio-feedback-action-guard"`): *"Bản ghi âm chưa tải lên được máy chủ. Hãy bấm “Thử tải lại” hoặc “Huỷ bản ghi này” trước khi gửi điểm."*
4. **Khi có bản ghi âm nháp chưa công bố (`!isPublished && hasAudioFeedback`):**
   - `hasAnyInput` của `GradeForm` phải tính cả `hasAudioFeedback` (bật nút `Lưu nháp` dù giáo viên chưa nhập text và chưa kéo slider).
   - Trong `draft-status-banner` ở đầu `GradeForm`: khi có bản ghi âm nháp, hiển thị *"Bản nháp đã lưu (gồm nhận xét ghi âm) — tạm chưa gửi điểm cho học viên."* (khi không có audio nháp giữ nguyên chuỗi cũ *"Bản nháp đã lưu — tạm chưa gửi điểm cho học viên."*).
5. **Khi có thay đổi staged hoặc `pending_delete` trên bài đã công bố (`isPublished === true`):**
   - Nút **`Cập nhật điểm`** được **BẬT** (miễn đủ 4 tiêu chí & `canPublish`) để giáo viên hoàn tất việc đẩy thay đổi ra học viên.
   - Hiển thị dòng nhắc nhẹ dưới khối ghi âm (hoặc sát nút `Cập nhật điểm`): *"Bạn có thay đổi nhận xét ghi âm chưa gửi — bấm “Cập nhật điểm” để áp dụng cho học viên."*
6. **Chặn rời trang ngoài ý muốn (`beforeunload` + `useBlocker`):**
   - Kích hoạt bảo vệ rời trang khi khối ghi âm đang ở một trong các trạng thái: `requesting_mic`, `recording`, `uploading`, `upload_error`, hoặc `isPublished && (syncState === "staged" || pendingDelete)`.
   - Thông điệp xác nhận: *"Bạn đang có nhận xét ghi âm chưa lưu hoặc chưa cập nhật cho học viên. Rời trang bây giờ sẽ làm mất thay đổi âm thanh này — bạn có chắc muốn rời đi?"*
   - Khi người dùng xác nhận rời trang / chuyển `attemptId` / unmount: lập tức dừng `MediaRecorder`, gọi `track.stop()` cho mọi `MediaStreamTrack`, clear interval, `abort()` fetch upload/download và `URL.revokeObjectURL`.

---

## 2. Cổng giáo viên — Modal xác nhận (`PublishGradeConfirmModal`)

### 2.1. Bố cục vùng `"Nhận xét cho học viên"` cho đủ 4 tổ hợp
Trong `<Modal scrollableBody ...>` của `apps/web/src/components/grading/publish-grade-confirm-modal.tsx`, khối tóm tắt `div.bg-muted/40` giữ nguyên header (tên học viên, badge thang điểm, tiêu đề bài, Band/Điểm tổng) và bảng 4 tiêu chí (`dl`). Vùng `"Nhận xét cho học viên"` ngay bên dưới được thiết kế theo đúng 4 tổ hợp:

1. **Tổ hợp (c) — Có CẢ ghi âm VÀ văn bản (`hasAudio && hasText`):**
   - Hàng tiêu đề: bên trái là `"Nhận xét cho học viên"` (`font-medium text-muted-foreground text-xs`), bên phải là `<Badge variant="outline">Ghi âm + Văn bản</Badge>` (nếu ở chế độ cập nhật có thay đổi audio mới/thay thế thì hiện badge phụ `Bản ghi âm mới` với chấm `bg-warn`).
   - **Khối 1 — Nhận xét ghi âm (`data-testid="confirm-publish-audio-feedback"`):**
     - Khung `rounded-md border border-border bg-background p-2.5 flex flex-col gap-2`:
     - Hàng tóm tắt: `<Volume2 aria-hidden="true" className="size-4 shrink-0 text-primary" />` + **"Nhận xét ghi âm"** (`font-medium text-foreground text-sm`) + thời lượng `{mm}:{ss}` (`font-mono text-muted-foreground text-xs tabular-nums`, `data-testid="confirm-publish-audio-duration"`) + nhãn cập nhật (nếu `isUpdate && audioChange === "added" | "replaced"`: badge nhỏ `"Bản mới"`).
     - Nghe thử trong modal: nếu có `localUrl` từ `GradeForm`, nhúng ngay `<audio controls preload="metadata" src={localUrl} aria-label="Nghe thử nhận xét ghi âm" className="h-10 w-full" />`; nếu chưa có `localUrl` (đã tải lại trang từ bản nháp server), đặt nút **`Nghe thử`** (`variant="outline"`, `size="sm"`, `className="min-h-10 sm:min-h-8 w-fit border-input"`) để tải blob on-demand khi bấm.
   - **Khối 2 — Nhận xét văn bản (`data-testid="confirm-publish-text-feedback"`):**
     - Nhãn phụ `text-[11px] font-medium text-muted-foreground`: **"Nhận xét văn bản"**.
     - Hộp text: `<p className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border bg-background px-3 py-2 text-foreground text-sm">{payload.feedback}</p>`.

2. **Tổ hợp (b) — CHỈ có ghi âm (`hasAudio && !hasText`):**
   - Hiển thị **Khối 1** (`confirm-publish-audio-feedback`) như trên.
   - **TUYỆT ĐỐI KHÔNG** hiển thị *"Chưa có nhận xét tổng cho học viên."* và **không** render nhãn phụ *"Nhận xét văn bản"* rỗng.

3. **Tổ hợp (a) — CHỈ có văn bản (`!hasAudio && hasText`):**
   - Giữ nguyên y hệt giao diện hiện tại (không thêm badge thừa, không render khối audio), trừ trường hợp `isUpdate && audioChange === "removed"` (đã xoá audio cũ): hiện thêm dòng cảnh báo gọn bên dưới hộp text (`data-testid="confirm-publish-audio-removed-note"`, `border-warn/50 bg-warn-soft text-foreground text-xs px-2.5 py-1.5 rounded-md`): *"Đã gỡ nhận xét ghi âm trước đó khỏi kết quả học viên."*

4. **Tổ hợp (d) — Trống cả 2 (`!hasAudio && !hasText`):**
   - Nếu `!isUpdate || audioChange !== "removed"`: giữ nguyên `<p className="text-muted-foreground text-sm italic">Chưa có nhận xét tổng cho học viên.</p>` (khớp 100% test `publish-grade-confirm-modal.test.tsx`).
   - Nếu `isUpdate && audioChange === "removed"` (trước đó chỉ có audio, nay giáo viên xoá audio để trống hoàn toàn): hiển thị dòng cảnh báo `confirm-publish-audio-removed-note` *"Đã gỡ nhận xét ghi âm — bài sẽ không còn nhận xét cho học viên."* thay vì báo sai là chưa từng có nhận xét.

### 2.2. Wireframe & An toàn tương tác Modal
```text
+-------------------------------------------------------+
| Xác nhận gửi điểm cho học viên                    [✕] |
| Kết quả cuối cùng sẽ được gửi ngay cho học viên...    |
|-------------------------------------------------------|
| +---------------------------------------------------+ |
| | Nguyễn Minh Anh  [IELTS · Band 0–9]     Band tổng | |
| | Writing Task 2 — Technology               6.5     | |
| |---------------------------------------------------| |
| | Task Response     6.5 | Coherence & Coh.      7.0 | |
| | Lexical Resource  6.0 | Grammatical Range     6.5 | |
| |---------------------------------------------------| |
| | Nhận xét cho học viên          [Ghi âm + Văn bản] | |
| | +-----------------------------------------------+ | |
| | | 🔊 Nhận xét ghi âm                      01:24 | | |
| | | ▶ [====o--------------------] 00:00 / 01:24   | | |
| | +-----------------------------------------------+ | |
| | Nhận xét văn bản                                  | |
| | +-----------------------------------------------+ | |
| | | Luận điểm rõ ràng, ví dụ ở thân bài 2 thuyết  | | |
| | | phục. Cần chú ý chia thì ở câu kết.           | | |
| | +-----------------------------------------------+ | |
| | Kèm 3 chú thích trên bài viết.                    | |
| +---------------------------------------------------+ |
|-------------------------------------------------------|
|                              [ Hủy ]  [ Xác nhận gửi điểm ] |
+-------------------------------------------------------+
```
- **Khóa khi gửi (`submitting === true`):** Giữ nguyên cơ chế khóa nút `Hủy`, `Xác nhận gửi điểm`, nút `Đóng ✕`, phím `Escape` và click backdrop.
- **Dọn dẹp bộ nhớ:** Khi modal đóng (`open` chuyển `false`), component `<audio>` trong modal unmount để dừng phát ngay; **không** gọi `URL.revokeObjectURL` đối với `localUrl` mượn từ `GradeForm` (chỉ revoke URL do chính modal tự fetch).

---

## 3. Cổng học viên — `AttemptGradeCard` & `WritingReview`

### 3.1. Thứ tự hiển thị & Phân cấp thị giác (Visual Hierarchy)
Khi bài chấm có **cả 2 định dạng (tổ hợp c)** ở cổng học viên:
1. **Nhận xét ghi âm (`FeedbackAudioPlayer`) luôn đặt TRÊN.**
2. **Nhận xét văn bản luôn đặt DƯỚI** (ngăn cách `gap-3`, kèm nhãn phụ nhỏ `text-xs font-medium text-muted-foreground` **"Nhận xét văn bản"** để phân tách rõ ràng hai phần).

> **Lý do chọn thứ tự Audio trên → Text dưới:**
> 1. Trong `AttemptGradeCard scrollable` (chiều cao cố định `100svh - 6rem`), khối audio gọn (~`56–84px`) nổi ngay trong tầm mắt không bị đẩy khuất dưới một đoạn nhận xét văn bản dài nhiều đoạn.
> 2. Học viên chạm 1 lần để nghe giọng giáo viên, rồi trong lúc nghe có thể nhìn ngay xuống nhận xét văn bản và đối chiếu với bài viết / highlight mà không phải cuộn ngược lên.
> 3. Khi **chỉ có text (tổ hợp a)**: giữ nguyên markup cũ không thêm nhãn thừa `"Nhận xét văn bản"`, tránh làm nhiễu thị giác và bảo toàn các test cũ.
> 4. Khi **chỉ có ghi âm (tổ hợp b)**: chỉ hiển thị `FeedbackAudioPlayer` dưới heading `"Nhận xét"` (ở `AttemptGradeCard`) hoặc dưới bảng tiêu chí (ở `WritingReview`), tuyệt đối không hiển thị `<p>` trống hay dấu ngoặc kép trống `“”`.

### 3.2. Component chia sẻ `FeedbackAudioPlayer` (`apps/student/src/components/quiz/feedback-audio-player.tsx`)

- **Props thiết kế:**
  - `attemptId: string`
  - `audio: QuizAttemptGradeAudio` (durationSec, mimeType, uploadedAt, name?)
  - `compact?: boolean` (`true` cho `AttemptGradeCard scrollable` & `WritingReview`, `false` cho bản thường)
  - `onPlayStart?: () => void` (tùy chọn, dùng trên màn Speaking để tạm dừng `QuizMediaPlayer` nếu đang phát, tránh 2 tiếng chạy chồng theo `AC-23`)
  - Caller gắn `key={audio.uploadedAt}` để khi giáo viên cập nhật bản ghi âm mới, player tự reset state sạch sẽ.
- **Máy trạng thái tải & phát âm thanh (1 chạm nghe ngay):**
  1. **`idle` (Sẵn sàng — 1 chạm nghe ngay):**
     - Khung: `@container rounded-lg border border-border bg-muted/30` (`p-3` thường / `p-2.5` khi `compact`).
     - Bố cục: `flex flex-col gap-2.5 @[340px]:flex-row @[340px]:items-center @[340px]:justify-between`.
     - Khối trái (`flex items-center gap-2.5 min-w-0`):
       - Vòng tròn icon: `flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary` (compact: `size-8`) chứa `<Volume2 aria-hidden="true" className="size-4" />`.
       - Chữ: dòng 1 **"Nhận xét ghi âm"** (`font-medium text-foreground text-sm`), dòng 2 **"Thời lượng {mm}:{ss}"** (hoặc **"Chạm để nghe"** nếu thiếu `durationSec`, `font-mono text-muted-foreground text-xs tabular-nums`).
     - Khối phải: nút chính **`Nghe nhận xét`** (`variant="default"`, `size="sm"`, `className="min-h-11 w-full @[340px]:w-auto sm:min-h-9"`, icon `<Play aria-hidden="true" className="size-3.5 fill-current" />`).
  2. **`loading` (Đang tải tệp âm thanh):**
     - Nút đổi trạng thái `disabled` với `<Loader2 aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />` + **"Đang tải bản ghi…"**; giữ ổn định chiều cao thẻ tránh nhảy layout (CLS).
     - Fetch blob có cookie + cơ chế tự hồi phục `403 ORG_MISMATCH` (`x-student-org-id`, tái dùng pattern của `fetchQuizMediaObjectUrl` trong `apps/student/src/lib/repos/quiz.ts`). Nếu `401` → `reauth()`.
  3. **`ready` (Đang hiển thị trình phát):**
     - Header gọn 1 dòng: `<Volume2 aria-hidden="true" className="size-3.5 text-primary shrink-0" />` + **"Nhận xét ghi âm"** (`font-medium text-foreground text-xs`) + **`{mm}:{ss}`** (`font-mono text-muted-foreground text-xs tabular-nums`, căn phải).
     - `<audio ref={audioRef} src={fetchedUrl} controls preload="metadata" aria-label="Nhận xét ghi âm của giáo viên" className="h-11 w-full min-w-0 sm:h-10" onPlay={() => onPlayStart?.()} onError={() => setPlaybackError(true)} />`
     - **Chạm 1 lần tự phát:** Ngay khi blob tải xong và `<audio>` mount, gọi `void audioRef.current?.play().catch(() => {})`. Trên Desktop và Android Chrome, âm thanh phát ngay lập tức sau 1 lần chạm. Nếu iOS Safari chặn `play()` vì nằm sau hàm async fetch, `catch` nuốt êm mà **không** báo lỗi giả — trình phát native đã hiện sẵn ngay vị trí ngón tay để học viên chạm phát lại tức thì.
  4. **`load_error` (Lỗi mạng / `404` / `5xx`):**
     - Chỉ báo lỗi cục bộ ngay trong thẻ (`role="alert"`), **không** làm hỏng cả `AttemptGradeCard` hay `WritingReview` (điểm số, tiêu chí, highlight và text vẫn đọc bình thường theo `AC-26`):
     - Khung `rounded-lg border border-destructive/40 bg-destructive-soft p-3 text-foreground text-sm` với `<AlertCircle aria-hidden="true" className="size-4 text-destructive" />` *"Không tải được bản ghi âm nhận xét. Vui lòng thử lại."* + nút **`Thử tải lại`** (`variant="outline"`, `size="sm"`, `className="min-h-11 sm:min-h-9 border-input bg-background"`).
  5. **`playback_error` (Lỗi codec / trình duyệt không giải mã được):**
     - Tương tự `QuizMediaPlayer`, hiển thị `role="alert"` ngay dưới `<audio>`:
       - *"Trình duyệt không phát được định dạng này."* + liên kết **`Tải bản ghi về`** (`href={fetchedUrl}`, `download={audio.name || "nhan-xet-giao-vien"}`, `className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4 sm:min-h-0"`).
  6. **Dọn dẹp tài nguyên:** Hủy `AbortController` và `URL.revokeObjectURL(fetchedUrl)` khi unmount hoặc đổi `attemptId`/`uploadedAt`.

### 3.3. Thiết kế chi tiết từng bề mặt cổng học viên

#### A. `AttemptGradeCard` — Bản thường (`scrollable = false`: Speaking, Writing thường, Hybrid Writing)
- **Vị trí dùng:**
  - `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx` (Speaking & Writing không chia khung).
  - `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx` (`detail-hybrid-writing-section`).
- **Thay đổi trong `AttemptGradeCard`:**
  - Giữ nguyên `bandBlock` và `criteriaBlock`.
  - Vùng `feedbackBlock` khi `hasAudio || hasText`:
    ```text
    <h3 className="mt-4 font-medium text-foreground text-sm">Nhận xét</h3>
    <div className="mt-2 flex flex-col gap-3">
      {hasAudio && (
        <FeedbackAudioPlayer
          key={audio.uploadedAt}
          attemptId={attemptId}
          audio={audio}
          compact={scrollable}
          onPlayStart={onAudioPlayStart}
        />
      )}
      {hasText && (
        <div className="flex flex-col gap-1">
          {hasAudio && (
            <span className="font-medium text-muted-foreground text-xs">
              Nhận xét văn bản
            </span>
          )}
          <p
            className="whitespace-pre-wrap break-words text-[15px] italic leading-[1.7]"
            data-testid="grade-feedback"
          >
            {grade.feedback}
          </p>
        </div>
      )}
    </div>
    ```
  - **Phân biệt rõ trên trang Kết quả Speaking (`$attemptId.tsx`):**
    - Trên Speaking có **2 audio** cùng trang:
      1. Phía trên (`h2 "Bài nói của bạn"`): `QuizMediaPlayer` giữ nút outline **"Nghe lại bài nói"** và `<audio aria-label="Bản ghi bài nói">`.
      2. Phía dưới bên trong card `AttemptGradeCard` (`h2 "Kết quả chấm của giáo viên"`): `FeedbackAudioPlayer` dùng nút primary **"Nghe nhận xét"**, tiêu đề **"Nhận xét ghi âm"** và `<audio aria-label="Nhận xét ghi âm của giáo viên">`.
    - Khi học viên phát một trình phát, trang `$attemptId.tsx` hỗ trợ tạm dừng trình phát kia (`pause()` trên `audio`/`video` còn lại trong trang) để không bị 2 giọng nói phát đè (`AC-23`).

#### B. `AttemptGradeCard` — Bản `scrollable = true` (Writing split-view từ `921px`)
- **Kiểm tra hình học & khoảng thở trong khung cuộn (`$attemptId.tsx`):**
  - Container màn hình: `max-w-[1120px]`, lưới `app:grid app:grid-cols-[1.3fr_1fr] app:items-start app:gap-8` (bật từ `--breakpoint-app: 921px`).
  - Ở desktop `1440×900`: cột phải rộng ~`459px` (bên trong card `p-5` còn ~`419px`), chiều cao khung `app:max-h-[calc(100svh-6rem)]` trừ heading + meta còn phần thân cuộn `attempt-grade-body` cao ~`732px`.
  - Ở laptop `1280×720`: phần thân cuộn `attempt-grade-body` cao ~`552px`.
  - Ở biên breakpoint `921px`: cột phải rộng ~`372px` (bên trong card `p-5` còn ~`332px`).
  - `bandBlock("text-7xl")` + `criteriaBlock` (4 dòng) chiếm khoảng `260–288px` → còn `264–444px` không gian hiển thị ngay trong khung nhìn đầu tiên trước khi cần cuộn!
- **Quy tắc tối ưu khoảng thở & chống tràn trong `scrollable`:**
  1. Bọc nội dung bên trong `attempt-grade-body` bằng `min-w-0` (và truyền `compact={true}` vào `FeedbackAudioPlayer`) để `<audio controls>` không bao giờ kéo rộng cột gây thanh cuộn ngang ở `921px`.
  2. Nhờ `@container` ngưỡng `@[340px]` của `FeedbackAudioPlayer`: ở `1440×900` (nội dung `419px`), card audio ở `idle` nằm gọn **1 hàng** cao chỉ ~`56px`, đủ chỗ nhìn thấy ngay cả khối text nhận xét bên dưới không cần cuộn ngay. Ở biên `921px` (nội dung `332px`), nút `Nghe nhận xét` tự xuống hàng full-width để không ép chữ.
  3. Giữ khoảng đệm đáy thẻ `p-5 pb-6` trong `attempt-grade-body` (và `scroll-pb-4`) để khi cuộn hết nhận xét văn bản dài, dòng cuối luôn có khoảng thở sạch khỏi viền dưới khung cuộn.
  4. Lưu ý thuộc tính `tabIndex={isWide ? 0 : undefined}` hiện có trên `attempt-grade-body` vẫn giữ nguyên; các nút/audio bên trong card vẫn vào được bình thường bằng phím `Tab`.

#### C. `WritingReview` (Lịch sử làm bài `/history` → `apps/student/src/components/history/writing-review.tsx`)
- **Kiểm tra khung cha (`HistoryList`):** `WritingReview` nằm trong `<td colSpan={6} className="pb-4">` bên trong `div.overflow-x-auto`. Nếu không đặt `min-w-0` trên 2 cột grid, `<audio>` có thể ép rộng bảng trên màn nhỏ.
- **Điều chỉnh bố cục `WritingReview`:**
  - Grid cha: giữ `mt-4 grid gap-6 lg:grid-cols-[1.3fr_1fr] lg:items-start`.
  - Thêm `min-w-0` cho cả cột trái (bài viết + highlight) lẫn cột phải (`min-w-0 self-start rounded-xl border bg-card p-5`).
  - Trong cột phải khi `grade !== null`:
    - Giữ nguyên thang điểm badge, `Band tổng` / `Điểm tổng`, và bảng 4 tiêu chí.
    - Đặt khối nhận xét bên dưới bảng tiêu chí (`mt-4 flex flex-col gap-3`) theo đúng 4 tổ hợp:
      - **Chỉ ghi âm:** hiện `FeedbackAudioPlayer` (`compact`), **tuyệt đối không** hiện `“”`.
      - **Chỉ văn bản:** giữ nguyên `<p className="whitespace-pre-wrap break-words border-border border-l-2 pl-3 text-muted-foreground text-sm italic">“{grade.feedback}”</p>`.
      - **Cả ghi âm và text:** hiện (1) `FeedbackAudioPlayer` (`compact`) → (2) nhãn phụ **"Nhận xét văn bản"** (`text-xs font-medium text-muted-foreground`) + trích dẫn `<p className="whitespace-pre-wrap break-words border-border border-l-2 pl-3 text-muted-foreground text-sm italic">“{grade.feedback}”</p>`.
      - **Trống cả 2:** không hiện vùng nhận xét.
    - Khi `!grade`: giữ nguyên *"Giáo viên chưa chấm bài này."*

### 3.4. Wireframe ASCII — Cổng học viên

#### (1) `AttemptGradeCard` `scrollable` — Writing split-view Desktop (`1440×900`, tổ hợp cả 2)
```text
+---------------------------------------------------------------------------------+
| Bài viết của bạn (1.3fr, ~637px)        | Kết quả chấm của giáo viên (1fr, ~459px)|
| 286 từ                                  | Chấm lúc 14:20 16/12/2026             |
| +-------------------------------------+ | +-----------------------------------+ |
| | Nowadays, technology has [changed]  | | | BAND TỔNG                         | |
| | [Ghi chú: Dùng "transformed"...]    | | | 6.5                               | |
| | the way people communicate...       | | |-----------------------------------| |
| |                                     | | | Task Response                 6.5 | |
| |                                     | | | Coherence & Cohesion          7.0 | |
| |                                     | | | Lexical Resource              6.0 | |
| |                                     | | | Grammatical Range & Accuracy  6.5 | |
| |                                     | | |                                   | |
| |                                     | | | Nhận xét                          | |
| |                                     | | | +-------------------------------+ | |
| |                                     | | | | 🔊 Nhận xét ghi âm     01:24  | | |
| |                                     | | | |    [ ▶ Nghe nhận xét ]        | | |
| |                                     | | | +-------------------------------+ | |
| |                                     | | | Nhận xét văn bản                  | |
| |                                     | | | Luận điểm rõ ràng, ví dụ ở thân | |
| |                                     | | | bài 2 thuyết phục. Cần chú ý...   | |
| +-------------------------------------+ | +-----------------------------------+ |
+---------------------------------------------------------------------------------+
```

#### (2) Trang kết quả Speaking — Mobile (`375×812`, phân biệt 2 player)
```text
+-----------------------------------+
| Bạn đã nộp bài lúc 14:10 16/12... |
|                                   |
| Bài nói của bạn                   |
| [🎵 speaking-part2.m4a · 2,4 MB]  |
| [ ▶ Nghe lại bài nói ]            |  <-- button outline (bài học viên)
|                                   |
| +-------------------------------+ |
| | Kết quả chấm của giáo viên    | |
| | BAND TỔNG                     | |
| | 6.5                           | |
| |-------------------------------| |
| | Fluency & Coherence       6.5 | |
| | ...                           | |
| |                               | |
| | Nhận xét                      | |
| | +---------------------------+ | |
| | | 🔊 Nhận xét ghi âm        | | |
| | |    Thời lượng 01:24       | | |
| | | [ ▶ Nghe nhận xét (44px) ]| | |  <-- button primary (lời GV)
| | +---------------------------+ | |
| | Nhận xét văn bản              | |
| | Phát âm cuối từ tốt, tốc độ   | |
| | nói ổn định...                | |
| | Chấm lúc 14:20 16/12/2026     | |
| +-------------------------------+ |
+-----------------------------------+
```

#### (3) `WritingReview` trong Lịch sử làm bài (`HistoryList`)
```text
+-------------------------------------------------------------------------+
| Bài viết kèm highlight (#anno)       | BAND TỔNG  6.0                   |
| ...                                  |----------------------------------|
|                                      | Task Response                6.0 |
|                                      | Coherence & Cohesion         6.5 |
|                                      | Lexical Resource             6.0 |
|                                      | Grammatical Range            5.5 |
|                                      |----------------------------------|
|                                      | +------------------------------+ |
|                                      | | 🔊 Nhận xét ghi âm   01:10   | |
|                                      | | ▶ [===o---------] 00:00/01:10| |
|                                      | +------------------------------+ |
|                                      | Nhận xét văn bản                 |
|                                      | | “A clear position with       | |
|                                      | |  relevant support...”        | |
+-------------------------------------------------------------------------+
```

---

## 4. Bảng tổng hợp Microcopy tiếng Việt chuẩn hóa

| Ngữ cảnh | Vị trí / Thành phần | Chuỗi tiếng Việt chuẩn (không dùng thuật ngữ kỹ thuật) |
| :--- | :--- | :--- |
| **GV · Recorder (`idle`)** | Tiêu đề / Phụ đề / Nút | `Nhận xét ghi âm` / `Tuỳ chọn · Tối đa 05:00` / `Ghi âm nhận xét` |
| **GV · Recorder (`requesting_mic`)** | Nhãn / Phụ đề / Nút | `Đang xin quyền Micro…` / `Bấm Cho phép trên hộp thoại của trình duyệt.` / `Huỷ` |
| **GV · Recorder (`recording`)** | Nhãn / Thời gian / Nút | `Đang ghi âm` / `{mm}:{ss} / 05:00` / `Dừng & lưu` / `Huỷ` |
| **GV · Recorder (cảnh báo 30s)** | Khi `elapsedSec >= 270` | `Sắp đạt giới hạn 05:00 — hệ thống sẽ tự dừng và giữ bản ghi.` |
| **GV · Recorder (tự dừng 05:00)** | Live region & ghi chú | `Đã đạt thời lượng tối đa 05:00 — đang lưu bản ghi.` |
| **GV · Recorder (khi Ghi lại)** | Ghi chú nhỏ trong lúc thu | `Bản ghi cũ vẫn được giữ nguyên cho tới khi bạn bấm Dừng & lưu.` |
| **GV · Recorder (`uploading`)** | Nhãn / Phụ đề / Nút | `Đang tải bản ghi âm lên…` / `Vui lòng giữ trang mở trong giây lát.` / `Huỷ tải lên` |
| **GV · Recorder (`ready`)** | Badge trạng thái | `Nháp · Chưa gửi học viên` \| `Đã gửi học viên` \| `Bản mới · Chờ cập nhật điểm` |
| **GV · Recorder (`ready`)** | Nút nghe & hành động | `Nghe lại nhận xét` / `Ghi lại` / `Hoàn tác về bản cũ` / `Xoá` |
| **GV · Recorder (xác nhận xoá)** | Hộp `alertdialog` | Nháp: `Xoá bản ghi âm nhận xét nháp này?` • Đã công bố: `Đánh dấu gỡ bản ghi âm này? Bản ghi sẽ bị xoá khỏi kết quả học viên sau khi bạn bấm “Cập nhật điểm”.` • Nút: `Xoá bản ghi` / `Giữ lại` |
| **GV · Recorder (`pending_delete`)** | Tiêu đề / Mô tả / Nút | `Bản ghi âm sẽ bị gỡ sau khi cập nhật` / `Học viên vẫn nghe bản ghi cũ cho đến khi bạn bấm “Cập nhật điểm”.` / `Hoàn tác` / `Ghi âm mới` |
| **GV · Hiển thị cả 2** | Dưới khối ghi âm | `Học viên sẽ xem được cả nhận xét văn bản và bản ghi âm.` |
| **GV · Guardrail khi đang ghi** | Trên nút `Lưu nháp`/`Gửi điểm` | `Đang ghi âm nhận xét — hãy bấm “Dừng & lưu” hoặc “Huỷ” trước khi lưu nháp hoặc gửi điểm.` |
| **GV · Guardrail khi upload lỗi** | Trên nút `Gửi điểm` | `Bản ghi âm chưa tải lên được máy chủ. Hãy bấm “Thử tải lại” hoặc “Huỷ bản ghi này” trước khi gửi điểm.` |
| **GV · Chế độ chỉ đọc (`ta`)** | Bài đã chốt có / không audio | Có audio: `Bài đã chốt điểm — chế độ chỉ xem.` • Không có: `Bài đã chốt điểm — không có nhận xét ghi âm.` |
| **GV · Lỗi Micro / Trình duyệt** | `permission_denied` / `not_found` / `mic_interrupted` / `too_short` / `file_too_large` | Xem chi tiết bảng Mục 1.3 mục (8); nút thử lại: `Thử lại` / `Thử ghi lại` / `Thử tải lại` / `Huỷ bản ghi này` |
| **GV · Modal xác nhận** | Badge & nhãn | `Ghi âm + Văn bản` • `Nhận xét ghi âm` • `Nghe thử` • `Nhận xét văn bản` • Khi gỡ audio: `Đã gỡ nhận xét ghi âm trước đó khỏi kết quả học viên.` • Khi trống cả 2: `Chưa có nhận xét tổng cho học viên.` |
| **HV · Player (`idle`/`loading`)** | Tiêu đề / Thời lượng / Nút | `Nhận xét ghi âm` / `Thời lượng {mm}:{ss}` (hoặc `Chạm để nghe`) / `Nghe nhận xét` / `Đang tải bản ghi…` |
| **HV · Tổ hợp cả 2** | Nhãn phụ khối văn bản | `Nhận xét văn bản` |
| **HV · Lỗi tải / lỗi phát** | `load_error` / `playback_error` | `Không tải được bản ghi âm nhận xét. Vui lòng thử lại.` (`Thử tải lại`) • `Trình duyệt không phát được định dạng này.` (`Tải bản ghi về`) |
| **Screen-reader (`aria-label`)** | `<audio>` GV / HV | GV: `Bản ghi âm nhận xét của giáo viên` • HV: `Nhận xét ghi âm của giáo viên` (phân biệt với `Bản ghi bài nói`) |

---

## 5. Design System Tokens (Light/Dark), Motion, Responsive, Accessibility & `data-testid`

### 5.1. Token màu & Contrast WCAG 2.1 AA / 1.4.11 (từ `packages/ui/src/styles/globals.css`)
- **Tuyệt đối cấm:** không dùng `bg-white`, `text-black`, `bg-amber-*`, `bg-red-*`, hay mã hex cứng; không đặt chữ màu `text-warn` hoặc `text-destructive` trực tiếp lên nền `bg-warn-soft` / `bg-destructive-soft` (luôn dùng `text-foreground` để giữ độ tương phản cao ở cả Light lẫn `.dark`).

| Thành phần UI | Token sử dụng | Ghi chú tương phản Light & `.dark` |
| :--- | :--- | :--- |
| Khung `idle` / `ready` / Player HV | `bg-muted/25` hoặc `bg-card`, viền `border-border`, chữ `text-foreground` | Tương phản chữ/nền `> 11:1` ở cả 2 theme |
| Khung `recording` / `upload_error` / confirm xoá | `border-destructive/50 bg-destructive-soft text-foreground` (chấm/icon dùng `bg-destructive` / `text-destructive`) | Chữ dùng `--foreground` nên đạt AA/AAA ở cả 2 theme; chấm đỏ chỉ làm tín hiệu đồ hoạ kèm nhãn chữ |
| Khung `pending_delete` & banner guardrail | `border-warn/60 bg-warn-soft text-foreground` (chỉ icon/chấm dùng `text-warn` / `bg-warn`) | Đạt ≥ 17:1 Light & ≥ 7:1 Dark |
| Nút `outline` (`Ghi âm nhận xét`, `Ghi lại`, `Thử tải lại`, `Giữ lại`) | `border-input bg-background hover:bg-accent dark:bg-input/30 dark:hover:bg-input/50` | Viền `--input` đạt **4.73:1** (Light) / **7.63:1** (Dark) — đạt WCAG 1.4.11 (`≥ 3:1`) |
| Badge trạng thái trong recorder | `<Badge variant="outline">` + chấm `bg-warn` / `bg-success` + chữ `text-foreground` | Không bị tụt tương phản ở `.dark` |
| Chữ phụ (`01:24`, phụ đề, nhãn `Nhận xét văn bản`) | `text-muted-foreground` (`0.45` Light / `0.708` Dark) | Đạt **6.82:1+** trên `--muted` và **7.44:1** trên `--background` |
| Focus ring mọi control | `focus-visible:shadow-[var(--focus-ring)]` hoặc `focus-visible:ring-[3px] focus-visible:ring-ring/50` | Rõ ràng trên cả Light và `.dark` |

### 5.2. Checklist Light Mode & Dark Mode (theo `REVIEW.md`)
- [ ] Kiểm tra trực quan Light mặc định và `.dark` trên 4 màn hình: `GradeForm`, `PublishGradeConfirmModal`, `AttemptGradeCard` (`scrollable` & thường), `WritingReview`.
- [ ] Không dùng `text-warn` hoặc `text-destructive` làm màu chữ trên nền `*-soft` — chỉ dùng cho chấm tròn/icon, toàn bộ chữ đọc dùng `text-foreground`.
- [ ] Trình phát `<audio controls>` nằm trong container `min-w-0` nền `bg-card` hoặc `bg-muted/30` (khai báo `:root { color-scheme: light }` và `.dark { color-scheme: dark }` sẵn có trong `globals.css` giúp trình duyệt tự đổi skin control `<audio>` theo theme!).

### 5.3. Motion & `prefers-reduced-motion: reduce`
- Chỉ báo đang ghi âm dùng `motion-safe:animate-pulse`; khi bật `prefers-reduced-motion: reduce`, thay bằng vòng tĩnh `motion-reduce:ring-2 motion-reduce:ring-destructive/30`.
- Icon đang tải dùng `motion-safe:animate-spin motion-reduce:animate-none`.
- Chuyển màu nền/viền giữa các trạng thái dùng `transition-colors duration-150` (`--motion-fast`, `--ease-standard`); không có animation bật nảy hay entrance choreography.

### 5.4. Ma trận Responsive (4 ngưỡng + `320px` Reflow)

| Breakpoint / Viewport | Cổng GV (`GradeForm` & Modal) | Cổng HV (`AttemptGradeCard` & `WritingReview`) |
| :--- | :--- | :--- |
| **`1440×900` (Desktop)** | Cột phải ~`476px`: recorder `idle` 1 hàng (`@[340px]:flex-row`); `ready` hiển thị `<audio h-10>` 1 hàng, nút `Ghi lại` + `Xoá` ngang hàng; Modal rộng `max-w-[480px]` hiển thị đủ 2 khối không chật | `AttemptGradeCard scrollable` ở `~459px` (`p-5` → ~`419px`): `FeedbackAudioPlayer` `idle` 1 hàng (`56px`), `<audio h-10>` không tràn ngang; `WritingReview` 2 cột `1.3fr_1fr` |
| **`921px` (Biên split Writing)** | 2 cột `lg:grid-cols-[1.3fr_1fr]` từ `1024px` (dưới `1024px` 1 cột rộng rãi) | Cột phải `AttemptGradeCard scrollable` rộng ~`332px` (`< @[340px]`): nút `Nghe nhận xét` tự xuống hàng `w-full` không ép chữ `Nhận xét ghi âm` |
| **`768×1024` (Tablet)** | 1 cột xếp dọc (~`720px`), thao tác chạm `min-h-11` trên các nút điều khiển ghi âm | 1 cột xếp dọc; `WritingReview` xếp 1 cột `grid-cols-1` dưới `lg` |
| **`375×812` (Mobile)** | Card `p-4 sm:p-6`: nội dung ~`311px`; nút chính `Ghi âm nhận xét`, `Dừng & lưu`, `Huỷ`, `Ghi lại`, `Xoá`, `Nghe lại nhận xét` đều đạt `min-h-11` (`44px`); Modal `scrollableBody` giữ footer cố định | Nút `Nghe nhận xét`, `Thử tải lại`, `<audio className="h-11 w-full">` đạt vùng chạm `≥ 44px`; khoảng cách giữa các nút tương tác `≥ 8px` (`gap-2`) chống bấm nhầm |
| **`320px` Reflow** | **0 thanh cuộn ngang**: mọi flex/grid item đặt `min-w-0`; header `ready` (`Nhận xét ghi âm` + badge + thời lượng) dùng `flex-wrap`; hộp xác nhận xoá xếp cột (`@[360px]:flex-row`) | **0 thanh cuộn ngang**: `WritingReview` có `min-w-0` trên cả 2 cột trong `overflow-x-auto` của `HistoryList`; `FeedbackAudioPlayer` xếp dọc `w-full`, text `break-words` |

### 5.5. Checklist Accessibility (WCAG 2.1 AA)
- **Thứ bậc Heading & Semantic Landmarks:**
  - Cổng GV: sử dụng `<section aria-label="Nhận xét ghi âm">` (không dùng `<div role="region">` theo rule `useSemanticElements` của Biome).
  - Cổng HV: giữ `<h2 id="grade-heading">` → `<h3 className="mt-4 ...">Nhận xét</h3>` trong `AttemptGradeCard`.
- **Live Region duy nhất (`aria-live="polite"`):**
  - Đặt đúng **1** thẻ `<p className="sr-only" aria-live="polite" data-testid="audio-feedback-live-status">` trong `FeedbackAudioRecorder` (và **1** vùng tương tự trong `FeedbackAudioPlayer`) để thông báo các chuyển trạng thái quan trọng (*"Đã bắt đầu ghi âm nhận xét."*, *"Còn 30 giây trước khi đạt giới hạn 5 phút."*, *"Đã đạt thời lượng tối đa 05:00 — đang lưu bản ghi."*, *"Đã lưu bản ghi âm nháp."*, *"Đã xoá bản ghi âm."*, *"Đã khôi phục bản ghi âm."*, *"Đang tải bản ghi âm…"*).
  - **Tuyệt đối không** gắn `aria-live` lên đồng hồ `01:42 / 05:00` đang đếm từng giây.
  - Các lỗi tức thời (thiếu micro, upload lỗi, xoá lỗi, tải audio lỗi, lỗi phát) dùng `role="alert"`.
- **Quản lý Focus bàn phím (`Tab` / `Enter` / `Space` / `Escape`):**
  - Khi bấm `Ghi âm nhận xét` → bắt đầu thu âm (`recording`): chuyển focus vào nút **`Dừng & lưu`**.
  - Khi bấm `Huỷ` ở `requesting_mic` hoặc `recording`: trả focus về nút kích hoạt ban đầu (`Ghi âm nhận xét` hoặc `Ghi lại`).
  - Khi bấm `Xoá` → mở hộp xác nhận inline: hỗ trợ `Escape` đóng hộp và trả focus về nút **`Xoá`**; sau khi xác nhận xoá xong (về `idle` hoặc `pending_delete`), trả focus về nút chính tiếp theo (`Ghi âm nhận xét` hoặc `Hoàn tác`), tuyệt đối không rơi focus về `<body>`.
  - Khi xảy ra `upload_error`: chuyển focus về nút **`Thử tải lại`** (nếu có) hoặc vùng cảnh báo lỗi.
  - Khi bấm `Nghe nhận xét` ở cổng học viên → tải xong sang `ready`: chuyển focus vào `<audio controls>` (hoặc giữ nguyên nút phát nếu người dùng đã chuyển chỗ khác).
- **Kích thước chạm & Ràng buộc ngôn ngữ:** mọi nút thao tác audio trên mobile đều đạt `min-h-11` (`44px`), không nhúng số liệu động gây vỡ tên nút, và vẫn dùng `tabular-nums` cho mọi chuỗi thời lượng `mm:ss`.

### 5.6. Bảng `data-testid` chuẩn hóa cho Dev & QA

| Bề mặt | Thành phần | `data-testid` | Ghi chú thuộc tính / Trạng thái |
| :--- | :--- | :--- | :--- |
| **GV · `GradeForm`** | Vỏ khối ghi âm | `audio-feedback-recorder` | `data-state="idle\|requesting_mic\|recording\|uploading\|upload_error\|ready\|pending_delete\|error\|unsupported"` |
| **GV · `GradeForm`** | Nút bắt đầu ghi / ghi lại | `audio-feedback-record-btn`, `audio-feedback-re-record-btn` | — |
| **GV · `GradeForm`** | Đồng hồ & nút khi đang ghi | `audio-feedback-timer`, `audio-feedback-stop-btn`, `audio-feedback-cancel-btn` | `audio-feedback-limit-warning` khi `>= 04:30` |
| **GV · `GradeForm`** | Thanh tiến độ & spinner upload | `audio-feedback-uploading`, `audio-feedback-upload-cancel-btn` | — |
| **GV · `GradeForm`** | Trạng thái lỗi upload & thử lại | `audio-feedback-error`, `audio-feedback-retry-upload-btn`, `audio-feedback-discard-btn` | `data-error-kind` |
| **GV · `GradeForm`** | Badge & thời lượng khi `ready` | `audio-feedback-status-badge`, `audio-feedback-duration` | `data-sync="draft\|published\|staged"` |
| **GV · `GradeForm`** | Nghe lại trên GV | `audio-feedback-play-btn`, `audio-feedback-player` | — |
| **GV · `GradeForm`** | Xoá & xác nhận xoá inline | `audio-feedback-delete-btn`, `audio-feedback-delete-confirm`, `audio-feedback-delete-confirm-btn`, `audio-feedback-delete-cancel-btn` | — |
| **GV · `GradeForm`** | Chờ gỡ & Hoàn tác (`isPublished`) | `audio-feedback-pending-delete`, `audio-feedback-undo-btn` | — |
| **GV · `GradeForm`** | Chỉ báo cả 2 & Guardrail | `audio-feedback-both-hint`, `audio-feedback-action-guard`, `audio-feedback-live-status` | — |
| **GV · Modal** | Khối audio trong modal | `confirm-publish-audio-feedback`, `confirm-publish-audio-duration`, `confirm-publish-audio-player` | — |
| **GV · Modal** | Khối text & ghi chú gỡ | `confirm-publish-text-feedback`, `confirm-publish-audio-removed-note` | — |
| **HV · Player** | Vỏ trình phát audio GV | `student-audio-feedback-player` | `data-state="idle\|loading\|ready\|load_error\|playback_error"` |
| **HV · Player** | Nút nghe, retry & tải về | `student-audio-feedback-play-btn`, `student-audio-feedback-audio`, `student-audio-feedback-duration`, `student-audio-feedback-retry-btn`, `student-audio-feedback-download-link` | — |
| **HV · Cards** | Nhãn phụ khối text khi có cả 2 | `student-text-feedback-label` | Cùng `grade-feedback` sẵn có của `AttemptGradeCard` |
