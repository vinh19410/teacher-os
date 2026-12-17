# Đặc tả UX/UI, Microcopy, Accessibility & Test Contract — Nộp nhiều file Speaking (tối đa 10 file, 50 MB/file)

> **Worktree:** `/data/projects/teacher-os-feat-speaking-multi-upload` (nhánh `feat/speaking-multi-upload`, tách từ `origin/develop` @ `6e964515`)  
> **Yêu cầu người dùng:** *"Nộp speaking bây giờ sẽ cho phép học viên upload nhiều file 1 lượt (giới hạn 10 file) mỗi file tối đa 50 mb"*  
> **Phạm vi tài liệu:** Đặc tả UX/UI, luồng trạng thái, hàng đợi upload nhiều file, microcopy tiếng Việt, tương tác phát lại, Design System v2 (Light/Dark, contrast, responsive), Accessibility (WCAG 2.1 AA), bảng `data-testid` và kiểm toán chuỗi bị unit/E2E test khóa cho cả **Cổng học viên (`apps/student`)**, **Shared UI (`packages/ui`)** và **Cổng giáo viên (`apps/web`)**.  
> **Nguồn codebase & tài liệu đã đọc trực tiếp:** `DESIGN.md`, `packages/ui/src/styles/globals.css`, `packages/ui/src/components/attachment.tsx`, `packages/ui/src/components/quiz/media-dropzone.tsx`, `packages/ui/src/components/quiz/quiz-speaking-footer.tsx`, `packages/api/src/contracts.ts`, `packages/api/src/lib/quiz-media.ts`, `packages/api/src/lib/feedback-audio.ts`, `apps/student/src/components/quiz/speaking-submission-panel.tsx`, `apps/student/src/components/quiz/speaking-upload-state.ts`, `apps/student/src/components/quiz/quiz-media-player.tsx`, `apps/student/src/components/quiz/quiz-take-view.tsx`, `apps/student/src/components/quiz/practice-intro-screen.tsx`, `apps/student/src/lib/speaking-video-audio-extractor.ts`, `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx`, `apps/web/src/components/grading/submission-view.tsx`, `apps/web/src/components/grading/submission-media-player.tsx`, `apps/web/src/components/grading/speaking-transcript-panel.tsx`, `apps/web/src/routes/_auth/grading/$attemptId.tsx`, `apps/web/src/components/materials/material-upload-queue.tsx`, `apps/web/src/lib/material-upload-queue.ts`, `apps/web/src/components/vocab/vocab-word-row.tsx`, `plans/261216-speaking-extract-audio-only/reconciled-decisions.md`, `plans/261216-speaking-extract-audio-only/ux-spec.md`, `apps/student/test/speaking-submission-panel.test.tsx`, `apps/student/test/speaking-upload-state.test.ts`, `apps/student/test/quiz-take-view.test.tsx`, `apps/student/test/practice-intro-screen.test.tsx`, `apps/student/test/attempt-summary.test.tsx`, `apps/student/test/quiz-media.test.ts`, `apps/web/src/components/grading/submission-view.test.tsx`, `apps/web/src/components/grading/speaking-transcript-panel.test.tsx`, `apps/e2e/specs/student-quiz-take-review.spec.ts`, `apps/e2e/specs/teacher-grade-submission.spec.ts`, `apps/e2e/specs/teacher-speaking-transcript.spec.ts`, `apps/e2e/specs/grading-audio-feedback.spec.ts`.

---

## 0. Tổng quan, Bài toán, Nguyên tắc UX & Điểm cần chốt Đợt 2

### 0.1. Bài toán thực tế & phạm vi thay đổi
- Học viên làm bài Speaking (đặc biệt các đề gồm Part 1, Part 2, Part 3 hoặc nhiều câu hỏi riêng lẻ) thường ghi âm thành nhiều file ngắn rời nhau trên điện thoại/máy tính, thay vì gộp thành 1 file duy nhất. Ngoài ra, một số bản ghi WAV hoặc bài nói dài có dung lượng từ `25 MB` đến `50 MB`.
- Tính năng mới mở rộng từ **1 file** (giới hạn audio `25 MB`) sang **nhiều file trong 1 lượt hoặc thêm nhiều lượt, tối đa `10` file/attempt**, **mỗi file tối đa `50 MB`**.
- **Ranh giới kỹ thuật liên quan trực tiếp đến UX:** dịch vụ Speech-to-Text (`SPEAKING_ANALYSIS_AUDIO_MAX_BYTES = 25 MB` trong `apps/server/src/lib/speaking-analysis/media.ts:20`) vẫn giữ trần **25 MB/file**. Do đó:
  - Cổng học viên vẫn nhận và lưu thành công file bài nói có dung lượng `25 MB < size ≤ 50 MB` (không báo lỗi cho học viên và tuyệt đối không lộ giới hạn phân tích AI sang cổng học viên — giữ bất biến `BR-001`).
  - Cổng giáo viên phải xử lý **graceful degradation theo từng file**: những file `≤ 25 MB` vẫn được tạo transcript và phân tích lỗi ngữ pháp/ý tưởng bình thường; file `> 25 MB` (hoặc lỗi cục bộ 1 file) chỉ hiển thị cảnh báo cục bộ ngay tại phân đoạn của file đó để giáo viên bấm nghe trực tiếp trên trình phát, không làm hỏng trải nghiệm chấm các file còn lại.

### 0.2. Sáu nguyên tắc UX cốt lõi
1. **Không hủy cả đợt chọn khi trộn file hợp lệ với file lỗi hoặc chọn dư:** Khi học viên kéo thả hoặc chọn nhiều file cùng lúc, mọi file hợp lệ trong phạm vi slot còn trống (`remainingSlots`) được đưa vào hàng đợi xử lý ngay; file sai định dạng, vượt dung lượng hoặc vượt quá giới hạn 10 file được báo lý do rõ ràng, tách biệt, không làm mất công học viên chọn lại từ đầu.
2. **Độc lập từng dòng trong hàng đợi upload:** Mỗi file có trạng thái riêng (`đang chờ`, `đang tách âm thanh`, `đang tải lên %`, `đang lưu`, `thành công`, `lỗi`) và nút hành động riêng (`Hủy`, `Thử lại`, `Xoá`), không khóa chéo lẫn nhau và không ảnh hưởng các file đã tải lên thành công trước đó.
3. **Độc quyền phát media trên toàn trang:** Mọi `<audio>` và `<video>` của bài nói (ở màn làm bài, màn xem lại học viên và màn chấm giáo viên) đều gọi `pauseOtherMediaElements(e.currentTarget)` trong `onPlay` — bảo đảm tại 1 thời điểm chỉ phát tối đa 1 file, đồng thời tự tạm dừng trình phát nhận xét giọng nói của giáo viên (`FeedbackAudioPlayer` / `FeedbackAudioRecorder`).
4. **Sticky Media Dock gọn chiều cao trên trang chấm giáo viên:** Với tối đa 10 file, không xếp dọc 10 thanh `<audio>` trong khung `lg:sticky` (sẽ chiếm quá nửa chiều cao màn hình và che mất `SpeakingTranscriptPanel`). Dùng **Sticky Audio Dock 2 lớp** chiều cao cố định `≤ 155–180px`, cho phép chuyển nhanh `File 1..10`, xem metadata, nghe và tải về ngay trong vùng sticky mà không làm giật hay remount `GradeForm`.
5. **Giữ trải nghiệm tối giản khi chỉ có 1 file & tương thích `VocabWordRow`:**
   - `MediaDropzone` giữ nguyên mặc định `multiple = false` để `apps/web/src/components/vocab/vocab-word-row.tsx:898` không bị thay đổi hành vi.
   - Khi bài nộp chỉ có `1` file ở màn xem lại hoặc màn chấm giáo viên, giữ giao diện gọn nhẹ tự nhiên (không bày chrome switcher thừa thãi).
6. **Không lộ dữ liệu phân tích giáo viên (`BR-001`):** Mọi thông điệp, hint và cảnh báo trên `apps/student` tuyệt đối không nhắc tới transcript, STT, `25 MB STT` hay phân tích AI.

### 0.3. Hai điểm thiết kế cần chốt ở Đợt 2 (`reconciled-decisions.md`)
Trong lúc chưa có `po-spec.md` / `tech-spec.md` của nhánh này, đặc tả đặt sẵn mặc định rõ ràng kèm phương án dự phòng cho 2 điểm giao thoa với Product & Architecture:

| Điểm cần chốt | Mặc định trong đặc tả UX (Khuyến nghị) | Phương án dự phòng (nếu PO/Tech chốt khác ở Đợt 2) |
| --- | --- | --- |
| **A. Trần dung lượng video đầu vào (`videoMaxBytes`)** | **Phương án A:** Kế thừa `261216-speaking-extract-audio-only` — audio đầu vào và audio sau tách tối đa **`50 MB/file`** (`SPEAKING_AUDIO_MAX_BYTES = 50 MB`), còn video quay bằng điện thoại đầu vào giữ trần **`200 MB/file`** (`SPEAKING_VIDEO_INPUT_MAX_BYTES = 200 MB`) để trình duyệt tự tách lấy phần âm thanh `≤ 50 MB` (tránh từ chối nhầm video iPhone 2 phút nặng 70–150 MB). | **Phương án B:** Nếu PO/Tech chốt trần phẳng `50 MB/file` cho cả file chọn vào lẫn video, đặt `videoMaxBytes = 50 MB` (vẫn chạy bước tách audio nếu file chọn vào là video `≤ 50 MB`). Toàn bộ bảng microcopy dưới đây đã viết sẵn cả biến thể Phương án B để dev đổi theo props mà không phải thiết kế lại. |
| **B. Nút `"Thay file"` (`speaking-replace-input`) cũ** | **Bỏ nút `"Thay file"`** trên từng dòng file đã tải: ở chế độ nhiều file `1..10`, người dùng thực hiện bằng cách bấm **`Thêm file`** (hoặc kéo thả thêm) và **`Xoá`** file không muốn giữ. Việc bỏ `"Thay file"` giúp từng dòng file trên mobile `320px–375px` chỉ có 1 nút hành động (`Xoá`), tránh chật chội và tránh nhầm lẫn ngữ nghĩa "thay thế toàn bộ hay thay thế 1 dòng". | Nếu Đợt 2 muốn giữ tương thích E2E cũ (`speaking-replace-input`) khi `maxFiles === 1` hoặc giữ hành động "Thay" cho từng dòng: đặt trong menu/nút phụ khi `savedCount === 1`, hoặc giữ luồng `Thêm file` + `Xoá` và cập nhật có chủ đích `student-quiz-take-review.spec.ts:1291,1310` cùng `speaking-submission-panel.test.tsx:197,211` (xem Mục 5.2). |

---

## 1. Cổng học viên — Màn làm & nộp bài Speaking

Phạm vi file liên quan:
- `packages/ui/src/components/quiz/media-dropzone.tsx`
- `packages/ui/src/components/quiz/quiz-speaking-footer.tsx`
- `apps/student/src/components/quiz/speaking-submission-panel.tsx`
- `apps/student/src/components/quiz/speaking-upload-state.ts`
- `apps/student/src/components/quiz/quiz-media-player.tsx`
- `apps/student/src/components/quiz/quiz-take-view.tsx`
- `apps/student/src/components/quiz/practice-intro-screen.tsx`

### 1.1. Nâng cấp `MediaDropzone` (giữ tương thích single-file cho `VocabWordRow`)
Hiện tại `MediaDropzone` (`packages/ui/src/components/quiz/media-dropzone.tsx:40–172`) chỉ nhận 1 file và gọi `validateQuizMediaFiles` bên trong `handlePickedFiles`. Để hỗ trợ multi-upload Speaking mà không ảnh hưởng `VocabWordRow` (`apps/web/src/components/vocab/vocab-word-row.tsx:898`):

1. **Giữ mặc định `multiple = false`:** Khi không truyền `multiple` (như `VocabWordRow`), hành vi 100% như cũ (`handlePickedFiles` từ chối `multiple` và gọi `onFile`/`onReject`).
2. **Mở rộng props tùy chọn cho multi-file:**
   - `multiple?: boolean` (mặc định `false`) — truyền `multiple={multiple}` lên `<input type="file" data-testid="media-dropzone-input" />`.
   - `onFiles?: (files: File[]) => void` — khi `multiple === true`:
     - Nếu `files.length === 0` (ví dụ thả chữ/URL từ ngoài vào) → vẫn gọi `onReject("none")`.
     - Nếu `files.length > 0` → chuyển nguyên mảng `Array.from(files)` lên `SpeakingSubmissionPanel` để tách lọc từng file (kiểm tra slot còn trống, chống trùng, validate định dạng/tên/dung lượng từng file) thay vì chặn cả nhóm ngay tại dropzone.
   - `variant?: "default" | "compact"` (mặc định `"default"`):
     - `"default"`: `px-6 py-10` (dùng khi chưa có file nào).
     - `"compact"`: `px-4 py-4 sm:px-5 sm:py-5` (dùng khi đang có `1..9` file để nhường không gian cho danh sách file & hàng đợi upload).
   - `actionLabel?: string` (mặc định `"Chọn file"` — truyền `"Thêm file"` khi đã có `1..9` file).
   - `draggingLabel?: string` (mặc định `"Thả để tải lên"` — truyền `"Thả để thêm file"` ở trạng thái `compact`).
   - `ariaLabel?: string` (mặc định `"Kéo thả file vào đây hoặc chọn file"` — ở trạng thái `compact` dùng `"Kéo thả file vào đây hoặc thêm file"`, vẫn khớp selector E2E `/Kéo thả file/`).
3. **HTML semantics:** `hint` nằm trong `<p id={hintId} className="text-muted-foreground text-xs">`, bên trong chỉ dùng `<span>` (như `speaking-submission-panel.tsx:360–369`), tuyệt đối không lồng `<p>` trong `<p>`.

---

### 1.2. Quy tắc đếm slot & 3 trạng thái chính của `SpeakingSubmissionPanel`

#### 1.2.1. Công thức slot (`SPEAKING_MAX_FILES = 10`)
- `savedCount = mediaList.length` — số file đã lưu thành công trên server.
- `inFlightCount` — số dòng đang hoạt động trong hàng đợi (`stage === "queued" | "extracting" | "uploading" | "processing"`).
- `occupiedSlots = savedCount + inFlightCount` — tổng slot đang chiếm chỗ.
- `remainingSlots = Math.max(0, 10 - occupiedSlots)` — số file hợp lệ tối đa còn có thể thêm vào đợt hiện tại.
- Dòng `stage === "error"` **không chiếm slot** trong `occupiedSlots` để học viên không bị kẹt ở mốc 9/10 chỉ vì 1 dòng lỗi chưa tắt. Tuy nhiên, nếu `occupiedSlots >= 10` (do đã tải thêm file khác lấp đủ 10 slot), nút `Thử lại` trên dòng lỗi bị vô hiệu hóa (`disabled`) kèm lý do ngắn ngay bên dưới lỗi: `"Đã đạt tối đa 10 file — xoá bớt file để thử lại."`.

#### 1.2.2. Header khu vực (`section[aria-labelledby="speaking-submission-heading"]`)
Đặt trên 1 hàng (`flex flex-wrap items-center justify-between gap-2 mb-2`):
- **Trái:** `<h2 id="speaking-submission-heading" className="font-mono text-[11px] text-muted-foreground uppercase tracking-[0.08em]">Bài nói của bạn</h2>`
- **Phải:** Bộ đếm `data-testid="speaking-file-counter"` (`font-mono text-xs tabular-nums`):
  - Khi `savedCount === 0 && inFlightCount === 0`: `0/10 file` (`text-muted-foreground`).
  - Khi `inFlightCount === 0 && 1 <= savedCount <= 9`: `{savedCount}/10 file · {formatMediaSize(totalSavedBytes)}` (`text-foreground font-medium`).
  - Khi `inFlightCount > 0`: `{savedCount}/10 file · đang tải {inFlightCount}` (`text-foreground font-medium`).
  - Khi `savedCount === 10`: pill gọn `rounded-md bg-muted px-2 py-0.5 font-medium text-foreground` hiển thị `10/10 file · {formatMediaSize(totalSavedBytes)}` *(dùng màu mực neutral trên nền `bg-muted`, không tô đỏ vì đạt đủ 10 file là trạng thái bình thường, không phải lỗi)*.

#### 1.2.3. Trạng thái 1 — Chưa có file (`savedCount === 0 && queueItems.length === 0`)
- Hiển thị `MediaDropzone` đầy đủ (`variant="default"`, `multiple={true}`, `actionLabel="Chọn file"`):
  - Nhãn chính: `Kéo thả file vào đây hoặc [Chọn file]` (khi kéo rê qua: `Thả để tải lên`).
  - Hint (Phương án A — mặc định):
    - Dòng 1: `Tối đa 10 file · âm thanh tối đa 50 MB/file hoặc video tối đa 200 MB/file.`
    - Dòng 2: `Có thể chọn nhiều file cùng lúc. Với video, hệ thống tự tách riêng phần âm thanh (tối đa 50 MB) để tải nhanh hơn.`
  - Hint *(biến thể Phương án B — nếu Đợt 2 chốt trần phẳng 50 MB cho cả video đầu vào)*:
    - Dòng 1: `Tối đa 10 file · mỗi file tối đa 50 MB (âm thanh hoặc video).`
    - Dòng 2: `Có thể chọn nhiều file cùng lúc. Với video, hệ thống tự tách riêng phần âm thanh để tải nhanh hơn.`
- Dòng nhắc bên dưới (trong `quiz-take-view.tsx:1200–1202`): **giữ nguyên** `"Tải file bài nói lên để nộp bài."`.

```text
[ Trạng thái 1: Chưa có file — Desktop max-w-[720px] & Mobile 375px ]
BÀI NÓI CỦA BẠN                                              0/10 file
+----------------------------------------------------------------------+
|                                 [↑]                                  |
|              Kéo thả file vào đây hoặc [ Chọn file ]                 |
|    Tối đa 10 file · âm thanh tối đa 50 MB/file hoặc video tối đa     |
|                             200 MB/file.                             |
|    Có thể chọn nhiều file cùng lúc. Với video, hệ thống tự tách      |
|        riêng phần âm thanh (tối đa 50 MB) để tải nhanh hơn.          |
+----------------------------------------------------------------------+
Tải file bài nói lên để nộp bài.
```

#### 1.2.4. Trạng thái 2 — Đang có `1..9` file (`1 <= occupiedSlots < 10`, hoặc có dòng `error` khi `occupiedSlots < 10`)
Thứ tự bố cục dọc (`flex flex-col gap-3`):
1. **Hộp `notice` đợt chọn / thao tác** (`data-testid="speaking-batch-notice"`, chỉ hiện khi có thông báo như bỏ qua file dư quá 10, bỏ qua file trùng, lỗi xóa, xung đột 409):
   - Lỗi chặn (`tone="destructive"`): `rounded-lg border border-destructive/40 bg-destructive-soft px-3 py-2 text-foreground text-sm` (`role="alert"`).
   - Cảnh báo chọn dư/trùng (`tone="warn"`): `rounded-lg border border-warn/50 bg-warn-soft px-3 py-2 text-foreground text-sm` (`role="status"` hoặc thuộc `aria-live="polite"` chung để không đọc cắt ngang).
   - Có nút đóng gọn `✕` (`aria-label="Đóng thông báo"`) ở góc phải để học viên dọn thông báo sau khi đã xem.
2. **Danh sách file đã tải lên thành công** (`<ol data-testid="speaking-media-list" aria-label="Danh sách file bài nói đã tải lên" className="flex flex-col gap-2.5">`, chỉ render khi `savedCount > 0`):
   - Mỗi dòng `<li data-testid="speaking-media-item" data-media-id={item.id} data-index={idx + 1} className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-3">`:
     - **Hàng đầu (`Attachment state="done"` hoặc bố cục đồng nhất):**
       - Badge số thứ tự **`{idx + 1}`** (`inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-muted font-mono font-medium text-muted-foreground text-xs tabular-nums`, `aria-hidden="true"` — giúp quét nhanh thứ tự `1..10`).
       - `<AttachmentMedia>`: `<MediaKindIcon type={item.type} />`.
       - `<AttachmentContent>`:
         - `<AttachmentTitle data-testid="speaking-media-name" title={item.name}>` (`truncate`).
         - `<AttachmentDescription className="whitespace-normal break-words">`: `{formatMediaSize(item.size)} · Đã tải lên {formatVietnamSubmittedAt(item.uploadedAt)}`.
       - `<AttachmentActions>`:
         - Nút **`Xoá`** (`variant="ghost"`, `size="sm"`, `data-testid="speaking-delete-btn"`, `disabled={disabled || deletingId === item.id}`, `aria-label={savedCount === 1 ? "Xoá" : \`Xoá file ${idx + 1}: ${item.name}\`}`).
     - **Hint tách audio (tùy file):** Nếu file này vừa được tách từ video trong phiên hiện tại (`item.extractedFrom`), hiển thị `<p data-testid="speaking-extracted-hint">` ngay dưới `Attachment`: `✓ Đã tách riêng phần âm thanh từ video ({old} → {new}) để tải nhanh và hỗ trợ chấm bài.`
     - **Trình phát nghe thử `<QuizMediaPlayer>`:**
       - React `key={`${item.id}:${item.uploadedAt}:${item.type}:${item.size}:${item.name}`}`.
       - Nếu có `localUrl` trong phiên → hiển thị ngay `<audio controls preload="metadata" className="h-9 w-full">` (gọi `pauseOtherMediaElements(e.currentTarget)` trong `onPlay`).
       - Nếu chưa có `localUrl` (sau khi tải lại trang) → hiển thị nút `<Button type="button" variant="outline" size="sm">` với nhãn hiển thị `"Nghe lại bài nói"` (`"Xem lại bài nói"` nếu legacy video) và `aria-label={savedCount === 1 ? label : \`${label} — File ${idx + 1}: ${item.name}\`}`.
3. **Hàng đợi upload đang chạy / vừa lỗi** (`data-testid="speaking-upload-queue"`, chỉ render khi `queueItems.length > 0`) — đặc tả chi tiết ở Mục 1.3.
4. **Dropzone thu gọn để thêm file** (`variant="compact"`, `multiple={true}`, `actionLabel="Thêm file"`, `draggingLabel="Thả để thêm file"`, giữ `data-slot="media-dropzone"` và `<input data-testid="media-dropzone-input">`):
   - Chỉ hiển thị khi `occupiedSlots < 10`.
   - Nhãn chính: `Kéo thả thêm file vào đây hoặc [Thêm file]`.
   - Hint (Phương án A): `Còn thêm được {remainingSlots}/10 file · âm thanh ≤ 50 MB hoặc video ≤ 200 MB/file.`
   - Hint *(Phương án B)*: `Còn thêm được {remainingSlots}/10 file · mỗi file tối đa 50 MB.`
   - Học viên vẫn có thể kéo thả hoặc bấm `[Thêm file]` ngay khi các file trước đó đang tải lên (miễn `remainingSlots > 0`).

```text
[ Trạng thái 2: Đang có 1..9 file + 3 file trong hàng đợi — Desktop & Mobile ]
BÀI NÓI CỦA BẠN                                   3/10 file · đang tải 2
+----------------------------------------------------------------------+
| [1] [♫]  part1-intro.mp3                                     [ Xoá ] |
|          4,2 MB · Đã tải lên 18:05, 17/12/2026                       |
|  ▶  0:00 / 1:18  ━━━━━━━━━━●━━━━━━━━━━━━━━━━━━━  🔊  ⋮               |
+----------------------------------------------------------------------+
| [2] [♫]  part2-cue-card.m4a                                  [ Xoá ] |
|          12,4 MB · Đã tải lên 18:06, 17/12/2026                      |
| ✓ Đã tách riêng phần âm thanh từ video (68,0 MB → 12,4 MB)...        |
|  [ ▶ Nghe lại bài nói ]  (sau reload) / <audio> (ngay sau tải xong)  |
+----------------------------------------------------------------------+

Hàng đợi tải lên · Đang xử lý 1/3 file
[============░░░░░░░░░░░░░░░░░░░░░░░░░░░░]  (thanh tổng khi >= 2 file)
+----------------------------------------------------------------------+
| [♫]  part3-discussion.wav                                    [ Hủy ] |
|      34,8 MB · 62% đã tải                                            |
|      [=======================░░░░░░░░░░░░░░]                         |
+----------------------------------------------------------------------+
| [⟳]  part3-followup.mov                                      [ Hủy ] |
|      85,0 MB · Đang tách âm thanh từ video… (45%)                    |
|      [=================░░░░░░░░░░░░░░░░░░░░]                         |
+----------------------------------------------------------------------+
| [!]  part3-broken.mp3                               [Thử lại] [ Xoá ]|
|      8,1 MB · Không tải lên được — kiểm tra kết nối.                 |
+----------------------------------------------------------------------+

+----------------------------------------------------------------------+
|        [↑]  Kéo thả thêm file vào đây hoặc [ Thêm file ]             |
|   Còn thêm được 6/10 file · âm thanh ≤ 50 MB hoặc video ≤ 200 MB.    |
+----------------------------------------------------------------------+
```

#### 1.2.5. Trạng thái 3 — Đã đủ `10/10` file (`occupiedSlots >= 10`)
- **Ẩn hoàn toàn `MediaDropzone`** (không còn `role="button"` nhận kéo/thả hay `<input data-testid="media-dropzone-input">` tương tác).
- Hiển thị hộp chú thích tĩnh **`data-testid="speaking-max-files-notice"`** ngay dưới danh sách file (hoặc dưới hàng đợi nếu còn file đang chạy ở slot thứ 10):
  - Styling DS v2: `flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-muted-foreground text-xs sm:text-sm`.
  - Icon: `<CheckCircle2Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />` khi `savedCount === 10`; dùng `<ClockIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />` khi đang tải dở đủ `10/10` slot.
  - Copy chuẩn: **`Đã đạt tối đa 10 file. Hãy xoá bớt file nếu bạn muốn tải thêm file khác.`**
- Nếu học viên kéo file từ desktop thả lên cửa sổ trình duyệt khi đã đủ `10/10` file: window drop guard chặn mở tab mới và hiển thị `notice` ngắn `"Đã đạt tối đa 10 file. Hãy xoá bớt file trước khi thêm file mới."`.

```text
[ Trạng thái 3: Đã đủ 10/10 file ]
BÀI NÓI CỦA BẠN                                  10/10 file · 148,5 MB
+----------------------------------------------------------------------+
| [1] [♫]  01-part1-q1.mp3                                     [ Xoá ] |
| ...                                                                  |
| [10][♫]  10-part3-summary.wav                                [ Xoá ] |
+----------------------------------------------------------------------+
+----------------------------------------------------------------------+
| ✓  Đã đạt tối đa 10 file. Hãy xoá bớt file nếu bạn muốn tải thêm     |
|    file khác.                                                        |
+----------------------------------------------------------------------+
```

---

### 1.3. Thiết kế Hàng đợi Upload nhiều file, Hành động từng file & Xác nhận xóa

#### 1.3.1. Bảng 6 trạng thái độc lập của từng dòng (`<li data-testid="speaking-upload-item">`)
Mỗi dòng trong hàng đợi bọc `<Attachment data-testid="speaking-upload-attachment" data-upload-stage={stage} ...>`:

| Trạng thái (`stage`) | `Attachment[state]` | Icon (`AttachmentMedia`) | Dòng mô tả (`AttachmentDescription`, `whitespace-normal break-words`) | Progressbar (`role="progressbar"`) | Nút hành động từng file (`AttachmentActions`) |
| --- | --- | --- | --- | --- | --- |
| **`queued`** *(đang chờ)* | `"idle"` | `<ClockIcon className="text-muted-foreground" />` | `{size} · Đang chờ tải lên…` | Không hiển thị | **`Hủy`** (`variant="ghost"`, `size="sm"`, `data-testid="speaking-cancel-btn"`, `aria-label={`Hủy ${file.name}`}`) → bỏ ngay khỏi queue |
| **`extracting`** *(tách audio)* | `"processing"` | `<Loader2Icon className="animate-spin text-primary motion-reduce:animate-none" />` | `{size} · Đang tách âm thanh từ video…` *(kèm ` ({percent}%)` nếu có)* | Có: `aria-label={`Tiến trình tách âm thanh từ ${file.name}`}`, bỏ `aria-valuenow` nếu indeterminate | **`Hủy`** (`data-testid="speaking-cancel-btn"`, `aria-label={`Hủy tách ${file.name}`}`) → abort `AbortController` của riêng file này |
| **`uploading`** *(đang tải)* | `"uploading"` | `<MediaKindIcon type={item.type} />` | `{size} · {percent}% đã tải` | Có: `aria-label={`Tiến trình tải lên ${file.name}`}`, `aria-valuenow={percent}` | **`Hủy`** (`data-testid="speaking-cancel-btn"`, `aria-label={`Hủy tải lên ${file.name}`}`) → abort `AbortController` upload của riêng file này |
| **`processing`** *(đang lưu)* | `"processing"` | `<Loader2Icon className="animate-spin text-primary motion-reduce:animate-none" />` | `{size} · Đang lưu…` | Có: `aria-valuenow={100}` | **Ẩn nút `Hủy`** (byte cuối đã rời trình duyệt, server đang ghi DB/storage) |
| **`done`** *(thành công)* | *(chuyển sang danh sách đã lưu)* | — | — | — | Chuyển ngay file lên `speaking-media-list` kèm `localUrl` phát thử & `speaking-extracted-hint` (nếu từ video); không để lại dòng rác trong queue |
| **`error`** *(lỗi)* | `"error"` (`data-testid="speaking-upload-error"`, `data-retryable="true\|false"`) | `<AlertTriangleIcon />` | `<AttachmentDescription className="whitespace-normal break-words text-destructive">` (xem quy tắc `role="alert"` ở 1.6) | Không hiển thị | **`Thử lại`** (`variant="outline"`, `size="sm"`, `data-testid="speaking-retry-btn"`, chỉ hiện khi `retryable === true`; disable nếu `occupiedSlots >= 10`) + **`Xoá`** (`variant="ghost"`, `size="sm"`, `data-testid="speaking-dismiss-error-btn"`, bỏ dòng lỗi ngay không cần confirm). Khi `savedCount === 0 && queueItems.length === 1 && !retryable`, có thể giữ nút `Chọn file khác` (`data-focus-target="pick-other"`). |

#### 1.3.2. Header tóm tắt hàng đợi (khi chọn nhiều file)
Tham chiếu mẫu `MaterialUploadQueueList` (`apps/web/src/components/materials/material-upload-queue.tsx:387–552`), chỉ hiển thị header tóm tắt khi đợt upload có từ `2` file trở lên (nếu chỉ chọn 1 file, hiển thị trực tiếp thẻ `Attachment` gọn nhẹ như cũ):
- **Khi đang chạy (`inFlightCount > 0`):**
  - Nhãn trái: `Đang xử lý {completedInBatch}/{totalInBatch} file…` (`text-xs font-medium text-foreground tabular-nums`).
  - Thanh tiến độ tổng (`<Progress value={batchPercent} />`) nằm ngay dưới nhãn tóm tắt.
- **Khi đợt đã dừng và còn dòng lỗi (`inFlightCount === 0 && errorCount > 0`):**
  - Nhãn trái: `{errorCount} file chưa tải lên được` (`text-xs font-medium text-destructive tabular-nums`).
  - Nút phải (hiện gọn trong 1 hàng `flex-wrap`):
    - **`Thử lại tất cả ({retryableCount})`** (`variant="outline"`, `size="sm"`, `data-testid="speaking-retry-all-btn"` — chỉ hiện khi `retryableCount >= 2` và `remainingSlots > 0`).
    - **`Bỏ các file lỗi`** (`variant="ghost"`, `size="sm"`, `data-testid="speaking-dismiss-all-errors-btn"` — dọn toàn bộ dòng `error` để trả chỗ cho danh sách).

#### 1.3.3. Concurrency, chống trùng, chọn dư & tối ưu nút `Thử lại`
1. **Concurrency an toàn thiết bị di động:**
   - **Tách audio video (`extractConcurrency = 1`):** Tách tuần tự từng file video một để tránh tràn bộ nhớ Web Audio / WebAssembly trên iOS Safari khi học viên chọn 3–5 video quay từ điện thoại cùng lúc; các file audio thuần đi thẳng sang hàng đợi upload không bị kẹt sau bước tách video.
   - **Tải mạng (`uploadConcurrency = 2`, tối đa `3` — theo `MATERIAL_UPLOAD_CONCURRENCY = 3`):** Tối đa 2–3 file tải song song. Nếu một file gặp lỗi mạng hoặc `413`/`415`, các file khác vẫn tiếp tục tải bình thường. Chỉ `401` (hết phiên) hoặc `409 ATTEMPT_SUBMITTED` (bài đã nộp ở tab khác) mới dừng ngay toàn bộ hàng đợi và điều hướng 1 lần.
2. **Tối ưu nút `Thử lại` trên từng file:**
   - Nếu video đã tách audio xong ở client nhưng rớt mạng lúc `uploading`, lưu `retryFile` = file audio đã tách + `retryType` + `extractedFrom` ngay trên item để khi bấm `Thử lại` chỉ upload lại file audio đó, **không tách lại video từ đầu**.
   - Nếu lỗi ở bước `extracting` (`extract_failed`), `retryFile` = file video gốc.
3. **Chống trùng file trong hàng đợi & chọn vượt `remainingSlots`:**
   - Dấu vân tay trùng trong đợt chọn / hàng đợi đang chạy: `${file.name}\0${file.size}\0${file.lastModified}` (theo pattern `materialFileFingerprint` trong `apps/web/src/lib/material-upload-queue.ts:75–77`). Không chặn file cùng tên nhưng khác nội dung/thời gian khi học viên chọn lại file khác từ file picker (iOS hay đặt trùng `recording.m4a` theo các lần quay khác nhau ở `lastModified` khác nhau — nếu muốn cho phép up 2 file cùng tên khác thời gian, dấu vân tay `name + size + lastModified` xử lý chính xác).
   - Khi tổng số file hợp lệ chọn vào lớn hơn `remainingSlots`: chấp nhận đúng `remainingSlots` file đầu tiên theo thứ tự chọn, bỏ qua phần dư còn lại và bật banner cảnh báo `tone="warn"` nói rõ số file đã nhận / số file dư bỏ qua.
4. **Hành vi xóa file (`Xoá`) — an toàn, không mất file khác:**
   - **Xóa dòng lỗi / hủy dòng đang chờ/tải trong hàng đợi:** xóa ngay tức thì, **không** hiện hộp thoại xác nhận (tránh phiền học viên khi dọn 2–3 file lỗi).
   - **Xóa file đã lưu trên server (`speaking-media-item`):** mở `<QuizDialog>` xác nhận (`tone="danger"`, `title="Xoá file bài nói?"`, `confirmLabel="Xoá"`, `cancelLabel="Giữ lại"`):
     - **Khi `savedCount === 1` (file duy nhất / file cuối cùng):**
       `description`: `` `File "${target.name}" sẽ bị xoá. Bạn cần tải ít nhất 1 file bài nói lên trước khi nộp bài.` ``
     - **Khi `savedCount > 1` (còn file khác):**
       `description`: `` `Chỉ file "${target.name}" sẽ bị xoá. ${savedCount - 1} file bài nói còn lại vẫn được giữ nguyên.` ``
     - Khi xóa thành công: chỉ xóa đúng `target.id` khỏi query cache, gọi `URL.revokeObjectURL` chỉ với `localUrl` của `target.id`, và đánh số lại `1..N-1` cho các file còn lại. Các file khác và blob `localUrl` của chúng **tuyệt đối không bị ảnh hưởng**.
5. **Nghe thử nhiều file trong `SpeakingSubmissionPanel`:**
   - Mọi `<audio>`/`<video>` trong `QuizMediaPlayer` gọi `pauseOtherMediaElements(e.currentTarget)` khi `onPlay` (`apps/student/src/components/quiz/quiz-media-player.tsx:110,121`) — bấm phát File 2 tự dừng File 1 ngay lập tức.

---

### 1.4. Bảng Microcopy Lỗi & Cảnh báo đầy đủ (Cổng học viên)

#### A. Lỗi & Cảnh báo ngay khi chọn / kéo thả file ở client
| Tình huống | Mức độ / Nơi hiển thị | Microcopy tiếng Việt chuẩn |
| --- | --- | --- |
| **Đã đủ 10 file trước khi chọn / thả** | `notice` (`destructive`) | `Đã đạt tối đa 10 file. Hãy xoá bớt file trước khi thêm file mới.` |
| **Chọn 1 lượt vượt 10 file (lúc đang có 0 slot chiếm)** | `notice` (`warn`) | `Chỉ được tải lên tối đa 10 file. Đã nhận 10 file đầu tiên và bỏ qua ${overflow} file dư.` |
| **Chọn thêm vượt số chỗ trống (`0 < occupiedSlots < 10`)** | `notice` (`warn`) | `Chỉ thêm được tối đa ${remainingSlots} file nữa (giới hạn 10 file). Đã nhận ${accepted} file và bỏ qua ${overflow} file dư.` |
| **Audio vượt quá 50 MB** *(1 file hoặc từng dòng lỗi trong batch)* | Dòng lỗi trong queue (hoặc `notice` nếu 1 file) | `File âm thanh ${formatMediaSize(file.size)} vượt quá giới hạn 50 MB. Hãy cắt ngắn bài nói hoặc lưu ở định dạng nhẹ hơn (MP3/M4A).` |
| **Video vượt trần (Phương án A: 200 MB / Phương án B: 50 MB)** | Dòng lỗi trong queue (hoặc `notice` nếu 1 file) | **PA-A:** `Video ${formatMediaSize(file.size)} vượt quá giới hạn 200 MB. Hãy cắt ngắn video hoặc chọn file ghi âm (tối đa 50 MB).`<br>**PA-B:** `Video ${formatMediaSize(file.size)} vượt quá giới hạn 50 MB. Hãy cắt ngắn video hoặc chọn file ghi âm (tối đa 50 MB).` |
| **Sai định dạng** (`type`) | Dòng lỗi trong queue / `notice` | `Định dạng không hỗ trợ. Hãy chọn file âm thanh (MP3, M4A, AAC, WAV, WEBM, OGG) hoặc video (MP4, MOV, WEBM).` |
| **File rỗng 0 byte** (`empty`) | Dòng lỗi trong queue / `notice` | `File rỗng. Hãy chọn file khác.` |
| **Tên file quá 200 ký tự / ký tự điều khiển** (`name`) | Dòng lỗi trong queue / `notice` | `Tên file quá dài hoặc không hợp lệ. Hãy đổi tên file (tối đa 200 ký tự) rồi chọn lại.` |
| **Thả chữ / link không phải file** (`none`) | `notice` (`destructive`) | `Không đọc được file. Hãy kéo thả hoặc chọn file âm thanh hoặc video.` |
| **Trùng file trong hàng đợi hiện tại** (`duplicate`) | `notice` (`warn`) | `Đã bỏ qua ${dupCount} file trùng đang có trong hàng đợi.` |
| **Chọn 1 lượt gồm nhiều file có file không hợp lệ + file hợp lệ** | Header queue (`role="alert"`) + chi tiết từng dòng | Header: `${invalidCount} file không hợp lệ đã bị bỏ qua. Các file hợp lệ đang được tải lên.` *(mỗi file sai hiện thành 1 dòng `error` non-retryable với lý do cụ thể phía trên để học viên biết đích danh file nào lỗi)*. |

> **Lưu ý quy tắc giữ UX sạch khi học viên chọn nhầm 1 file duy nhất sai hoàn toàn (trạng thái `0` file):**  
> Nếu đang có `0` file và học viên chỉ chọn **1 file duy nhất** bị reject ở client (`size > 50 MB`, `type`, `empty`, `name`), có thể giữ cách hiển thị gọn qua hộp `notice` ngay trên Dropzone (không cần vẽ 1 thẻ queue riêng rồi mới hiện Dropzone), giúp học viên kéo thả lại ngay trong 1 bước. Khi chọn `>= 2` file trong 1 lượt mà có file hợp lệ lẫn file lỗi, giữ các file lỗi thành dòng trong `speaking-upload-queue` (kèm nút `Xoá`) để học viên thấy rõ file nào đã rớt.

#### B. Lỗi tách âm thanh từ video trên trình duyệt (`extracting` → `error` / `cancelled`)
| Mã lỗi | `retryable` | Microcopy tiếng Việt chuẩn |
| --- | --- | --- |
| `no_audio_track` | `false` | `Video này không có âm thanh. Hãy kiểm tra lại micro rồi chọn video có tiếng hoặc file ghi âm khác.` |
| `audio_too_large` *(cập nhật từ 25 MB → 50 MB)* | `false` | `Phần âm thanh tách ra (${formatMediaSize(extractedSize)}) vẫn vượt quá giới hạn 50 MB. Hãy cắt ngắn phần bài nói hoặc ghi âm trực tiếp thành file MP3/M4A.` *(không có `extractedSize` → bỏ phần ngoặc)* |
| `unsupported_container` / `decode_failed` | `false` | `Không thể đọc hoặc tách âm thanh từ video này (định dạng hoặc codec chưa được trình duyệt hỗ trợ). Hãy xuất lại video sang MP4 chuẩn hoặc dùng ứng dụng Ghi âm để nộp file M4A/MP3.` |
| `extract_failed` / `extract_timeout` | `true` | `Quá trình tách âm thanh bị gián đoạn. Hãy bấm Thử lại hoặc chọn file ghi âm trực tiếp.` |
| `aborted` (học viên bấm `Hủy`) | — | *(Không hiện lỗi; xóa dòng khỏi queue, không `refetch()`, giữ nguyên các file khác)* |

#### C. Lỗi từ máy chủ (`uploadFailure` & `delete`)
| HTTP / Mã lỗi | `action` | `retryable` | `refetch` | Microcopy tiếng Việt chuẩn |
| --- | --- | --- | --- | --- |
| `AbortError` (hủy lúc `uploading`) | `cancelled` | — | `true` | *(Không hiện lỗi; xóa dòng khỏi queue; refetch nhẹ để đồng bộ server phòng trường hợp request đã kịp tới nơi)* |
| `413` | `show` (trên dòng file) | `false` | `false` | `File âm thanh vượt quá giới hạn 50 MB. Hãy cắt ngắn phần bài nói hoặc ghi âm trực tiếp thành file MP3/M4A.` |
| `415` | `show` (trên dòng file) | `false` | `false` | `Định dạng file âm thanh không được hỗ trợ. Hãy chọn file MP3, M4A, WAV hoặc video MP4/MOV chuẩn.` |
| `400` (`MAX_FILES_EXCEEDED` / `MEDIA_LIMIT_EXCEEDED`) | `notice` + dừng thêm | — | `true` | `Đã đạt tối đa 10 file cho bài nói này — đã tải lại danh sách mới nhất.` |
| `400` (khác) | `show` (trên dòng file) | `false` | `false` | `File không hợp lệ. Hãy chọn file khác.` |
| `0` (mất mạng) | `show` (trên dòng file) | `true` | `true` | `Không tải lên được — kiểm tra kết nối.` |
| `401` | `reauth` toàn batch | — | — | Tắt `beforeunload` đồng bộ, hủy các request còn lại, gọi `onAuthError()` đúng 1 lần. |
| `409` (`ATTEMPT_SUBMITTED`) | `submitted` toàn batch | — | — | Tắt `beforeunload` đồng bộ, hủy các request còn lại, gọi `onAlreadySubmitted()` đúng 1 lần. |
| `409` (`MEDIA_CONFLICT` / phiên bản danh sách thay đổi) | `notice` | — | `true` | `Danh sách file vừa thay đổi ở tab khác — đã tải lại.` |
| `5xx` / lỗi khác | `show` (trên dòng file) | `true` | `true` | `Không tải lên được file. Vui lòng thử lại.` |
| **Lỗi khi bấm `Xoá` file đã lưu** (không phải 401/409) | `notice` (`destructive`) | — | `true` | `Không xoá được file. Vui lòng thử lại.` |

#### D. Thả file ra ngoài Dropzone (Window drop guard)
- Khi `occupiedSlots >= 10`: `"Đã đạt tối đa 10 file. Hãy xoá bớt file trước khi thêm file mới."`
- Khi `occupiedSlots < 10`: `"Thả file vào vùng tải lên để thêm bài nói."`

---

### 1.5. Cập nhật Copy ở Start Gate, Practice Intro, Dropzone, Footer, Submit Guard & Exit Blocker

| Vị trí & File | Copy hiện tại (cũ) | Copy mới (chuẩn hóa 10 file · 50 MB/file) | Ghi chú test lock (chi tiết ở Mục 5.2) |
| --- | --- | --- | --- |
| **Start Gate — dòng metadata**<br>`quiz-take-view.tsx:958–963` | `Bài nói · {Part} · nộp 1 file âm thanh (≤ 25 MB) hoặc video (≤ 200 MB)` | **PA-A:** `Bài nói{speakingPartLabel && \` · ${speakingPartLabel}\`} · nộp tối đa 10 file âm thanh (≤ 50 MB/file) hoặc video (≤ 200 MB/file)`<br>**PA-B:** `Bài nói{speakingPartLabel && \` · ${speakingPartLabel}\`} · nộp tối đa 10 file (≤ 50 MB/file)` | **Cần cập nhật** `quiz-take-view.test.tsx:548`. |
| **Start Gate — dòng mô tả phụ**<br>`quiz-take-view.tsx:979–981` | `Nếu chọn video quay bằng điện thoại, hệ thống sẽ tự động chỉ tách lấy phần âm thanh (tối đa 25 MB) để tải nhanh hơn và hỗ trợ chấm bài.` | `Bạn có thể chọn nhiều file cùng lúc (tối đa 10 file, mỗi file tối đa 50 MB). Nếu chọn video quay bằng điện thoại, hệ thống tự động chỉ tách lấy phần âm thanh để tải nhanh hơn và hỗ trợ chấm bài.` | Không đụng kỹ năng khác. |
| **Practice Intro — ô Quy mô bài**<br>`practice-intro-screen.tsx:125–126` | `Bài nói · {Part} · nộp 1 file âm thanh (≤ 25 MB) hoặc video (≤ 200 MB)` | **PA-A:** `Bài nói{speakingPartLabel ? \` · ${speakingPartLabel}\` : ""} · nộp tối đa 10 file âm thanh (≤ 50 MB/file) hoặc video (≤ 200 MB/file)`<br>**PA-B:** `Bài nói{speakingPartLabel ? \` · ${speakingPartLabel}\` : ""} · nộp tối đa 10 file (≤ 50 MB/file)` | **Cần cập nhật** `practice-intro-screen.test.tsx:261`. |
| **Practice Intro — Hướng dẫn chung**<br>`practice-intro-screen.tsx:79` | `Bạn có thể chọn file âm thanh (tối đa 25 MB) hoặc video quay bằng điện thoại (tối đa 200 MB). Với video, hệ thống tự động chỉ tách phần âm thanh (tối đa 25 MB) để tải nhanh hơn và hỗ trợ giáo viên chấm bài.` | `Bạn có thể tải lên nhiều file trong một lượt (tối đa 10 file, âm thanh tối đa 50 MB/file hoặc video tối đa 200 MB/file). Với video, hệ thống tự động chỉ tách phần âm thanh (tối đa 50 MB) để tải nhanh hơn và hỗ trợ giáo viên chấm bài.` *(PA-B thay cụm giới hạn bằng `tối đa 10 file, mỗi file tối đa 50 MB`)*. | Đồng bộ với Start Gate. |
| **Dòng nhắc ngoài dropzone**<br>`quiz-take-view.tsx:1200–1202` | `Tải file bài nói lên để nộp bài.` | **GIỮ NGUYÊN:** `Tải file bài nói lên để nộp bài.` *(chỉ hiển thị khi `mediaList.length === 0`)*. | **Bị khóa bởi** E2E `student-quiz-take-review.spec.ts:1364` & `quiz-take-view.test.tsx:1567`. |
| **Footer trạng thái `QuizSpeakingFooter`**<br>`packages/ui/src/components/quiz/quiz-speaking-footer.tsx:6–25` | `Đã tải file bài nói` / `Chưa tải file bài nói` | - Khi `savedCount === 0 && inFlightCount === 0`: **GIỮ NGUYÊN** `Chưa tải file bài nói`<br>- Khi `inFlightCount > 0 && savedCount === 0`: `Đang tải lên ${inFlightCount} file…`<br>- Khi `inFlightCount > 0 && savedCount > 0`: `Đang tải lên (${savedCount}/10 file đã xong)…`<br>- Khi `savedCount > 0 && inFlightCount === 0`: `Đã tải file bài nói (${savedCount}/10)` | **Bị khóa bởi** `student-quiz-take-review.spec.ts:1273`, `quiz-take-view.test.tsx:1569`, `speaking-submission-panel.test.tsx:464` (dùng `toContain("Đã tải file bài nói")` nên `"Đã tải file bài nói (X/10)"` vẫn pass!). |
| **Lý do khóa nút `Nộp bài`**<br>`quiz-take-view.tsx:168–176` | 3 chuỗi `mediaExtracting`, `mediaUploading`, `!hasMedia` | **GIỮ NGUYÊN** cả 3 chuỗi chuẩn (`Đang tách âm thanh từ video — vui lòng chờ hoàn tất.`, `Đang tải file bài nói lên — vui lòng chờ hoàn tất.`, `Bạn cần tải file bài nói lên trước khi nộp bài.`). `hasMedia` kiểm tra `mediaList.length > 0`. | **Bị khóa bởi** `quiz-take-view.test.tsx:1367,1376,1384,1486`. |
| **Dialog xác nhận nộp bài (`resolveSubmitDialogCopy`)**<br>`quiz-take-view.tsx:258–265` | `File bài nói đã tải lên sẽ được gửi đi...` | - **`failedUploadCount > 0`** *(tone `"danger"`)*: `title="Một số file chưa được tải lên"`, `description`: `` `Hiện có ${mediaCount} file bài nói đã tải lên thành công và ${failedUploadCount} file bị lỗi sẽ không được gửi đi. Sau khi nộp, bạn không thể thay đổi bài nói. Bạn có muốn nộp bài ngay không?` ``<br>- **`mediaCount === 1 && failedUploadCount === 0`** *(tone `"default"`)*: **GIỮ NGUYÊN** `title="Xác nhận nộp bài"`, `description="File bài nói đã tải lên sẽ được gửi đi. Sau khi nộp, bạn không thể thay đổi bài nói. Bạn có muốn nộp bài không?"`<br>- **`mediaCount > 1 && failedUploadCount === 0`** *(tone `"default"`)*: `title="Xác nhận nộp bài"`, `description`: `` `${mediaCount} file bài nói đã tải lên sẽ được gửi đi. Sau khi nộp, bạn không thể thay đổi bài nói. Bạn có muốn nộp bài không?` `` | Cảnh báo rõ để học viên không vô tình nộp thiếu file khi 1 file đang nằm trạng thái `error`. |
| **Dialog chặn rời trang (`uploadBlocker`)**<br>`quiz-take-view.tsx:1310–1318` | `title="Đang tải file bài nói"` | **GIỮ NGUYÊN `title="Đang tải file bài nói"`**.<br>`description`: khi `savedCount > 0`: `"Rời trang bây giờ sẽ hủy việc xử lý và tải các file bài nói đang dở. Các file đã tải lên xong vẫn được giữ lại. Bạn có chắc muốn rời trang?"` *(khi `savedCount === 0`: giữ câu cũ `"Rời trang bây giờ sẽ hủy việc xử lý và tải file bài nói. Bạn có chắc muốn rời trang?"`)*. | **Bị khóa bởi** `student-quiz-take-review.spec.ts:1398`. |

---

### 1.6. Quản lý Focus & Live Region (`aria-live="polite"`) cho `SpeakingSubmissionPanel`
Giữ **duy nhất 1** live region: `<span role="status" aria-live="polite" data-testid="speaking-upload-live-status" className="sr-only">{announcement}</span>` *(không đọc từng `%` tiến trình)*.

| Sự kiện | Đích Focus (`pendingFocus`) | Thông báo Screen Reader (`aria-live="polite"` / `role="alert"`) |
| --- | --- | --- |
| Chọn đợt file mới bắt đầu chạy | Nếu Dropzone biến mất (đã chiếm đủ 10/10 slot) → `[data-testid="speaking-cancel-btn"]` đầu tiên hoặc `[data-testid="speaking-max-files-notice"]`; nếu còn Dropzone (`occupiedSlots < 10`) → **giữ tại Dropzone** để có thể chọn tiếp bằng bàn phím | `polite`: 1 file → `"Đang tải lên ${name}"` (video: `"Đang tách âm thanh từ video. Bạn có thể bấm Hủy để dừng."`); nhiều file → `"Đã đưa ${count} file vào hàng đợi tải lên."` |
| 1 file trong queue hoàn tất (`done`) | Không giật focus khỏi vị trí học viên đang thao tác nếu vẫn còn dòng khác đang chạy; khi cả đợt kết thúc và đạt `10/10` → giữ nguyên focus nếu đang ở trong danh sách, hoặc chuyển `[data-testid="speaking-delete-btn"]` nếu phần tử đang focus vừa bị unmount | `polite`: 1 file → giữ `"Đã tải lên ${uploaded.name}"` / `"Đã tách âm thanh và tải lên ${uploaded.name}..."`; nhiều file → thông báo tổng kết khi đợt xong: `"Đã tải xong ${doneCount}/${totalCount} file. Hiện có ${savedCount}/10 file."` |
| Bấm `Hủy` trên 1 file | Dòng `queued`/`extracting`/`uploading` kế tiếp (nếu còn), hoặc `[data-slot="media-dropzone"]` (nếu còn hiện), hoặc `[data-testid="speaking-delete-btn"]` đầu tiên | `polite`: `` `Đã hủy tải lên ${file.name}.` `` |
| Bấm `Xoá` file đã lưu (`idx`) | Nếu còn file khác: nút `Xoá` của item cùng vị trí (`Math.min(idx, nextList.length - 1)`); nếu xóa file cuối cùng (`nextList.length === 0`): `[data-slot="media-dropzone"]` | `polite`: `nextList.length === 0` → `"Đã xoá file bài nói"`; `nextList.length > 0` → `` `Đã xoá ${deleted.name}. Còn ${nextList.length}/10 file.` `` |
| Gặp lỗi (`error`) | Chỉ chuyển focus tới `[data-testid="speaking-retry-btn"]` / `[data-testid="speaking-dismiss-error-btn"]` khi đợt chỉ có 1 file; nếu batch nhiều file đang chạy song song → không giật focus của người dùng | Nếu `errorCount === 1`: gắn `role="alert"` trực tiếp lên mô tả lỗi của dòng đó. Nếu `errorCount >= 2`: **chỉ gắn `role="alert"` lên header tổng hợp** (`"${errorCount} file chưa tải lên được..."`) để screen reader không đọc đè 10 câu lỗi cùng lúc (theo pattern `MaterialUploadQueueList:408–418`). |

---

## 2. Cổng học viên — Màn xem lại bài đã nộp (`/learn/quizzes/attempt/$attemptId`)

Phạm vi file liên quan:
- `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx` (`AttemptSummaryBody`, dòng `197–252`)
- `apps/student/src/components/quiz/quiz-media-player.tsx`
- `apps/student/src/lib/repos/quiz.ts`

### 2.1. Hiển thị danh sách nhiều file bài nói đã nộp (`0`, `1`, `2..10` file)
1. **Khi `0` file (bài legacy chưa có media):** Giữ nguyên câu `"Bài này được nộp khi chưa có file bài nói."` (`attempt/$attemptId.tsx:234–236`).
2. **Header phần bài nói (`skill === "speaking"`):**
   - Bố cục hàng ngang (`mt-6 mb-2 flex flex-wrap items-baseline justify-between gap-2`):
     - Trái: `<h2 className="font-semibold text-foreground">Bài nói của bạn</h2>`
     - Phải (khi `mediaList.length > 1`): `<p data-testid="attempt-speaking-summary-meta" className="font-mono text-muted-foreground text-xs tabular-nums">{mediaList.length} file · Tổng {formatMediaSize(totalSize)}</p>`
3. **Danh sách file (`<ol aria-label="Danh sách file bài nói đã nộp" data-testid="attempt-speaking-media-list" className="flex flex-col gap-3">`):**
   - Mỗi item `<li key={itemKey} data-testid="attempt-speaking-media-item" data-index={idx + 1} className="flex flex-col gap-2.5 rounded-lg border border-border bg-card p-3">`:
     - **Hàng thông tin file (`Attachment` / flex row):**
       - Khi `mediaList.length > 1`: badge số thứ tự **`File {idx + 1}`** (`rounded bg-muted px-2 py-0.5 font-mono font-medium text-muted-foreground text-xs tabular-nums shrink-0`).
       - Icon `<VideoIcon>` / `<MusicIcon>` (`aria-hidden="true"`).
       - Tên file `<AttachmentTitle data-testid="speaking-media-name" title={item.name}>` (`truncate`).
       - Dung lượng `{formatMediaSize(item.size)}` (`tabular-nums`).
       - Nút **`Tải về`** (`variant="outline"`, `size="sm"`, `data-testid="attempt-speaking-download-btn"`, `aria-label={`Tải về ${item.name}`}`, icon `<DownloadIcon aria-hidden="true" className="size-3.5" />`).
     - **Trình phát `<QuizMediaPlayer>`:**
       - React `key={`${item.id}:${item.uploadedAt}:${item.type}:${item.size}:${item.name}`}`.
       - **Tải on-demand:** Mỗi item bắt đầu ở nút `"Nghe lại bài nói"` (`"Xem lại bài nói"` nếu legacy video) — **không** tự động fetch sẵn 10 file (có thể tới 500 MB) khi vừa mở trang kết quả.
       - Khi `mediaList.length > 1`: giữ text hiển thị nút là `"Nghe lại bài nói"` hoặc đặt `aria-label={`Nghe lại bài nói — File ${idx + 1}: ${item.name}`}` (lưu ý `getByRole("button", { name: "Nghe lại bài nói" })` ở E2E với 1 file vẫn khớp chính xác!).
       - Khi phát (`<audio>` / `<video>`): gọi `pauseOtherMediaElements(e.currentTarget)` trong `onPlay` — bảo đảm chỉ 1 file phát tại 1 thời điểm (bao gồm cả khi có `FeedbackAudioPlayer` nhận xét giọng nói của giáo viên ở `AttemptGradeCard` bên dưới).

### 2.2. Cơ chế nút `Tải về` an toàn đa trung tâm (`x-student-org-id`)
- **Tuyệt đối không** dùng thẻ `<a href="/api/student/attempts/.../media?..." download>` trực tiếp: endpoint student yêu cầu header `x-student-org-id` qua `getStudentHeaders()`, bấm `<a href>` thẳng sẽ thiếu header tổ chức trên luồng đa trung tâm.
- **Luồng chuẩn:**
  1. Nếu `QuizMediaPlayer` cùng item đã tải sẵn `fetchedUrl` (blob URL) → tái sử dụng ngay blob URL đó để trigger `<a href={blobUrl} download={item.name}>` (không tốn thêm request mạng).
  2. Nếu chưa tải → hiển thị trạng thái tải ngay trên nút (`Loader2Icon` + `"Đang tải…"`), gọi `fetchQuizMediaObjectUrl(attemptId, signal, item.id)`, tạo thẻ `<a download={item.name}>` ẩn trong DOM, gọi `.click()`, và thu hồi `URL.revokeObjectURL` sau 1 tick (hoặc cache chia sẻ chung với player của item đó để học viên bấm nghe ngay sau đó không phải tải lại).
  3. Xử lý lỗi: `401` → gọi `reauth()`; lỗi khác → hiển thị inline `<p role="alert" className="text-destructive text-xs">Không tải được file. Thử lại.</p>` ngay trong item đó.

### 2.3. Tương thích 1 file, `BR-001` & Wireframe
- Khi `mediaList.length === 1`: giữ nguyên hoàn toàn markup/nhãn 1 file (`data-testid="speaking-media-name"`, nút `"Nghe lại bài nói"`, nút `Tải về` bổ sung gọn ở góc phải `AttachmentActions`).
- **Tuyệt đối bảo mật (`BR-001`):** Không hiển thị transcript, gợi ý sửa lỗi ngữ pháp/ý tưởng hay cảnh báo `> 25 MB STT` ở bất kỳ vị trí nào trên màn kết quả học viên.

```text
[ Màn xem lại bài đã nộp — /learn/quizzes/attempt/$attemptId ]
Bạn đã nộp bài lúc 18:10 17/12/2026 · hoàn thành trong 14 phút 20 giây.
Đã nộp — Đang chờ giáo viên chấm

Bài nói của bạn                                    3 file · Tổng 58,6 MB
+----------------------------------------------------------------------+
| [File 1] [♫]  part1-hometown.mp3                 4,2 MB   [↓ Tải về] |
|  [ ▶ Nghe lại bài nói ]                                              |
+----------------------------------------------------------------------+
| [File 2] [♫]  part2-long-recording.wav          38,4 MB   [↓ Tải về] |
|  ▶  0:24 / 2:45  ━━━━━●━━━━━━━━━━━━━━━━━━━━━━━━  🔊  ⋮               |
+----------------------------------------------------------------------+
| [File 3] [♫]  part3-discussion.m4a              16,0 MB   [↓ Tải về] |
|  [ ▶ Nghe lại bài nói ]                                              |
+----------------------------------------------------------------------+
Giáo viên sẽ chấm bài nói của bạn.
```

---

## 3. Cổng giáo viên — Màn chấm bài Speaking

Phạm vi file liên quan:
- `apps/web/src/components/grading/submission-view.tsx`
- `apps/web/src/components/grading/submission-media-player.tsx`
- `apps/web/src/components/grading/speaking-transcript-panel.tsx`
- `apps/web/src/routes/_auth/grading/$attemptId.tsx`

### 3.1. Khu vực phát nhiều file bài nói (`SubmissionView` & `SubmissionMediaPlayer`)

#### 3.1.1. Hai chế độ hiển thị theo số lượng file (`1` file vs `2..10` file)
1. **Khi chỉ có `1` file (`mediaList.length === 1`) — Giữ nguyên mượt mà:**
   - Dòng metadata `data-testid="submission-media-meta"`: `{file.name} · {formatMediaSize(file.size)}` kèm nút **`Tải về`** gọn (`variant="ghost"`, `size="sm"`, `data-testid="submission-media-download-btn"`).
   - Khung `data-testid="submission-media-container"` (`data-media-kind="audio|video"`):
     - Audio: `rounded-lg border border-border bg-card/95 p-3 shadow-xs backdrop-blur-xs lg:sticky lg:top-3 lg:z-10`.
     - Video legacy: `rounded-lg border border-border bg-card p-3` (không sticky).
   - `<SubmissionMediaPlayer>`: giữ nguyên nút `"Nghe bài nói"` / `"Xem bài nói"` (khớp E2E `teacher-grade-submission.spec.ts:657` & `teacher-speaking-transcript.spec.ts:758,806`).

2. **Khi có nhiều file (`2..10` file) — Sticky Audio Dock 2 lớp + Danh sách thu gọn:**
   - **Dòng tổng quan phía trên (`data-testid="submission-media-summary"`):**
     `Bài nói gồm {N} file · Tổng {formatMediaSize(totalSize)}` (`text-muted-foreground text-xs tabular-nums`).
   - **Khung Sticky Audio Dock (`data-testid="submission-media-container"`, `data-media-kind={activeIsVideo ? "video" : "audio"}`, `data-media-count={N}`):**
     - **Tối ưu chiều cao sticky:** Tổng chiều cao của Sticky Dock khi phát audio luôn nằm trong khoảng **`132px–176px`** dù học viên nộp 2 file hay 10 file — đảm bảo khi giáo viên cuộn đọc `SpeakingTranscriptPanel` ở cột trái (`1.3fr`) và kéo `BandSlider` / gõ `#grade-feedback` ở cột phải (`GradeForm`), khung sticky không che mất nội dung transcript.
     - **Lớp 1 — Thanh chọn file (`data-testid="submission-media-switcher"`):**
       - Dải chọn nhanh (`role="group" aria-label="Chọn file bài nói"`):
         - Nút **`‹`** (`data-testid="submission-media-prev-btn"`, `aria-label="File trước"`, `disabled={activeIndex === 0}`).
         - Dải tab cuộn ngang (`flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5 scroll-fade-x`): các nút **`File 1`**, **`File 2`**, …, **`File N`** (`type="button"`, `data-testid="submission-media-tab"`, `data-index={idx + 1}`, `aria-pressed={isActive}`):
           - Chọn: `border-primary bg-primary text-primary-foreground shadow-xs`.
           - Chưa chọn: `border-input bg-background text-foreground hover:bg-accent dark:bg-input/30 dark:hover:bg-input/50`.
           - Khi file có `size > 25 MB` hoặc trạng thái transcript lỗi cục bộ: hiển thị chấm nhỏ `size-1.5 rounded-full bg-warn` (kèm `title` + chỉ báo chữ rõ ràng ở Lớp 2 và trong `SpeakingTranscriptPanel` để không phụ thuộc duy nhất vào màu sắc).
         - Nút **`›`** (`data-testid="submission-media-next-btn"`, `aria-label="File tiếp theo"`, `disabled={activeIndex === N - 1}`).
     - **Lớp 2 — Metadata & Trình phát của file đang chọn (`activeFile`):**
       - Dòng header metadata (`data-testid="submission-media-meta"`, `flex flex-wrap items-center justify-between gap-2`):
         - Trái (`min-w-0 flex-1 flex items-center gap-2`):
           - Badge **`File {activeIndex + 1}/{N}`** (`rounded bg-muted px-1.5 py-0.5 font-mono font-semibold text-foreground text-xs tabular-nums shrink-0`).
           - Tên file (`truncate font-medium text-foreground text-xs sm:text-sm`, `title={activeFile.name}`) + `· {formatMediaSize(activeFile.size)}` (`shrink-0 text-muted-foreground text-xs tabular-nums`).
           - Nếu `activeFile.size > 25 MB`: badge cảnh báo gọn `rounded border border-warn/50 bg-warn-soft px-1.5 py-0.5 text-[11px] font-medium text-foreground shrink-0` ghi **`Không có transcript (> 25 MB)`**.
         - Phải: nút **`Tải về`** (`variant="outline"`, `size="sm"`, `data-testid="submission-media-download-btn"`, `aria-label={`Tải về File ${activeIndex + 1}: ${activeFile.name}`}`).
       - `<SubmissionMediaPlayer>` của `activeFile` (React `key={`${activeFile.id}:${activeFile.uploadedAt}:${activeFile.type}:${activeFile.size}:${activeFile.name}`}`):
         - Khi chuyển giữa `File 1` ↔ `File 2`: tạm dừng mọi `<audio>`/`<video>` khác qua `pauseOtherMediaElements()`, **tuyệt đối không `autoplay`** file mới.
         - **Cache blob URL theo `mediaId` ở lớp cha trong phạm vi `attemptId`:** Nếu giáo viên đã tải `File 1`, chuyển sang `File 2` rồi quay lại `File 1` sẽ phát ngay từ blob cache trong bộ nhớ (không fetch lại mạng), và thu hồi toàn bộ blob URL khi đổi `attemptId` hoặc unmount `SubmissionView`.
         - **Bảo toàn focus & không làm gián đoạn `GradeForm`:** giữ nguyên cơ chế `hadFocusInMediaRef` ở `submission-view.tsx:117–129` (không cướp focus khỏi `#grade-feedback` khi polling cập nhật media; không `scrollIntoView`).
         - **Độc quyền phát media trên `SubmissionMediaPlayer`:** bổ sung `onPlay={(e) => pauseOtherMediaElements(e.currentTarget)}` lên cả `<audio>` và `<video>` trong `submission-media-player.tsx` (hiện đang thiếu) để liên thông với `FeedbackAudioRecorder` bên `GradeForm`.
   - **Danh sách đầy đủ tất cả file (đặt BÊN NGOÀI khung sticky, ngay phía dưới Sticky Dock):**
     - Mặc định **thu gọn** thành 1 nút gọn (`variant="ghost"`, `size="sm"`, `data-testid="submission-media-list-toggle"`, `aria-expanded={allListOpen}`):
       - Thu gọn: `Xem danh sách cả {N} file` + `<ChevronDown />`.
       - Mở rộng: `Thu gọn danh sách` + `<ChevronUp />`.
     - Khi mở (`data-testid="submission-media-all-list"`): `<ol>` liệt kê đầy đủ `File 1/N .. File N/N` kèm tên đầy đủ (không cắt cụt khó đọc), dung lượng, badge trạng thái transcript (`Có transcript` / `> 25 MB` / `Lỗi transcript`), nút **`Nghe`** (chọn `activeIndex` lên Sticky Dock) và nút **`Tải về`** cho từng file.

#### 3.1.2. Wireframe Desktop (`1440×900`) & Mobile (`375×812`) — Sticky Audio Dock nhiều file
```text
[ Desktop 1440×900 — Cột trái (1.3fr) & Cột phải (GradeForm) ]
CỘT TRÁI (1.3fr)                                      | CỘT PHẢI (GradeForm)
BÀI LÀM CỦA HỌC VIÊN                                  | (Không remount, giữ nguyên
Bài nói gồm 4 file · Tổng 68,2 MB                     |  điểm slider & chữ đang gõ
+---------------------------------------------------+ |  trong #grade-feedback!)
| [STICKY lg:top-3 · cao ~148px]                    | |
| [<] [File 1] [File 2 •] [File 3] [File 4]     [>] | |
| ------------------------------------------------- | |
| [File 2/4] part2-wav-long.wav · 34,8 MB           | |
|            [Không có transcript (> 25 MB)] [↓ Tải]| |
| [ ▶ Nghe bài nói ]  (hoặc <audio> khi đã tải)     | |
+---------------------------------------------------+ |
[v Xem danh sách cả 4 file]                           |
+---------------------------------------------------+ |
| Transcript bài nói · [• Đã phân tích (3/4 file)]  | |
| (chi tiết ở Mục 3.2)                              | |
+---------------------------------------------------+ |

[ Mobile 375×812 — Không sticky, 0 overflow ngang ]
BÀI LÀM CỦA HỌC VIÊN
Bài nói gồm 4 file · Tổng 68,2 MB
+-----------------------------------+
| [<] [File 1] [File 2 •] [F...] [>]|  <-- cuộn ngang bên trong switcher
| [File 2/4] part2-wav-long.wav     |
| 34,8 MB · [Không có transcript]   |
| [ ↓ Tải về ]                      |
| [ ▶ Nghe bài nói ]                |
+-----------------------------------+
```

---

### 3.2. Thiết kế `SpeakingTranscriptPanel` khi có nhiều file & khi có file `> 25 MB` hoặc lỗi cục bộ

#### 3.2.1. Tương thích 1 file vs Nhiều file (`N = 2..10`)
- **Khi `N = 1`:** Giữ nguyên hoàn toàn giao diện, microcopy, `errorCopyFor` và hành vi hiện tại (`apps/web/src/components/grading/speaking-transcript-panel.tsx`) để bảo toàn 100% test `speaking-transcript-panel.test.tsx`.
- **Khi `N >= 2`:** Panel vẫn giữ nguyên 1 khối thống nhất (`section[data-testid="speaking-transcript-panel"]`) gồm Header, Banner cảnh báo một phần (nếu có), Transcript phân đoạn theo file, Selection Bar và 2 Tab `Lỗi ngữ pháp` / `Mở rộng ý`.

#### 3.2.2. Các trạng thái Header & Banner khi nhiều file
| Tình huống tổng hợp | Badge `speaking-transcript-status-badge` | Banner ngay dưới Header | Nút thao tác ở Header |
| --- | --- | --- | --- |
| **`loading-transcribing`** *(đang tạo)* | `<Loader2 className="animate-spin" />` `Đang chuyển giọng nói…` *(hoặc `Đang chuyển giọng nói ({done}/{N} file)…`)* | Stepper 2 bước + ghi chú `"Thường mất 15–45 giây cho nhiều file. Bạn vẫn có thể nghe bài nói và chấm điểm trong lúc chờ."` | `Sao chép` ẩn khi chưa có text |
| **`ready` toàn bộ** (`N/N` file xong) | Chấm `bg-success` + `Đã phân tích` | Không có banner lỗi | `Sao chép`, `Phân tích lại` |
| **`ready` một phần** *(có `transcribedCount >= 1` file thành công VÀ `skippedOrFailedCount >= 1` file `> 25 MB` hoặc lỗi cục bộ)* | Chấm `bg-warn` + **`Đã phân tích ({transcribedCount}/{N} file)`** (`data-partial="true"`) | **Banner `warn`** (`data-testid="speaking-transcript-partial-warning"`, `border-warn/50 bg-warn-soft`, **không** dùng `role="alert"` nếu chỉ gồm file `> 25 MB`/non-retryable):<br>- Có 1 file lỗi/quá 25 MB: `` `1/${N} file không tạo được transcript tự động (File ${idx} · ${name}: ${shortReason}). Các file còn lại đã được phân tích bên dưới — vui lòng nghe trực tiếp File ${idx} qua trình phát phía trên.` ``<br>- Nhiều file lỗi/quá 25 MB: `` `${skippedOrFailedCount}/${N} file không tạo được transcript tự động. Các file còn lại đã được phân tích bình thường bên dưới — xem chi tiết lý do từng file và nghe trực tiếp qua trình phát phía trên.` ``<br>- Nếu có `>= 1` file lỗi tạm thời (`retryable === true`), kèm nút **`Thử lại file lỗi`** (`variant="outline"`, `size="sm"`, `data-testid="speaking-transcript-retry-failed-btn"`). | `Sao chép`, `Phân tích lại` |
| **`failed` toàn bộ** (`transcribedCount === 0`) | Chấm `bg-warn` hoặc `bg-destructive` (theo lỗi) + `Chưa phân tích được` | `speaking-transcript-error`: tóm tắt từng file kèm lý do (`File 1 (a.wav): vượt quá 25 MB`, …) và câu kết: `"Vui lòng nghe trực tiếp các tệp bài nói qua trình phát phía trên để chấm thủ công."` | Nếu có file `retryable`: hiện **`Thử lại`** |

#### 3.2.3. Phân đoạn Transcript theo từng file (`speaking-transcript-body`)
- Chiều cao vùng đọc: khi `N > 1`, mở rộng nhẹ `max-h-[340px] sm:max-h-[420px] overflow-y-auto` (vì nội dung chứa header của nhiều file) với khoảng cách giữa các phân đoạn `flex flex-col gap-4`.
- Mỗi file `idx = 0..N-1` render một phân đoạn **`data-testid="speaking-transcript-file-section"`** (`data-file-index={idx + 1}`, `data-file-status="ready|too_large|error|processing|empty"`):
  1. **Header phân đoạn (`data-testid="speaking-transcript-file-header"`, `select-none`, đánh dấu `data-transcript-chrome="true"`):**
     - **Bắt buộc `select-none` + `data-transcript-chrome="true"`** để helper tính offset `domPointToOffset` bỏ qua text tiêu đề/badge/nút bấm khi giáo viên bôi đen chọn chữ trên transcript, không làm lệch vị trí `start`/`end` của highlight ngữ pháp/ý tưởng!
     - **Trái (`flex min-w-0 flex-wrap items-center gap-2`):**
       - Pill **`File {idx + 1}/{N}`** (`rounded bg-muted px-1.5 py-0.5 font-mono font-semibold text-foreground text-[11px] tabular-nums`).
       - Tên file (`truncate text-muted-foreground text-xs`, `title={file.name}`).
       - Nếu `status === "ready"`: `{fileWordCount} từ` (`text-muted-foreground text-xs tabular-nums`).
       - Nếu `> 25 MB`: pill `border border-warn/50 bg-warn-soft px-1.5 py-0.5 text-[11px] font-medium text-foreground` ghi `> 25 MB · Không hỗ trợ transcript`.
     - **Phải:** Nút **`Nghe`** (`variant="ghost"`, `size="xs"`, `<PlayIcon aria-hidden="true" className="size-3" />`, `data-testid="speaking-transcript-play-file-btn"`, `aria-label={`Nghe File ${idx + 1}: ${file.name}`}`).
       - Bấm nút **`Nghe`** trong bất kỳ phân đoạn nào (đặc biệt tiện ở phân đoạn `> 25 MB`) sẽ chuyển ngay `activeIndex = idx` trên Sticky Media Dock phía trên và phát tín hiệu live `"Đã chọn File ${idx + 1}: ${file.name} trên trình phát."` mà không làm cuộn mất vị trí đọc transcript.
  2. **Nội dung phân đoạn:**
     - **`ready`:** Render text `lang="en"` với đầy đủ highlight gạch sóng `G1..Gk` / gạch đứt `Ý1..Ym` và chỉ số badge; bôi đen thêm lỗi giáo viên và bấm nhảy 2 chiều bình thường.
     - **`too_large` (`MEDIA_TOO_LARGE` / `AUDIO_TOO_LARGE` — file `25 MB < size ≤ 50 MB`):**
       Thẻ cảnh báo cục bộ **`data-testid="speaking-transcript-file-warning"`** (`rounded-md border border-warn/50 bg-warn-soft px-3 py-2 text-foreground text-xs`):
       `Tệp này (${formatMediaSize(file.size)}) vượt quá giới hạn 25 MB để tạo transcript tự động. Vui lòng bấm Nghe để nghe trực tiếp và chấm thủ công.`
     - **`error` cục bộ khác (`NO_AUDIO_TRACK`, `AUDIO_EXTRACT_FAILED`, `UNSUPPORTED_MEDIA`, `NO_TRANSCRIPT`, `TIMEOUT`, `FAILED`):**
       Thẻ lỗi cục bộ ngay trong phân đoạn file đó (giữ đúng bảng tone `warn` cho non-retryable, `destructive` cho retryable của Mục 2.2 spec `261216`, thay cụm `"qua trình phát phía trên"` bằng `"bằng nút Nghe ở góc trên hoặc trình phát phía trên"`). Nếu `retryable === true`, kèm nút **`Thử lại`** cục bộ cho riêng file đó (`size="xs"`). Các phân đoạn file khác vẫn hiển thị và thao tác highlight/chèn nhận xét hoàn toàn bình thường.
     - **`processing`:** 2 dòng `<Skeleton className="h-3.5 w-4/5" />` trong phân đoạn đó.

#### 3.2.4. Thẻ Lỗi ngữ pháp / Mở rộng ý & Sao chép nhiều file
- **Thẻ `speaking-grammar-card` & `speaking-idea-card`:** Khi `N > 1` và ghi chú thuộc về `File k`, hiển thị thêm pill nhỏ **`File {k}`** (`data-testid="speaking-item-file-badge"`, `rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground tabular-nums`) ngay cạnh badge `G{n}` / `Ý{n}` để giáo viên biết ngay lỗi này thuộc file nói nào trước khi bấm `"Chèn vào nhận xét"`.
- **Nút `Sao chép` (`speaking-transcript-copy-btn`):** Sao chép toàn bộ nội dung có cấu trúc phân tách rõ từng file:
  - File có transcript: `[File 1: part1-hometown.mp3]\n{transcript}`
  - File bị bỏ qua (`> 25 MB` / lỗi): `[File 2: part2-wav-long.wav — Không có transcript: tệp vượt quá giới hạn 25 MB]`

```text
[ Wireframe SpeakingTranscriptPanel — 3 file, trong đó File 2 > 25 MB ]
+----------------------------------------------------------------------+
| Transcript bài nói · 246 từ  [• Đã phân tích (2/3 file)]             |
|                                         [Sao chép]  [Phân tích lại]  |
+----------------------------------------------------------------------+
| ⚠ 1/3 file không tạo được transcript tự động (File 2 · part2.wav:    |
|   vượt quá 25 MB). Các file còn lại đã được phân tích bên dưới —     |
|   vui lòng nghe trực tiếp File 2 qua trình phát phía trên.           |
+----------------------------------------------------------------------+
| +------------------------------------------------------------------+ |
| | [File 1/3] part1-hometown.mp3 · 98 từ                  [▶ Nghe]  | |
| | Well, I live in Da Nang[G1] with my family...                    | |
| +------------------------------------------------------------------+ |
| | [File 2/3] part2-wav-long.wav · [> 25 MB]              [▶ Nghe]  | |
| | +--------------------------------------------------------------+ | |
| | | Tệp này (34,8 MB) vượt quá giới hạn 25 MB để tạo transcript  | | |
| | | tự động. Vui lòng bấm Nghe để nghe trực tiếp và chấm thủ     | | |
| | | công.                                                        | | |
| | +--------------------------------------------------------------+ | |
| +------------------------------------------------------------------+ |
| | [File 3/3] part3-discussion.m4a · 148 từ               [▶ Nghe]  | |
| | In my opinion, public transport should[Ý1]...                    | |
| +------------------------------------------------------------------+ |
+----------------------------------------------------------------------+
| [ Lỗi ngữ pháp 3 | Mở rộng ý 2 ]                                     |
| Card: [G1] [File 1] · Ngữ pháp · ...             [Chèn vào nhận xét] |
+----------------------------------------------------------------------+
```

---

## 4. Design System v2, Contrast (Light/Dark), Responsive & Accessibility

### 4.1. Các điểm kỹ thuật UI / A11y từ codebase cần xử lý khi triển khai
1. **`apps/web/src/components/grading/submission-media-player.tsx`:** Hiện chưa gọi `pauseOtherMediaElements(e.currentTarget)` trong `onPlay` của `<video>` và `<audio>` (trong khi `quiz-media-player.tsx:110,121` và `feedback-audio-recorder.tsx:1308,1472` đã có). **Bắt buộc bổ sung** để phát nhiều file bài nói không chồng lên nhau hay chồng với trình ghi âm nhận xét giáo viên.
2. **`packages/ui/src/components/quiz/media-dropzone.tsx`:** Giữ nguyên prop mặc định `multiple = false` để không làm đổi hành vi của `VocabWordRow` (`apps/web/src/components/vocab/vocab-word-row.tsx:898`). Không lồng `<p>` bên trong `<p id={hintId}>`.
3. **`apps/student/src/components/quiz/speaking-submission-panel.tsx`:**
   - Tiếp tục dùng `bg-muted ring-1 ring-border/70 ring-inset` cho track progressbar và `whitespace-normal break-words text-destructive` cho lỗi `AttachmentDescription` (không dùng token chết `bg-line` hay `text-destructive/80`).
   - Khi có `>= 2` dòng lỗi trong hàng đợi, **chỉ gắn `role="alert"` 1 lần trên dòng tóm tắt lỗi**, không gắn `role="alert"` lên từng item (tránh trình đọc màn hình ngắt lời nhau).
4. **`apps/student/src/components/quiz/quiz-media-player.tsx`, `attempt/$attemptId.tsx`, `submission-view.tsx`:**
   - Nâng cấp React `key` của player từ 4-tuple sang **5-tuple có `id`**: `` `${item.id}:${item.uploadedAt}:${item.type}:${item.size}:${item.name}` `` (tránh va chạm key nếu 2 file trong cùng batch có cùng `uploadedAt`, `size`, `type`, `name` sau cắt ngắn).
   - Nút `Tải về` và link `Tải file về` đều dùng focus ring chuẩn v2 `focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none`.
5. **`apps/web/src/components/grading/speaking-transcript-panel.tsx`:**
   - Header phân đoạn file (`speaking-transcript-file-header`) phải gắn `select-none` và `data-transcript-chrome="true"`, và hàm `domPointToOffset` phải bỏ qua các node có ancestor `[data-transcript-chrome="true"]` để giáo viên bôi đen chọn chữ trên transcript nhiều file luôn chính xác `start`/`end`.

### 4.2. Kiểm chứng Token & Contrast (Light Mode & Dark Mode)
Tuân thủ tuyệt đối `DESIGN.md` và `packages/ui/src/styles/globals.css`: **không** dùng `bg-white`, `text-black`, `bg-line`, `bg-amber-*`, mã hex cứng, hay `text-warn` / `text-destructive/80` làm màu chữ nhỏ.

| Thành phần | Token sử dụng | Light Mode | Dark Mode | Chuẩn WCAG 2.1 |
| --- | --- | --- | --- | --- |
| Dropzone default & compact | `bg-muted`, `border-border`, `text-foreground`, hint `text-muted-foreground` | Chính > 15:1 · Hint `6.82:1` | Chính > 11:1 · Hint `> 6.0:1` | AA (`≥ 4.5:1`) |
| Bộ đếm `10/10 file` & pill `File k` | `bg-muted text-foreground` / `bg-muted text-muted-foreground` | `> 7.4:1` | `> 6.5:1` | AA (`≥ 4.5:1`) |
| Progressbar track & fill | Track `bg-muted ring-1 ring-border/70`, Fill `bg-primary` | Fill/Track `> 13:1` | Fill/Track `> 10:1` | 1.4.11 (`≥ 3.0:1`) |
| Hộp `notice` cảnh báo dư/partial/file `> 25 MB` | `border-warn/50 bg-warn-soft text-foreground` | Chữ `17.45:1` · Viền `4.92:1` | Chữ `7.24:1` · Viền `9.88:1` | AA + 1.4.11 |
| Hộp `notice` lỗi & dòng queue `error` | `border-destructive/40 bg-destructive-soft text-foreground` & `text-destructive` (100% opacity) | `> 14:1` (nền soft) / `4.76:1` (chữ đỏ) | `> 10:1` / `> 6.2:1` | AA (`≥ 4.5:1`) |
| Switcher pill `File 1..10` (active vs inactive) | Active: `border-primary bg-primary text-primary-foreground`<br>Inactive: `border-input bg-background text-foreground hover:bg-accent` | Active `> 15:1` · Viền input `4.73:1` | Active `> 11:1` · Viền input `7.63:1` | AA + 1.4.11 |
| Sticky Audio Dock (Teacher) | `bg-card/95 border-border backdrop-blur-xs shadow-xs` | Đồng bộ card v2 | Đồng bộ card `.dark` | AA |
| Max-files banner (`10/10`) | `border-border bg-muted/40 text-muted-foreground` | `> 7.0:1` | `> 6.2:1` | AA (`≥ 4.5:1`) |
| Focus ring mọi nút & tab | `focus-visible:shadow-[var(--focus-ring)]` hoặc `ring-ring/50` | Rõ trên nền sáng | Rõ trên nền tối | 2.4.7 |

### 4.3. Ma trận Responsive (4 Viewports + `prefers-reduced-motion`)

| Viewport | Cổng học viên (`SpeakingSubmissionPanel` & `AttemptSummary`) | Cổng giáo viên (`SubmissionView` & `SpeakingTranscriptPanel`) |
| --- | --- | --- |
| **`1440×900`** (Desktop) | Khung `max-w-[720px]` căn giữa; mỗi card file rộng thoáng 1 hàng (`số thứ tự + icon \| tên + mô tả \| Xoá` / `Tải về`); dropzone compact 1 hàng gọn; danh sách 10 file cuộn tự nhiên theo trang. | 2 cột `lg:grid-cols-[1.3fr_1fr] lg:items-start`; Sticky Audio Dock (`lg:sticky lg:top-3 lg:z-10`) cao cố định `~145px`; switcher `File 1..10` hiển thị tối đa 6–8 tab không cần cuộn, phần còn lại cuộn ngang mượt; `GradeForm` đứng yên không bị đẩy. |
| **`768×1024`** (Tablet) | 1 cột `max-w-[720px]`; queue items hiển thị 1 hàng với `Thử lại` + `Xoá` ngang hàng; nút `Tải về` và `Nghe lại bài nói` rõ ràng. | 1 cột xếp dọc; Sticky Dock **tắt sticky** (`lg:sticky`) để không che mất phần chấm điểm bên dưới khi cuộn; switcher hiển thị 5–6 tab + `‹`/`›`. |
| **`375×812`** (Mobile chuẩn) | Card file giữ `min-w-0` + `truncate` cho tên file, mô tả `break-words`; các nút ở dòng lỗi (`Thử lại` / `Xoá`) dùng `flex-wrap` tự xuống hàng dưới khi thông điệp dài; bộ đếm `X/10 file` căn phải tự wrap sạch dưới heading nếu cần. | 1 cột; thanh chọn `File 1..10` cuộn ngang bên trong container (`overflow-x-auto`) **không gây overflow toàn trang**; badge `Không có transcript (> 25 MB)` wrap xuống dưới tên file; nút `Nghe` trên header phân đoạn transcript luôn nhìn thấy ở góc phải. |
| **`320px`** (Reflow WCAG) | **0 thanh cuộn ngang**; mọi container có `min-w-0`; nút `Hủy`/`Thử lại`/`Xoá`/`Tải về` đạt chiều cao chạm tối thiểu `32–36px`; text hướng dẫn & lỗi dùng `whitespace-normal break-words`. | **0 thanh cuộn ngang**; metadata `{name} · {size}` dùng `truncate` hoặc `break-words`; nút `File 1..10` không vượt chiều ngang màn; thẻ lỗi `> 25 MB` tự wrap sạch. |
| **`prefers-reduced-motion`** | Tắt quay `Loader2Icon` (`motion-reduce:animate-none`), tắt transition độ rộng progressbar (`motion-reduce:transition-none`), tắt pulse trên indeterminate bar (`motion-reduce:animate-none motion-reduce:w-full motion-reduce:opacity-60`). | Tắt quay `Loader2` trên badge/stepper; tắt animation chuyển động khi chuyển `File 1..N` trên Sticky Dock hoặc nhảy highlight hai chiều (`behavior: "auto"`). |

### 4.4. Checklist Keyboard & Screen-Reader A11y (WCAG 2.1 AA)
- [x] **Đúng 1 `aria-live="polite"` mỗi panel:** `speaking-upload-live-status` ở Student và `speaking-transcript-live-status` ở Teacher. Không đặt `aria-live` lên thanh tiến trình % hay bộ đếm thay đổi liên tục.
- [x] **`role="progressbar"` đúng chuẩn WAI-ARIA:** Có `aria-label` gắn tên file (`Tiến trình tách âm thanh từ <file>` / `Tiến trình tải lên <file>`), `aria-valuemin={0}`, `aria-valuemax={100}`, `aria-valuetext` tiếng Việt, và **bỏ `aria-valuenow`** khi indeterminate.
- [x] **Nhãn phân biệt từng nút lặp lại trong danh sách:** Khi `N > 1`, các nút `Hủy`, `Thử lại`, `Xoá`, `Nghe lại bài nói`, `Tải về`, `Nghe` trong từng item đều có `aria-label` chứa số thứ tự / tên file (`Xoá file 2: part2.m4a`, `Tải về File 2: part2.wav`, `Nghe File 2: part2.wav`) để người dùng VoiceOver/NVDA không thấy 10 nút trùng tên `"Xoá"` hoặc `"Tải về"`.
- [x] **Điều hướng bàn phím đầy đủ:**
  - `Tab` / `Shift+Tab` đi tuần tự qua từng file trong danh sách, nút `Tải về` / `Xoá`, hàng đợi upload, dropzone (`Enter` / `Space` mở file picker), các tab `File 1..N` (`aria-pressed`), và các phần tử trong transcript.
  - `Escape` đóng modal xác nhận xóa (`QuizDialog`) hoặc hộp xác nhận phân tích lại (`speaking-transcript-reanalyze-confirm`) và trả focus về nút mở tương ứng.
- [x] **Không rớt focus & không cướp focus:** Tuân thủ bảng focus ở Mục 1.6 (Student) và cơ chế bảo vệ focus `GradeForm` ở Mục 3.1 (Teacher).

---

## 5. Bảng `data-testid` đầy đủ & Audit Chuỗi bị Unit / E2E Test cũ khóa

### 5.1. Bảng `data-testid` chuẩn hóa cho toàn bộ tính năng

| Khu vực | Thành phần | `data-testid` | Thuộc tính `data-*` / ARIA đi kèm | Tình trạng |
| --- | --- | --- | --- | --- |
| **Student Take** | Input file dropzone (chọn 1 hoặc nhiều file) | `media-dropzone-input` | `multiple` (khi Speaking) | Giữ nguyên |
| **Student Take** | Vùng dropzone *(slot sẵn có)* | *(giữ `data-slot="media-dropzone"`)* | `role="button"`, `data-dragging` | Giữ nguyên |
| **Student Take** | Bộ đếm số lượng file góc trên phải | `speaking-file-counter` | — | **Mới** |
| **Student Take** | Hộp thông báo đợt chọn / vượt 10 file / trùng | `speaking-batch-notice` | `role="alert"` (lỗi) hoặc `role="status"` (cảnh báo) | **Mới** |
| **Student Take** | Danh sách `<ol>` các file bài nói đã lưu | `speaking-media-list` | `aria-label` | **Mới** |
| **Student Take** | Từng dòng `<li>` file đã lưu | `speaking-media-item` | `data-media-id`, `data-index="1..10"` | **Mới** |
| **Student Take** | Tên file bài nói đã lưu | `speaking-media-name` | `title={item.name}` | Giữ nguyên |
| **Student Take** | Dòng hint đã tách audio từ video của từng file | `speaking-extracted-hint` | — | Giữ nguyên |
| **Student Take** | Nút Xoá từng file đã lưu | `speaking-delete-btn` | `aria-label` | **Mới** |
| **Student Take** | Khối hàng đợi tải lên nhiều file | `speaking-upload-queue` | — | **Mới** |
| **Student Take** | Từng dòng `<li>` trong hàng đợi upload | `speaking-upload-item` | `data-upload-stage` | **Mới** |
| **Student Take** | Thẻ `Attachment` tiến trình từng file | `speaking-upload-attachment` | `data-upload-stage="queued\|extracting\|uploading\|processing"` | Mở rộng thêm `queued` |
| **Student Take** | Nút Hủy từng dòng đang chờ / tách / tải | `speaking-cancel-btn` | `aria-label` | Giữ nguyên |
| **Student Take** | Thẻ lỗi từng dòng trong hàng đợi | `speaking-upload-error` | `data-retryable="true\|false"` | Giữ nguyên |
| **Student Take** | Nút Thử lại 1 dòng lỗi | `speaking-retry-btn` | `data-focus-target="retry"` | **Mới** |
| **Student Take** | Nút Thử lại tất cả dòng lỗi ở header queue | `speaking-retry-all-btn` | — | **Mới** |
| **Student Take** | Nút bỏ / xoá 1 dòng lỗi khỏi hàng đợi | `speaking-dismiss-error-btn` | `aria-label` | **Mới** |
| **Student Take** | Nút bỏ tất cả dòng lỗi ở header queue | `speaking-dismiss-all-errors-btn` | — | **Mới** |
| **Student Take** | Hộp thông báo khi đạt tối đa 10/10 file | `speaking-max-files-notice` | — | **Mới** |
| **Student Take** | Live region duy nhất của panel Speaking | `speaking-upload-live-status` | `role="status"`, `aria-live="polite"` | Giữ nguyên |
| **Student Take** | Thanh footer trạng thái bài nói | `navigator-progress` | — | Giữ nguyên |
| **Student Summary** | Dòng tổng hợp số file & dung lượng | `attempt-speaking-summary-meta` | — | **Mới** |
| **Student Summary** | Danh sách `<ol>` file đã nộp | `attempt-speaking-media-list` | `aria-label` | **Mới** |
| **Student Summary** | Từng dòng file đã nộp | `attempt-speaking-media-item` | `data-index="1..10"` | **Mới** |
| **Student Summary** | Tên file bài nói đã nộp | `speaking-media-name` | `title={item.name}` | Giữ nguyên |
| **Student Summary** | Nút Tải về từng file đã nộp | `attempt-speaking-download-btn` | `aria-label` | **Mới** |
| **Teacher Media** | Dòng tổng hợp số file & tổng dung lượng | `submission-media-summary` | — | **Mới** |
| **Teacher Media** | Khung Sticky Audio Dock / media wrapper | `submission-media-container` | `data-media-kind="audio\|video"`, `data-media-count` | Giữ nguyên + thêm attr |
| **Teacher Media** | Thanh switcher chọn file trong Sticky Dock | `submission-media-switcher` | `role="group"`, `aria-label` | **Mới** |
| **Teacher Media** | Từng pill chọn `File 1..N` | `submission-media-tab` | `data-index="1..10"`, `aria-pressed="true\|false"` | **Mới** |
| **Teacher Media** | Nút mũi tên `‹` / `›` chuyển file trước/sau | `submission-media-prev-btn`, `submission-media-next-btn` | `aria-label` | **Mới** |
| **Teacher Media** | Dòng metadata file đang chọn (`File k/N · tên · size`) | `submission-media-meta` | — | Giữ nguyên |
| **Teacher Media** | Nút Tải về file đang chọn / file trong danh sách | `submission-media-download-btn` | `aria-label` | **Mới** |
| **Teacher Media** | Ghi chú video cũ đã tự động tách audio | `submission-media-converted-note` | — | Giữ nguyên |
| **Teacher Media** | Nút mở/thu gọn danh sách đầy đủ `N` file | `submission-media-list-toggle` | `aria-expanded="true\|false"` | **Mới** |
| **Teacher Media** | Danh sách `<ol>` đầy đủ mọi file bên dưới dock | `submission-media-all-list` | — | **Mới** |
| **Teacher Transcript** | Panel & các thành phần transcript sẵn có | `speaking-transcript-panel`, `speaking-transcript-status-badge`, `speaking-transcript-loading`, `speaking-transcript-error`, `speaking-transcript-retry-btn`, `speaking-transcript-body`, `speaking-transcript-live-status` | `data-status`, `data-readonly`, `data-partial` (mới trên badge) | Giữ nguyên + mở rộng |
| **Teacher Transcript** | Banner cảnh báo khi chỉ có 1 phần file được transcript | `speaking-transcript-partial-warning` | — | **Mới** |
| **Teacher Transcript** | Nút Thử lại riêng các file lỗi tạm thời | `speaking-transcript-retry-failed-btn` | — | **Mới** |
| **Teacher Transcript** | Từng phân đoạn file trong `speaking-transcript-body` | `speaking-transcript-file-section` | `data-file-index="1..10"`, `data-file-status` | **Mới** |
| **Teacher Transcript** | Header phân đoạn file (`File k/N · tên · từ`) | `speaking-transcript-file-header` | `data-transcript-chrome="true"` | **Mới** |
| **Teacher Transcript** | Nút `Nghe` nhảy chọn file lên Sticky Dock | `speaking-transcript-play-file-btn` | `aria-label` | **Mới** |
| **Teacher Transcript** | Khung cảnh báo cục bộ file `> 25 MB` hoặc lỗi 1 file | `speaking-transcript-file-warning` | — | **Mới** |
| **Teacher Transcript** | Pill `File k` trên thẻ Grammar / Idea | `speaking-item-file-badge` | — | **Mới** |

---

### 5.2. Audit chi tiết các chuỗi & selector bị Unit / E2E Test cũ khóa

#### Nhóm A — Bắt buộc GIỮ NGUYÊN (đang bị khóa trực tiếp bởi test)
1. **`"Chưa tải file bài nói"`** (`packages/ui/src/components/quiz/quiz-speaking-footer.tsx:19`): khóa bởi `apps/e2e/specs/student-quiz-take-review.spec.ts:1272–1274` (`toHaveText("Chưa tải file bài nói")`) và `apps/student/test/quiz-take-view.test.tsx:1568–1570`.
2. **`"Đã tải file bài nói"`** (`packages/ui/src/components/quiz/quiz-speaking-footer.tsx:16`): khóa bởi `apps/student/test/speaking-submission-panel.test.tsx:463–465` (`toContain("Đã tải file bài nói")`) — chuỗi mới `"Đã tải file bài nói (X/10)"` vẫn bảo toàn substring này.
3. **`data-testid="navigator-progress"`** (`quiz-speaking-footer.tsx:11`): helper `openPaper` trong hàng loạt file E2E (`student-quiz-take-review.spec.ts`, `teacher-grade-submission.spec.ts`, `teacher-speaking-transcript.spec.ts`) chờ phần tử này hiển thị để xác nhận vào màn làm bài.
4. **`data-testid="speaking-media-name"`**: khóa bởi `student-quiz-take-review.spec.ts:1283,1297,1303,1315,1324,1422`, `teacher-grade-submission.spec.ts:619`, `teacher-speaking-transcript.spec.ts:398,728`, `grading-audio-feedback.spec.ts:463`.
5. **Nút `"Nghe lại bài nói"`** (`quiz-media-player.tsx:89`): khóa bởi `student-quiz-take-review.spec.ts:1306,1333`, `apps/student/test/attempt-summary.test.tsx:519,533`, `apps/student/test/speaking-submission-panel.test.tsx:213`.
6. **Nút `"Xoá"` & Modal `alertdialog` `name="Xoá file bài nói?"`** (`speaking-submission-panel.tsx:321,812`): khóa bởi `student-quiz-take-review.spec.ts:1352–1356`.
7. **Dropzone `role="button"` có accessible name khớp `/Kéo thả file/`** (`media-dropzone.tsx:114–118`): khóa bởi `student-quiz-take-review.spec.ts:1359,1408`.
8. **`"Tải file bài nói lên để nộp bài."`** (`quiz-take-view.tsx:1201`): khóa bởi `student-quiz-take-review.spec.ts:1364` và `quiz-take-view.test.tsx:1567`.
9. **Dialog chặn rời trang `title="Đang tải file bài nói"`** (`quiz-take-view.tsx:1311`): khóa bởi `student-quiz-take-review.spec.ts:1398`.
10. **3 chuỗi `resolveSubmitDisabledReason`** (`quiz-take-view.tsx:168–176`): khóa bởi `quiz-take-view.test.tsx:1367,1376,1384,1486` (`"Đang tải file bài nói lên — vui lòng chờ hoàn tất."`, `"Đang tách âm thanh từ video — vui lòng chờ hoàn tất."`, `"Bạn cần tải file bài nói lên trước khi nộp bài."`).
11. **Dialog `"Xác nhận nộp bài"`** (`quiz-take-view.tsx:260`): khóa bởi `teacher-grade-submission.spec.ts:624` & `teacher-speaking-transcript.spec.ts:403`.
12. **Teacher Media & Transcript khi `N = 1`:** nút `"Nghe bài nói"` (`submission-media-player.tsx:84`), `submission-media-container`, `submission-media-meta`, `"Bài này được nộp khi chưa có file bài nói."`, và toàn bộ 6 test non-retryable trong `speaking-transcript-panel.test.tsx:227–280` — khóa bởi `teacher-grade-submission.spec.ts:657`, `teacher-speaking-transcript.spec.ts:751–806`, `submission-view.test.tsx:189,445,473–476`.

#### Nhóm B — Cần CẬP NHẬT ĐỒNG BỘ theo tính năng mới
1. **`apps/student/test/speaking-submission-panel.test.tsx`:**
   - Dòng `85–96`: cập nhật assertion dropzone idle từ `"25 MB"` / `"1 file"` sang `"Tối đa 10 file"`, `"50 MB/file"` (và `"200 MB/file"` nếu giữ PA-A).
   - Dòng `144–148`: cập nhật nếu `processing` đổi nhãn từ `"Đang xử lý…"` sang `"Đang lưu…"`.
   - Dòng `165–217`: cập nhật câu lỗi `413` từ `"25 MB"` → `"50 MB"`, và nếu Đợt 2 chốt bỏ nút `"Thay file"` trên từng item (`197, 211`) thì cập nhật sang kiểm tra `"Thêm file"` + `"Xoá"` + bộ đếm `X/10 file`, đồng thời giữ dropzone compact khi `1..9` file (lưu ý dòng `216` hiện đang `expect(html).not.toContain('aria-label="Kéo thả file')` chỉ đúng khi đạt `10/10` file!).
   - Bổ sung unit test cho trạng thái `0`, `1..9`, `10/10` file, hàng đợi nhiều file độc lập (`queued` / `extracting` / `uploading` / `processing` / `error`), nút `Hủy` / `Thử lại` riêng từng dòng.
2. **`apps/student/test/speaking-upload-state.test.ts`:**
   - Dòng `35–42, 96–129`: cập nhật lỗi `413` và `rejectMessage("size")` từ `25 MB` → `50 MB`; bỏ hoặc tách nhánh `rejectMessage("multiple")` (`"Chỉ tải lên 1 file."`) để nhánh single-file của `VocabWordRow` không bị ảnh hưởng khi Speaking nhận nhiều file, đồng thời bổ sung test cho các lý do mới (`max_files_reached`, `overflow`, `duplicate`).
3. **`apps/student/test/quiz-take-view.test.tsx`:**
   - Dòng `548`: cập nhật assertion dòng metadata Start Gate Speaking từ `"nộp 1 file âm thanh (≤ 25 MB) hoặc video (≤ 200 MB)"` sang copy mới `"tối đa 10 file"` / `"≤ 50 MB/file"`.
   - Bổ sung test `resolveSubmitDialogCopy` với `failedUploadCount > 0` và `mediaCount > 1`.
4. **`apps/student/test/practice-intro-screen.test.tsx`:**
   - Dòng `261`: cập nhật assertion `scopeLabel` bài Speaking theo copy mới (`tối đa 10 file`, `≤ 50 MB/file`).
5. **`apps/student/test/quiz-media.test.ts`:**
   - Dòng `116–126`: giữ nguyên test `validateQuizMediaFiles` cho caller single-file (`VocabWordRow`); bổ sung test cho validator multi-file mới (`validateSpeakingMediaBatch` / `remainingSlots` / `50 MB`).
6. **`apps/student/test/attempt-summary.test.tsx`:**
   - Dòng `494–553`: giữ nguyên test `1` file & `0` file; bổ sung test nhiều file (`2..10` file) hiển thị `attempt-speaking-summary-meta`, đánh số `File 1..N` và nút `Tải về` từng file.
7. **`apps/e2e/specs/student-quiz-take-review.spec.ts`:**
   - Dòng `1290–1318`: nếu Đợt 2 chốt bỏ `speaking-replace-input` (`"Thay file"`), cập nhật luồng E2E sang chọn thêm file (từ chối PDF không làm mất file cũ, thêm file thứ 2 thành công, xóa file đầu, nộp 2 file và nghe lại từng file ở màn summary), đồng thời bổ sung test vượt 10 file / chọn nhiều file 1 lượt.
8. **`apps/web/src/components/grading/submission-view.test.tsx` & `speaking-transcript-panel.test.tsx`:**
   - Giữ nguyên toàn bộ test `1` file; bổ sung test Sticky Audio Dock cho `2..10` file (chuyển tab `File 1` ↔ `File 2`, không `autoplay`, giữ nguyên focus `#grade-feedback`, `pauseOtherMediaElements`), test `SpeakingTranscriptPanel` phân đoạn theo file, partial warning khi có file `> 25 MB` và nút `Nghe` nhảy đúng sang file tương ứng.
