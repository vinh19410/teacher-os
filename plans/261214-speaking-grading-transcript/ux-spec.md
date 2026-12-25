# Đặc tả UX/UI — Hiển thị Transcript & Gợi ý Ngữ pháp / Mở rộng ý Speaking

> **Worktree:** `/data/projects/teacher-os-feat-speaking-transcript` (`feat/speaking-grading-transcript` @ `e94c80b3`)  
> **Phạm vi tài liệu:** Đặc tả thiết kế giao diện, trạng thái, tương tác, token Design v2, responsive, accessibility và bảng `data-testid` chuẩn hóa cho tính năng Transcript & Gợi ý Speaking trên trang chấm bài giáo viên.  
> **Nguồn tham chiếu hệ thống:** `DESIGN.md`, `REVIEW.md`, `packages/ui/src/styles/globals.css`, `apps/web/src/routes/_auth/grading/$attemptId.tsx`, `apps/web/src/components/grading/submission-view.tsx`, `apps/web/src/components/grading/submission-media-player.tsx`, `apps/web/src/components/grading/grade-form.tsx`, `apps/web/src/components/grading/ai-comment-suggester.tsx`, `apps/web/src/components/leads/placement-error-highlighter.tsx`, `apps/web/src/components/leads/placement-error-utils.ts`.

---

## 0. Tổng quan, Phạm vi & Ràng buộc nghiệp vụ

### 0.1. Đối tượng & màn hình áp dụng
- **Route:** `/grading/$attemptId` (`apps/web/src/routes/_auth/grading/$attemptId.tsx`).
- **Điều kiện hiển thị:** Áp dụng cho **mọi bài Speaking đã nộp có tệp ghi âm/ghi hình** (`submission.skill === "speaking" && submission.media !== null`), bao gồm:
  - Bài giao theo lớp (`mode = "assignment"`).
  - Bài tự luyện (`mode = "practice"`).
  - Cả 2 thang điểm đang dùng trong hệ thống: **IELTS (`ielts`, Band 0–9)** và **Giao tiếp (`communication_100`, thang 0–100)**.
- **Không ảnh hưởng bề mặt khác:**
  - Bài **Writing**: giữ nguyên `AnnotatableEssay` và luồng chấm hiện tại.
  - Bài **Speaking chưa có media** (`submission.media === null`): giữ nguyên thông báo `"Bài này được nộp khi chưa có file bài nói."`, **không** render khối Transcript Speaking.
  - Bài tự chấm (`isAutoSubmission(data)`): không thay đổi.
  - Prop mới truyền vào `SubmissionView` (vd: `speakingTranscript?`) phải là **optional** để giữ nguyên tương thích 100% với unit test hiện tại (`submission-view.test.tsx`).

### 0.2. Ranh giới hiển thị & phân quyền (BR-001)
- **Chỉ hiển thị trên cổng giáo viên (`canReviewGrade`):** Owner, Admin, Teacher và TA (`class_teacher` / `ta` có quyền rà soát bài nộp) đều xem được transcript, gợi ý AI, thêm/sửa/xoá ghi chú và bấm **"Chèn vào nhận xét"**.
- **Tuyệt đối không lộ sang cổng học viên:** Không thay đổi payload hay giao diện phía học viên (`apps/server/src/routes/student.ts`); mọi dữ liệu transcript thô, lỗi ngữ pháp AI, gợi ý mở rộng ý hoặc ghi chú nháp của giáo viên tuyệt đối không xuất hiện phía học viên.
- **Chủ động kiểm duyệt nội dung gửi học viên:** Nội dung chỉ được đưa tới học viên khi giáo viên chủ động bấm **"Chèn vào nhận xét"** để đưa vào ô `#grade-feedback` (hoặc tự biên tập thêm) rồi người có quyền `canPublishGrade` chốt qua `POST /grade`.
- **TA (`canPublishGrade === false`):** Vẫn thao tác đầy đủ transcript, tạo/chỉnh sửa highlight và chèn nội dung vào ô nhận xét để **Lưu nháp**; nút `Gửi điểm` / `Cập nhật điểm` ở `GradeForm` giữ nguyên quy tắc khóa kèm lý do hiện có.

### 0.3. Tách biệt hạ tầng AI & Auto-save
- Hạ tầng OpenAI (`OPENAI_API_KEY`) lưu dữ liệu transcript & các mục phân tích ở bảng riêng, **không** đụng `version` của `ai_grading_draft`.
- Mọi thao tác trên khối Transcript Speaking (tạo transcript, phân tích lại, thêm/sửa/xoá lỗi ngữ pháp hoặc gợi ý mở rộng ý) **không** làm tăng `draft.version` và **không** kích hoạt xung đột `409 E-selfomy-alignment-011` ở `GradeForm`.
- Chỉ khi người dùng bấm **"Chèn vào nhận xét"** làm thay đổi giá trị chuỗi `feedback` trong `GradeForm`, form mới gọi `triggerAutoSave(scores, nextFeedback)` theo đúng cơ chế auto-save hiện tại (`#1181`), tuyệt đối **không** làm remount `GradeForm` (`formKey` giữ ổn định).

### 0.4. Tích hợp với `✨ Gợi ý nhận xét AI` (`#1180`)
- Khi giáo viên bấm `✨ Gợi ý nhận xét AI` trong `GradeForm` (`AiCommentSuggester`), backend tự động nạp transcript Speaking cùng danh sách lỗi ngữ pháp và gợi ý mở rộng ý đang lưu để sinh bản nháp nhận xét tổng quan sát thực tế bài nói.
- Trên UI của `AiCommentSuggester`, **không** thêm nút, toggle hay bảng điều khiển phụ gây rối; giữ nguyên UX hiện có (`Ngắn gọn / Chi tiết / Khích lệ`, `Tiếng Việt / Song ngữ`, preview card với `Áp dụng / Chèn thêm / Tạo lại`). Có thể hiển thị tối đa 1 dòng phụ mờ (`text-xs text-muted-foreground`) dưới nút khi đã có transcript: *"Sẽ tự động tham chiếu transcript và ghi chú bài nói hiện có."*

---

## 1. Vị trí & Kiến trúc thông tin (Information Architecture & Layout)

### 1.1. Vị trí trong `SubmissionView` và `/grading/$attemptId`
- **Lưới 2 cột ở `$attemptId.tsx`:** Điều chỉnh nhẹ class lưới cha từ `grid gap-6 lg:grid-cols-[1.3fr_1fr]` thành:
  `grid gap-6 lg:grid-cols-[1.3fr_1fr] lg:items-start`
  để 2 cột neo theo mép trên, tránh kéo giãn khoảng trắng thừa dưới `GradeForm` khi cột trái dài hơn hoặc ngược lại.
- **Thứ tự các khối trong cột trái (`<Card className="p-4 sm:p-6">` → `SubmissionView`):**
  1. `hybrid-objective-score` (nếu là bài kết hợp trắc nghiệm).
  2. `<section aria-label="Đề bài">` (`submission-prompt-card`): giữ nguyên cơ chế đóng/mở (`submission-prompt-toggle`), cho phép giáo viên thu gọn đề bài khi muốn tập trung nghe và đọc transcript.
  3. `<section aria-label="Bài làm của học viên">`:
     - `<SectionLabel>Bài làm của học viên</SectionLabel>` (`h2`)
     - Dòng thông tin tệp: `{sub.media.name} · {formatMediaSize(sub.media.size)}` (`text-xs text-muted-foreground`)
     - **Khung bọc `SubmissionMediaPlayer` (theo loại media):**
       - **Audio (`!isVideoMediaType(sub.media.type)`):** Trên desktop (`>= lg`), bọc trong container sticky gọn:
         `lg:sticky lg:top-3 lg:z-10 rounded-lg border border-border bg-card/95 p-3 shadow-xs backdrop-blur-xs`
         giúp giáo viên vừa cuộn đọc transcript và bấm thẻ gợi ý, vừa tua/dừng/nghe lại bài nói mà không bị che khuất hoặc phải cuộn ngược lên đầu trang. Trên `< lg` (tablet/mobile), bỏ sticky để không chiếm mất chiều cao khung nhìn nhỏ.
       - **Video (`isVideoMediaType(sub.media.type)`):** **Không** đặt `sticky` ở bất kỳ viewport nào (tránh `<video className="max-h-80">` cao ~320px che gần nửa màn hình khi cuộn); chỉ bọc khung chuẩn `rounded-lg border border-border bg-card p-3`.
     - **Khối mới `SpeakingTranscriptPanel`:** Đặt ngay bên dưới `SubmissionMediaPlayer` với khoảng cách `mt-4`:
       `<section aria-label="Transcript và phân tích bài nói" className="@container flex flex-col gap-4 rounded-xl border border-border bg-card p-3.5 sm:p-4">`

### 1.2. Cân bằng chiều cao giữa cột trái & cột phải (`GradeForm`)
Cột phải (`AiDraftPanel` nếu có + `GradeForm` gồm 4 `BandSlider` hoặc `CommunicationScoreInput`, ô `Nhận xét cho học viên`, `AiCommentSuggester` và nút lưu/gửi điểm) thường cao khoảng `800px–960px` trên desktop. Để hai cột cân đối và hạn chế cuộn trang kéo dài:
- **Vùng văn bản transcript (`speaking-transcript-body`):** Có chiều cao cuộn nội bộ `max-h-[260px] sm:max-h-[320px] overflow-y-auto` (đọc được ~10–14 dòng cùng lúc).
- **Khu vực gợi ý (`speaking-suggestions-section`):** Dùng **2 tab segmented** (tại một thời điểm chỉ render danh sách của tab đang chọn — không xếp chồng 2 danh sách dài). Trên desktop (`>= lg`), vùng danh sách thẻ gợi ý cuộn nội bộ `lg:max-h-[440px] lg:overflow-y-auto lg:pr-1`; trên `< lg`, danh sách giãn tự nhiên theo luồng trang để tránh cuộn lồng nhau (nested scroll) khó thao tác bằng ngón tay trên mobile/tablet.
- **Chiều cao tổng cột trái khi mở trang:** Khoảng `880px–1100px` trên desktop — ngang tầm cột phải.

### 1.3. Wireframe bố cục theo thiết bị

#### Desktop (`1440×900` — 2 cột `lg:grid-cols-[1.3fr_1fr]`)
```text
+---------------------------------------------------------------------------------------------------+
| [< Về hàng chờ chấm]                                                                              |
| PageHead: Nguyễn Minh Anh · IELTS 6.0 · Nộp ...                   Band tổng / Điểm tổng: [ 6.5 ] |
+---------------------------------------------------------------------------------------------------+
| CỘT TRÁI (~620px, 1.3fr)                           | CỘT PHẢI (~476px, 1fr)                       |
| +------------------------------------------------+ | +------------------------------------------+ |
| | [Đề bài] (Thu gọn ^)                           | | | Gợi ý từ AI (nếu có)                     | |
| +------------------------------------------------+ | +------------------------------------------+ |
| | BÀI LÀM CỦA HỌC VIÊN                           | | | Phương thức chấm: [IELTS · Band 0–9]     | |
| | speaking-part2.m4a · 2.4 MB                    | | | [Đã lưu nháp tự động]                    | |
| | +--------------------------------------------+ | | |                                          | |
| | | [STICKY >=lg khi Audio]                    | | | | Fluency & Coherence      [===o===] 6.5   | |
| | | ▶ [====o----------] 01:12 / 02:05   🔊     | | | | Lexical Resource         [===o===] 6.5   | |
| | +--------------------------------------------+ | | | Grammatical Range        [==o====] 6.0   | |
| |                                                | | | Pronunciation            [===o===] 6.5   | |
| | +--------------------------------------------+ | | |                                          | |
| | | Transcript bài nói · 214 từ  [• Đã phân tích]| | | Nhận xét cho học viên                    | |
| | |                 [Sao chép] [Phân tích lại] | | | | +--------------------------------------+ | |
| | |--------------------------------------------| | | | | - Ngữ pháp: "yesterday I go" -> ...  | | |
| | | Chú giải: [~] Ngữ pháp (G)  [--] Mở rộng(Ý)| | | | |                                      | | |
| | | +----------------------------------------+ | | | | +--------------------------------------+ | |
| | | | Well, yesterday I go[G1] to the park   | | | | | 128/5000                                 | |
| | | | with my friend. The weather was nice   | | | | |                                          | |
| | | | and I felt happy[Ý1]. We talked a lot  | | | | | [✨ Gợi ý nhận xét AI]                   | |
| | | | about our future plans...           ↕  | | | | |                                          | |
| | | +----------------------------------------+ | | | | [   Lưu nháp   ]  [     Gửi điểm     ]   | |
| | | Đã chọn: "..."   [+ Thêm ghi chú từ đoạn]  | | | +------------------------------------------+ |
| | |--------------------------------------------| | |                                              |
| | | [ Lỗi ngữ pháp (3) | Mở rộng ý (2)       ] | | |                                              |
| | | +----------------------------------------+ | | |                                              |
| | | | [G1] [AI]                      [✎] [🗑] | | | |                                              |
| | | | ~I go~ -> I went                       | | | |                                              |
| | | | Cần chia thì quá khứ đơn theo yesterday| | | |                                              |
| | | |                     [Chèn vào nhận xét]| | | |                                              |
| | | +----------------------------------------+ | | |                                              |
| | +--------------------------------------------+ | |                                              |
| +------------------------------------------------+ | +------------------------------------------+ |
+----------------------------------------------------+----------------------------------------------+
```

#### Mobile (`375×812` & `320px` — 1 cột xếp dọc)
```text
+-----------------------------------+
| [< Về hàng chờ chấm]              |
| PageHead + Band tổng [ 6.5 ]      |
+-----------------------------------+
| [Đề bài] (Thu gọn / Mở rộng)      |
+-----------------------------------+
| BÀI LÀM CỦA HỌC VIÊN              |
| speaking-part2.m4a · 2.4 MB       |
| +-------------------------------+ |
| | ▶ [====o---------] 01:12      | | (Không sticky trên mobile)
| +-------------------------------+ |
| +-------------------------------+ |
| | Transcript bài nói · 214 từ   | |
| | [• Đã phân tích]              | |
| | [Sao chép]  [Phân tích lại]   | |
| |-------------------------------| |
| | [~] Ngữ pháp (G) [--] Mở rộng | |
| | +---------------------------+ | |
| | | Well, yesterday I go[G1]  | | |
| | | ... (max-h-260px scroll)  | | |
| | +---------------------------+ | |
| | Hướng dẫn / Đoạn đã chọn      | |
| | [ Thêm ghi chú từ đoạn chọn ] | |
| |-------------------------------| |
| | [ Lỗi ngữ pháp 3 | Mở rộng 2 ]| |
| | +---------------------------+ | |
| | | [G1] [AI]          [✎][🗑]| | |
| | | ~I go~ -> I went          | | |
| | | Giải thích...             | | |
| | |       [Chèn vào nhận xét] | | |
| | +---------------------------+ | |
| +-------------------------------+ |
+-----------------------------------+
| Cột Form chấm điểm (bên dưới)     |
| BandSlider / CommunicationInput   |
| Nhận xét cho học viên + Nút gửi   |
+-----------------------------------+
```

### 1.4. Quyết định UX: Inline Selection Bar + Inline Form thay vì Floating Popover
Khác với `AnnotatableEssay` (dùng popover `position: absolute` cho 1 ô `Textarea` ghi chú), khối Speaking Transcript áp dụng **thanh trạng thái chọn đoạn + form inline ngay dưới khung transcript** (cùng mô hình đã chứng minh ổn định ở `PlacementErrorHighlighter`), vì:
1. Khung transcript có `overflow-y-auto`: popover `absolute` đặt theo vùng cuộn dễ bị cắt mép hoặc lệch toạ độ khi người dùng cuộn đọc lại transcript.
2. Tránh che lấp thanh `SubmissionMediaPlayer` sticky phía trên và tránh bị thanh công cụ chọn chữ gốc của iOS/Android đè lên form nhập liệu.
3. Form thêm ghi chú Speaking cần chọn loại (`Ngữ pháp` / `Mở rộng ý`) và có tới 4 trường cho thẻ Mở rộng ý; dạng inline co giãn mượt xuống tới `320px` mà không phải thu hẹp `320px` popover.

---

## 2. Thiết kế chi tiết khối Transcript Speaking

### 2.1. Header (`speaking-transcript-header`)
Bố cục `@container`: `flex flex-col gap-2.5 @md:flex-row @md:items-center @md:justify-between border-b border-border pb-3`.

- **Cụm trái (`flex flex-wrap items-center gap-2`):**
  1. Tiêu đề `<h3>`: **"Transcript bài nói"** (`font-semibold text-sm text-foreground`).
  2. Chip số từ (`speaking-transcript-word-count`): hiển thị khi có `transcriptText` không rỗng — `"{wordCount} từ"` (`rounded-md bg-muted px-2 py-0.5 font-medium text-muted-foreground text-xs tabular-nums`). Nếu `< 15` từ ở trạng thái `ready`, hiển thị thêm chip/badge trạng thái ngắn (xem mục 4).
  3. **Badge trạng thái (`speaking-transcript-status-badge`):** dùng `Badge variant="outline"` kèm chấm màu `size-1.5 rounded-full` và chữ `text-foreground` (giữ tương phản ≥ 4.5:1 ở cả Light và Dark theo quy tắc `DESIGN.md`):
     - `idle`: `Badge variant="outline"` + chấm `bg-muted-foreground` + `"Chưa có transcript"`.
     - `loading-transcribing`: `Badge variant="secondary"` + `<Loader2 aria-hidden="true" className="size-3 animate-spin" />` + `"Đang chuyển giọng nói…"`.
     - `loading-analyzing`: `Badge variant="secondary"` + `<Loader2 aria-hidden="true" className="size-3 animate-spin" />` + `"Đang phân tích…"`.
     - `ready` (đủ độ dài): `Badge variant="outline"` + chấm `bg-success` + `"Đã phân tích"`.
     - `ready` (`< 15` từ): `Badge variant="outline"` + chấm `bg-warn` + `"Bài nói ngắn"`.
     - `failed`: `Badge variant="outline"` + chấm `bg-destructive` + `"Chưa phân tích được"`.
- **Cụm phải (`flex flex-wrap items-center gap-1.5`):**
  - **`Sao chép` (`speaking-transcript-copy-btn`):** `Button variant="outline" size="sm"`. Hiện ở mọi trạng thái có `transcriptText` hợp lệ (bao gồm `loading-analyzing` khi đã có text và `read-only`).
    - Icon mặc định `<Copy aria-hidden="true" className="size-3.5" />` + nhãn `"Sao chép"`.
    - Khi bấm: copy toàn bộ `transcriptText` thuần (không kèm badge `G1`/`Ý1` trong DOM vì `<sup>` là `aria-hidden` và tách khỏi text node hoặc copy thẳng từ state `transcriptText`); đổi icon sang `<Check aria-hidden="true" className="size-3.5 text-success" />` + nhãn `"Đã sao chép"` trong `2000ms` (clear timer khi unmount/đổi `attemptId`), đồng thời cập nhật vùng `aria-live="polite"` duy nhất: `"Đã sao chép transcript vào bộ nhớ tạm."`.
    - Nếu `navigator.clipboard.writeText` thất bại: thông báo `toast.error("Không sao chép được. Hãy bôi đen trực tiếp văn bản.")`.
  - **`Phân tích lại` (`speaking-transcript-reanalyze-btn`):** `Button variant="outline" size="sm"` với `<RefreshCw aria-hidden="true" className="size-3.5" />`. Chỉ hiện khi `status === "ready"` và `!readOnly`.
    - **Chống mất công sức giáo viên:**
      - Nếu chưa có mục nào có `source === "teacher"` (hoặc chưa từng chỉnh sửa tay): bấm `Phân tích lại` gọi API phân tích lại ngay.
      - Nếu có ít nhất 1 mục `source === "teacher"`: mở hộp xác nhận inline `speaking-transcript-reanalyze-confirm` (`role="alertdialog"`, `aria-label="Xác nhận phân tích lại bài nói"`, nền `rounded-lg border border-warn/60 bg-warn-soft p-3 text-foreground text-xs`):
        - Nội dung: *"Phân tích lại bằng AI sẽ làm mới các gợi ý AI hiện tại. Các ghi chú do giáo viên thêm hoặc đã sửa vẫn được giữ nguyên."*
        - Nút: `Xác nhận phân tích lại` (`Button variant="default" size="sm"`, `speaking-transcript-reanalyze-confirm-btn`) và `Huỷ` (`Button variant="outline" size="sm"`, `speaking-transcript-reanalyze-cancel-btn`).
  - **`Thử lại` (`speaking-transcript-retry-btn`):** `Button variant="outline" size="sm"` — chỉ hiện khi `status === "failed"` và `retryable === true` và `!readOnly`.
  - **`Tạo transcript & phân tích` (`speaking-transcript-start-btn`):** `Button variant="default" size="sm"` — chỉ hiện khi `status === "idle"` và `!readOnly`.

### 2.2. Chú giải phân biệt màu + kiểu nét + hình dạng (`speaking-transcript-legend`)
Để **không phụ thuộc đơn thuần vào màu sắc** (WCAG 1.4.1) và phân biệt rõ ngay cả trên ảnh chụp màn hình trắng đen hoặc người dùng mù màu đỏ–lục, 2 loại đánh dấu dùng **4 kênh phân biệt đồng thời**: màu token + kiểu gạch chân + hình dáng badge + tiền tố ký tự `G` / `Ý`.

| Kênh phân biệt | Lỗi ngữ pháp (`grammar`) | Gợi ý mở rộng ý (`idea`) |
| --- | --- | --- |
| **Token màu chính** | `--class-5` (`oklch(0.55 0.19 5)` Light / `oklch(0.72 0.16 10)` Dark) | `--class-1` (`oklch(0.53 0.16 255)` Light / `oklch(0.72 0.14 255)` Dark) |
| **Token nền highlight** | `bg-class-5-soft` (`color-mix` 12%) | `bg-class-1-soft` (`color-mix` 12%) |
| **Kiểu nét gạch chân** | **Gạch sóng** (`underline decoration-wavy decoration-2 decoration-class-5 underline-offset-4`) | **Gạch đứt** (`underline decoration-dashed decoration-2 decoration-class-1 underline-offset-4`) |
| **Hình dáng & ký hiệu số** | **Viên thuốc tròn** (`rounded-full border border-class-5/60 bg-class-5-soft`) · **`G1`, `G2`…** | **Vuông bo góc** (`rounded border border-class-1/60 bg-class-1-soft`) · **`Ý1`, `Ý2`…** |
| **Font ký hiệu** | `font-sans font-semibold text-[10px] tabular-nums` (Be Vietnam Pro) | `font-sans font-semibold text-[10px] tabular-nums` (Be Vietnam Pro) |
| **Viền trái thẻ tương ứng** | `border-l-4 border-l-class-5` | `border-l-4 border-l-class-1` |

> **Lưu ý chọn ký hiệu `G1` / `Ý1`:** Dùng tiền tố `G` (Grammar / Ngữ pháp) và `Ý` (Ý tưởng) với `font-sans` (Be Vietnam Pro có đầy đủ dấu tiếng Việt), thay vì `①②` dùng chung (dễ nhầm giữa 2 tab) hoặc `I1` (dễ đọc nhầm thành số `11`). Tuyệt đối không dùng `--destructive` cho highlight ngữ pháp để giữ `--destructive` đúng vai trò cảnh báo/xoá theo `DESIGN.md`.

**Markup chú giải (`ul[aria-label="Chú giải đánh dấu transcript"]`):**
- Mục 1: mẫu chữ `"abc"` thu nhỏ (`px-1 rounded-sm bg-class-5-soft underline decoration-wavy decoration-2 decoration-class-5 underline-offset-3 text-foreground`) + badge mẫu `G1` (`rounded-full`) + nhãn `"Lỗi ngữ pháp"` + `<span className="sr-only">(gạch sóng, ký hiệu G)</span>`.
- Mục 2: mẫu chữ `"abc"` thu nhỏ (`px-1 rounded-sm bg-class-1-soft underline decoration-dashed decoration-2 decoration-class-1 underline-offset-3 text-foreground`) + badge mẫu `Ý1` (`rounded`) + nhãn `"Gợi ý mở rộng ý"` + `<span className="sr-only">(gạch đứt, ký hiệu Ý)</span>`.

### 2.3. Vùng văn bản Transcript (`speaking-transcript-body`)
- **Hiển thị văn bản an toàn:** Render bằng JSX text node thuần từ `transcriptText` (không dùng `dangerouslySetInnerHTML`), `lang="en"`, class:
  `max-h-[260px] sm:max-h-[320px] overflow-y-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-lg border border-border bg-muted/30 p-3.5 sm:p-4 text-foreground text-sm sm:text-[15px] leading-[1.85]`
- **Cấu trúc DOM giữ nguyên phép ánh xạ selection (`domPointToOffset`):**
  - Mỗi đoạn text thường: `<span data-start={seg.start}>{seg.text}</span>` (chứa đúng 1 text node).
  - Mỗi đoạn highlight: tách `<span role="button" tabIndex={0} data-start={seg.start} ...>{seg.text}</span>` và đặt `<sup data-at={seg.end} aria-hidden="true" ...>G1</sup>` làm **sibling ngay bên ngoài**, không đặt vào trong text node của `<span data-start>` để không làm lệch offset khi giáo viên bôi đen và không chèn chữ `G1` vào chuỗi văn bản khi người dùng quét chuột sao chép thủ công.
  - Vì `<button>` gốc của HTML không cho phép kéo chọn văn bản bên trong trên một số trình duyệt, dùng `<span role="button" tabIndex={0}>` kèm `onClick` và `onKeyDown` (`Enter`/`Space`), giống pattern đã có ở `PlacementErrorHighlighter`.
- **Xử lý khi 2 loại highlight giao nhau hoặc trùng khoảng:**
  - **Cùng loại (`grammar` ↔ `grammar` hoặc `idea` ↔ `idea`):** Chặn chồng lấn khi tạo mới; báo lỗi inline `role="alert"`: `"Đoạn đã chọn trùng với mục G2 — hãy sửa thẻ đó thay vì thêm mới."`.
  - **Khác loại (`grammar` giao hoặc lồng `idea` từ AI hoặc GV):** Không làm vỡ DOM hoặc ẩn mất một trong hai. Thuật toán phân đoạn chia theo tất cả ranh giới `[start, end)` thành các atomic segments:
    - Đoạn giao nhau mang `data-overlap="true"`, giữ nền `bg-class-5-soft` + gạch sóng `decoration-wavy decoration-class-5` ở `text-decoration` và thêm `border-b-2 border-dashed border-class-1` (tham chiếu mẫu `[data-evidence-overlap="true"]` trong `globals.css`) để nhận diện ngay cả hai đánh dấu.
    - Mỗi mark vẫn đặt `<sup>` (`G{n}` / `Ý{m}`) tại đúng `end` của nó; khi bấm `<sup>` hoặc phân đoạn giao nhau (ưu tiên mục hẹp hơn, thường là `grammar`; `<sup>` `Ý{m}` nhảy thẳng vào thẻ `Ý{m}`), mở đúng thẻ đích.
- **Tương tác 2 chiều Mark ↔ Thẻ:**
  - **Mark → Thẻ (Click hoặc `Enter`/`Space` trên mark):**
    1. Đặt `activeHighlight = { type, id }`.
    2. Nếu tab đang mở khác với `type`, **tự động chuyển tab** sang `Lỗi ngữ pháp` hoặc `Mở rộng ý`.
    3. Highlight viền nhấn lên mark (`ring-2 ring-ring`) và thẻ tương ứng (`border-primary ring-1 ring-primary`).
    4. Sau frame render tab mới, gọi `cardEl.scrollIntoView({ block: "nearest", behavior })` (chọn `"auto"` khi `prefers-reduced-motion: reduce`, ngược lại `"smooth"`) và `cardEl.focus({ preventScroll: true })`.
  - **Thẻ → Mark (Bấm nút `G{n}` / `Ý{n}` trên đầu thẻ, hoặc bấm chip trích đoạn neo ở thẻ Mở rộng ý):**
    1. Đặt `activeHighlight = { type, id }`.
    2. Cuộn khung `speaking-transcript-body` đưa `markEl` vào tầm nhìn (`scrollIntoView({ block: "nearest", behavior })`) và `markEl.focus({ preventScroll: true })`.
    3. Nếu thẻ chưa gắn vị trí trong transcript (`start === null || end === null`): nút nhảy `G{n}` bị `disabled`, còn ở thẻ Mở rộng ý hiển thị badge `"Toàn bài nói"`.

### 2.4. Bôi đen chọn đoạn để thêm highlight/ghi chú mới (`!readOnly`)
1. **Thanh trạng thái chọn đoạn (`speaking-selection-bar`):** đặt ngay dưới `speaking-transcript-body`:
   - Lắng nghe `mouseup`, `touchend`, `keyup` (hỗ trợ `Shift + Mũi tên` cho bàn phím) trên `speaking-transcript-body` và `selectionchange` debounce `250ms` cho cảm ứng kéo handle trên iOS/Android.
   - Tự động bắt dính ranh giới từ (`trimTextSpan` / `snapSpanToWords`) và cắt trích đoạn tối đa `300` ký tự (`MAX_QUOTE_CHARS = 300`).
   - **Các trạng thái hiển thị ở thanh chọn:**
     - Chưa chọn đoạn: *"Bôi đen một đoạn trong transcript để thêm lỗi ngữ pháp hoặc gợi ý mở rộng ý."* + nút `Thêm ghi chú từ đoạn đã chọn` (`Button variant="outline" size="sm"`, `disabled`).
     - Đoạn chọn `> 300` ký tự: thông báo `role="alert"` *"Đoạn đã chọn dài hơn 300 ký tự — hãy chọn đoạn ngắn hơn."* + nút bị khóa.
     - Đoạn đã chọn hợp lệ: *"Đã chọn: “{excerpt(quote, 80)}”"* + nút `Thêm ghi chú từ đoạn đã chọn` kích hoạt (`onMouseDown={(e) => e.preventDefault()}` để click không làm mất vùng chọn).
     - Đã đạt giới hạn tối đa (nếu chạm trần, vd `50` mục/loại): thông báo rõ *"Đã đạt giới hạn ghi chú — hãy xoá bớt trước khi thêm mới."*
2. **Form tạo highlight/ghi chú inline (`speaking-highlight-form`):** mở ngay dưới `speaking-selection-bar` khi bấm `Thêm ghi chú từ đoạn đã chọn`:
   - Khung trích đoạn đã chọn (chỉ đọc lúc tạo mới): `rounded-md bg-muted px-3 py-2 text-foreground text-sm` (`lang="en"`).
   - **Bộ chọn loại ghi chú** (`role="group" aria-label="Loại ghi chú"`): 2 nút segmented `aria-pressed`:
     - **`Lỗi ngữ pháp`** (`speaking-transcript-type-grammar-btn`, mặc định khi mở).
     - **`Mở rộng ý`** (`speaking-transcript-type-idea-btn`).
     - Nếu đoạn đang chọn trùng với một mục cùng loại đang có, hiển thị cảnh báo `role="alert"` ngay dưới bộ chọn loại và vô hiệu nút `Lưu ghi chú` (giáo viên có thể chuyển sang loại còn lại nếu không trùng hoặc bấm vào mục trùng để sửa).
   - **Trường khi chọn `Lỗi ngữ pháp`:**
     - `Cách sửa (tiếng Anh)`: `<Input>` (`maxLength={300}`, `placeholder="Ví dụ: yesterday I went to the park"`, `text-base md:text-sm`).
     - `Giải thích (tiếng Việt)`: `<Textarea rows={2}>` (`maxLength={500}`, `placeholder="Ví dụ: Dùng thì quá khứ đơn (went) vì có mốc thời gian yesterday."`).
     - Validation: Bắt buộc nhập **ít nhất một trong hai** (`Cách sửa` hoặc `Giải thích`).
   - **Trường khi chọn `Mở rộng ý`:**
     - `Tiêu đề / Điểm ý *`: `<Input>` (`maxLength={120}`, bắt buộc, `placeholder="Ví dụ: Mở rộng nguyên nhân và cảm xúc cá nhân"`).
     - `Phân tích thiếu ý`: `<Textarea rows={2}>` (`maxLength={400}`, tùy chọn, `placeholder="Ví dụ: Học viên mới nêu hoạt động, chưa giải thích vì sao thích."`).
     - `Gợi ý mở rộng *`: `<Textarea rows={2}>` (`maxLength={500}`, bắt buộc, `placeholder="Ví dụ: Thêm 1–2 câu nói về lý do chuyến đi đáng nhớ và cảm nhận sau đó."`).
     - `Mẫu câu tiếng Anh gợi ý`: `<Textarea rows={2}>` (`maxLength={400}`, tùy chọn, `placeholder="Ví dụ: What made it unforgettable was that we hadn't met for months."`).
   - **Footer form:** `Huỷ` (`Button variant="outline" size="sm"`) và `Lưu ghi chú` (`Button variant="default" size="sm"`). Nhấn `Escape` đóng form, xóa vùng chọn và trả focus về `speaking-transcript-body`.
   - Sau khi lưu thành công: tự chuyển sang tab vừa thêm (`grammar` hoặc `idea`), tô active thẻ mới và phát thông báo vào vùng `aria-live="polite"`.

---

## 3. Thiết kế chi tiết khu vực gợi ý & Tương tác "Chèn vào nhận xét"

### 3.1. Thanh chuyển tab (`speaking-suggestions-tabs`)
- Dùng cấu trúc segmented `Tabs` chuẩn Design v2 (`role="tablist" aria-label="Phân loại gợi ý Speaking"`), container `grid w-full grid-cols-2 rounded-lg bg-muted p-[3px] text-muted-foreground`.
- **2 tab:**
  1. **`Lỗi ngữ pháp`** (`speaking-suggestions-tab-grammar`, `role="tab"`, `aria-selected`, `aria-controls="speaking-panel-grammar"`): kèm badge đếm `<span aria-hidden="true" className="ml-1.5 rounded-full bg-muted-foreground/15 px-1.5 py-0.2 text-[11px] tabular-nums">{grammarCount}</span>`.
  2. **`Mở rộng ý`** (`speaking-suggestions-tab-idea`, `role="tab"`, `aria-selected`, `aria-controls="speaking-panel-idea"`): kèm badge đếm `<span aria-hidden="true" ...>{ideaCount}</span>`.
- **Quy tắc badge đếm `aria-hidden`:** Tuân thủ `DESIGN.md` — accessible name của tab chỉ là `"Lỗi ngữ pháp"` và `"Mở rộng ý"`, không đưa số đếm vào accessible name để ổn định voice control và selector test.
- **Smart Default Tab:** Khi tải xong trạng thái `ready`, mặc định chọn `Lỗi ngữ pháp`; **tuy nhiên** nếu `grammarCount === 0 && ideaCount > 0` thì tự chọn tab `Mở rộng ý` ở lần hiển thị đầu tiên (tab `Lỗi ngữ pháp` 0 mục vẫn giữ nguyên độ tương phản và cho phép bấm vào xem empty state / thêm mới).

### 3.2. Thẻ Lỗi ngữ pháp (`speaking-grammar-card`)
Mỗi thẻ là `<li tabIndex={-1}>` với `rounded-lg border border-border border-l-4 border-l-class-5 bg-card p-3 sm:p-3.5 transition-colors` (khi active thêm `border-primary ring-1 ring-primary`).

- **Hàng đầu thẻ (Header):**
  - Trái:
    - Nút nhảy **`G{n}`** (`speaking-grammar-jump-btn`, `min-h-7 min-w-8 rounded-full border border-class-5/60 bg-class-5-soft px-2 font-semibold text-foreground text-xs tabular-nums`, `aria-label="Xem lỗi ngữ pháp G{n} trong transcript"`, `disabled` nếu không có offset khớp trên transcript).
    - Badge nguồn (`speaking-grammar-source-badge`):
      - **`AI`** (`Badge variant="secondary"`, `title="Gợi ý tự động từ AI"`) khi `source === "ai"` và chưa bị chỉnh sửa.
      - **`GV`** (`Badge variant="outline"`, `title="Ghi chú của giáo viên"`) khi giáo viên tự thêm hoặc đã chỉnh sửa từ gợi ý AI.
    - Nhãn nhỏ `"Đã chèn"` (`inline-flex items-center gap-1 text-success text-xs`, chỉ hiện trong phiên hiện tại sau khi giáo viên đã bấm `Chèn vào nhận xét` cho thẻ đó).
  - Phải (ẩn hoàn toàn khi `readOnly`):
    - Nút **`Sửa`** (`Button variant="ghost" size="icon-sm"`, `<Pencil aria-hidden="true" className="size-3.5" />`, `aria-label="Sửa lỗi ngữ pháp G{n}"`).
    - Nút **`Xoá`** (`Button variant="ghost" size="icon-sm"`, `<Trash2 aria-hidden="true" className="size-3.5" />`, `aria-label="Xoá lỗi ngữ pháp G{n}"`).
- **Nội dung chính:**
  - **Cụm lỗi → Cách sửa:**
    - `<span lang="en" className="line-through decoration-class-5/80 text-muted-foreground break-words">{quote}</span>`
    - Nếu có `correction`: `<span aria-hidden="true" className="mx-1.5 text-muted-foreground">→</span><span className="sr-only"> sửa thành </span><strong lang="en" className="font-semibold text-foreground break-words">{correction}</strong>`
  - **Giải thích tiếng Việt** (nếu có): `<p className="mt-1.5 text-muted-foreground text-xs sm:text-sm leading-relaxed break-words">{explanation}</p>`
  - **Thông báo mất neo** (khi `start === null || end === null`): `<p className="mt-1 text-muted-foreground text-xs italic">Không tìm thấy đoạn khớp chính xác trong transcript — thẻ vẫn được lưu.</p>`
- **Chế độ Sửa tại chỗ (`EditGrammarCardForm`):** Thay phần thân thẻ bằng 2 trường `Cách sửa (tiếng Anh)` (`Input`), `Giải thích (tiếng Việt)` (`Textarea`), nút `Lưu` & `Huỷ`. Lưu xong giữ nguyên focus tại thẻ, nguồn chuyển thành `GV`.
- **Chế độ Xác nhận Xoá inline:** Hiện dải xác nhận ngay trong thẻ: *"Xoá lỗi ngữ pháp G{n}?"* + nút `Xoá` (`Button variant="destructive" size="sm"`, `speaking-grammar-delete-confirm-btn`) + `Huỷ` (`Button variant="ghost" size="sm"`).
- **Footer thẻ:**
  - Nút **`Chèn vào nhận xét`** (`Button variant="outline" size="sm"`, `<CornerDownRight aria-hidden="true" className="size-3.5" />`, `speaking-grammar-insert-btn`).

### 3.3. Thẻ Ý tưởng & Mở rộng ý (`speaking-idea-card`)
- **Thanh hành động đầu tab `Mở rộng ý` (khi `!readOnly`):**
  - Mô tả ngắn (`text-muted-foreground text-xs`): *"Gợi ý cách phát triển ý và mẫu câu nâng band."*
  - Nút **`+ Thêm gợi ý ý tưởng`** (`Button variant="outline" size="sm"`, `speaking-idea-add-btn`): mở form inline ngay đầu danh sách để giáo viên tạo gợi ý **toàn bài nói** (`anchorQuote = null`) mà không bắt buộc bôi đen transcript trước.
- **Cấu trúc thẻ (`li tabIndex={-1}`):** `rounded-lg border border-border border-l-4 border-l-class-1 bg-card p-3 sm:p-3.5 transition-colors` (khi active thêm `border-primary ring-1 ring-primary`).
  - **Hàng đầu thẻ (Header):**
    - Trái:
      - Huy hiệu **`Ý{n}`**: nếu có offset trên transcript là `<button type="button" speaking-idea-jump-btn>` (`rounded border border-class-1/60 bg-class-1-soft px-2 min-h-7 font-semibold text-foreground text-xs tabular-nums`, `aria-label="Xem đoạn liên quan Ý{n} trong transcript"`); nếu toàn bài không có offset là `<span>` cùng kiểu dáng.
      - Tiêu đề điểm ý `<h4>` (`font-semibold text-foreground text-sm break-words`): `{title}`.
      - Badge nguồn **`AI`** / **`GV`** (`speaking-idea-source-badge`) + nhãn `"Đã chèn"` (nếu đã chèn trong phiên).
    - Phải (ẩn khi `readOnly`): nút icon `Sửa` (`aria-label="Sửa gợi ý ý tưởng Ý{n}"`) và `Xoá` (`aria-label="Xoá gợi ý ý tưởng Ý{n}"`).
  - **Trích đoạn neo (Anchor chip):**
    - Nếu có đoạn neo khớp vị trí trong transcript: nút chip `<button type="button" speaking-idea-anchor-btn>` (`mt-2 inline-flex max-w-full items-start gap-1.5 rounded-md border border-class-1/40 bg-class-1-soft/70 px-2.5 py-1 text-left text-foreground text-xs hover:bg-class-1-soft`) kèm icon `<Quote aria-hidden="true" className="mt-0.5 size-3 shrink-0 text-class-1" />` + `<span lang="en" className="break-words">“{excerpt(anchorQuote, 120)}”</span>`. Bấm vào cuộn & focus thẳng tới mark trên transcript.
    - Nếu không gắn neo: `<Badge variant="outline" className="mt-2">Toàn bài nói</Badge>`.
  - **3 khối nội dung có cấu trúc rõ ràng (`mt-2.5 flex flex-col gap-2 text-xs sm:text-sm`):**
    1. **Điểm cần cải thiện** (chỉ render nếu `currentGap.trim() !== ""`):
       Nhãn `font-medium text-muted-foreground text-xs`: `"Điểm cần cải thiện:"` + nội dung `{currentGap}` (`text-foreground`).
    2. **Gợi ý mở rộng** (`expansionIdea`):
       Nhãn `font-medium text-muted-foreground text-xs`: `"Gợi ý mở rộng:"` + nội dung `{expansionIdea}` (`text-foreground`).
    3. **Mẫu câu gợi ý** (chỉ render nếu `samplePhrasing.trim() !== ""`):
       Hộp nền `rounded-md border border-border bg-muted/50 px-3 py-2`: nhãn `"Mẫu câu gợi ý"` (`font-medium text-muted-foreground text-xs mb-1`) + `<p lang="en" className="text-foreground text-sm italic leading-relaxed break-words">“{samplePhrasing}”</p>`.
  - **Sửa tại chỗ & Xác nhận xoá inline:** Giống quy chuẩn thẻ Lỗi ngữ pháp (`Variant="destructive"` cho nút xác nhận `Xoá`).
  - **Footer thẻ:** Nút **`Chèn vào nhận xét`** (`Button variant="outline" size="sm"`, `speaking-idea-insert-btn`).

### 3.4. Tương tác "Chèn vào nhận xét" (nối vào `#grade-feedback`)
1. **Định dạng đoạn chèn chuẩn sạch, thân thiện khi học viên đọc lại:**
   - **Từ thẻ Lỗi ngữ pháp:**
     - Có `correction` và `explanation`: `- Ngữ pháp: "{quote}" → "{correction}" ({explanation})`
     - Có `correction`, không có `explanation`: `- Ngữ pháp: "{quote}" → "{correction}"`
     - Chỉ có `explanation`: `- Ngữ pháp ("{quote}"): {explanation}`
   - **Từ thẻ Mở rộng ý:**
     - Có `samplePhrasing`:
       ```text
       - Mở rộng ý ({title}): {expansionIdea}
         Mẫu câu gợi ý: "{samplePhrasing}"
       ```
     - Không có `samplePhrasing`: `- Mở rộng ý ({title}): {expansionIdea}`
2. **Logic nối chuỗi an toàn (tái dùng `appendSuggestedComment`):**
   - Gọi `appendSuggestedComment(currentFeedback, formattedSnippet, QUIZ_FEEDBACK_MAX)` (`QUIZ_FEEDBACK_MAX = 5000`, phân tách bằng `\n\n` khi ô nhận xét đã có nội dung).
   - Cập nhật state `feedback` trong `GradeForm` và kích hoạt `triggerAutoSave(scores, nextFeedback)`.
3. **Phản hồi người dùng sau khi bấm:**
   - Nếu nối trọn vẹn: `toast.success("Đã chèn vào ô nhận xét.")`.
   - Nếu gần chạm trần `5000` ký tự và bị cắt bớt dấu `…`: `toast.info("Đã chèn nhưng một phần nội dung bị rút gọn do gần giới hạn 5.000 ký tự.")`.
   - Cập nhật vùng `aria-live="polite"` chung: `"Đã chèn mục vào ô nhận xét cho học viên."`.
   - Trên thẻ vừa bấm hiện trạng thái `"Đã chèn"` trong phiên (vẫn cho phép bấm lại nếu giáo viên lỡ xoá trong ô nhận xét).
   - **Không cuộn giật trang khi bấm:** Tránh kéo cuộn xuống `#grade-feedback` mỗi lần bấm để giáo viên có thể bấm chèn liên tiếp 3–4 thẻ từ cột trái; trên desktop (`>= lg`), có thể nháy nhẹ `ring-2 ring-primary/40` trong `200ms` quanh `#grade-feedback` nếu ô nhận xét đang nằm trong khung nhìn (tắt hiệu ứng khi `prefers-reduced-motion: reduce`).
4. **Điều kiện khóa nút `Chèn vào nhận xét`:**
   - Khi `currentFeedback.length >= 5000`: toàn bộ nút `Chèn vào nhận xét` chuyển sang `disabled`, gắn `title="Đã đạt giới hạn 5.000 ký tự"`, `aria-describedby` trỏ tới cảnh báo đầu khu gợi ý (`speaking-feedback-limit-note`, nền `border-warn/50 bg-warn-soft text-foreground`): *"Ô nhận xét đã đạt giới hạn 5.000 ký tự — hãy rút gọn bớt nội dung để chèn thêm."*
   - Khi `readOnly === true` hoặc `GradeForm` đang bận lưu (`isSaving === true`): nút bị `disabled` kèm `title` giải thích tương ứng.

---

## 4. Ma trận đầy đủ UI States

| State | Điều kiện kích hoạt | Hiển thị vùng Transcript | Hiển thị khu Gợi ý | Hành động bật / khóa |
| --- | --- | --- | --- | --- |
| **`idle`** | Chưa từng chạy AI transcript & chưa có transcript | Hộp dashed gọn: *"Chưa có transcript cho bài nói này. Tạo transcript tự động để rà lỗi ngữ pháp và gợi ý mở rộng ý."* | Ẩn (chưa hiển thị tab rỗng gây loãng) | `!readOnly`: nút `Tạo transcript & phân tích`. `readOnly`: chỉ hiện văn bản thông báo. |
| **`loading-transcribing`** | Đang gọi Speech-to-Text (`status = "transcribing"`) | Stepper 2 bước (`1. Chuyển giọng nói thành văn bản` đang quay spinner → `2. Phân tích ngữ pháp & ý tưởng` chờ) + 4 dòng `<Skeleton className="h-4 rounded" />` + ghi chú *"Thường mất 10–30 giây. Bạn vẫn có thể nghe bài nói và chấm điểm trong lúc chờ."* | Ẩn hoặc giữ placeholder ngắn | Nút `Tạo/Phân tích lại` ẩn/disabled; Audio/Video player và `GradeForm` hoạt động bình thường không bị chặn. |
| **`loading-analyzing`** | Đã xong transcript hoặc đang phân tích LLM (`status = "analyzing"`) | **Progressive disclosure:** Nếu `transcriptText` đã có, hiển thị ngay đầy đủ `transcriptText` + `{wordCount} từ`, nhưng khóa tạm thanh bôi đen với dòng *"Đang phân tích gợi ý AI…"* ; nếu chưa có text, hiển thị Stepper bước 1 ✓ → bước 2 spinner. | Hiện 2 tab disabled nhẹ + 2 card `<Skeleton>` đại diện trong panel | Nút `Sao chép` **bật ngay** khi có `transcriptText`; khóa tạo/sửa/xoá highlight trong lúc AI đang chạy để tránh lệch dữ liệu. |
| **`ready` (có gợi ý)** | `status = "ready"` & `wordCount >= 15` & có ≥ 1 gợi ý | Đầy đủ `transcriptText`, chú giải, mark `G{n}` / `Ý{n}` bấm 2 chiều + thanh chọn đoạn tạo ghi chú mới | 2 tab `Lỗi ngữ pháp` & `Mở rộng ý` kèm danh sách thẻ | Đầy đủ: `Sao chép`, `Phân tích lại`, `Sửa`, `Xoá`, `+ Thêm gợi ý ý tưởng`, `Chèn vào nhận xét`. |
| **`ready` (0 lỗi ngữ pháp)** | `status = "ready"` & `grammarItems.length === 0` | Transcript bình thường; smart default mở sẵn tab `Mở rộng ý` nếu tab đó có mục | Trong tab `Lỗi ngữ pháp`: empty state tích cực (`CheckCircle2 text-success`) *"Không phát hiện lỗi ngữ pháp nổi bật trong transcript."* kèm gợi ý *"Bạn vẫn có thể bôi đen đoạn bất kỳ trên transcript để tự ghi chú."* | Đầy đủ thao tác thủ công và `Phân tích lại`. |
| **`ready` (bài quá ngắn `< 15 từ`)** | `status = "ready"` & `0 < wordCount < 15` | Hiển thị đầy đủ `transcriptText` + badge `Bài nói ngắn` (chấm `bg-warn`) + banner `border-warn/50 bg-warn-soft text-foreground`: *"Bài nói có ít hơn 15 từ nên AI bỏ qua phân tích tự động. Bạn vẫn có thể bôi đen để tự thêm ghi chú hoặc nghe trực tiếp bài nói."* | 2 tab vẫn mở với empty state mời thêm ghi chú thủ công | Bật `Sao chép`, bôi đen tạo ghi chú tay, `+ Thêm gợi ý ý tưởng`; ẩn hoặc giữ `Phân tích lại` nếu GV muốn thử lại sau khi kiểm tra. |
| **`failed` (`retryable = true`)** | `TIMEOUT`, `RATE_LIMITED`, `NETWORK_ERROR`, `FAILED` | **Nếu bước 1 lỗi (chưa có text):** hộp `role="alert"` (`border-destructive/40 bg-destructive-soft text-foreground`) báo lý do cụ thể (kèm thời gian chờ nếu `RATE_LIMITED` có `retryAfterSeconds`) + nút `Thử lại`. **Nếu bước 2 lỗi (đã có text — partial failure):** vẫn hiển thị đầy đủ `transcriptText`, `Sao chép` và cho phép bôi đen ghi chú tay bình thường! | Ở partial failure: đặt hộp `role="alert"` + nút `Thử phân tích lại` ngay đầu khu vực gợi ý | `Thử lại` bật cho `!readOnly`; `GradeForm` & Player luôn dùng được bình thường. |
| **`failed` (`retryable = false`)** | Xem bảng mã lỗi chi tiết bên dưới | **Ẩn hoàn toàn nút `Thử lại`** và **không** tô `--destructive` (dùng `--warn-soft` hoặc `bg-muted/40` tùy nguyên nhân) | Nếu chưa có transcript thì ẩn khu gợi ý | `FILE_TOO_LARGE` / `UNSUPPORTED_FORMAT` / `NO_SPEECH_DETECTED` / `AI_NOT_CONFIGURED`: chỉ hiện hướng dẫn xử lý/chấm tay qua player. |
| **`read-only`** | Bài đã chốt điểm (`isPublished`) hoặc role không có quyền chỉnh sửa | Hiển thị transcript + mark bấm 2 chiều + `Sao chép`; **ẩn hoàn toàn** thanh bôi đen chọn đoạn và các nút `Tạo transcript`/`Phân tích lại`/`Thử lại` | Xem 2 tab + bấm nhảy mark ↔ thẻ bình thường; **ẩn** `Sửa`, `Xoá`, `+ Thêm gợi ý ý tưởng` | Nút `Chèn vào nhận xét` bị `disabled` kèm `title="Bài đã chốt điểm — chế độ chỉ đọc"` + dòng nhắc `speaking-transcript-readonly-notice` *(xem ghi chú đồng bộ PO ở mục 4.2)*. |

### 4.1. Chi tiết copy cho trạng thái `failed` (`retryable = false`)
- **`FILE_TOO_LARGE` (> 25 MB):** Tone `border-warn/50 bg-warn-soft text-foreground` — *"Tệp bài nói vượt quá giới hạn 25 MB để tạo transcript tự động. Vui lòng nghe trực tiếp bài nói qua trình phát phía trên để chấm."*
- **`UNSUPPORTED_FORMAT`:** Tone `border-warn/50 bg-warn-soft text-foreground` — *"Định dạng tệp ghi âm hiện chưa được hỗ trợ chuyển văn bản tự động. Vui lòng dùng trình phát phía trên hoặc tải tệp về để chấm."*
- **`NO_SPEECH_DETECTED` / `EMPTY_TRANSCRIPT`:** Tone `border-warn/50 bg-warn-soft text-foreground` — *"Không nhận diện được lời nói rõ ràng trong tệp ghi âm. Hãy nghe lại bằng trình phát phía trên (có thể bài bị tắt mic hoặc tạp âm lớn)."*
- **`AI_NOT_CONFIGURED` / `DISABLED`:** Tone `border-border bg-muted/40 text-foreground` — *"Tính năng tạo transcript và phân tích bài nói AI chưa được cấu hình cho hệ thống. Bạn vẫn chấm bài thủ công bình thường."*

### 4.2. Điểm đồng bộ quyết định với PO khi bài đã chốt điểm (`isPublished`)
Hiện trạng `AiCommentSuggester` (`grade-form.tsx` dòng 438) ẩn hoàn toàn khi `isPublished === true`, trong khi `GradeForm` vẫn cho phép giáo viên có quyền `canPublishGrade` sửa điểm và bấm **"Cập nhật điểm"**. Đặc tả UX mặc định khóa `read-only` khi `isPublished === true` để khớp ranh giới hiện có của `AiCommentSuggester`; **nếu PO chốt vẫn cho phép người có `canPublishGrade` chèn gợi ý khi cập nhật lại điểm**, chỉ cần giữ `disabled={!canPublish || isSaving || atMaxLength}` trên nút `Chèn vào nhận xét` thay vì khóa theo `isPublished`.

---

## 5. Token Design v2, Light/Dark, Viewports, A11y & Bảng `data-testid`

### 5.1. Token màu, Typo, Radius, Motion & Đo lường Contrast (từ `globals.css`)
- **Tuyệt đối không dùng:** `bg-white`, `text-black`, `bg-amber-*`, mã hex cứng, hay bỏ màu trực tiếp có độ tương phản thấp (`text-warn` trực tiếp lên `bg-warn-soft`).
- **Kiểm chứng tương phản WCAG 2.1 AA (≥ 4.5:1 chữ thường, ≥ 3.0:1 đồ hoạ/gạch chân/viền):**

| Thành phần | Token sử dụng | Light Mode (đo thực tế) | Dark Mode (đo thực tế) | Đạt chuẩn |
| --- | --- | --- | --- | --- |
| Nền card & vỏ panel | `bg-card`, `border-border` | `#fff` (`1.0`) / border `0.922` | `0.205` / border `10%` | Chuẩn v2 |
| Nền khung transcript | `bg-muted/30`, chữ `text-foreground` | Chữ trên nền: **> 17:1** | Chữ trên nền: **> 11:1** | AA / AAA |
| Chữ phụ & metadata | `text-muted-foreground` trên `bg-muted/30` | **7.25 : 1** | **6.54 : 1** | AA (≥ 4.5) |
| Viền input / control outline | `border-input` | **4.73 : 1** | **7.63 : 1** | 1.4.11 (≥ 3.0) |
| Highlight Ngữ pháp (`grammar`) | Nền `bg-class-5-soft`, gạch sóng `decoration-class-5` | Chữ/nền **17.42:1** · Nét **5.25:1** | Chữ/nền **9.30:1** · Nét **6.35:1** | AA + 1.4.11 |
| Highlight Mở rộng ý (`idea`) | Nền `bg-class-1-soft`, gạch đứt `decoration-class-1` | Chữ/nền **17.43:1** · Nét **5.21:1** | Chữ/nền **8.95:1** · Nét **6.83:1** | AA + 1.4.11 |
| Banner cảnh báo / giới hạn | `border-warn/60 bg-warn-soft text-foreground` (chỉ icon dùng `text-warn`) | Chữ/nền **17.45:1** · Viền **4.92:1** | Chữ/nền **7.24:1** · Viền **9.88:1** | AA + 1.4.11 |
| Focus ring mọi control | `focus-visible:shadow-[var(--focus-ring)]` hoặc `focus-visible:ring-[3px] focus-visible:ring-ring/50` | `0 0 0 2px bg, 0 0 0 4px ring` | Rõ trên nền tối | 2.4.7 |

- **Typography & Spacing:**
  - Font: `Be Vietnam Pro` (`--font-sans`) cho mọi chữ tiếng Việt, tiếng Anh transcript và huy hiệu `G1` / `Ý1`; số đếm từ và badge tab dùng `tabular-nums`.
  - Transcript: `text-sm sm:text-[15px] leading-[1.85]` (dễ đọc đoạn dài, thoải mái bấm/bôi đen bằng ngón tay).
  - Input & Textarea trong form inline/sửa: `text-base md:text-sm` (`16px` trên mobile để chặn trình duyệt iOS tự zoom khi focus).
  - Radius: panel `rounded-xl`, thẻ & tablist `rounded-lg`, nút & input `rounded-md`, badge `G{n}` `rounded-full`, badge `Ý{n}` `rounded`.
  - Motion: `150ms cubic-bezier(0.28, 0, 0.22, 1)` (`--motion-fast`, `--ease-standard`) chỉ áp dụng cho `color`, `background-color`, `border-color`, `box-shadow`; **tôn trọng `prefers-reduced-motion: reduce`** (tắt smooth scroll và flash viền).

### 5.2. Light Mode & Dark Mode Checklist (theo `REVIEW.md`)
- [x] Không dùng `text-warn` hay `text-class-*` làm màu chữ chính trên nền `*-soft` — chữ luôn giữ `text-foreground` hoặc `text-muted-foreground`.
- [x] Badge trạng thái giữ `variant="outline"` + chấm `bg-success`/`bg-warn`/`bg-destructive`/`bg-muted-foreground` + chữ `text-foreground` để không mờ khi chuyển sang `.dark`.
- [x] `Badge` nguồn `AI` (`variant="secondary"`) và `GV` (`variant="outline"`) tự đảo màu theo token `--secondary`/`--border` ở `.dark`.
- [x] Focus ring dùng `--focus-ring` / `ring-ring/50`, thấy rõ ở cả 2 theme.
- [x] `--destructive` chỉ dùng cho hộp lỗi `failed (retryable)` và nút xác nhận `Xoá` trong `confirm-delete`.

### 5.3. Ma trận 3 Viewports chính + `320px` Reflow

| Viewport | Nội dung `main` khả dụng | Bố cục cột & Player | Transcript & Thanh chọn | Tab & Thẻ gợi ý |
| --- | --- | --- | --- | --- |
| **`1440×900`** (Desktop) | `max-w-7xl`, cột trái ~620px, cột phải ~476px | 2 cột `lg:grid-cols-[1.3fr_1fr] lg:items-start`; Audio player **sticky** `lg:top-3` (Video không sticky) | Header 1 hàng; transcript `max-h-[320px]`; thanh chọn 1 hàng nút bên phải | 2 tab ngang nhau; danh sách thẻ cuộn nội bộ `lg:max-h-[440px]`; action Sửa/Xoá nằm cùng hàng header thẻ |
| **`768×1024`** (Tablet) | 1 cột ~720px | Xếp 1 cột (`SubmissionView` trên, `GradeForm` dưới); Player không sticky | Header 1 hàng; transcript `max-h-[320px]`; thanh chọn 1 hàng | Danh sách thẻ giãn theo chiều dọc trang (không nested scroll) |
| **`375×812`** (Mobile chuẩn) | 1 cột ~343px (`Card p-4` → ~311px) | 1 cột; Player không sticky; padding card `p-4`, panel `p-3.5` | Header xếp 2 hàng (`flex-col @md:flex-row`); transcript `max-h-[260px]`; nút `Thêm ghi chú từ đoạn đã chọn` đủ rộng dễ chạm (`min-h-9`) | 2 tab `grid-cols-2` gọn không rớt chữ; trong thẻ, cụm diff ngữ pháp tự xuống dòng (`break-words`), nút `Chèn vào nhận xét` full-width hoặc căn phải gọn |
| **`320px` Reflow** | `p-4` → ~288px (`Card p-4` → ~256px, panel `p-3` → ~230px) | **0 thanh cuộn ngang** (`min-w-0` trên mọi flex/grid child, `[overflow-wrap:anywhere]` cho từ tiếng Anh dài) | Header xếp cột, nút `Sao chép` + `Phân tích lại` dùng `flex-wrap`, không ép chữ; thanh chọn nút `w-full` | 2 tab `grid-cols-2` dùng `px-2 text-xs` + badge đếm gọn để vừa ~230px không bị tràn hay cắt chữ; mọi action bar trong thẻ đều `flex-wrap` |

### 5.4. Checklist Keyboard & Screen-Reader A11y (WCAG 2.1 AA)
- **Phân cấp Heading:** `<h1>` (`PageHead`) → `<h2>` (`SectionLabel` "Bài làm của học viên") → `<h3>` ("Transcript bài nói") → `<h4>` (tiêu đề từng thẻ Mở rộng ý).
- **Live Region duy nhất (`aria-live="polite"`):** Chỉ đặt **1** vùng `<p className="sr-only" aria-live="polite" data-testid="speaking-transcript-live-status">` trong `SpeakingTranscriptPanel` để thông báo các phản hồi tức thời không gây lỗi (`"Đã sao chép transcript..."`, `"Đã lưu ghi chú mới."`, `"Đã xoá ghi chú."`, `"Đã chèn mục vào ô nhận xét."`). Tránh đặt `aria-live` trực tiếp lên thanh selection bar đang thay đổi liên tục khi kéo chuột. Các lỗi validation/API dùng `role="alert"`.
- **Điều hướng Tab (`role="tablist"`):** Hỗ trợ `Tab` vào tab đang chọn, phím mũi tên `ArrowLeft` / `ArrowRight` / `Home` / `End` chuyển qua lại giữa `Lỗi ngữ pháp` và `Mở rộng ý` (roving `tabIndex`: tab active `0`, tab còn lại `-1`); badge đếm đặt `aria-hidden="true"`.
- **Điều hướng Mark & Thẻ:**
  - Mỗi mark trên transcript có `role="button"`, `tabIndex={0}`, `aria-label="Lỗi ngữ pháp G1: “I go” → “I went”"` (hoặc `"Mở rộng ý Ý1: Nêu lý do cá nhân"`). Nhấn `Enter` hoặc `Space` chuyển tab (nếu cần), focus và cuộn tới thẻ tương ứng.
  - Trên thẻ: nút `G{n}` / `Ý{n}` và nút trích đoạn neo có `aria-label` rõ ngữ cảnh để nhảy ngược lại mark trong transcript.
  - Khi xoá một thẻ: trả focus hợp lý về thẻ kế tiếp trong danh sách, hoặc về tab header / nút `+ Thêm gợi ý ý tưởng` nếu danh sách trở nên rỗng (tránh mất focus về `<body>`).
  - Nhấn `Escape` khi đang mở form thêm mới, form sửa hoặc hộp xác nhận xoá/phân tích lại sẽ đóng hộp đó và trả focus về điểm kích hoạt.
- **Thuộc tính ngôn ngữ:** Gắn `lang="en"` trên khối `speaking-transcript-body`, cụm `quote`/`correction` tiếng Anh, trích đoạn neo và `samplePhrasing` để trình đọc màn hình phát âm đúng tiếng Anh khi đang đọc giao diện tiếng Việt.

### 5.5. Bảng `data-testid` chuẩn hóa cho Dev & QA
> Quy ước đặt tên dùng tiền tố **`speaking-transcript-*`**, **`speaking-grammar-*`**, **`speaking-idea-*`** để tách biệt hoàn toàn với `speaking-error-*` của `PlacementErrorHighlighter` ở luồng Placement Test.

| Thành phần | `data-testid` | Thuộc tính trạng thái đi kèm (nếu có) | Ghi chú |
| --- | --- | --- | --- |
| Vỏ panel chính | `speaking-transcript-panel` | `data-status`, `data-readonly="true\|false"` | `<section aria-label="Transcript và phân tích bài nói">` |
| Header khối | `speaking-transcript-header` | — | Chứa tiêu đề, word-count, status badge, nút hành động |
| Số từ transcript | `speaking-transcript-word-count` | — | Render `"{wordCount} từ"` |
| Badge trạng thái | `speaking-transcript-status-badge` | `data-status` | Trạng thái xử lý/hoàn tất/ngắn/lỗi |
| Nút sao chép | `speaking-transcript-copy-btn` | — | Hiện khi có `transcriptText` |
| Nút tạo transcript ban đầu | `speaking-transcript-start-btn` | — | Chỉ ở state `idle` & `!readOnly` |
| Nút phân tích lại | `speaking-transcript-reanalyze-btn` | — | Ở state `ready` & `!readOnly` |
| Hộp xác nhận phân tích lại | `speaking-transcript-reanalyze-confirm` | — | Hiện khi có ghi chú của GV (`source="teacher"`) |
| Nút xác nhận / huỷ phân tích lại | `speaking-transcript-reanalyze-confirm-btn`, `speaking-transcript-reanalyze-cancel-btn` | — | Trong hộp xác nhận |
| Nút thử lại khi lỗi | `speaking-transcript-retry-btn` | — | Chỉ hiện khi `failed` & `retryable="true"` |
| Khối loading / skeleton | `speaking-transcript-loading` | `data-phase="transcribing\|analyzing"` | Stepper 2 bước + skeleton |
| Khối lỗi | `speaking-transcript-error` | `data-error-code`, `data-retryable` | `role="alert"` cho lỗi retryable |
| Banner bài nói ngắn `< 15 từ` | `speaking-transcript-short-banner` | — | Tone `bg-warn-soft text-foreground` |
| Chú giải nét & ký hiệu | `speaking-transcript-legend` | — | Phân biệt Ngữ pháp (`G`) vs Mở rộng ý (`Ý`) |
| Khung văn bản transcript | `speaking-transcript-body` | — | `lang="en"`, cuộn nội bộ, chứa các `data-start` |
| Mark lỗi ngữ pháp trên transcript | `speaking-grammar-mark` | `data-item-id`, `data-active`, `data-overlap` | Kèm sibling `<sup data-at aria-hidden="true">G{n}</sup>` |
| Mark mở rộng ý trên transcript | `speaking-idea-mark` | `data-item-id`, `data-active`, `data-overlap` | Kèm sibling `<sup data-at aria-hidden="true">Ý{n}</sup>` |
| Thanh trạng thái bôi đen | `speaking-transcript-selection-bar` | — | Ẩn khi `readOnly` |
| Nút mở form từ đoạn đã chọn | `speaking-transcript-add-highlight-btn` | — | Disabled khi chưa chọn hợp lệ |
| Form thêm ghi chú inline | `speaking-transcript-highlight-form` | — | Mở dưới `selection-bar` |
| Chọn loại trong form | `speaking-transcript-type-grammar-btn`, `speaking-transcript-type-idea-btn` | `aria-pressed` | Chuyển form Ngữ pháp / Mở rộng ý |
| Nút lưu / huỷ form thêm mới | `speaking-transcript-form-save-btn`, `speaking-transcript-form-cancel-btn` | — | — |
| Thanh 2 tab gợi ý | `speaking-suggestions-tabs` | — | `role="tablist"` |
| Tab Lỗi ngữ pháp / Mở rộng ý | `speaking-suggestions-tab-grammar`, `speaking-suggestions-tab-idea` | `aria-selected` | Badge đếm bên trong mang `aria-hidden="true"` |
| Nội dung panel từng tab | `speaking-panel-grammar`, `speaking-panel-idea` | — | `role="tabpanel"` |
| Empty state mỗi tab | `speaking-grammar-empty`, `speaking-idea-empty` | — | Khi danh sách tab đang trống |
| Thẻ lỗi ngữ pháp | `speaking-grammar-card` | `data-item-id`, `data-source="ai\|teacher"`, `data-active` | `<li>` trong danh sách lỗi ngữ pháp |
| Nút nhảy thẻ → mark ngữ pháp | `speaking-grammar-jump-btn` | — | Hiển thị `G{n}` |
| Badge nguồn thẻ ngữ pháp | `speaking-grammar-source-badge` | — | Text `AI` hoặc `GV` |
| Thao tác thẻ ngữ pháp | `speaking-grammar-edit-btn`, `speaking-grammar-delete-btn`, `speaking-grammar-delete-confirm-btn`, `speaking-grammar-insert-btn` | — | Sửa, xoá, xác nhận xoá, Chèn vào nhận xét |
| Nút thêm gợi ý ý tưởng toàn bài | `speaking-idea-add-btn` | — | Đặt đầu tab `Mở rộng ý` khi `!readOnly` |
| Thẻ mở rộng ý | `speaking-idea-card` | `data-item-id`, `data-source="ai\|teacher"`, `data-active` | `<li>` trong danh sách mở rộng ý |
| Nút nhảy `Ý{n}` & trích đoạn neo | `speaking-idea-jump-btn`, `speaking-idea-anchor-btn` | — | Chỉ hiện khi có offset neo |
| Badge nguồn thẻ mở rộng ý | `speaking-idea-source-badge` | — | Text `AI` hoặc `GV` |
| Thao tác thẻ mở rộng ý | `speaking-idea-edit-btn`, `speaking-idea-delete-btn`, `speaking-idea-delete-confirm-btn`, `speaking-idea-insert-btn` | — | Sửa, xoá, xác nhận xoá, Chèn vào nhận xét |
| Cảnh báo chạm trần 5000 ký tự | `speaking-feedback-limit-note` | — | Hiện khi `feedback.length >= 5000` |
| Ghi chú trạng thái chỉ đọc | `speaking-transcript-readonly-notice` | — | Hiện khi `readOnly === true` |
| Live region thông báo | `speaking-transcript-live-status` | `aria-live="polite"` | Đúng 1 vùng `sr-only` duy nhất trong panel |
