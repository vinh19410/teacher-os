# Đặc tả UX/UI & Microcopy — Tách riêng Audio cho bài nộp Speaking (Audio-Only)

> **Worktree:** `/data/projects/teacher-os-fix-speaking-audio-only` (nhánh `fix/speaking-extract-audio-only`, base `origin/develop` @ `ab1efd30`)  
> **Phạm vi tài liệu:** Đặc tả trải nghiệm người dùng, luồng trạng thái, microcopy tiếng Việt, tương tác, focus/a11y, Design System v2 (Light/Dark, contrast, responsive) và bảng `data-testid` cho việc chuyển bài nộp Speaking sang **chỉ tách riêng & lưu phần âm thanh** ở cả **Cổng học viên (`apps/student`)** và **Trang chấm giáo viên (`apps/web`)**.  
> **Nguồn tham chiếu đã đọc trực tiếp:** `DESIGN.md`, `packages/ui/src/styles/globals.css`, `packages/ui/src/components/attachment.tsx`, `packages/ui/src/components/quiz/media-dropzone.tsx`, `packages/ui/src/components/quiz/quiz-speaking-footer.tsx`, `packages/api/src/contracts.ts`, `packages/api/src/lib/quiz-media.ts`, `apps/student/src/components/quiz/speaking-submission-panel.tsx`, `apps/student/src/components/quiz/speaking-upload-state.ts`, `apps/student/src/components/quiz/quiz-take-view.tsx`, `apps/student/src/components/quiz/quiz-media-player.tsx`, `apps/student/src/components/quiz/practice-intro-screen.tsx`, `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx`, `apps/web/src/components/grading/submission-view.tsx`, `apps/web/src/components/grading/submission-media-player.tsx`, `apps/web/src/components/grading/speaking-transcript-panel.tsx`, `apps/web/src/routes/_auth/grading/$attemptId.tsx`, `plans/261214-speaking-grading-transcript/ux-spec.md`.

---

## 0. Tổng quan, Bài toán & Nguyên tắc UX

### 0.1. Bài toán thực tế
- Học viên thường quay video bằng điện thoại (`.mp4`, `.mov`, `.webm`, dung lượng thường `30–180 MB`) để nộp bài Speaking. Khi lưu nguyên video `> 25 MB` (điển hình như `/teacher/grading/3506f428-dc55-4f42-b271-afe73ac2f06b?from=grading`), hệ thống chấm giáo viên báo lỗi `MEDIA_TOO_LARGE` (vượt giới hạn `25 MB` của dịch vụ Speech-to-Text), không tạo được transcript tự động và tốn băng thông phát lại cho cả học viên lẫn giáo viên.
- Giải pháp sản phẩm:
  1. **Cổng học viên (`apps/student`):** Vẫn cho phép chọn **file âm thanh** (tối đa **25 MB**) hoặc **video quay bằng điện thoại** (tối đa **200 MB**), nhưng khi học viên chọn video, trình duyệt **tự động chỉ tách riêng phần âm thanh** (đầu ra tối đa **25 MB**, định dạng `.m4a` / `.webm` / `.wav` / `.mp3`) rồi tải file âm thanh lên server.
  2. **Trang chấm giáo viên (`apps/web`):** Với bài video cũ đã lưu trước bản sửa, khi tạo transcript / xử lý lại, backend tự động tách riêng phần âm thanh từ video, thay thế media lưu trữ thành bản audio gọn nhẹ và tiếp tục tạo transcript; UI giáo viên chuyển mượt trình phát từ video sang **sticky `<audio>` bar** mà không gián đoạn việc chấm điểm.

### 0.2. Nguyên tắc UX & ranh giới tương thích
1. **Không làm tăng rào cản nộp bài của học viên:** Học viên không phải cài ứng dụng bên thứ ba để đổi đuôi video; họ vẫn chọn video từ thư viện điện thoại bình thường và thấy rõ hệ thống tự động rút gọn còn phần âm thanh.
2. **Minh bạch từng giai đoạn, hủy được ngay:** Quá trình tách âm thanh cục bộ (`extracting`) được tách rõ khỏi bước tải mạng (`uploading`) và chốt lưu (`processing`), luôn có nút `Hủy` khi đang tách hoặc đang tải, không bao giờ gây hiểu nhầm là ứng dụng bị treo.
3. **Chống gián đoạn khi giáo viên đang chấm:** Việc polling cập nhật `media` từ video → audio tuyệt đối không làm remount `GradeForm`, không mất điểm slider / nội dung đang gõ trong `#grade-feedback`, không tự `autoplay` âm thanh và không cướp focus.
4. **Ranh giới bảo mật & tương thích ngược:**
   - Tuyệt đối không lộ dữ liệu transcript / lỗi phân tích AI sang cổng học viên.
   - Giữ nhánh hiển thị `<video>` ở `QuizMediaPlayer` và `SubmissionMediaPlayer` cho dữ liệu legacy chưa kịp chuyển đổi hoặc khi tách audio thất bại trên server.
   - Bảo toàn các chuỗi / `data-testid` đang bị khóa bởi E2E và unit test (xem Mục 4.2).

---

## 1. Cổng học viên (`apps/student`)

Phạm vi file UI liên quan:
- `apps/student/src/components/quiz/quiz-take-view.tsx`
- `apps/student/src/components/quiz/practice-intro-screen.tsx` *(đồng bộ copy giới hạn 50 MB cũ ở luồng tự luyện)*
- `apps/student/src/components/quiz/speaking-submission-panel.tsx`
- `apps/student/src/components/quiz/speaking-upload-state.ts`
- `apps/student/src/components/quiz/quiz-media-player.tsx`
- `packages/ui/src/components/quiz/media-dropzone.tsx` *(hỗ trợ validate 2 ngưỡng dung lượng: audio ≤ 25 MB, video ≤ 200 MB)*

### 1.1. Copy hướng dẫn mới tại Header/Gate bài Speaking & Dropzone

Thay thế toàn bộ thông điệp `"tối đa 50 MB"` cũ bằng thông điệp mới thống nhất **2 ngưỡng dung lượng** (audio ≤ 25 MB; video đầu vào ≤ 200 MB; audio sau tách ≤ 25 MB) và giải thích ngắn gọn cơ chế chỉ giữ phần âm thanh:

| Vị trí & File | Copy hiện tại (cũ) | Copy mới (chuẩn hóa) | Ghi chú triển khai |
| --- | --- | --- | --- |
| **Gate card bài giao lớp — dòng metadata**<br>`quiz-take-view.tsx` (dòng 951–956) | `Bài nói · {Part} · nộp 1 file audio/video (tối đa 50 MB)` | `Bài nói{speakingPartLabel && \` · ${speakingPartLabel}\`} · nộp 1 file âm thanh (≤ 25 MB) hoặc video (≤ 200 MB)` | Giữ cấu trúc `p.font-mono text-muted-foreground text-xs uppercase tracking-[0.08em]`. |
| **Gate card bài giao lớp — dòng mô tả phụ**<br>`quiz-take-view.tsx` (dòng 971–973) | `Bài làm được lưu tự động trong khi bạn làm.` | Với `isSpeaking`: `Nếu chọn video quay bằng điện thoại, hệ thống sẽ tự động chỉ tách lấy phần âm thanh (tối đa 25 MB) để tải nhanh hơn và hỗ trợ chấm bài.` | Các kỹ năng khác (Reading/Listening/Writing/Shadowing) giữ nguyên câu cũ `"Bài làm được lưu tự động trong khi bạn làm."`. |
| **Màn giới thiệu tự luyện — ô Quy mô bài**<br>`practice-intro-screen.tsx` (dòng 125–126) | `Bài nói · {Part} · nộp 1 file audio/video (tối đa 50 MB)` | `Bài nói{speakingPartLabel ? \` · ${speakingPartLabel}\` : ""} · nộp 1 file âm thanh (≤ 25 MB) hoặc video (≤ 200 MB)` | Đồng bộ giữa bài giao lớp và bài tự luyện, tránh còn sót số `50 MB`. |
| **Màn giới thiệu tự luyện — Hướng dẫn chung**<br>`practice-intro-screen.tsx` (dòng 79) | `Bạn sẽ tải lên 1 tệp audio/video (tối đa 50 MB) và giáo viên sẽ chấm sau khi nộp.` | `Bạn có thể chọn file âm thanh (tối đa 25 MB) hoặc video quay bằng điện thoại (tối đa 200 MB). Với video, hệ thống tự động chỉ tách phần âm thanh (tối đa 25 MB) để tải nhanh hơn và hỗ trợ giáo viên chấm bài.` | Thay cho dòng thứ 3 trong `buildGeneralInstructions("speaking")`. |
| **Dropzone nộp bài — `hint`**<br>`speaking-submission-panel.tsx` (dòng 240) | `Audio hoặc video · tối đa 50 MB` | **Dòng 1:** `Âm thanh (tối đa 25 MB) hoặc video quay bằng điện thoại (tối đa 200 MB)`<br>**Dòng 2:** `Với video, hệ thống tự động chỉ tách phần âm thanh (tối đa 25 MB) để tải nhanh hơn và hỗ trợ chấm bài.` | Truyền JSX `<><span>…</span><span className="mt-1 block">…</span></>` vào prop `hint` của `MediaDropzone` (không lồng `<p>` trong `<p id={hintId}>`). Giữ nguyên `aria-label="Kéo thả file vào đây hoặc chọn file"` và nhãn `"Kéo thả file vào đây hoặc [Chọn file]"`. |
| **Dòng nhắc ngoài dropzone**<br>`quiz-take-view.tsx` (dòng 1191) | `Tải file bài nói lên để nộp bài.` | **Giữ nguyên:** `Tải file bài nói lên để nộp bài.` | Đang được khóa bởi E2E `student-quiz-take-review.spec.ts:1364` và unit test `quiz-take-view.test.tsx:1558`. |

> **Lưu ý contract `MediaDropzone` & `speaking-replace-input`:** Thay vì 1 tham số `maxBytes = 50 MB` duy nhất, `handlePickedFiles` / `validateQuizMediaFiles` nhận cấu hình giới hạn theo loại (`audioMaxBytes = 25 MB`, `videoMaxBytes = 200 MB` — hoặc hàm `maxBytesForType(type)`):
> - Nếu file là `audio/*` và `size > 25 MB` → từ chối ngay (`reason: "size"`), hiện lỗi audio vượt 25 MB.
> - Nếu file là `video/*` và `size > 200 MB` → từ chối ngay (`reason: "size"`), hiện lỗi video vượt 200 MB.
> - Nếu file là `video/*` và `0 < size ≤ 200 MB` → hợp lệ để bước vào giai đoạn `extracting`.

#### Wireframe khu vực nộp bài Speaking (`max-w-[720px]` desktop & `375px` mobile)
```text
[ Desktop / Mobile — Chưa có file (idle) ]
BÀI NÓI CỦA BẠN
+----------------------------------------------------------------------+
|                                 [↑]                                  |
|              Kéo thả file vào đây hoặc [ Chọn file ]                 |
|     Âm thanh (tối đa 25 MB) hoặc video quay bằng điện thoại          |
|                           (tối đa 200 MB)                            |
|   Với video, hệ thống tự động chỉ tách phần âm thanh (tối đa 25 MB)  |
|                để tải nhanh hơn và hỗ trợ chấm bài.                  |
+----------------------------------------------------------------------+
Tải file bài nói lên để nộp bài.
```

---

### 1.2. Máy trạng thái & UI trạng thái `extracting` ("Đang tách âm thanh từ video…")

#### 1.2.1. Vòng đời trạng thái (`SpeakingUploadState`)
```text
idle
  ├── chọn file audio (≤ 25 MB) ──────────────────────► uploading (0..99%) ─► processing (100%) ─► idle (done)
  └── chọn file video (≤ 200 MB)
        └─► extracting (tách audio cục bộ trong trình duyệt)
              ├── thành công & audio ≤ 25 MB ─────────► uploading (0..99%) ─► processing (100%) ─► idle (done)
              ├── học viên bấm Hủy (AbortError) ──────► idle (KHÔNG hiện lỗi, giữ file cũ nếu đang Thay file)
              └── lỗi (no_audio_track / extracted_too_large / unsupported_container / decode_failed / extract_failed)
                    └─► error (retryable: false | true)
```

Mở rộng union `SpeakingUploadState` trong `speaking-upload-state.ts`:
- `{ kind: "idle" }`
- `{ kind: "extracting"; file: File; type: string; progress?: number | null }`
  - `file`: file video gốc học viên vừa chọn (để hiển thị tên + dung lượng gốc).
  - `progress`: số hữu hạn trong `[0, 1]` nếu engine tách audio báo tiến độ; `null` hoặc `undefined` nếu không xác định (indeterminate).
- `{ kind: "uploading"; file: File; type: string; progress: number; extractedFrom?: { name: string; size: number } }`
  - `file`: file audio thực tế đang tải lên server (file gốc nếu audio, hoặc file audio đã tách nếu từ video).
- `{ kind: "processing"; file: File; type: string; extractedFrom?: { name: string; size: number } }`
- `{ kind: "error"; file: File; type: string; message: string; retryable: boolean; retryFile?: File; retryType?: string; extractedFrom?: { name: string; size: number } }`
  - **Tối ưu nút `Thử lại`:** Nếu bước tách audio đã xong và chỉ lỗi mạng ở bước `uploading`, lưu `retryFile` = file audio đã tách để khi bấm `Thử lại`, hệ thống tải thẳng file audio đã tách mà **không bắt học viên chờ tách lại video từ đầu**. Nếu lỗi xảy ra ở bước `extracting` (`retryable: true`), `retryFile` chính là file video gốc.

#### 1.2.2. Đặc tả hiển thị `Attachment` ở trạng thái `extracting`

```text
[ Trạng thái extracting — trong Attachment ]
+----------------------------------------------------------------------+
| [⟳]  speaking-part2-video.mov                              [  Hủy  ] |
|      64,2 MB · Đang tách âm thanh từ video…                          |
|      [========░░░░░░░░░░░░░░░░░░░░░░░░░░░░░]  (progressbar)          |
+----------------------------------------------------------------------+
```

| Phần tử | Đặc tả UI, CSS token & hành vi |
| --- | --- |
| **Container `Attachment`** | `<Attachment state="processing" data-testid="speaking-upload-attachment" data-upload-stage="extracting" className="w-full rounded-md border-border bg-background">` (tái dùng `state="processing"` để kích hoạt shimmer nhẹ trên `AttachmentTitle`, không làm vỡ type của `@teacher-os/ui/components/attachment` trừ khi muốn mở rộng union thêm `"extracting"` có cùng kiểu). |
| **Icon (`AttachmentMedia`)** | `<Loader2Icon aria-hidden="true" className="animate-spin text-primary motion-reduce:animate-none" />` — tạo tín hiệu trực quan rõ ràng rằng trình duyệt đang xử lý cục bộ (khi sang `uploading`/`processing` chuyển sang `<MusicIcon aria-hidden="true" />`). |
| **Tên file (`AttachmentTitle`)** | `{state.file.name}` kèm `title={state.file.name}` (vẫn `truncate` để không vỡ khung; giữ nguyên tên file video gốc học viên vừa chọn để dễ đối chiếu). |
| **Dòng mô tả (`AttachmentDescription`)** | Ghi đè `className="whitespace-normal break-words"` (tránh `truncate` cắt mất chữ trên màn `320px`–`375px`):<br>- **Indeterminate (`progress == null`):** `{formatMediaSize(state.file.size)} · Đang tách âm thanh từ video…`<br>- **Determinate (`0 <= progress <= 1`):** `{formatMediaSize(state.file.size)} · Đang tách âm thanh từ video… ({Math.round(progress * 100)}%)` |
| **Thanh tiến trình (`role="progressbar"`)** | Đặt ngay dưới `AttachmentDescription`, container: `mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted` *(**thay token chết `bg-line`** tại dòng 130 `speaking-submission-panel.tsx` — xem Mục 3.1)*.<br>- **Determinate:** `role="progressbar"`, `aria-label="Tiến trình tách âm thanh từ video"`, `aria-valuemin={0}`, `aria-valuemax={100}`, `aria-valuenow={percent}`, `aria-valuetext={`${percent}% — Đang tách âm thanh từ video`}`. Thanh fill: `h-full bg-primary transition-[width] motion-reduce:transition-none` với `style={{ width: `${percent}%` }}`.<br>- **Indeterminate:** `role="progressbar"`, `aria-label="Tiến trình tách âm thanh từ video"`, **KHÔNG truyền `aria-valuenow`** (đúng chuẩn WAI-ARIA cho indeterminate), truyền `aria-valuetext="Đang tách âm thanh từ video"`. Thanh fill: `h-full w-2/5 rounded-full bg-primary animate-pulse motion-reduce:animate-none motion-reduce:w-full motion-reduce:opacity-60` (hoặc keyframes trượt nhẹ tắt khi `prefers-reduced-motion: reduce`). |
| **Nút `Hủy` (`AttachmentActions`)** | `<AttachmentAction size="sm" variant="ghost" onClick={onCancel} data-testid="speaking-cancel-btn">Hủy</AttachmentAction>`. Hiển thị ở cả `extracting` và `uploading`; ẩn ở `processing` (khi byte cuối đã rời trình duyệt). |
| **Trạng thái `busy` toàn màn hình** | `busy = state.kind === "extracting" || state.kind === "uploading" || state.kind === "processing"`:<br>1. `onUploadingChange(busy)` khóa nút `Nộp bài` trên `QuizRuntimeHeader` (nếu `quiz-take-view.tsx` nhận thêm flag `mediaExtracting`, trả lý do `"Đang tách âm thanh từ video — vui lòng chờ hoàn tất."`; vẫn giữ nguyên chuỗi `"Đang tải file bài nói lên — vui lòng chờ hoàn tất."` khi `mediaUploading: true` mặc định để không gãy `quiz-take-view.test.tsx:1367`).<br>2. Bật `beforeunload` và `uploadBlocker` (giữ `title="Đang tải file bài nói"` khớp E2E `student-quiz-take-review.spec.ts:1398`; `description`: `"Rời trang bây giờ sẽ hủy việc xử lý và tải file bài nói. Bạn có chắc muốn rời trang?"`).<br>3. Nếu thả file ra ngoài dropzone khi `state.kind === "extracting"`: `notice` = `"Đang tách âm thanh từ video — đợi xử lý xong rồi thử lại."`.<br>4. Ẩn tạm `mediaBlock` trong lúc đang thay file (`!busy`), giống hành vi hiện tại khi `uploading`. |

---

### 1.3. Trạng thái sau khi tách xong & tải lên thành công (`done`)

```text
[ Đã tách xong & tải lên thành công ]
BÀI NÓI CỦA BẠN
+----------------------------------------------------------------------+
| [♫]  speaking-part2-video.m4a                   [ Thay file ]  [Xoá] |
|      1,8 MB · Đã tải lên 14:52, 16/12/2026                           |
+----------------------------------------------------------------------+
✓ Đã tách riêng phần âm thanh từ video (64,2 MB → 1,8 MB) để tải nhanh và hỗ trợ chấm bài.
+----------------------------------------------------------------------+
|  ▶  0:00 / 2:14  ━━━━━━━━━━━━━━━●━━━━━━━━━━━━━━━  🔊  ⋮              |
+----------------------------------------------------------------------+
```

1. **Thẻ `Attachment state="done"`:**
   - `<AttachmentMedia>`: `<MusicIcon aria-hidden="true" />` (file đã lưu là audio; vẫn giữ fallback `<VideoIcon>` trong `MediaKindIcon` nếu attempt cũ chưa chuyển đổi có `video/*`).
   - `<AttachmentTitle data-testid="speaking-media-name">`: tên file audio mới sau tách (`.m4a`, `.webm`, `.wav`, hoặc `.mp3`).
   - `<AttachmentDescription>`: `{formatMediaSize(media.size)} · Đã tải lên {formatVietnamSubmittedAt(media.uploadedAt)}` (dung lượng nhỏ gọn, định dạng số Việt Nam `1,8 MB`).
   - `<AttachmentActions>`: nút `Thay file` (`variant="outline"`, `data-focus-target="replace"`) và `Xoá` (`variant="ghost"`).
2. **Dòng hint tinh gọn sau khi tách từ video (`data-testid="speaking-extracted-hint"`):**
   - **Điều kiện hiển thị:** Chỉ hiển thị trong phiên vừa tách video xong (gắn với `uploadedAt` của bản upload đó, giống cơ chế `preview` trong `speaking-submission-panel.tsx:302`). Tự động ẩn khi học viên tải lại trang, thay bằng file audio thuần, hoặc xóa file.
   - **Hình thức:** 1 dòng gọn nhẹ đặt giữa `Attachment` và `QuizMediaPlayer` — **không** dùng hộp banner màu đậm gây nặng mắt:
     `<p data-testid="speaking-extracted-hint" className="flex items-start gap-1.5 text-muted-foreground text-xs"><CheckCircle2Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-success" /><span>Đã tách riêng phần âm thanh từ video ({formatMediaSize(extractedFrom.size)} → {formatMediaSize(media.size)}) để tải nhanh và hỗ trợ chấm bài.</span></p>`
3. **Trình phát `<audio>` (`QuizMediaPlayer`):**
   - **Ngay sau khi tải lên xong:** `preview` lưu `URL.createObjectURL(uploadedAudioFile)` (blob của **file audio sau tách**, KHÔNG giữ blob video gốc trong RAM!) → `QuizMediaPlayer` hiện thẳng `<audio controls preload="metadata" aria-label="Bản ghi bài nói" className="w-full" />` phát ngay không cần tải lại từ server.
   - **Sau khi tải lại trang / ở màn kết quả (`attempt/$attemptId.tsx`):** `localUrl === null` → hiển thị nút `<Button variant="outline"><PlayIcon aria-hidden />Nghe lại bài nói</Button>` (giữ nguyên exact label `"Nghe lại bài nói"`).
   - **Footer `QuizSpeakingFooter`:** giữ nguyên `"Đã tải file bài nói"` (`data-testid="navigator-progress"`).

---

### 1.4. Bảng Microcopy lỗi đầy đủ & hành vi `retryable` / `Hủy` (`apps/student`)

> **Quy tắc trình bày lỗi trong `Attachment state="error"` (`speaking-submission-panel.tsx:149–179`):**
> - Trên `<AttachmentDescription role="alert">`, **bắt buộc** truyền `className="whitespace-normal break-words text-destructive"` để ghi đè `truncate` (vốn cắt mất hướng dẫn xử lý) và `text-destructive/80` (dưới ngưỡng 4.5:1) của primitive `AttachmentDescription`.
> - Trên `Attachment`, cho phép wrap sạch ở mobile (`flex-wrap sm:flex-nowrap`) để hàng nút `Thử lại` / `Chọn file khác` không bóp hẹp phần chữ lỗi.
> - Giữ nguyên chuẩn nút theo `retryable`:
>   - `retryable === true`: hiện **`Thử lại`** (`variant="outline"`, `data-focus-target="retry"`) + **`Chọn file khác`** (`variant="ghost"`, `data-focus-target="pick-other"`).
>   - `retryable === false`: **ẩn `Thử lại`**, chỉ hiện **`Chọn file khác`** (`variant="outline"` hoặc `"ghost"`, `data-focus-target="pick-other"`).
> - Khi đang `"Thay file"` mà file mới gặp lỗi (kể cả lỗi `extracting` hay `uploading`), **vẫn giữ hiển thị `mediaBlock` của file đã lưu trước đó** bên dưới thẻ lỗi để học viên biết chắc bài nói cũ vẫn còn an toàn.

#### A. Lỗi tách âm thanh ở trình duyệt (`extracting` → `error` / `idle`)

| Trường hợp / Mã lỗi | Vị trí hiển thị | `retryable` | Microcopy tiếng Việt chuẩn | Hành vi nút & trạng thái |
| --- | --- | --- | --- | --- |
| **Video không có âm thanh**<br>(`no_audio_track`) | `Attachment state="error"` (`role="alert"`) | `false` | `Video này không có âm thanh. Hãy kiểm tra lại micro rồi chọn video có tiếng hoặc file ghi âm khác.` | Chỉ hiện `Chọn file khác`. |
| **Âm thanh sau tách vẫn > 25 MB**<br>(`extracted_too_large`) | `Attachment state="error"` (`role="alert"`) | `false` | `Phần âm thanh tách ra (${formatMediaSize(extractedSize)}) vẫn vượt quá giới hạn 25 MB. Hãy cắt ngắn phần bài nói hoặc ghi âm trực tiếp thành file MP3/M4A.` | Chỉ hiện `Chọn file khác`. (Nếu không có `extractedSize`, bỏ phần ngoặc: `Phần âm thanh tách ra vẫn vượt quá giới hạn 25 MB. Hãy cắt ngắn phần bài nói hoặc ghi âm trực tiếp thành file MP3/M4A.`) |
| **Định dạng / codec video không đọc được**<br>(`unsupported_container` / `decode_failed`) | `Attachment state="error"` (`role="alert"`) | `false` | `Không thể đọc hoặc tách âm thanh từ video này (định dạng hoặc codec chưa được trình duyệt hỗ trợ). Hãy xuất lại video sang MP4 chuẩn hoặc dùng ứng dụng Ghi âm để nộp file M4A/MP3.` | Chỉ hiện `Chọn file khác`. |
| **Lỗi tách tạm thời / quá thời gian / thiếu bộ nhớ**<br>(`extract_failed` / `extract_timeout`) | `Attachment state="error"` (`role="alert"`) | `true` | `Quá trình tách âm thanh bị gián đoạn. Hãy bấm Thử lại hoặc chọn file ghi âm trực tiếp.` | Hiện cả `Thử lại` và `Chọn file khác`. |
| **Học viên bấm `Hủy` giữa lúc tách**<br>(`AbortError` / `cancelled`) | Không hiện lỗi | — | *(Không hiển thị `notice` hay thẻ lỗi)* | Dừng ngay tác vụ tách, đưa `state` về `{ kind: "idle" }`, **không** gọi `refetch()` nếu chưa gửi request mạng. Nếu `media === null` → hiện lại `MediaDropzone`; nếu `media !== null` (đang Thay file) → giữ nguyên file cũ + player. |

#### B. Lỗi từ chối ngay tại client (`handleReject` → `notice` alert)

| Lý do (`QuizMediaRejectReason`) | Microcopy tiếng Việt chuẩn | Ghi chú |
| --- | --- | --- |
| `size` — **Video đầu vào > 200 MB** | `Video ${formatMediaSize(file.size)} vượt quá giới hạn 200 MB. Hãy cắt ngắn video hoặc quay lại ở độ phân giải thấp hơn (720p).` | Từ chối ngay trước khi mở file tách, không tốn RAM trình duyệt. |
| `size` — **Audio đầu vào > 25 MB** | `File âm thanh ${formatMediaSize(file.size)} vượt quá giới hạn 25 MB. Hãy cắt ngắn bài nói hoặc lưu ở định dạng nhẹ hơn (MP3/M4A).` | Phân nhánh theo `!isVideoMediaType(type)`. |
| `type` | `Định dạng không hỗ trợ. Hãy chọn file âm thanh (MP3, M4A, AAC, WAV, WEBM, OGG) hoặc video (MP4, MOV, WEBM).` | Rõ ràng hai nhóm audio / video thay vì liệt kê phẳng. |
| `empty` | `File rỗng. Hãy chọn file khác.` | Giữ nguyên. |
| `multiple` | `Chỉ tải lên 1 file.` | Giữ nguyên. |
| `none` | `Không đọc được file. Hãy kéo thả hoặc chọn 1 file âm thanh hoặc video.` | Cập nhật tự nhiên hơn. |
| `name` | `Tên file quá dài hoặc không hợp lệ. Hãy đổi tên file (tối đa 200 ký tự) rồi chọn lại.` | Giữ nguyên. |

#### C. Lỗi từ máy chủ khi tải lên (`uploadFailure`)

| HTTP / Mã lỗi | `action` | `retryable` | `refetch` | Microcopy tiếng Việt chuẩn |
| --- | --- | --- | --- | --- |
| `AbortError` (hủy lúc `uploading`) | `cancelled` | — | `true` | *(Không hiện lỗi; refetch vì server có thể đã nhận kịp)* |
| `413` | `show` | `false` | `false` | `File âm thanh vượt quá giới hạn 25 MB. Hãy cắt ngắn phần bài nói hoặc ghi âm trực tiếp thành file MP3/M4A.` |
| `415` | `show` | `false` | `false` | `Định dạng file âm thanh không được hỗ trợ. Hãy chọn file MP3, M4A, WAV hoặc video MP4/MOV chuẩn.` |
| `400` | `show` | `false` | `false` | `File không hợp lệ. Hãy chọn file khác.` |
| `0` (mất mạng) | `show` | `true` | `true` | `Không tải lên được — kiểm tra kết nối.` |
| `409` (`MEDIA_CONFLICT`) | `notice` | — | `true` | `File vừa được thay ở tab khác — đã tải lại.` |
| `409` (`ATTEMPT_SUBMITTED`) | `submitted` | — | — | Điều hướng sang trang kết quả (`onAlreadySubmitted`). |
| `401` | `reauth` | — | — | Chuyển đăng nhập lại (`onAuthError`). |
| `5xx` / lỗi khác | `show` | `true` | `true` | `Không tải lên được file. Vui lòng thử lại.` |

---

### 1.5. Ma trận quản lý Focus & Screen-Reader Live Region (`apps/student`)

Giữ đúng **1** live region duy nhất trong `SpeakingSubmissionPanel`:
`<span role="status" aria-live="polite" className="sr-only" data-testid="speaking-upload-live-status">{announcement}</span>`
*(Không cập nhật live region theo từng % tiến trình để tránh làm screen reader đọc liên tục.)*

| Sự kiện chuyển trạng thái | Đích Focus (`pendingFocus`) | Thông báo `aria-live="polite"` / `role="alert"` |
| --- | --- | --- |
| Chọn video → bắt đầu `extracting` | `[data-testid="speaking-cancel-btn"]` *(nếu dropzone vừa unmount / focus rơi về `<body>`)* | `polite`: `"Đang tách âm thanh từ video. Bạn có thể bấm Hủy để dừng."` |
| Tách xong → chuyển sang `uploading` | Giữ nguyên focus hiện tại (thường vẫn trên nút `Hủy` — dùng cùng nút `Hủy` ổn định hoặc không giật focus) | `polite`: `"Đã tách xong âm thanh. Đang tải bài nói lên."` |
| Tải lên xong (`done`) — **từ video** | `[data-focus-target="replace"]` (nút `Thay file`) | `polite`: `` `Đã tách âm thanh và tải lên ${uploaded.name} (${formatMediaSize(uploaded.size)}). Bạn có thể nghe lại hoặc nộp bài.` `` |
| Tải lên xong (`done`) — **từ audio thuần** | `[data-focus-target="replace"]` (nút `Thay file`) | `polite`: `` `Đã tải lên ${uploaded.name}` `` |
| Bấm `Hủy` lúc `extracting` — chưa có file (`media === null`) | `[data-slot="media-dropzone"]` | `polite`: `"Đã hủy tách âm thanh."` |
| Bấm `Hủy` lúc `extracting` — đang thay file (`media !== null`) | `[data-focus-target="replace"]` | `polite`: `"Đã hủy thay file. Giữ nguyên bài nói trước đó."` |
| Bấm `Hủy` lúc `uploading` | `media === null` → `[data-slot="media-dropzone"]`; `media !== null` → `[data-focus-target="replace"]` | `polite`: `"Đã hủy tải lên."` |
| Gặp lỗi (`state.kind === "error"`) | `retryable ? '[data-focus-target="retry"]' : '[data-focus-target="pick-other"]'` | `<AttachmentDescription role="alert">` tự phát lỗi ngay. |
| Từ chối ở client (`handleReject`) | Giữ nguyên tại `[data-slot="media-dropzone"]` hoặc nút `Thay file` | `notice` mang `role="alert"` tự phát lỗi ngay. |
| Xóa file (`handleDelete`) | `[data-slot="media-dropzone"]` | `polite`: `"Đã xoá file bài nói"` |

---

## 2. Trang chấm giáo viên (`apps/web`)

Phạm vi file UI liên quan:
- `apps/web/src/components/grading/submission-view.tsx`
- `apps/web/src/components/grading/submission-media-player.tsx`
- `apps/web/src/components/grading/speaking-transcript-panel.tsx`
- `apps/web/src/routes/_auth/grading/$attemptId.tsx`

### 2.1. Trải nghiệm khi giáo viên mở bài video cũ đang tự động tách audio & tạo transcript

#### 2.1.1. Luồng trạng thái theo thời gian (case `/teacher/grading/3506f428-dc55-4f42-b271-afe73ac2f06b?from=grading`)

1. **Pha 1 — Mới mở trang (bài cũ còn `sub.media.type = video/*`, `speakingAnalysis.status = "processing"`):**
   - **Khối Media (`SubmissionView`):**
     - Dòng metadata: `{sub.media.name} · {formatMediaSize(sub.media.size)}` (vd: `recording.mov · 38,4 MB`).
     - Khung bọc `SubmissionMediaPlayer`: **KHÔNG sticky** (`rounded-lg border border-border bg-card p-3`) để khung `<video className="max-h-80">` không che nửa màn hình nếu giáo viên bấm `"Xem bài nói"`.
   - **Khối `SpeakingTranscriptPanel` (`loading-transcribing`):**
     - Truyền thêm prop tùy chọn `mediaIsVideo?: boolean` (từ `SubmissionView`: `mediaIsVideo={isVideoMediaType(sub.media.type)}`, mặc định `false` để không phá test cũ).
     - Khi `uiStatus === "loading-transcribing"` và `mediaIsVideo === true`:
       - **Badge header (`speaking-transcript-status-badge`):** `<Loader2 aria-hidden="true" className="size-3 animate-spin motion-reduce:animate-none" />` + `"Đang tách âm thanh…"`
       - **Stepper 2 bước (`speaking-transcript-loading`, `data-phase="transcribing"`):**
         1. `<Loader2 />` **`1. Tách âm thanh từ video & chuyển thành văn bản`**
         2. *(chờ)* `2. Phân tích ngữ pháp & ý tưởng`
       - **Ghi chú dưới Skeleton:** `"Hệ thống đang tự động tách riêng phần âm thanh từ video để tạo transcript. Quá trình có thể mất 15–45 giây; bạn vẫn có thể chấm điểm trong lúc chờ."`
     - Khi `mediaIsVideo === false`: giữ nguyên copy chuẩn hiện có (`"Đang chuyển giọng nói…"`, `1. Chuyển giọng nói thành văn bản`, `"Thường mất 10–30 giây. Bạn vẫn có thể nghe bài nói và chấm điểm trong lúc chờ."`).

2. **Pha 2 — Polling 3s (`$attemptId.tsx`) nhận `media` mới (Video → Audio) & `status = "transcribed"` / `"ready"`:**
   - **Chuyển đổi trình phát tự động & an toàn (`SubmissionView` + `SubmissionMediaPlayer`):**
     - Dòng metadata cập nhật gọn sang tệp audio mới (vd: `recording.m4a · 1,9 MB`).
     - Khung bọc `SubmissionMediaPlayer` chuyển ngay từ `rounded-lg border border-border bg-card p-3` sang **sticky audio bar trên desktop (`>= lg`)**:
       `rounded-lg border border-border bg-card/95 p-3 shadow-xs backdrop-blur-xs lg:sticky lg:top-3 lg:z-10`
       *(trên `< lg` vẫn không sticky để tránh chiếm khung nhìn mobile/tablet)*.
     - **BẮT BUỘC cập nhật React `key` trên `<SubmissionMediaPlayer>` tại `submission-view.tsx:360`:**
       Đổi từ:
       ```tsx
       key={sub.media.uploadedAt}
       ```
       thành:
       ```tsx
       key={`${sub.media.uploadedAt}:${sub.media.type}:${sub.media.size}:${sub.media.name}`}
       ```
       - **Lý do bắt buộc:** Nếu backend thay thế đối tượng R2 từ video sang audio nhưng giữ nguyên `uploadedAt` ban đầu của học viên, `key={sub.media.uploadedAt}` sẽ **không remount** `SubmissionMediaPlayer` — khiến `fetchedUrl` (blob video cũ đã tải trước đó) bị giữ lại và đưa vào thẻ `<audio>` gây lỗi phát lại hoặc rò rỉ hàng chục MB RAM. Đổi `key` bảo đảm:
         1. `useEffect` cleanup gọi `URL.revokeObjectURL(fetchedUrl)` thu hồi blob video cũ ngay lập tức.
         2. Trình phát dựng lại sạch ở trạng thái nút `"Nghe bài nói"` sẵn sàng tải bản audio nhẹ (hoặc hiển thị 1 dòng hint tinh gọn nếu vừa chuyển đổi trong phiên: `"Đã tự động tách riêng phần âm thanh từ video."` — `data-testid="submission-media-converted-note"`, `text-muted-foreground text-xs`, biến mất khi tải lại trang).
         3. **Tuyệt đối không `autoplay`** khi chuyển từ video sang audio để tránh phát tiếng bất ngờ.
   - **Bảo toàn 100% dữ liệu & Focus trong `GradeForm`:**
     - `formKey` tại `$attemptId.tsx:681–686` chỉ phụ thuộc `attemptId`, `data.grade?.gradedAt`, `draft.status === "ai_processing"` và `formReloadEpoch` — **không phụ thuộc `data.media` hay `data.speakingAnalysis`**.
     - Khi polling đổi `data.media` từ video → audio:
       - **Không** remount `GradeForm`, **không** reset các `BandSlider` / `CommunicationScoreInput`, **không** làm mất ký tự đang gõ trong `#grade-feedback`, **không** xung đột `version` của `ai_grading_draft`.
       - **Không** cướp focus nếu `document.activeElement` đang ở `GradeForm` hoặc bất kỳ đâu ngoài khối media wrapper.
       - **Chỉ phục hồi focus** khi `document.activeElement` trước thời điểm remount nằm ngay bên trong media wrapper (ví dụ giáo viên đang focus nút `"Xem bài nói"` hoặc thanh điều khiển `<video>` vừa unmount): khi đó gọi `focus({ preventScroll: true })` lên nút `"Nghe bài nói"` mới để focus không rơi về `<body>`.
       - **Không** tự gọi `scrollIntoView` khi chuyển player; giữ `overflow-anchor: auto` mặc định của trình duyệt.
   - **Thông báo screen reader (`aria-live="polite"`):**
     - Ghi 1 lần duy nhất vào live region có sẵn `speaking-transcript-live-status` khi phát hiện chuyển từ `video/*` → `audio/*` trong cùng `attemptId`:
       `"Đã tự động tách riêng phần âm thanh từ video. Trình phát đã chuyển sang định dạng âm thanh."`

#### Wireframe chuyển đổi Video cũ → Sticky Audio Bar (`1440×900` Desktop)
```text
[ Trước khi tách xong — processing ]                      [ Sau khi polling cập nhật media — ready ]
CỘT TRÁI (1.3fr)                  | CỘT PHẢI (GradeForm)  CỘT TRÁI (1.3fr)                      | CỘT PHẢI (GradeForm)
BÀI LÀM CỦA HỌC VIÊN              | (đang chấm bình       BÀI LÀM CỦA HỌC VIÊN                  | (GIỮ NGUYÊN 100%
recording.mov · 38,4 MB           |  thường, không bị     recording.m4a · 1,9 MB                |  điểm, chữ đang gõ
+-------------------------------+ |  remount / mất focus) +-----------------------------------+ |  & vị trí con trỏ!)
| (Không sticky)                | |                       | [STICKY lg:top-3]                 | |
| [ ▶ Xem bài nói ]             | |                       | [ ▶ Nghe bài nói ]                | |
+-------------------------------+ |                       | Đã tự động tách riêng phần âm     | |
+-------------------------------+ |                       | thanh từ video.                   | |
| Transcript bài nói            | |                       +-----------------------------------+ |
| [⟳ Đang tách âm thanh…]       | |                       +-----------------------------------+ |
| ⟳ 1. Tách âm thanh từ video   | |                       | Transcript bài nói · 198 từ       | |
|      & chuyển thành văn bản   | |                       | [• Đã phân tích]  [Sao chép] ...  | |
|   2. Phân tích ngữ pháp & ý   | |                       | Well, yesterday I go[G1] ...      | |
| [░░░░░░░░░░░░░░░░░░░░░░░░░░]  | |                       | [ Lỗi ngữ pháp 3 | Mở rộng ý 2 ]  | |
| Hệ thống đang tự động tách... | |                       +-----------------------------------+ |
+-------------------------------+ |
```

---

### 2.2. Bảng Microcopy đầy đủ cho toàn bộ mã lỗi server trong `speaking-transcript-panel.tsx`

Bổ sung 2 mã lỗi mới (`AUDIO_TOO_LARGE`, `AUDIO_EXTRACT_FAILED`) vào `errorCopyFor(code, isRetryable)` và rà soát nhất quán toàn bộ mã lỗi sẵn có.
**Quy tắc đồng bộ với `isSpeakingAnalysisRetryableError`:** UI đọc động `isRetryable = isSpeakingAnalysisRetryableError(analysis?.errorCode)` — **không** hardcode lời khuyên `"bấm Thử lại"` khi nút `Thử lại` đang bị ẩn!

| Mã lỗi (`SPEAKING_ANALYSIS_ERROR_CODES.*`) | `retryable` | `tone` (Hộp lỗi) | Chấm badge header | `role="alert"` | Microcopy tiếng Việt chuẩn |
| --- | --- | --- | --- | --- | --- |
| **`AUDIO_TOO_LARGE`** *(MỚI)* | `false` | `warn` (`border-warn/50 bg-warn-soft`) | `bg-warn` | Không | `Phần âm thanh của bài nói (sau khi tách khỏi video) vẫn vượt quá giới hạn 25 MB để tạo transcript tự động. Vui lòng nghe trực tiếp bài nói qua trình phát phía trên để chấm.` |
| **`AUDIO_EXTRACT_FAILED`** *(MỚI — nhánh mặc định `retryable: false`, lỗi từ tệp video)* | `false` | `warn` (`border-warn/50 bg-warn-soft`) | `bg-warn` | Không | `Không thể tách phần âm thanh từ tệp video này (video có thể bị lỗi hoặc không có tiếng). Vui lòng xem hoặc tải tệp gốc qua trình phát phía trên để chấm thủ công.` |
| **`AUDIO_EXTRACT_FAILED`** *(MỚI — nhánh `retryable: true`, nếu backend cho thử lại)* | `true` | `destructive` (`border-destructive/40 bg-destructive-soft`) | `bg-destructive` | `role="alert"` | `Không thể tách phần âm thanh từ tệp video lúc này. Bạn có thể bấm Thử lại, hoặc xem/tải tệp gốc qua trình phát phía trên để chấm.` |
| **`MEDIA_TOO_LARGE`** *(sẵn có)* | `false` | `warn` (`border-warn/50 bg-warn-soft`) | `bg-warn` | Không | `Tệp bài nói vượt quá giới hạn 25 MB để tạo transcript tự động. Vui lòng nghe trực tiếp bài nói qua trình phát phía trên để chấm.` |
| **`UNSUPPORTED_MEDIA`** *(sẵn có — tinh chỉnh nhẹ)* | `false` | `warn` (`border-warn/50 bg-warn-soft`) | `bg-warn` | Không | `Định dạng tệp bài nói hiện chưa được hỗ trợ chuyển văn bản tự động. Vui lòng dùng trình phát phía trên hoặc tải tệp về để chấm.` *(thay `"tệp ghi âm"` → `"tệp bài nói"` cho chính xác khi tệp cũ là video `.mov`)* |
| **`NO_TRANSCRIPT`** *(sẵn có)* | `true` | `destructive` | `bg-destructive` | `role="alert"` | `Không nhận diện được lời nói rõ ràng trong tệp ghi âm. Hãy nghe lại bằng trình phát phía trên hoặc thử lại.` |
| **`MEDIA_MISSING`** *(sẵn có)* | `true` | `destructive` | `bg-destructive` | `role="alert"` | `Không đọc được tệp bài nói từ hệ thống lưu trữ. Vui lòng thử lại sau ít giây.` |
| **`TIMEOUT`** *(sẵn có)* | `true` | `destructive` | `bg-destructive` | `role="alert"` | `Quá trình chuyển văn bản hoặc phân tích AI bị quá thời gian chờ. Bạn có thể bấm Thử lại hoặc chấm thủ công.` |
| **`RATE_LIMITED`** *(sẵn có)* | `true` | `destructive` | `bg-destructive` | `role="alert"` | `Bạn thao tác phân tích lại quá nhanh. Vui lòng đợi ít giây rồi thử lại.` |
| **`DISABLED`** *(sẵn có)* | `false` | `neutral` (`border-border bg-muted/40`) | `bg-muted-foreground` | Không | `Tính năng tạo transcript và phân tích bài nói AI chưa được cấu hình cho hệ thống. Bạn vẫn chấm bài thủ công bình thường.` |
| **`LOCKED`** *(sẵn có)* | `false` | `neutral` (`border-border bg-muted/40`) | `bg-muted-foreground` | Không | `Bài đã chốt điểm — không thể chạy lại phân tích tự động.` |
| **`FAILED` / default** *(sẵn có)* | `true` | `destructive` | `bg-destructive` | `role="alert"` | `Không hoàn tất được phân tích AI lúc này. Bạn có thể bấm Thử lại hoặc tự thêm ghi chú.` |

> **Nhất quán tone & từ vựng giữa 2 cổng:**
> - **Cổng học viên:** dùng `"file"` (`Chọn file`, `Thay file`, `file âm thanh`), giọng thân thiện, hướng dẫn hành động ngay (`cắt ngắn`, `ghi âm trực tiếp`).
> - **Cổng giáo viên:** dùng `"tệp"` (`tệp bài nói`, `tệp video`, `trình phát phía trên`), giọng chuyên nghiệp, lịch sự (`Vui lòng…`, `Bạn có thể…`), luôn khẳng định giáo viên vẫn chấm thủ công bình thường.

---

## 3. Audit Design System v2, Contrast, Light/Dark, Responsive & A11y

### 3.1. Các vấn đề UI / A11y phát hiện trực tiếp trong code hiện có cần khắc phục khi triển khai

| # | File & Dòng hiện tại | Vấn đề phát hiện | Yêu cầu khắc phục chuẩn Design v2 |
| --- | --- | --- | --- |
| 1 | `apps/student/src/components/quiz/speaking-submission-panel.tsx:130` | Track thanh tiến trình dùng class **`bg-line`** — đây là token cũ v1 không còn tồn tại trong `packages/ui/src/styles/globals.css`, khiến rãnh progressbar bị trong suốt (trượt WCAG 1.4.11 Non-text Contrast). | Đổi sang `bg-muted` (có thể thêm `ring-1 ring-border/70 ring-inset`) cho rãnh và `bg-primary` cho thanh chạy (`h-1.5 rounded-full`). |
| 2 | `packages/ui/src/components/attachment.tsx:121` (ảnh hưởng `speaking-submission-panel.tsx:155`) | `AttachmentDescription` mặc định gắn **`truncate`** (cắt 1 dòng thành `...`) và **`group-data-[state=error]/attachment:text-destructive/80`**. Hậu quả: (a) thông báo lỗi hướng dẫn dài sẽ bị cắt mất phần hướng dẫn hành động; (b) `text-destructive/80` trên nền sáng chỉ đạt ~3.3:1, **trượt WCAG 2.1 AA (4.5:1)** cho chữ `text-xs`. | Trong `SpeakingSubmissionView`, truyền `className="whitespace-normal break-words text-destructive"` trên `<AttachmentDescription role="alert">` ở trạng thái `error` (đạt 4.76:1 Light / >6.0:1 Dark) và `className="whitespace-normal break-words"` ở `extracting`/`uploading`. |
| 3 | `apps/student/src/components/quiz/speaking-submission-panel.tsx:261` | Cảnh báo `notice` đang là `<p role="alert" className="mb-2 text-danger text-sm">` đặt trực tiếp trên nền trang `bg-muted/30` (contrast sát ngưỡng 4.5:1 ở Light mode và thiếu ranh giới thị giác). | Đổi thành hộp alert chuẩn v2: `mb-2 rounded-lg border border-destructive/40 bg-destructive-soft px-3 py-2 text-foreground text-sm` (đạt **> 14:1** ở cả Light và Dark mode, đồng nhất với `speaking-transcript-panel.tsx`). |
| 4 | `apps/web/src/components/grading/speaking-transcript-panel.tsx:1013–1020` | Ở trạng thái `failed`, chấm màu trên `speaking-transcript-status-badge` luôn tô đỏ `bg-destructive` kể cả khi lỗi mang `tone: "warn"` (`MEDIA_TOO_LARGE`, `AUDIO_TOO_LARGE`, `UNSUPPORTED_MEDIA`) hoặc `tone: "neutral"` (`DISABLED`, `LOCKED`). | Ánh xạ chấm màu theo `failedMeta.tone`: `warn` → `bg-warn`, `neutral` → `bg-muted-foreground`, `destructive` → `bg-destructive`. Chữ badge luôn giữ `text-foreground` trên `Badge variant="outline"`. |
| 5 | `apps/web/src/components/grading/submission-media-player.tsx:125` & `apps/student/src/components/quiz/quiz-media-player.tsx:125` | Link `"Tải file về"` khi `playbackError` chưa có `rounded-xs focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none`. | Bổ sung class focus ring chuẩn v2 để đồng bộ mọi link tương tác trên cả Light và Dark mode. |
| 6 | `apps/web/src/components/grading/submission-view.tsx:360` | `SubmissionMediaPlayer` dùng `key={sub.media.uploadedAt}` — có nguy cơ giữ stale video blob khi polling đổi `media` sang audio mà vẫn giữ `uploadedAt`. | Đổi `key` sang `` `${sub.media.uploadedAt}:${sub.media.type}:${sub.media.size}:${sub.media.name}` ``. |

### 3.2. Kiểm chứng Contrast & Token (Light Mode & Dark Mode)

- **Tuyệt đối không dùng:** `bg-white`, `text-black`, `bg-line`, `bg-amber-*`, mã hex cứng, hay `text-warn` / `text-destructive/80` làm màu chữ chính.

| Thành phần | Token sử dụng | Light Mode | Dark Mode | Chuẩn WCAG 2.1 |
| --- | --- | --- | --- | --- |
| Dropzone & Hint (Student) | `bg-muted`, `border-border`, chữ chính `text-foreground`, hint `text-muted-foreground` | Chính > 15:1 · Hint **6.82:1** | Chính > 11:1 · Hint **> 6.0:1** | AA (≥ 4.5:1) |
| Progressbar track & fill (Student) | Track `bg-muted ring-1 ring-border/70`, Fill `bg-primary` | Fill/Track **> 13:1** | Fill/Track **> 10:1** | 1.4.11 (≥ 3.0:1) |
| Lỗi `Attachment` (Student) | Nền `bg-background`, viền `border-destructive/30`, chữ `text-destructive` (100% opacity) | **4.76:1** | **> 6.2:1** | AA (≥ 4.5:1) |
| Hộp `notice` reject (Student) | `border-destructive/40 bg-destructive-soft text-foreground` | **> 14:1** | **> 10:1** | AA / AAA |
| Hint đã tách audio (Student) | Icon `text-success`, chữ `text-muted-foreground` trên `bg-muted/30` | Icon **~7.4:1** · Chữ **~7.1:1** | Icon **> 8:1** · Chữ **> 6.5:1** | AA (≥ 4.5:1) |
| Hộp lỗi `AUDIO_TOO_LARGE` / `AUDIO_EXTRACT_FAILED` (`warn`, Teacher) | `border-warn/50 bg-warn-soft text-foreground` | Chữ **17.45:1** · Viền **4.92:1** | Chữ **7.24:1** · Viền **9.88:1** | AA + 1.4.11 |
| Sticky Audio Bar (Teacher) | `bg-card/95 border-border backdrop-blur-xs shadow-xs` | Đồng bộ card v2 | Đồng bộ card `.dark` | AA |
| Focus ring mọi control | `focus-visible:shadow-[var(--focus-ring)]` hoặc `focus-visible:ring-[3px] focus-visible:ring-ring/50` | Rõ trên nền sáng | Rõ trên nền tối | 2.4.7 |

### 3.3. Ma trận Responsive (4 Viewports + `prefers-reduced-motion`)

| Viewport | Cổng học viên (`SpeakingSubmissionPanel` & Gate) | Trang chấm giáo viên (`SubmissionView` & `SpeakingTranscriptPanel`) |
| --- | --- | --- |
| **`1440×900`** (Desktop) | Khung `max-w-[720px]` căn giữa; `Attachment` 1 hàng (`icon \| tên + mô tả + progressbar \| nút`); dropzone hint 2 dòng cân đối. | 2 cột `lg:grid-cols-[1.3fr_1fr] lg:items-start`; khi polling đổi video → audio, player bật `lg:sticky lg:top-3 lg:z-10`; cột `GradeForm` không bị đẩy hay giật. |
| **`768×1024`** (Tablet) | 1 cột `max-w-[720px]`; `Attachment` 1 hàng; nút `Thử lại` / `Chọn file khác` ngang hàng đủ chạm. | 1 cột xếp dọc; player **không sticky**; hộp lỗi `AUDIO_TOO_LARGE` / `AUDIO_EXTRACT_FAILED` hiển thị toàn bộ thông điệp trên 1–2 dòng sạch. |
| **`375×812`** (Mobile chuẩn) | `Attachment` cho phép `AttachmentActions` xuống hàng dưới gọn khi thông điệp lỗi dài (`flex-wrap`); `AttachmentDescription` không bị `truncate`; hint dropzone 2 dòng gọn gàng. | 1 cột; badge `"Đang tách âm thanh…"` wrap tự nhiên dưới tiêu đề `"Transcript bài nói"`; nút `"Nghe bài nói"` và hộp lỗi không tràn ngang. |
| **`320px` Reflow** | **0 thanh cuộn ngang**; `min-w-0` trên `AttachmentContent`; tên file dài dùng `truncate`; mô tả lỗi & hint dùng `break-words`; nút `Hủy` / `Thử lại` / `Chọn file khác` đạt vùng chạm tối thiểu `min-h-8`/`min-h-9` và `flex-wrap`. | **0 thanh cuộn ngang**; metadata `{name} · {size}` dùng `break-all` hoặc `break-words`; stepper 2 bước tự xuống dòng; hộp lỗi `flex-wrap`. |
| **Reduced Motion** | `prefers-reduced-motion: reduce`: tắt quay `Loader2Icon` (`motion-reduce:animate-none`), tắt animation chạy progressbar indeterminate (hiện thanh tĩnh `w-full opacity-60`), tắt transition độ rộng. | Tắt quay `Loader2` ở badge và stepper (`motion-reduce:animate-none`); không dùng hiệu ứng chuyển cảnh đột ngột khi đổi từ video sang sticky audio bar. |

### 3.4. Checklist Keyboard & Screen-Reader A11y (WCAG 2.1 AA)
- [x] **Mỗi panel chỉ có đúng 1 vùng `aria-live="polite"`** (`speaking-upload-live-status` ở Student; `speaking-transcript-live-status` ở Teacher) — không gắn `aria-live` vào thanh phần trăm đang nhảy liên tục.
- [x] **`role="alert"` dùng đúng ngữ nghĩa:**
  - Student: dùng cho `notice` reject và `<AttachmentDescription role="alert">` trong `Attachment state="error"`.
  - Teacher: chỉ dùng cho lỗi `retryable === true` (như `TIMEOUT`, `FAILED`, `RATE_LIMITED`, hoặc `AUDIO_EXTRACT_FAILED` nếu `retryable: true`); lỗi giới hạn tĩnh `non-retryable` (`AUDIO_TOO_LARGE`, `MEDIA_TOO_LARGE`, `UNSUPPORTED_MEDIA`, `DISABLED`, `LOCKED`, `AUDIO_EXTRACT_FAILED` non-retryable) **không** đặt `role="alert"`.
- [x] **`role="progressbar"` hợp lệ WAI-ARIA:** có `aria-label` rõ giai đoạn (`"Tiến trình tách âm thanh từ video"` vs `"Tiến trình tải lên"`), `aria-valuetext` đọc tự nhiên bằng tiếng Việt, và **bỏ `aria-valuenow`** khi indeterminate.
- [x] **Không rớt focus về `<body>`:** quản lý `pendingFocus` cho đủ các nhánh `extracting → uploading → done`, `extracting → cancel`, `extracting → error`, và bảo vệ focus khi `SubmissionMediaPlayer` remount lúc polling chuyển Video → Audio.
- [x] **Nút bấm & link có focus ring chuẩn v2** trên cả Light và Dark mode; toàn bộ icon trang trí đều gắn `aria-hidden="true"`.

---

## 4. Bảng `data-testid` chuẩn hóa & Hợp đồng Test cho Dev / QA

### 4.1. Bảng `data-testid`

| Khu vực | Thành phần | `data-testid` | Thuộc tính trạng thái đi kèm | Tình trạng |
| --- | --- | --- | --- | --- |
| **Student** | Vùng dropzone | *(giữ `data-slot="media-dropzone"`)* | `data-dragging` | Giữ nguyên |
| **Student** | Input file dropzone / thay file | `media-dropzone-input`, `speaking-replace-input` | — | Giữ nguyên |
| **Student** | Thẻ tiến trình tách / tải lên | `speaking-upload-attachment` | `data-upload-stage="extracting\|uploading\|processing"` | **Mới** |
| **Student** | Nút Hủy khi đang tách / tải | `speaking-cancel-btn` | — | **Mới** |
| **Student** | Thẻ lỗi tách / tải lên | `speaking-upload-error` | `data-retryable="true\|false"` | **Mới** |
| **Student** | Tên file đã tải lên | `speaking-media-name` | — | Giữ nguyên |
| **Student** | Dòng hint đã tách audio từ video | `speaking-extracted-hint` | — | **Mới** |
| **Student** | Live region thông báo upload | `speaking-upload-live-status` | `role="status"`, `aria-live="polite"` | **Mới** |
| **Student** | Thanh footer trạng thái nộp | `navigator-progress` | — | Giữ nguyên |
| **Teacher** | Khung bọc trình phát bài nói | `submission-media-container` | `data-media-kind="audio\|video"` | **Mới** |
| **Teacher** | Dòng metadata tệp bài nói | `submission-media-meta` | — | **Mới** |
| **Teacher** | Dòng ghi chú vừa tách từ video | `submission-media-converted-note` | — | **Mới** *(tuỳ chọn)* |
| **Teacher** | Panel transcript Speaking | `speaking-transcript-panel` | `data-status`, `data-readonly` | Giữ nguyên |
| **Teacher** | Badge trạng thái transcript | `speaking-transcript-status-badge` | `data-status` | Giữ nguyên |
| **Teacher** | Khối loading / stepper | `speaking-transcript-loading` | `data-phase="transcribing\|analyzing"` | Giữ nguyên |
| **Teacher** | Hộp lỗi transcript | `speaking-transcript-error` | `data-error-code`, `data-retryable` | Giữ nguyên |
| **Teacher** | Nút Thử lại | `speaking-transcript-retry-btn` | — | Giữ nguyên |
| **Teacher** | Live region duy nhất của panel | `speaking-transcript-live-status` | `aria-live="polite"` | Giữ nguyên |

### 4.2. Danh sách chuỗi & hợp đồng test hiện có cần lưu ý khi Dev triển khai

**Cần GIỮ NGUYÊN (đang bị khóa bởi E2E / unit test hiện tại):**
- `apps/e2e/specs/student-quiz-take-review.spec.ts`:
  - Nút `"Nghe lại bài nói"` (`getByRole("button", { name: "Nghe lại bài nói" })`)
  - Dòng `"Tải file bài nói lên để nộp bài."` (`quiz-take-view.tsx:1191`)
  - Tiêu đề dialog chặn rời trang `"Đang tải file bài nói"` (`quiz-take-view.tsx:1301`)
  - Testid `speaking-media-name` và `navigator-progress`
- `apps/e2e/specs/teacher-grade-submission.spec.ts`:
  - Nút `"Nghe bài nói"` (`submission-media-player.tsx:84`)
- `apps/student/test/quiz-take-view.test.tsx:1367`:
  - Chuỗi mặc định `resolveSubmitDisabledReason` khi `mediaUploading: true`: `"Đang tải file bài nói lên — vui lòng chờ hoàn tất."` *(chỉ trả chuỗi `"Đang tách âm thanh từ video — vui lòng chờ hoàn tất."` khi có thêm tham số optional `mediaExtracting: true`)*.
- `apps/web/src/components/grading/speaking-transcript-panel.test.tsx:226–248`:
  - Các lỗi non-retryable (`MEDIA_TOO_LARGE`, `AUDIO_TOO_LARGE`, `UNSUPPORTED_MEDIA`, `DISABLED`, và `AUDIO_EXTRACT_FAILED` nếu non-retryable) phải giữ `data-retryable="false"`, `role` là `null`, và ẩn `speaking-transcript-retry-btn`.

**Cần CẬP NHẬT CÓ CHỦ ĐÍCH theo copy mới:**
- `apps/student/test/speaking-submission-panel.test.tsx`: cập nhật assertion `"Audio hoặc video · tối đa 50 MB"` và `"File vượt quá 50 MB."`, đồng thời thêm test cho trạng thái `extracting` (determinate + indeterminate + nút `Hủy`), `speaking-extracted-hint`, và các lỗi `no_audio_track` / `extracted_too_large` / `unsupported_container`.
- `apps/student/test/speaking-upload-state.test.ts`: cập nhật assertion `413` và `rejectMessage("size")` theo ngưỡng 25 MB (audio) / 200 MB (video) và thêm unit test map lỗi tách audio.
- `apps/student/test/quiz-take-view.test.tsx:548` & `apps/student/test/practice-intro-screen.test.tsx:261`: cập nhật assertion dòng metadata gate/intro bài Speaking từ `50 MB` sang `≤ 25 MB` / `≤ 200 MB`.
- `apps/web/src/components/grading/speaking-transcript-panel.test.tsx` & `submission-view.test.tsx`: bổ sung test cho `AUDIO_TOO_LARGE`, `AUDIO_EXTRACT_FAILED`, `mediaIsVideo` lúc `loading-transcribing`, và chuyển `SubmissionMediaPlayer` từ video → sticky audio bar khi `media` đổi mà `uploadedAt` không đổi.
