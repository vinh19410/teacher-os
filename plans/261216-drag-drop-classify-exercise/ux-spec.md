# Đặc tả UX/UI — Dạng bài Drag & Drop Phân loại cột (`classify`, Design v2)

> **Worktree:** `/data/projects/teacher-os-feat-drag-drop-classify` (`feat/drag-drop-classify-exercise` @ `b0333675`)  
> **Phạm vi tài liệu:** Đặc tả giao diện, trải nghiệm, tương tác đa phương thức (kéo thả + chạm chọn + bàn phím), token Design v2 (Light/Dark), responsive 3 viewport + `320px`, accessibility WCAG 2.1 AA và danh mục `data-testid` cho dạng bài **`classify`** trên toàn hệ thống Teacher OS.  
> **Nguồn tham chiếu thiết kế & codebase đã kiểm chứng:**  
> - Nguyên mẫu sách giáo trình: `plans/261216-drag-drop-classify-exercise/reference-book.png`  
> - Design system: `DESIGN.md`, `REVIEW.md`, `packages/ui/src/styles/globals.css`  
> - Quiz Student & Review: `packages/ui/src/components/quiz/quiz-paper.tsx`, `quiz-question-item.tsx`, `quiz-navigator.tsx`, `quiz-verdict.tsx`, `quiz-review-item.tsx`, `attempt-compact-list.tsx`, `attempt-score-card.tsx`, `quiz-reading-layout.tsx`, `apps/student/src/components/quiz/quiz-take-view.tsx`, `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx`, `$attemptId.detail.tsx`  
> - Teacher Composer, Preview & Grading: `packages/ui/src/components/assignments/editor/question-key-editor.tsx`, `assignment-presets.ts`, `table-grid-editor.tsx`, `mcq-many-editor.tsx`, `option-bank-editor.tsx`, `packages/ui/src/components/assignments/speaking-word-bank-card.tsx`, `apps/web/src/components/assignments/prompt-composer.tsx`, `composer-transitions.ts`, `student-preview-paper.tsx`, `prompt-student-paper.tsx`, `prompt-preview-panel.tsx`, `preview-quiz-simulation.tsx`, `apps/web/src/components/grading/auto-submission-view.tsx`  
> - Admin Library & Multi-part Test: `apps/admin/src/components/library/library-exercise-editor.tsx`, `group-card.tsx`, `test-preview-overlay.tsx`, `answers-checking-panel.tsx`

---

## 0. Tổng quan, Nguyên mẫu sách & Ràng buộc sư phạm

### 0.1. Đối chiếu nguyên mẫu sách giáo trình (`reference-book.png`)
Bài mẫu sách giáo trình Giao tiếp gồm:
- **Ngữ cảnh đầu bài:** `4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/` · `Track 1.1` · `Whole class · 2 min`.
- **Câu lệnh:** `Listen to Track 1.1. Repeat each word and write it in the correct vowel column.`
- **Word Bank (khung viền nét đứt bo góc):** `built · hundreds · long · say · under · space · rock · bridge · lunch · strange` (10 từ).
- **4 cột phân loại có thanh tiêu đề màu nổi bật + ví dụ mẫu điền sẵn (gạch chân, không tính điểm):**
  1. `/eɪ/` — Ví dụ: `place` (đáp án đúng: `say`, `space`, `strange` — 3 từ)
  2. `/ɒ/` — Ví dụ: `hot` (đáp án đúng: `long`, `rock` — 2 từ)
  3. `/ɪ/` — Ví dụ: `quick` (đáp án đúng: `built`, `bridge` — 2 từ)
  4. `/ʌ/` — Ví dụ: `up` (đáp án đúng: `hundreds`, `under`, `lunch` — 3 từ)

### 0.2. Định danh dạng bài & Phạm vi hỗ trợ
- **Type ID chuẩn hóa:** `"classify"` (8 ký tự, thỏa `<= 20` ký tự của schema hiện hành).
- **Kỹ năng hỗ trợ (align Teacher OS):**
  - **Listening** (`s1`–`s4` trên Teacher Composer + `libraryExerciseAllowedTypes("listening")` trên Admin): hiển thị native `<audio controls data-testid="quiz-audio-player">` ngay phía trên phần hướng dẫn và bảng phân loại (khớp bài `Track 1.1`).
  - **Vocabulary** (`v1`): phân loại từ vựng theo chủ đề, loại từ (Noun/Verb/Adj), tiền tố/hậu tố, collocation, register.
  - **Grammar** (`g1`): phân loại thì, động từ đi kèm `to-V` / `V-ing`, danh từ đếm được / không đếm được, giới từ `in / on / at`.
  - **Reading** (`p1`–`p3` trên Teacher Composer + `LIBRARY_READING_TYPES` trên Admin): hoạt động bên trong `QuizReadingSplitLayout` (bài đọc trái, bảng phân loại phải nhờ layout `@container` tự co giãn).
  - **Loại trừ:** Không mở cho **Writing** và **Speaking** (không phải kỹ năng tự chấm câu hỏi rời).
- **Nhãn hiển thị đề xuất (chờ đồng bộ PO & Architect ở Đợt 1):**
  - `QUIZ_TYPE_DISPLAY.classify`:
    - `label`: `"Classify (Drag & Drop)"`
    - `instruction`: `"Drag or tap each word and place it in the correct column. Kéo thả hoặc bấm chọn từng từ rồi đặt vào đúng cột."` *(chỉ làm fallback khi giáo viên để trống `intro`; khi giáo viên nhập hướng dẫn như `"Listen to Track 1.1..."`, ưu tiên hiển thị nguyên văn `intro` đó).*
  - Preset chip trong `assignment-presets.ts` (`SKILLS`): `"Phân loại cột"` (ngắn gọn vừa `ChipFilter`, không vỡ dòng mobile).
  - `TYPE_HINTS.classify`: `"Nghe hoặc đọc các từ trong ngân hàng từ rồi kéo thả (hoặc bấm chọn) vào đúng cột phân loại."`

### 0.3. Năm quy tắc sư phạm bất biến (Pedagogical Invariants)
1. **Tuyệt đối không làm lộ đáp án qua số lượng ô trống (Zero Capacity Spoiling):**
   - Số đáp án đúng mỗi cột có thể lệch nhau (`3-2-2-3`, hoặc thậm chí có cột `0` từ làm cột nhiễu).
   - **Cấm** hiển thị mẫu số chỉ tiêu (`0/3`, `Còn 2 chỗ`), **cấm** vẽ đúng số dòng kẻ `_____` bằng số đáp án của cột, và **cấm** thay đổi `min-height` theo số đáp án đúng của cột.
   - Mọi cột trên cùng một hàng dùng `items-stretch` và cùng `min-height` vùng thả để đồng đều tuyệt đối về thị giác.
2. **Ví dụ mẫu theo cột là tĩnh & tùy chọn (0–1 ví dụ/cột):**
   - Giáo viên có thể nhập hoặc bỏ trống ví dụ cho từng cột (`place`, `hot`, `quick`, `up`).
   - Khi có ví dụ: hiển thị ngay dưới tiêu đề cột với gạch chân nhẹ + nhãn `Ví dụ`, **không kéo thả được**, **không nhận focus chọn như đáp án**, **không tính vào tổng số câu `N`** khi chấm hoặc đếm trên `QuizNavigator`.
3. **Không phân biệt thứ tự từ trong cùng một cột:**
   - Học viên đặt `say` trước `space` hay `space` trước `say` vào cột `/eɪ/` đều được chấm đúng như nhau.
   - Mô hình câu hỏi giữ 1 từ = 1 `AssignmentQuestion` (`stem` = từ/cụm từ cần xếp, `answer` = ID cột `"A"`–`"H"`, `alts` = cột chấp nhận thêm dạng `"B / C"` nếu một từ hợp lệ ở nhiều cột, `explanation` = giải thích từng từ). Khi đặt từ `q` vào cột `"A"`, `answers[q] = "A"`.
4. **Xáo trộn thứ tự Word Bank chống lộ đáp án (Anti-spoil Deterministic Shuffle):**
   - Nếu giáo viên soạn từ theo từng cột trên `ClassifyBoardEditor`, mảng `questions` có nguy cơ xếp theo cụm cột.
   - Trên bề mặt **Take Mode** và **Preview (`mode="preview"`)**, thứ tự chip trong Word Bank **bắt buộc** được xáo trộn bằng **PRNG xác định theo seed** (`attemptId` ở Take; hoặc fingerprint nội dung `title + stems` ở Preview) để:
     - Không bao giờ xếp tuần tự theo cột đáp án;
     - Giữ nguyên vị trí ổn định khi reload trang hoặc khi kéo/gỡ chip từ cột trả về Word Bank;
     - Không gây sai khác hydration SSR/CSR (`seed` thuần từ props).
   - **Khuyến nghị kèm theo cho Backend/Architect:** Khi lưu bài từ `ClassifyBoardEditor` (hoặc khi cấp payload `GET /quiz`), nên chuẩn hóa/xáo trộn thứ tự `questions` hoặc đảm bảo **chip trong Word Bank khi Take KHÔNG hiển thị số thứ tự `1, 2, 3...` lộ ra ngoài** (tránh học viên thấy số `1, 2, 3` nhảy cóc trong ngân hàng từ rồi suy ra cụm đáp án). Nút số `1..N` trên `QuizNavigator` vẫn map ổn định theo `question.q`.
5. **Cô lập tương tác chip khỏi `StudyAnnotationProvider`:**
   - Trong `QuizTakeView` và `AttemptDetailScreen`, `StudyAnnotationProvider` bật cho Reading và Listening (`!isShadowing`).
   - Toàn bộ phần **chip từ & vùng cột phân loại** bên trong `QuizClassifyBoard` **tuyệt đối không** bọc trong `AnnotatableTextSurface`, tránh xung đột giữa bôi đen highlight/tra từ điển nhanh (`QuickDictionaryPopover`) với thao tác `pointerdown`/drag/click chọn chip. Các đoạn **hướng dẫn (`intro`), bài đọc (`passage`), transcript, và văn bản giải thích** vẫn giữ `AnnotatableTextSurface` bình thường.

### 0.4. Hợp đồng ViewModel phía UI (Persistence-Agnostic)
Để UI không bị khóa cứng vào cách lưu metadata ví dụ mẫu (chờ System Architect chốt ở tech-spec), `QuizClassifyBoard` và `ClassifyBoardEditor` chỉ giao tiếp qua ViewModel chuẩn hóa sau:

```ts
export interface ClassifyColumn {
  /** Mã vị trí khớp grader & optionBank: "A" | "B" | ... | "H" */
  id: string;
  /** Chỉ số 0-based (0..7) */
  index: number;
  /** Tiêu đề cột hiển thị, hỗ trợ đầy đủ IPA/Unicode (vd: "/eɪ/", "Countable") */
  label: string;
  /** Ví dụ mẫu tùy chọn của cột (vd: "place"), rỗng nếu không có */
  example?: string;
}

export interface ClassifyWordItem {
  /** Chỉ số câu 0-based trong questions / answers[q] */
  q: number;
  /** Số câu hiển thị 1-based cho Navigator & Review (q + qStart) */
  number: number;
  /** Văn bản từ / cụm từ trên chip */
  text: string;
  /** Giá trị answers[q] đã chuẩn hóa ("A".."H" hoặc "") */
  selectedColumnId: string;
  /** Dữ liệu soi bài — chỉ có ở mode === "review" */
  review?: QuizReviewInfo;
}
```

---

## 1. Hệ thống Token Design v2, Typography IPA & Contrast (Light + Dark)

### 1.1. Nguyên tắc chuyển dịch từ sách giáo trình sang Design v2
- Ảnh giáo trình dùng thanh header xanh dương đậm (`#1D5EA8`) trên giấy trắng. Theo `DESIGN.md` → **Bản chất thương hiệu** & **Don't**: Teacher OS là không gian *"mực và giấy trên nền trắng (shadcn neutral)"*, **tuyệt đối không thêm màu xanh thương hiệu mới hay hard-code hex**; toàn bộ giao diện sử dụng 100% semantic tokens từ `packages/ui/src/styles/globals.css`.
- **Lý do KHÔNG tái dùng màu hổ phách của `SpeakingWordBankCard` (`bg-warn-soft` + `border-reading-highlight-border`):** `SpeakingWordBankCard` là khung tham khảo tĩnh cho bài nói/đọc. Ngược lại, Word Bank của `classify` là **khay thao tác tương tác** (chọn chip, kéo chip, nhận chip thả trả về) — dùng khung nét đứt trung tính (`border-dashed border-input`) vừa đồng nhất trực giác với khung nét đứt trong sách, vừa giữ sắc độ vàng hổ phách (`--warn`) cho đúng vai trò cảnh báo/trạng thái theo `DESIGN.md`.

### 1.2. Bảng ánh xạ Token & Tương phản (WCAG AA / 1.4.11)

| Thành phần UI | Trạng thái | Class Tailwind & Token Design v2 (Light + Dark) | Tỷ lệ tương phản / Ghi chú |
| :--- | :--- | :--- | :--- |
| **Khung Word Bank** (`classify-word-bank`) | Mặc định | `rounded-xl border-[1.5px] border-dashed border-input bg-muted/30 p-3.5 sm:p-4` | `--input` border: **4.73:1** (Light) / **7.63:1** (Dark) ≥ 3:1 (WCAG 1.4.11) |
| **Khung Word Bank** | Đang kéo từ cột đè lên / có chip từ cột đang chọn chờ trả về | `border-primary bg-muted/60 ring-2 ring-primary/25` | Chuyển nền chìm rõ ràng khi nhận thả trả về |
| **Chip từ (Word Bank & trong cột)** | Chờ chọn (`idle`) | `rounded-lg border border-input bg-background text-foreground px-3 py-2 min-h-11 sm:min-h-10 text-sm font-semibold shadow-xs hover:border-primary hover:bg-accent dark:bg-card` | Chữ/nền **17.7:1** (Light) / **14.8:1** (Dark) |
| **Chip từ** | Đang chọn (Click/Tap-to-place hoặc Keyboard) | `border-primary bg-primary text-primary-foreground ring-2 ring-ring ring-offset-2 ring-offset-background shadow-sm` | Chữ/nền **16.5:1** (Light) / **13.2:1** (Dark), khác biệt rõ với `idle` và `hover` (tuân thủ `DESIGN.md` Don't về selection) |
| **Chip từ** | Đang kéo (`dragging` tại nguồn + `DragOverlay` bóng) | Tại nguồn: `opacity-40 scale-[0.98] border-dashed`; Overlay theo con trỏ: `shadow-md ring-2 ring-primary bg-card text-foreground opacity-95 rotate-[1deg] motion-reduce:rotate-0` | Giữ dấu vị trí nguồn để người dùng không bị mất phương hướng |
| **Thẻ cột phân loại** | Mặc định | `flex flex-col rounded-xl border border-border bg-card shadow-xs overflow-hidden` | Card chuẩn Design v2 (`rounded-xl border bg-card`) |
| **Thẻ cột phân loại** | Đang hover kéo vào / có thể đặt chip đang chọn | `border-primary ring-2 ring-primary/30 bg-muted/30` (hover thêm `hover:border-primary/80`) | Phản hồi mục tiêu thả ≥ 3:1 ở cả 2 theme |
| **Thanh tiêu đề cột** *(xem ghi chú Light/Dark)* | Mặc định | Light: `bg-primary text-primary-foreground` <br>Dark: `dark:bg-secondary dark:text-foreground dark:border-b dark:border-border dark:border-t-2 dark:border-t-primary` | Light **16.5:1** (thanh mực đậm sắc nét như bản in sách). Dark **14.1:1** (nền elevated trung tính + vạch nhấn top `2px`, tránh mảng sáng trắng chói mắt trên nền tối) |
| **Hàng Ví dụ mẫu** | Tĩnh (`Ví dụ`) | `border-b border-border/70 bg-muted/30 px-3 py-2 flex items-baseline justify-between gap-2`; chữ ví dụ: `text-sm font-medium text-foreground underline decoration-muted-foreground/70 underline-offset-4`; nhãn `"Ví dụ"`: `text-[11px] font-medium text-muted-foreground shrink-0` | `--muted-foreground` **6.82:1** trên muted (Light) ≥ 4.5:1 |
| **Chip trong Review Mode** *(ngoại lệ chấm điểm)* | `correct` (Đúng) | `border-verdict-correct/60 bg-verdict-correct-soft text-verdict-correct` + `<VerdictIcon verdict="correct" />` | Light **7.13:1**, Dark **11.36:1** — luôn kèm icon `✓` |
| **Chip trong Review Mode** | `wrong` (Sai) | `border-verdict-wrong/60 bg-verdict-wrong-soft text-verdict-wrong` + `<VerdictIcon verdict="wrong" />` + pill sửa `→ {cột đúng}` dùng `text-verdict-correct border-verdict-correct/40 bg-background` | Light **6.47:1**, Dark **7.16:1** — luôn kèm icon `✗` + gạch ngang chữ chọn sai |
| **Chip trong Review Mode** | `skipped` (Bỏ qua) | `border-dashed border-input bg-background text-muted-foreground` + `<VerdictIcon verdict="skipped" />` | Đạt chuẩn `DESIGN.md`: skipped dùng viền đứt trung tính, không thêm màu thứ tư |
| **Cảnh báo mềm trong Editor** | Trùng từ / trùng ví dụ | `rounded-md border border-warn/60 bg-warn-soft px-3 py-2 text-foreground text-xs` + icon `text-warn` | Chữ luôn `text-foreground` để giữ contrast ≥ 4.5:1 ở cả 2 theme |
| **Focus & Motion** | Mọi control tương tác | `focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]`; chuyển trạng thái `transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-[var(--ease-standard)] motion-reduce:transition-none motion-reduce:transform-none` | Tuân thủ 150ms chuẩn `DESIGN.md` và `prefers-reduced-motion` |

### 1.3. Quy tắc Typography cho ký tự phiên âm IPA (`/eɪ/`, `/ɒ/`, `/ɪ/`, `/ʌ/`)
- Tiêu đề cột **bắt buộc** dùng `font-sans font-semibold text-base leading-snug tracking-normal break-words` (**Be Vietnam Pro**), **tuyệt đối KHÔNG** dùng `uppercase` (sẽ biến `/eɪ/` thành `/Eɪ/` hoặc sai dấu phiên âm) và **KHÔNG** ép `font-mono` cho chữ IPA trên tiêu đề cột (dấu trọng âm, nguyên âm mở/tròn môi trong font monospace thường bị hẹp hoặc lệch baseline).
- Chip từ dùng `font-sans font-semibold text-sm leading-snug break-words`, không ép `truncate` một dòng ở các cụm từ dài (Grammar/Vocabulary), bảo đảm xuống dòng tự nhiên trong thẻ cột ở mọi kích thước.
- Chỉ dùng `font-mono tabular-nums` cho bộ đếm số (`Còn 7/10 từ`), ký hiệu mã cột ở trình soạn (`A`, `B`), hoặc số thứ tự câu trên `QuizNavigator` (`1..10`).

---

## 2. Student Take Mode (`QuizClassifyBoard` trong `QuizPaper`)

### 2.1. Tích hợp vào `QuizPaper` & `QuizTakeView`
- **Thay thế khối render trong `QuizPaper` (`packages/ui/src/components/quiz/quiz-paper.tsx`):**
  - Khi một `QuizPart` có `part.typeId === "classify"`:
    - **Không** render `OptionBankList` phía trên (tránh lặp danh sách tiêu đề cột A/B/C/D như một list trắc nghiệm rời).
    - **Không** render danh sách `QuizQuestionItem` từng dòng nối tiếp nhau.
    - Render duy nhất **`<QuizClassifyBoard>`** bên dưới phần `<header>` của part (chứa `part.label` và `instructionHtml` / `displayInstruction`).
  - Đối với **Listening**, `<audio controls data-testid="quiz-audio-player">` ở `QuizPaper` giữ nguyên vị trí ngay trên phần hướng dẫn và `QuizClassifyBoard`, giúp học viên bấm Play `Track 1.1` rồi kéo/xếp từ ngay bên dưới.
  - Đối với **đề gộp nhiều phần** (ví dụ `GroupCard` trong Admin Multi-part Test hoặc đề có kèm phần Writing `#574`), `QuizClassifyBoard` là một `section` độc lập theo đúng `part.id`, chia sẻ chung `answers: Record<number, string>` và `currentQuestion: number | null` với `QuizPaper` và `QuizNavigator`.
- **Độ rộng khung chứa (`QuizTakeView` & `AttemptDetailScreen`):**
  - Các bài thường đang dùng `max-w-[720px]`. Với đề có `3–4` cột (hoặc tối đa `8` cột), `720px` chia 4 cột chỉ còn ~155px/cột.
  - **Đề xuất:** Khi đề không ở chế độ split-pane Reading (`!splitPane`) và có ít nhất 1 part `typeId === "classify"`, nới container `<main>` của `QuizTakeView` và `AttemptDetailScreen` lên **`max-w-[960px]`** (đã có tiền lệ dùng `max-w-[960px]` cho `shadowing` tại `$attemptId.tsx:450` và `max-w-6xl` tại `quiz-take-view.tsx:1057`).
  - Bản thân `QuizClassifyBoard` vẫn dùng `@container` nên khi đặt trong `QuizReadingSplitLayout` (cột phải ~`640px` trên 1440px) hoặc `PromptPreviewPanel` (`360px`–`392px`), lưới cột tự co về 2 hoặc 3 cột một cách an toàn.

### 2.2. Wireframe Desktop (`1440×900` — Student Take Mode)

```text
+--------------------------------------------------------------------------------------------------+
| [< Quay lại]   4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/                        [Đã lưu]   [Nộp bài]  [☀] |  <- QuizRuntimeHeader (h-14)
+--------------------------------------------------------------------------------------------------+
|                                                                                                  |
|   LISTENING · ELEMENTARY                                                                         |
|   +------------------------------------------------------------------------------------------+   |
|   | ▶  0:14 / 1:45  ━━━━━━━━●─────────────────────────────────────────────   🔊  1x  ⋮        |   |  <- <audio controls> (Track 1.1)
|   +------------------------------------------------------------------------------------------+   |
|                                                                                                  |
|   Questions 1–10                                                                                 |
|   Listen to Track 1.1. Repeat each word and write it in the correct vowel column.                |
|                                                                                                  |
|   +- - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -+  |
|   | Ngân hàng từ   [Còn 7/10 từ]                                                [↺ Đặt lại]    |  |  <- Word Bank (border-dashed)
|   | ┌─ Đang chọn: "built" — bấm vào cột đích để đặt ────────────────────────── [Bỏ chọn] ──┐   |  |  <- Selection Banner (chỉ hiện
|   |                                                                                           |  |     khi đã bấm chọn 1 chip)
|   |  [⋮⋮ hundreds]  [⋮⋮ long]  [⋮⋮ say]  [⋮⋮ under]  [[⋮⋮ built]]  [⋮⋮ rock]  [⋮⋮ lunch]       |  |  <- Chip đang chọn: bg-primary
|   + - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - +  |     + ring-2
|                                                                                                  |
|   +--------------------+  +--------------------+  +--------------------+  +--------------------+ |
|   |        /eɪ/        |  |        /ɒ/         |  |        /ɪ/         |  |        /ʌ/         | |  <- Column Header (bg-primary)
|   +--------------------+  +--------------------+  +--------------------+  +--------------------+ |
|   | place       Ví dụ  |  | hot         Ví dụ  |  | quick       Ví dụ  |  | up          Ví dụ  | |  <- Optional Example Row
|   +--------------------+  +--------------------+  +--------------------+  +--------------------+ |
|   | ┌────────────────┐ |  | +- - - - - - - - + |  | ┌────────────────┐ |  | +- - - - - - - - + | |
|   | │ ⋮⋮ space     × │ |  | | + Đặt "built"  | |  | │ ⋮⋮ bridge    × │ |  | | + Đặt "built"  | | |  <- Đặt nhanh khi đang chọn chip
|   | └────────────────┘ |  | |   vào /ɒ/      | |  | └────────────────┘ |  | |   vào /ʌ/      | | |
|   | ┌────────────────┐ |  | +- - - - - - - - + |  | +- - - - - - - - + |  | +- - - - - - - - + | |
|   | │ ⋮⋮ strange   × │ |  |                    |  | | + Đặt "built"  | |  |                    | |  <- Equal height (items-stretch)
|   | └────────────────┘ |  |                    |  | |   vào /ɪ/      | |  |                    | |     KHÔNG lộ tổng số đáp án!
|   | +- - - - - - - - + |  |                    |  | +- - - - - - - - + |  |                    | |
|   | | + Đặt vào đây  | |  |                    |  |                    |  |                    | |
|   | +- - - - - - - - + |  |                    |  |                    |  |                    | |
|   +--------------------+  +--------------------+  +--------------------+  +--------------------+ |
|                                                                                                  |
+--------------------------------------------------------------------------------------------------+
| Đã trả lời 3/10 câu                                                                              |  <- QuizNavigator (sticky bottom)
| [ 1 ] [ 2 ] [ 3 ] [ 4 ] [ 5 ] [ 6 ] [ 7 ] [ 8 ] [ 9 ] [10 ]                                      |
+--------------------------------------------------------------------------------------------------+
```

### 2.3. Giải phẫu từng khối & mọi trạng thái (Student Take Mode)

#### A. Khối Word Bank (`data-testid="classify-word-bank"`)
- **Hàng tiêu đề trên cùng:**
  - Trái: nhãn `"Ngân hàng từ"` (`font-semibold text-xs text-muted-foreground`) + badge đếm tiến độ tĩnh `Còn {unplacedCount}/{totalCount} từ` (`rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground`, gắn `aria-hidden="true"` để không lẫn vào accessible name).
  - Phải: nút ghost **`Đặt lại`** (`RotateCcw`, `size="sm"`), **chỉ hiển thị khi `placedCount > 0`**. Nếu `placedCount >= 3`, bấm `Đặt lại` hỏi `window.confirm("Trả toàn bộ các từ đã xếp về ngân hàng từ?")` trước khi xóa toàn bộ câu trả lời của part hiện tại; nếu `< 3` từ thì trả ngay.
- **Dải thông báo đang chọn (`data-testid="classify-selection-banner"`):**
  - Chỉ hiển thị khi có `selectedWordQ !== null`.
  - Nội dung:
    - Nếu từ đang nằm ở Word Bank: `Đang chọn “{word}” — bấm vào cột đích để đặt (hoặc phím 1–{K})` + nút `Bỏ chọn`.
    - Nếu từ đang nằm trong một cột (đang muốn chuyển cột hoặc trả về): `Đang chuyển “{word}” từ {colLabel} — bấm cột khác hoặc bấm vào Ngân hàng từ để trả về` + nút `Bỏ chọn`.
- **Danh sách chip chưa xếp (`flex flex-wrap gap-2`):**
  - Hiển thị theo **thứ tự xáo trộn ổn định** (xem §0.3.4).
  - Mỗi chip là `<button type="button">` (không lồng nút con), gồm `<GripVertical aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />` + văn bản từ (`<span>`). **Không** gắn số `#1`, `#2` trên chip ở Take Mode để tránh spoil nhóm từ soạn cùng cột.
  - Khi chip đang được focus từ `QuizNavigator` (`currentQuestion === item.q`), chip nhận thêm `ring-2 ring-primary ring-offset-2` trong ~1.5s hoặc khi `currentQuestion` khớp để học viên nhận ra ngay vị trí từ (kể cả từ đã đặt vào cột).
- **Trạng thái rỗng khi đã xếp hết từ (`unplacedItems.length === 0`):**
  - Khung Word Bank vẫn giữ nguyên diện mạo dashed gọn (`min-h-[56px]`), hiển thị:
    `<CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-success" />` + **`Đã xếp hết các từ ({total}/{total})`** + dòng phụ `text-xs text-muted-foreground`: *"Bấm × trên từng từ hoặc kéo thả về đây để điều chỉnh."*
- **Trạng thái nhận thả / bấm trả về Word Bank:**
  - Khi đang kéo một chip từ cột bay qua Word Bank, hoặc khi `selectedWordQ` là một chip đang nằm trong cột:
    - Khung Word Bank đổi sang `border-primary bg-muted/60 ring-2 ring-primary/25`.
    - Nếu là chạm chọn (`selectedWordQ` từ cột), hiện thêm nút/vùng bấm rõ ràng ở cuối Word Bank: `Trả “{word}” về ngân hàng từ`.

#### B. Lưới các cột phân loại (`data-testid="classify-columns"`)
- Mỗi cột là `<section role="region" aria-labelledby={headerId}>` nằm trong CSS Grid `@container` (quy tắc chia cột xem §5). Tất cả thẻ cột đặt `items-stretch` nên chiều cao luôn bằng nhau theo cột cao nhất của hàng.
- **1. Thanh tiêu đề cột (`data-testid="classify-col-header-{colId}"`):**
  - Hiển thị chữ `col.label` (`text-center font-sans font-semibold text-base leading-snug break-words`).
  - Không hiển thị chữ cái định danh `A/B/C/D` thô phía trước nếu không thuộc nội dung cột (vì sách chỉ ghi `/eɪ/`, `/ɒ/`, `/ɪ/`, `/ʌ/`); chỉ bổ sung chỉ số bàn phím tinh tế `sr-only` (hoặc hint nhỏ góc phải khi đang có chip được chọn, vd `1`..`4` dạng `font-mono text-[10px] opacity-75`, ẩn khi bình thường).
  - Nếu cột đã có từ được học viên xếp vào (`placedInCol.length > 0`), có thể hiện pill đếm nhẹ `aria-hidden="true"` ví dụ `2` (KHÔNG bao giờ viết `2/3`).
- **2. Hàng ví dụ mẫu tùy chọn (`data-testid="classify-col-example-{colId}"`):**
  - Chỉ render nếu `col.example?.trim()` khác rỗng.
  - Cấu trúc: chữ ví dụ gạch chân (`underline decoration-muted-foreground/70 underline-offset-4 font-medium text-sm`) ở bên trái + nhãn `Ví dụ` (`text-[11px] font-medium text-muted-foreground`) ở bên phải.
  - Không có `draggable`, không có `tabIndex`, không có nút `×`.
- **3. Vùng thả và danh sách chip đã đặt (`data-testid="classify-col-dropzone-{colId}"`):**
  - `min-h-[144px] sm:min-h-[168px] flex-1 p-2.5 flex flex-col gap-2` (đảm bảo vùng chạm rộng và bằng nhau giữa mọi cột kể cả cột rỗng).
  - **Khi cột chưa có chip nào đặt vào:**
    - Nếu `selectedWordQ === null`: hiển thị khung gợi ý chìm `rounded-lg border border-dashed border-border/80 flex-1 min-h-[104px] flex items-center justify-center p-3 text-center text-xs text-muted-foreground`: *"Kéo từ vào đây"*.
    - Nếu `selectedWordQ !== null` (học viên đang chọn một từ): hiển thị nút phủ trọn vùng thả (`min-h-[104px] w-full rounded-lg border border-dashed border-primary bg-muted/40 p-3 text-xs font-medium text-foreground hover:bg-muted/70`): **`+ Đặt “{selectedWordText}” vào {col.label}`**.
  - **Khi cột đã có chip (`placedInCol.length > 0`):**
    - Render `<ul className="flex flex-col gap-1.5">` các chip đã đặt.
    - Mỗi `<li className="flex items-stretch gap-1">`:
      - **Nút chip chính (`<button type="button">`):** `flex-1 min-w-0 min-h-10 flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-left text-sm font-semibold` (hỗ trợ kéo để chuyển cột khác HOẶC bấm để chọn chuyển cột/trả về Word Bank; trạng thái chọn chuyển dùng đúng token Selected `bg-primary text-primary-foreground`).
      - **Nút gỡ nhanh `×` (`<button type="button">` đặt làm sibling, TUYỆT ĐỐI KHÔNG lồng trong nút chip):** `size-10 shrink-0 inline-flex items-center justify-center rounded-lg border border-input bg-background text-muted-foreground hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive`, `aria-label="Gỡ từ ${item.text} khỏi cột ${col.label}"`.
    - Nếu `selectedWordQ !== null` và `selectedWord` **chưa** nằm trong cột này, hiện thêm nút gọn ở đáy vùng thả: `+ Đặt “{selectedWordText}” vào đây`.

### 2.4. Ma trận tương tác hai phương thức (Dual-Mode Interaction)

| Thao tác người dùng | Trạng thái trước | Hành vi & Trạng thái sau |
| :--- | :--- | :--- |
| **Kéo từ Word Bank → thả vào Cột X** | `answers[q] = ""` | Gọi `onAnswer(q, "X")`; chip biến mất khỏi Word Bank và xuất hiện ở Cột X; clear `selectedWordQ`; phát announcement `aria-live`. |
| **Kéo từ Cột X → thả vào Cột Y** | `answers[q] = "X"` | Gọi `onAnswer(q, "Y")`; chip rời Cột X sang Cột Y; nếu thả lại chính Cột X → giữ nguyên (no-op). |
| **Kéo từ Cột X → thả về Word Bank** | `answers[q] = "X"` | Gọi `onAnswer(q, "")`; chip quay về đúng vị trí ổn định trong Word Bank (theo thứ tự shuffle ban đầu). |
| **Kéo thả ra ngoài vùng hợp lệ** | Bất kỳ | Hủy kéo, chip quay lại vị trí gốc mượt (`150ms`), giữ nguyên `answers`. |
| **Bấm vào chip ở Word Bank (chạm/click)** | `selectedWordQ = null` | Đặt `selectedWordQ = item.q`; hiện `classify-selection-banner`; các cột hiện nút `+ Đặt “{word}” vào ...`. |
| **Bấm lại đúng chip đang chọn** | `selectedWordQ = item.q` | Bỏ chọn (`selectedWordQ = null`). |
| **Bấm chip khác khi đang chọn một chip** | `selectedWordQ = itemA.q` | Chuyển chọn sang `itemB.q`. |
| **Bấm vào Cột X khi đang chọn chip** | `selectedWordQ = item.q` | Đặt từ vào Cột X (`onAnswer(q, colId)`), tự động bỏ chọn (`selectedWordQ = null`), chuyển focus sang chip vừa đặt trong Cột X (hoặc chip kế tiếp hợp lý — xem §6.2). |
| **Bấm chip đã đặt ở Cột X** | `selectedWordQ = null` | Chọn chip đó để di chuyển (`selectedWordQ = item.q`); cho phép bấm sang Cột Y để chuyển hoặc bấm vùng Word Bank để trả về. |
| **Bấm nút `×` trên chip trong Cột X** | `answers[q] = "X"` | Gọi `onAnswer(q, "")` tức thì; nếu đang chọn chính chip đó thì reset `selectedWordQ = null`; phát `aria-live` *"Đã gỡ {word} về ngân hàng từ"*. |

> **Lưu ý kỹ thuật cho Developer (Mobile Touch Drag vs Scroll):**  
> Khi dùng Pointer Events / `@dnd-kit` trên thiết bị cảm ứng (`375×812`, `768×1024`), **bắt buộc** cấu hình delay/distance hợp lý (ví dụ `PointerSensor` với `activationConstraint: { distance: 6 }` cho chuột và `TouchSensor` với `activationConstraint: { delay: 180, tolerance: 6 }` cho cảm ứng) hoặc ưu tiên cơ chế tap-to-place tức thì (0ms delay), để vuốt cuộn trang trên điện thoại **không bao giờ bị kéo nhầm chip**.

### 2.5. Liên kết với `QuizNavigator`
- Mỗi chip từ (dù đang ở Word Bank hay đã đặt vào Cột) mang `id={questionAnchorId(item.q)}` (`quiz-q-${item.q + 1}`) và `data-question={item.q}`, cùng class `scroll-mt-44 sm:scroll-mt-24` (bù chiều cao header `56px` + sticky Word Bank trên mobile).
- **Trạng thái trên `QuizNavigator`:**
  - `answers[q]` rỗng → nút số chưa trả lời (`border-border bg-background`).
  - `answers[q]` là `"A"`..`"H"` → nút số đã trả lời (`bg-primary text-primary-foreground`).
  - Hàng progress vẫn đếm chuẩn `Đã trả lời X/N câu`.
- **Khi bấm nút số `k` trên `QuizNavigator`:**
  - `scrollToQuestion(k - 1)` cuộn tới đúng chip tương ứng (dù đang ở Word Bank hay ở trong Cột) và focus vào chip đó.
  - Chip khớp `currentQuestion === item.q` hiển thị viền nhấn `ring-2 ring-primary ring-offset-2` và badge nhỏ `#k` tạm thời (`font-mono text-[10px]`) để học viên thấy ngay mình vừa nhảy tới từ nào mà không cần đánh số toàn bộ Word Bank từ đầu.

---

## 3. Student Review Mode, Summary (`AttemptCompactList`) & Teacher Grading (`AutoSubmissionView`)

### 3.1. Wireframe Desktop (`1440×900` — Student Review Mode)

```text
+--------------------------------------------------------------------------------------------------+
| [← Trang chủ]  [< Kết quả]   4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/                             [☀] |
+--------------------------------------------------------------------------------------------------+
|   LISTENING · ELEMENTARY                                                                         |
|   [▶ 0:00 / 1:45 Audio Player]                                                                   |
|   ▼ Transcript bài nghe  (chi tiết bấm Dẫn chứng từ Giải thích sẽ cuộn & tô sáng tại đây)        |
|                                                                                                  |
|   +------------------------------------------------------------------------------------------+   |
|   | [✓ Đúng 7]  [✗ Sai 2]  [— Bỏ qua 1]          Chế độ xem: ( Bài làm của bạn ) | Đáp án chuẩn | |
|   +------------------------------------------------------------------------------------------+   |
|                                                                                                  |
|   +- - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -+  |
|   | Từ chưa xếp (1)                                                                           |  |  <- Ẩn khối này nếu skipped == 0
|   | [— #5 under  → /ʌ/]                                                                       |  |
|   + - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - +  |
|                                                                                                  |
|   +--------------------+  +--------------------+  +--------------------+  +--------------------+ |
|   |        /eɪ/        |  |        /ɒ/         |  |        /ɪ/         |  |        /ʌ/         | |
|   +--------------------+  +--------------------+  +--------------------+  +--------------------+ |
|   | place       Ví dụ  |  | hot         Ví dụ  |  | quick       Ví dụ  |  | up          Ví dụ  | |
|   +--------------------+  +--------------------+  +--------------------+  +--------------------+ |
|   | ┌────────────────┐ |  | ┌────────────────┐ |  | ┌────────────────┐ |  | ┌────────────────┐ | |
|   | │ ✓ #4 say       │ |  | │ ✓ #3 long      │ |  | │ ✓ #1 built     │ |  | │ ✓ #2 hundreds  │ | |
|   | └────────────────┘ |  | └────────────────┘ |  | └────────────────┘ |  | └────────────────┘ | |
|   | ┌────────────────┐ |  | ┌────────────────┐ |  | ┌────────────────┐ |  | ┌────────────────┐ | |
|   | │ ✓ #6 space     │ |  | │ ✓ #7 rock      │ |  | │ ✓ #8 bridge    │ |  | │ ✓ #9 lunch     │ | |
|   | └────────────────┘ |  | └────────────────┘ |  | └────────────────┘ |  | └────────────────┘ | |
|   |                    |  | ┌────────────────┐ |  |                    |  |                    | |
|   |                    |  | │ ✗ #10 ~strange~│ |  |                    |  |                    | |
|   |                    |  | │   → /eɪ/       │ |  |                    |  |                    | |
|   |                    |  | └────────────────┘ |  |                    |  |                    | |
|   +--------------------+  +--------------------+  +--------------------+  +--------------------+ |
|                                                                                                  |
|   Giải thích chi tiết                                                                            |  |  <- Chỉ hiện khi có câu có
|   ┌──────────────────────────────────────────────────────────────────────────────────────────┐   |     explanation / đang sinh AI
|   │ #10. strange  [✗ /ɒ/]   Đáp án: /eɪ/                                                     │   |
|   │ ▶ Giải thích: "strange" có nguyên âm đôi /eɪ/, cùng nhóm với "place", "say", "space".    │   |  <- QuizExplanationDisclosure
|   └──────────────────────────────────────────────────────────────────────────────────────────┘   |     (tái dùng hoàn toàn)
+--------------------------------------------------------------------------------------------------+
| Đúng 7 câu · Sai 2 · Bỏ qua 1                                                                    |  <- QuizNavigator mode="review"
| [1✓] [2✓] [3✓] [4✓] [5—] [6✓] [7✓] [8✓] [9✓] [10✗]                                              |
+--------------------------------------------------------------------------------------------------+
```

### 3.2. Chi tiết màn Review (`QuizClassifyBoard mode="review"`)
1. **Thanh tổng hợp & chuyển góc nhìn (`data-testid="classify-review-summary"`):**
   - Trái: đếm tổng hợp theo part: `✓ Đúng X · ✗ Sai Y · — Bỏ qua Z` dùng `VerdictIcon` + `VERDICT_TEXT_CLASSES`.
   - Phải: Segmented control (`role="tablist"` hoặc `role="group"` theo `DESIGN.md`):
     - Tab 1 (mặc định): **`Bài làm của bạn`** (tự đổi nhãn thành **`Bài làm của học viên`** khi dùng trên `AutoSubmissionView` — nhận biết qua prop `perspective="teacher"` hoặc `answerLabel === "Học viên trả lời"`).
     - Tab 2: **`Đáp án chuẩn`** — gom toàn bộ `N` từ vào đúng cột đáp án chuẩn (`key`) để học viên nhìn thấy bức tranh hoàn chỉnh từng nhóm âm/ngữ pháp. Mỗi chip ở tab `Đáp án chuẩn` giữ nhãn trạng thái nhỏ bên cạnh (`✓` nếu học viên đã xếp đúng vào cột này, `✗ từng xếp ở /ɒ/` nếu xếp nhầm cột khác, `— chưa xếp` nếu bỏ qua).
2. **Hiển thị từng chip ở tab `Bài làm của bạn`:**
   - **Đúng (`verdict === "correct"`):**
     - Class: `border-verdict-correct/60 bg-verdict-correct-soft text-verdict-correct`.
     - Nội dung: `<VerdictIcon verdict="correct" />` + `#number` (`font-mono text-[11px] opacity-80`) + `{word}`.
   - **Sai (`verdict === "wrong"`):**
     - Class: `border-verdict-wrong/60 bg-verdict-wrong-soft text-verdict-wrong`.
     - Nội dung: `<VerdictIcon verdict="wrong" />` + `#number` + `<span className="line-through">{word}</span>` + pill sửa trực tiếp **`→ {correctColLabel}`** (`rounded border border-verdict-correct/40 bg-background px-1.5 py-0.5 text-xs font-semibold text-verdict-correct no-underline`; nếu có `alts` cột hợp lệ khác thì hiển thị `→ /eɪ/ hoặc /ɪ/`).
   - **Bỏ qua (`verdict === "skipped"`):**
     - Gom vào dải **`Từ chưa xếp ({skippedCount})`** (`rounded-xl border border-dashed border-input bg-muted/30 p-3`) đặt ngay phía trên lưới cột (ẩn hoàn toàn khi `skippedCount === 0`).
     - Mỗi chip bỏ qua: `border-dashed border-input bg-background text-muted-foreground` + `<VerdictIcon verdict="skipped" />` + `#number` + `{word}` + pill **`→ {correctColLabel}`** (`text-verdict-correct font-semibold`).
3. **Khối Giải thích & Dẫn chứng AI (`data-testid="classify-review-explanations"`):**
   - Chỉ render khi có ít nhất 1 từ mang `explanation` khác rỗng hoặc `explanationGenerating === true`.
   - Hiển thị danh sách thẻ gọn (`rounded-md border px-3 py-2.5`) với viền trái `VERDICT_BLOCK_CLASSES[verdict]` — thứ tự theo số câu `1..N`:
     - Hàng đầu: **`{item.number}. {item.text}`** + `<QuizReviewChip>` (chứa tên cột học viên chọn thay cho chữ `"A"` thô — xem §3.3) + dòng `Đáp án: {correctColLabel}` (`text-verdict-correct`).
     - Phần thân: tái dùng nguyên vẹn `<QuizExplanationDisclosure>` từ `quiz-review-item.tsx`, hỗ trợ đầy đủ rich-text và nút dẫn chứng `"Dẫn chứng"` bấm cuộn tới `TranscriptBody` / `Passage` (`#1244`).
   - Nhấn vào một chip trên bảng hoặc nhấn nút số `k` trên `QuizNavigator` sẽ highlight chip đó (`outline-2 outline-primary outline-offset-2`) đồng thời highlight dòng giải thích tương ứng nếu có.

### 3.3. Nâng cấp `AttemptCompactList` (Summary, Preview Simulation & Grading)
Hiện tại `AttemptCompactList` (`packages/ui/src/components/quiz/attempt-compact-list.tsx`) render mỗi dòng dạng:
`{index + 1}  [✓/✗] {item.answer ?? "—"}   Đáp án: {item.key}`

Nếu không xử lý riêng cho `classify`, học viên và giáo viên sẽ chỉ thấy `1  ✗ B   Đáp án: C` — **rất khó hiểu** vì không biết từ nào là câu 1 và cột B/C tên gì.

- **Thiết kế hiển thị mới cho `AttemptCompactList` khi item có ngữ cảnh `classify` (từ `stem` + map `columnLabels`):**
  - Mở rộng `QuizAttemptItem` (hoặc prop/field optional tương thích ngược hoàn toàn với đề không phải `classify`): thêm metadata hiển thị optional như `stem?: string`, `answerDisplay?: string | null`, `keyDisplay?: string` (hoặc resolve từ metadata part/columns đi kèm `QuizAttemptSummary` / `PreviewQuizSimulation` / `AutoSubmissionView`).
  - **Bố cục từng hàng `<li>` cho `classify`:**
    ```text
    [ 1 ]  built       [✓ /ɪ/]                    Đáp án: /ɪ/
    [10 ]  strange     [✗ ~/ɒ/~]                  Đáp án: /eɪ/
    [ 5 ]  under       [— Chưa xếp]               Đáp án: /ʌ/
    ```
  - **Chi tiết CSS & Responsive trên hàng `<li>` (`AutoSubmissionView` aside `320px` & mobile `375px`):**
    - Hàng chuyển sang `flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 py-2.5 text-sm`:
      - Nhóm trái (`flex min-w-0 flex-1 items-baseline gap-2.5`):
        - Số câu: `w-5 shrink-0 text-right font-mono text-xs text-muted-foreground tabular-nums`
        - Từ: `font-semibold text-foreground break-words` (`{word}`)
        - Verdict + cột đã chọn: `inline-flex items-center gap-1 font-medium {VERDICT_TEXT_CLASSES[verdict]}` (gạch ngang nếu `wrong`), hiển thị `{chosenColumnLabel}` hoặc `"Chưa xếp"` khi `answer === null`.
      - Nhóm phải (`font-sans text-[13px] font-medium text-verdict-correct break-words`):
        - `Đáp án: {correctColumnLabel}` (nếu có nhiều cột hợp lệ ở `alts`, nối bằng ` / ` như `/eɪ/ / /ɪ/`). Dùng `font-sans` thay vì `font-mono` cho nhãn cột IPA để hiển thị chuẩn xác.
  - **Tính tương thích ngược:** Khi item không phải `classify` (không có `stem`/`keyDisplay`), `AttemptCompactList` giữ nguyên 100% DOM và class hiện tại để không ảnh hưởng bất kỳ E2E hay unit test cũ nào.

### 3.4. Quy tắc `AttemptScoreCard`
- `AttemptScoreCard` giữ nguyên đếm `correctCount / totalCount` (`Câu đúng`, `Câu sai`, `Câu bỏ qua`).
- **Đề xuất:** Khi toàn bộ bài làm là `classify` thuần (không phải bài thi IELTS Reading/Listening chuẩn), **ẩn ước tính Band IELTS** (`ieltsBand = null`, tương tự quy tắc đã áp dụng cho `shadowing` tại `attempt/$attemptId.tsx:288` và `auto-submission-view.tsx:348`), vì bài tập phân loại âm/từ vựng lớp Giao tiếp không quy đổi sang thang Band 9.0.

---

## 4. Teacher Composer (`ClassifyBoardEditor`), Preview & Admin

### 4.1. Kiến trúc gắn kết dùng chung (`QuestionKeyEditor`)
- Tương tự nhánh `isMcqMany ? <McqManyEditor /> : <AnswerKeyGrid />` trong `packages/ui/src/components/assignments/editor/question-key-editor.tsx`, bổ sung nhánh:
  ```tsx
  isClassify ? <ClassifyBoardEditor ... /> : isMcqMany ? <McqManyEditor /> : <AnswerKeyGrid />
  ```
- **Lợi ích kiến trúc:** Một component **`ClassifyBoardEditor`** duy nhất sẽ phục vụ đồng bộ:
  1. **Teacher Composer** (`PromptComposer` tại `/assignments/new` và chỉnh sửa `/assignments/new?promptId=...`)
  2. **Admin Exercise Editor** (`LibraryExerciseEditor` trong `apps/admin`)
  3. **Admin Multi-part Group Editor** (`GroupCard` trong `apps/admin`, cả tab `Hướng dẫn` với `view="intro"` và tab `Câu hỏi` với `view="questions"`)
- Khi `typeId === "classify"`, **không** render rời rạc `OptionBankEditor`, `AnswerKeyGrid` hay `BulkKeyPastePanel` ở bên dưới — toàn bộ cột + ví dụ + danh sách từ + giải thích được quản lý trực tiếp ngay trên bảng cột trực quan giống sách.

### 4.2. Wireframe Desktop (`ClassifyBoardEditor`)

```text
+--------------------------------------------------------------------------------------------------+
| Câu hỏi và đáp án đúng                                                                           |
| Đáp án đúng chỉ dùng để chấm tự động; học viên không thấy.                                       |
|                                                                                                  |
| [Chèn câu lệnh chuẩn]                                                                            |
| Hướng dẫn đề                                                                                     |
| +----------------------------------------------------------------------------------------------+ |
| | Listen to Track 1.1. Repeat each word and write it in the correct vowel column.              | |
| +----------------------------------------------------------------------------------------------+ |
|                                                                                                  |
| 4/8 cột · 10/40 từ · Hỗ trợ ký tự phiên âm IPA (/eɪ/, /ɒ/, /ɪ/, /ʌ/)                [+ Thêm cột] |
|                                                                                                  |
| +-------------------------+  +-------------------------+  +-------------------------+  +-------+ |
| | [A] [/eɪ/      ] [←][→] |  | [B] [/ɒ/       ] [←][→] |  | [C] [/ɪ/       ] [←][→] |  | [D] … | |
| |                     [🗑] |  |                     [🗑] |  |                     [🗑] |  |       | |
| | Ví dụ: [place         ] |  | Ví dụ: [hot           ] |  | Ví dụ: [quick         ] |  |       | |
| +-------------------------+  +-------------------------+  +-------------------------+  +-------+ |
| | 3 từ                    |  | 2 từ                    |  | 2 từ                    |  |       | |
| | ┌─────────────────────┐ |  | ┌─────────────────────┐ |  | ┌─────────────────────┐ |  |       | |
| | │ say        [▾] [×]  │ |  | │ long       [▾] [×]  │ |  | │ built      [▾] [×]  │ |  |       | |
| | │ space      [▾] [×]  │ |  | │ rock       [▾] [×]  │ |  | │ bridge     [▾] [×]  │ |  |       | |
| | │ strange    [▾] [×]  │ |  | └─────────────────────┘ |  | └─────────────────────┘ |  |       | |
| | │  ├ Chuyển cột: [/eɪ/▾]│  | ┌─────────────────────┐ |  | ┌─────────────────────┐ |  |       | |
| | │  ├ Cột nhận thêm:   │ |  | │ + Thêm/dán từ… [⏎]  │ |  | │ + Thêm/dán từ… [⏎]  │ |  |       | |
| | │  │ ☐ /ɒ/ ☐ /ɪ/ ☐ /ʌ/│ |  | └─────────────────────┘ |  | └─────────────────────┘ |  |       | |
| | │  └ Giải thích: [RTE]│ |  |                         |  |                         |  |       | |
| | └─────────────────────┘ |  |                         |  |                         |  |       | |
| | ┌─────────────────────┐ |  |                         |  |                         |  |       | |
| | │ + Thêm/dán từ… [⏎]  │ |  |                         |  |                         |  |       | |
| | └─────────────────────┘ |  |                         |  |                         |  |       | |
| +-------------------------+  +-------------------------+  +-------------------------+  +-------+ |
|  ℹ Khi học viên làm bài, toàn bộ từ sẽ được gộp vào Ngân hàng từ và xáo trộn ngẫu nhiên.         |
+--------------------------------------------------------------------------------------------------+
```

### 4.3. Chi tiết các control trong `ClassifyBoardEditor`
1. **Thanh tóm tắt & hành động (`data-testid="classify-editor-summary"`):**
   - Hiển thị `{columns.length}/{maxColumns} cột · {totalWords}/{maxQuestions} từ` (`maxColumns = 8`, `maxQuestions = 40`, tôn trọng `maxQuestions` truyền từ `GroupCard` trong bài nhiều phần).
   - Nút **`+ Thêm cột`** (`Button size="sm" variant="secondary"`, disabled khi đạt `8` cột kèm chú thích `"Tối đa 8 cột"`).
2. **Thẻ từng cột (`data-testid="classify-editor-col-{colId}"`):**
   - **Header cấu hình cột:**
     - Nhãn vị trí monospace `A`..`H` (`font-mono text-xs bg-muted px-1.5 py-0.5 rounded`).
     - `<Input>` tiêu đề cột: `aria-label="Tên cột {index + 1}"`, `placeholder="Tên cột, vd: /eɪ/ hoặc Danh từ"`, `maxLength={100}`.
     - Nút di chuyển trái/phải (`←` / `→`): hoán đổi vị trí cột và **tự động ánh xạ lại** `answer` + `alts` của mọi từ đang gắn với 2 cột đó (tránh lỗi lệch đáp án như `removeBankRow` trong `option-bank-editor.tsx`).
     - Nút xóa cột (`Trash2`, `aria-label="Xóa cột {label || index + 1}"`): khóa (`disabled`) khi chỉ còn `2` cột. Nếu cột đang rỗng (0 từ) thì xóa ngay và remap các cột phía sau; nếu cột đang có `>= 1` từ, hiện xác nhận inline ngay trong thẻ cột (*"Cột đang có K từ. Xóa cột sẽ xóa các từ này — hãy chuyển cột trước nếu muốn giữ."* + `Xóa cột & K từ` / `Hủy`).
   - **Ô Ví dụ mẫu (tùy chọn):**
     - `<Input>` gọn gàng: nhãn/aria-label `Ví dụ cột {index + 1}`, `placeholder="Ví dụ mẫu (tuỳ chọn), vd: place"`, `maxLength={100}`.
   - **Danh sách từ thuộc cột:**
     - Header phụ nhỏ: `{colWords.length} từ`.
     - Mỗi dòng từ:
       - `<Input>` sửa nhanh nội dung từ trực tiếp (`maxLength={200}`, `aria-label="Từ {wordIndex + 1} trong cột {colLabel}"`).
       - Badge trạng thái nhỏ (khi đóng drawer): `+N cột phụ` (nếu có `alts`), chấm xanh/chữ `Có giải thích` (nếu có `explanation`).
       - Nút mở chi tiết (`ChevronDown` với `aria-expanded`, `aria-label="Tùy chọn từ {word}"`) mở drawer inline bên dưới:
         - **Chuyển sang cột khác (`<Select>`):** liệt kê `A · /eɪ/`, `B · /ɒ/`... cho phép đổi đáp án đúng của từ sang cột khác tức thì (1 thao tác khi nhập nhầm cột).
         - **Cột chấp nhận thêm (`alts`):** nhóm checkbox các cột còn lại (tự serialize thành `"B / C"` chuẩn `ALT_SEPARATOR`, và tự remap khi đổi chỗ/xóa cột).
         - **Giải thích đáp án:** `<RichTextEditor contentClassName="[&_.ProseMirror]:min-h-14" />` (hiển thị khi `showExplanation` = `true`).
       - Nút xóa từ (`×`, `aria-label="Xóa từ {word}"`).
   - **Ô thêm nhanh & dán hàng loạt ngay đáy cột (`data-testid="classify-editor-add-{colId}"`):**
     - `<Input>` với placeholder `"Thêm từ hoặc dán danh sách (Enter)…"` + nút `+`.
     - Nhấn `Enter` thêm 1 từ và giữ focus tại ô nhập để giáo viên gõ liên tục (`say` ⏎ `space` ⏎ `strange` ⏎).
     - **Dán thông minh (Smart Multi-Paste):** Khi giáo viên dán chuỗi có dấu `·`, `,`, `;`, hoặc xuống dòng (vd copy thẳng từ PDF/sách: `say · space · strange`), tự tách thành nhiều từ, bỏ khoảng trắng thừa/chuỗi rỗng và thêm hàng loạt vào cột (dừng ở ngưỡng `maxQuestions` và báo rõ nếu vượt giới hạn).

### 4.4. Quy tắc Validation & Cảnh báo mềm (`draft` vs `ready`)

| Điều kiện kiểm tra | Bản nháp (`draft`) | Sẵn sàng (`ready`) | Mức độ & Vị trí hiển thị |
| :--- | :--- | :--- | :--- |
| Số cột `< 2` hoặc `> 8` | Chặn nếu `> 8` | Bắt buộc `2–8` cột | **Lỗi đỏ** ngay thanh `classify-editor-summary` |
| Tiêu đề cột trống hoặc `> 100` ký tự | Chặn nếu `> 100` | Bắt buộc mọi cột có tên | **Lỗi đỏ** ngay dưới `<Input>` tên cột |
| Tổng số từ toàn bảng | Cho phép `0+` từ | Bắt buộc `>= 2` từ *(xác nhận PO: đề xuất tối thiểu 2 từ, tối đa 40)* | **Lỗi đỏ** ngay thanh `classify-editor-summary` |
| Nội dung từ trống / `> 200` ký tự | Chặn nếu `> 200` | Không cho phép từ trống | **Lỗi đỏ** ngay dòng từ |
| Cột đáp án (`answer`) không trỏ tới cột hợp lệ (`A..H` trong số cột hiện có) | Luôn chặn | Luôn chặn | **Lỗi đỏ** ngay dòng từ |
| Giải thích vượt `2000` ký tự plain / `5000` HTML | Luôn chặn | Luôn chặn | **Lỗi đỏ** ngay dưới `RichTextEditor` giải thích |
| Từ xuất hiện trùng nhau ở 2 cột (hoặc trùng trong 1 cột) | Cho phép | Cho phép + cảnh báo | **Cảnh báo mềm (`bg-warn-soft`)**: *"Từ “{word}” xuất hiện ở nhiều cột — cân nhắc dùng tùy chọn ‘Cột chấp nhận thêm’ nếu từ đúng cho cả 2 cột."* |
| Từ trùng khớp với `Ví dụ` của cột | Cho phép | Cho phép + cảnh báo | **Cảnh báo mềm (`bg-warn-soft`)**: *"Từ “{word}” trùng với Ví dụ mẫu của cột {colLabel}."* |
| Có cột đang chứa `0` từ đáp án | Cho phép | Cho phép (nhắc nhẹ) | **Ghi chú xám nhẹ**: *"Cột {colLabel} chưa có từ đáp án (vẫn dùng làm cột nhiễu được)."* |

### 4.5. Chuyển đổi dạng bài trong `PromptComposer` (`composer-transitions.ts`)
- Khi giáo viên chọn chip **`Phân loại cột`** (`type = "classify"`) trong kỹ năng hợp lệ (`listening`, `vocabulary`, `grammar`, `reading`):
  - Khởi tạo mặc định 2 cột rỗng (`["", ""]`) để bảng `ClassifyBoardEditor` hiện ra ngay, không trống trắng.
- Khi chuyển từ `classify` sang dạng bài khác (hoặc đổi kỹ năng):
  - `hasPrimaryAuthoringContent` kiểm tra thêm trường hợp đã nhập tên cột, ví dụ mẫu, hoặc từ trong cột → kích hoạt hộp thoại xác nhận tiêu chuẩn trước khi reset dữ liệu.

### 4.6. Teacher Preview Surfaces (`StudentPreviewPaper`, `PromptStudentPaper`, `PreviewQuizSimulation`)
1. **`StudentPreviewPaper` (`/assignments/preview` tab "Đề bài"):**
   - Khi `typeId === "classify"`, render `<QuizClassifyBoard mode="preview" ... />`: hiển thị Word Bank đã xáo trộn ổn định + lưới các cột với thanh tiêu đề + dòng `Ví dụ` (nếu có) + vùng thả trống đồng chiều cao (không tiết lộ đáp án đúng).
2. **`PromptStudentPaper` (Panel xem trước `w-[360px] 2xl:w-[392px]` ở `/assignments` & Modal `AssignClassPromptModal`):**
   - Dùng cùng `<QuizClassifyBoard mode="preview" compact />`. Nhờ `@container`, trên bề rộng ~`320px–350px` của panel, bảng tự xếp 2 cột gọn gàng (hoặc 1 cột nếu từ dài), **không** tràn ngang và **không** lộ đáp án (`#847`).
3. **`PreviewQuizSimulation` (`/assignments/preview` tab "Làm thử & Soi bài" & `StudyPackItemViewer`):**
   - Tái dùng trực tiếp `QuizPaper` (Take & Review) + `AttemptCompactList` đã nâng cấp ở §3.3 — giáo viên có thể tự kéo/thả, bấm đặt, nộp thử và soi bài hệt học viên.

### 4.7. Bề mặt Admin (`apps/admin`)
1. **`LibraryExerciseEditor` (`apps/admin/src/components/library/library-exercise-editor.tsx`):**
   - Bổ sung `"classify"` vào catalog của `listening`, `vocabulary`, `grammar`, `reading` (`libraryExerciseAllowedTypes`).
   - Lưu ý giới hạn: `LibraryExerciseEditor` hiện truyền `maxBank={LIBRARY_OPTION_BANK_MAX}` (`20`). Khi `type === "classify"`, `ClassifyBoardEditor` giữ trần cứng **`8` cột (`A`–`H`)**, không giãn lên `20` cột.
   - Khối tóm tắt nhóm (`exercise-groups-summary`) hiển thị `{N} cột · {M} từ` cho nhóm `classify`.
2. **`GroupCard` (`apps/admin/src/components/library/group-card.tsx`):**
   - Tab **`Hướng dẫn`**: hiển thị phần soạn `Hướng dẫn đề` (`view="intro"`).
   - Tab **`Câu hỏi`**: hiển thị `ClassifyBoardEditor` (`view="questions"`).
   - Tab **`Thiết lập`**:
     - `Ô trả lời nằm trong hướng dẫn` (`answersInline`): vô hiệu hóa (`disabled`, luôn `false`) vì `classify` không dùng `____`.
     - `Cho phép kéo thả đáp án` (`dragDrop`): tự động bật và khóa `checked={true} disabled` kèm giải thích ngắn: *"Dạng Phân loại cột luôn bật kéo thả và chạm chọn."*
3. **`TestPreviewOverlay` (`apps/admin/src/components/library/test-preview-overlay.tsx`):**
   - Hiện tại `TestPreviewOverlay` hiển thị banner cảnh báo nhóm bật cờ `dragDrop` ("chưa hỗ trợ kéo thả"). Với nhóm có `type === "classify"`, **bỏ qua cảnh báo `dragDrop`** vì `QuizPaper` đã render `QuizClassifyBoard` kéo thả thật ngay trong overlay.
4. **`AnswersCheckingPanel` (`apps/admin/src/components/library/answers-checking-panel.tsx`):**
   - Hàng kiểm tra đáp án của nhóm `classify` hiển thị `{number} · {word} → {columnLabel}` (kèm `/ {altColumnLabels}` nếu có) thay vì chỉ in chữ cái `A` hoặc `B` trần.

---

## 5. Ma trận Responsive (3 Viewport + `320px` Reflow + Reading Split-Pane)

### 5.1. Quy tắc chia lưới cột thích ứng bằng `@container`
`QuizClassifyBoard` đặt `@container` trên wrapper ngoài cùng để tự thích ứng theo chiều rộng thực của vùng chứa (bất kể nằm trong trang standalone `960px`, Reading split-pane `640px`, panel xem trước `350px`, hay mobile `343px`):

- Đặt biến kiểm tra độ dài nội dung: `isLongContent = maxColumnLabelLength > 20 || maxWordLength > 22` (ví dụ câu ngắn/mệnh đề ngữ pháp thay vì từ đơn IPA).

| Số cột (`K`) | Mobile hẹp (`< 330px`, gồm `320px` reflow) | Mobile tiêu chuẩn (`375×812`, vùng chứa ~`343px`) | Split-pane / Preview vừa (`@480px–@699px`) | Tablet (`768×1024`) & Desktop (`1440×900`, `≥ @700px`) |
| :---: | :---: | :---: | :---: | :---: |
| **2** | `1` cột | `2` cột (`1` cột nếu `isLongContent`) | `2` cột | `2` cột |
| **3** | `1` cột | `2` cột (`1` cột nếu `isLongContent`) | `3` cột (`2` cột nếu `isLongContent`) | `3` cột |
| **4** *(chuẩn sách)* | `1` cột | `2` cột (`1` cột nếu `isLongContent`) | `2` cột | **`4` cột** (`@[700px]:grid-cols-4`, mỗi cột ~`220px` ở 960px / ~`170px` ở 768px) |
| **5–6** | `1` cột | `2` cột (`1` cột nếu `isLongContent`) | `2` hoặc `3` cột | **`3` cột × 2 hàng** (`@[700px]:grid-cols-3`) |
| **7–8** | `1` cột | `2` cột (`1` cột nếu `isLongContent`) | `2` hoặc `3` cột | **`4` cột × 2 hàng** (`@[700px]:grid-cols-4`) |

### 5.2. Hành vi chi tiết theo từng Viewport

| Viewport | Khung trang & Bố cục | Trải nghiệm Word Bank & Thao tác | Chống tràn & Giới hạn |
| :--- | :--- | :--- | :--- |
| **Desktop `1440×900`** | - Standalone (Listening/Vocab/Grammar): `max-w-[960px]`, 4 cột ngang hàng như sách.<br>- Reading split-pane: pane phải ~`640px`, tự chia `2×2` cho 4 cột.<br>- `AutoSubmissionView`: cột trái ~`760px` (4 cột), aside phải `320px`. | Word Bank đứng tĩnh phía trên lưới cột; kéo thả chuột mượt mà + click chọn đặt nhanh + phím tắt `1`..`K`. | Không cuộn ngang; `PromptPreviewPanel` (`360px`/`392px`) tự về 2 cột gọn gàng. |
| **Tablet `768×1024`** | Padding `px-4`, vùng board ~`736px` (đủ ngưỡng `@[700px]`), 4 cột IPA hiển thị đủ trên 1 hàng (~`172px`/cột). | Hỗ trợ cả chạm `Tap-to-place` và kéo thả cảm ứng; nút chip + nút `×` đạt `min-h-10` (40px+). | Không cắt chữ IPA, tiêu đề dài tự xuống dòng (`break-words`). |
| **Mobile `375×812`** | Vùng board ~`343px`, 4 cột xếp lưới `2×2` (`gap-2.5`). Nếu có từ/tiêu đề dài (`isLongContent`), tự chuyển `1` cột xếp dọc. | **Sticky Word Bank (Take Mode):** Khi còn từ chưa xếp (`unplacedItems.length > 0`) và số từ `>= 4`, Word Bank dính nhẹ bên dưới `QuizRuntimeHeader`: `sticky top-14 z-10 max-h-[28svh] overflow-y-auto shadow-xs bg-background/95 backdrop-blur md:static md:max-h-none md:overflow-visible md:shadow-none`. Học viên **không phải cuộn lên xuống liên tục** giữa Word Bank và các cột! | Vùng chạm mọi chip và nút `×` đạt `min-h-11` (**44×44px**); `scroll-mt-44` khi nhảy từ `QuizNavigator`. |
| **`320px` Reflow** (`REVIEW.md`) | Bắt buộc `grid-cols-1` ở dưới `@[330px]`; mọi node dùng `min-w-0` và `break-words`. | Word Bank sticky max `24svh` hoặc tự thu gọn thành strip xác nhận khi đã xếp hết từ. | **0px** horizontal scroll (`scrollWidth <= innerWidth`). |

### 5.3. Wireframe Mobile (`375×812` — Student Take Mode)

```text
+-----------------------------------+
| [< Thoát] 4.2 Vowel... [Nộp] [☀] |  <- Header sticky (h-14, 56px)
+-----------------------------------+
| +- - - - - - - - - - - - - - - -+ |
| | Ngân hàng từ [7/10]  [↺ Đặt]  | |  <- Sticky Word Bank (top-14, max-h-[28svh])
| | Đang chọn: "built" [Bỏ chọn]  | |     (bên trong cuộn dọc nhẹ nếu nhiều từ)
| | [[built]] [hundreds] [long]   | |
| | [say] [under] [rock] [lunch]  | |
| + - - - - - - - - - - - - - - - + |
|                                   |
| +---------------+ +-------------+ |
| |     /eɪ/      | |     /ɒ/     | |  <- Lưới 2×2 trên 375px (~166px/cột)
| +---------------+ +-------------+ |
| | place   Ví dụ | | hot   Ví dụ | |
| +---------------+ +-------------+ |
| | ┌─────────┬─┐ | | +- - - - -+ | |
| | │ space   │×│ | | | + Đặt   | | |  <- Chạm 1 chạm để đặt "built" vào /ɒ/
| | └─────────┴─┘ | | |  "built"| | |     Nút × kích thước 44×44px dễ bấm
| | ┌─────────┬─┐ | | +- - - - -+ | |
| | │ strange │×│ | |             | |
| | └─────────┴─┘ | |             | |
| | +- - - - - -+ | |             | |
| | | + Đặt vào | | |             | |
| | +- - - - - -+ | |             | |
| +---------------+ +-------------+ |
|                                   |
| +---------------+ +-------------+ |
| |     /ɪ/       | |     /ʌ/     | |
| +---------------+ +-------------+ |
| | quick   Ví dụ | | up    Ví dụ | |
| +---------------+ +-------------+ |
| | ┌─────────┬─┐ | | +- - - - -+ | |
| | │ bridge  │×│ | | | + Đặt   | | |
| | └─────────┴─┘ | | |  "built"| | |
| | └─────────┴─┘ | | +- - - - -+ | |
| +---------------+ +-------------+ |
+-----------------------------------+
| Đã trả lời 3/10 câu               |  <- QuizNavigator sticky bottom
| [1][2][3][4][5][6][7][8][9][10]   |
+-----------------------------------+
```

---

## 6. Điều hướng bàn phím & Trợ năng (Keyboard & Screen Reader Accessibility)

### 6.1. Cấu trúc DOM sạch (Không lồng control tương tác)
- **Không** biến cả `<section>` cột thành `<button>` (vì bên trong cột chứa các chip nút bấm và nút `×` gỡ).
- Thay vào đó:
  - Mỗi cột là `<section role="region" aria-labelledby={headerId}>`.
  - Chip đã đặt nằm trong `<ul><li>`, gồm `<button type="button">` (chọn chip) + `<button type="button">` (`×` gỡ chip) là **2 sibling ngang hàng**.
  - Vùng đặt vào cột là `<button type="button">` riêng biệt ở cuối danh sách (hoặc phủ vùng trống của cột khi cột chưa có chip).

### 6.2. Bảng phím tắt & Khôi phục Focus (Take Mode)

| Phím | Ngữ cảnh Focus | Hành vi | Điểm nhận Focus sau thao tác |
| :--- | :--- | :--- | :--- |
| `Tab` / `Shift+Tab` | Toàn board | Di chuyển tuần tự: Word Bank (`Đặt lại`, `Bỏ chọn`, từng chip) → từng cột (chip đã đặt → nút `×` → nút `+ Đặt vào cột`) → `QuizNavigator`. | Tự nhiên theo thứ tự DOM |
| `Enter` hoặc `Space` | Đang focus trên một chip (Word Bank hoặc trong cột) | Bật/tắt trạng thái chọn (`selectedWordQ`). Khi chọn, nút `+ Đặt vào cột` trở nên khả dụng ở mọi cột. | Giữ nguyên trên chip (hoặc chuyển tới banner `Bỏ chọn` nếu muốn, ưu tiên giữ trên chip để có thể nhấn ngay phím `1`..`8`) |
| Phím số `1`..`8` *(không giữ Alt/Ctrl/Meta, không ở trong `<input>`)* | Bất kỳ đâu trong board khi `selectedWordQ !== null` và `index <= columns.length` | Đặt ngay chip đang chọn vào cột thứ `1..K`, xóa trạng thái chọn. | Focus chuyển sang **chip kế tiếp trong Word Bank** (nếu còn từ chưa xếp), hoặc chuyển sang **chip vừa đặt trong cột đích** (nếu Word Bank vừa rỗng — tránh rơi focus ra `document.body`) |
| `Enter` hoặc `Space` | Đang focus trên nút `+ Đặt “{word}” vào {col.label}` | Đặt chip đang chọn vào cột tương ứng. | Như trên (chip kế tiếp trong Word Bank, hoặc chip vừa đặt nếu Word Bank vừa hết từ) |
| `Enter` hoặc `Space` | Đang focus trên nút `×` trong cột | Gỡ từ về Word Bank (`onAnswer(q, "")`). | Focus chuyển sang **chip tiếp theo trong cùng cột** (nếu còn), hoặc sang **chip vừa trả về trong Word Bank** (nếu cột trở nên rỗng) |
| `Backspace` hoặc `Delete` | Đang focus trên chip đã đặt trong cột | Gỡ nhanh từ về Word Bank (tương đương bấm `×`). | Như trên |
| `ArrowLeft` / `ArrowRight` | Đang focus giữa các chip trong Word Bank (hoặc giữa các nút cột) | Di chuyển focus giữa các chip anh em cùng vùng chứa (tùy chọn bổ trợ chuẩn roving/sibling focus). | Chip liền kề |
| `Escape` | Khi `selectedWordQ !== null` hoặc đang kéo bàn phím | Hủy thao tác chọn/kéo, giữ nguyên vị trí cũ. | Trả focus về đúng chip đã khởi phát |

### 6.3. Vùng thông báo `aria-live="polite"` & Nhãn Screen Reader
- Đặt **duy nhất 1** vùng `<div role="status" aria-live="polite" aria-atomic="true" data-testid="classify-live-region" className="sr-only">` bên trong `QuizClassifyBoard` (tránh lặp thông báo với `navigator-progress` của `QuizNavigator`).
- **Mẫu thông báo tiếng Việt chuẩn hóa:**
  - Chọn chip: `"Đã chọn từ {word}. Dùng phím 1 đến {K} hoặc Tab tới cột đích để đặt, nhấn Escape để hủy."`
  - Đặt vào cột (từ Word Bank): `"Đã đặt {word} vào cột {colLabel}. Còn {remaining} từ chưa xếp."`
  - Chuyển giữa 2 cột: `"Đã chuyển {word} từ cột {fromLabel} sang cột {toLabel}."`
  - Gỡ về Word Bank: `"Đã gỡ {word} khỏi cột {colLabel}, đưa về ngân hàng từ."`
  - Xếp hết toàn bộ từ: `"Đã đặt {word} vào cột {colLabel}. Đã xếp hết {total} từ."`
  - Hủy chọn: `"Đã bỏ chọn {word}."`
  - Đặt lại toàn bộ: `"Đã đưa toàn bộ {total} từ về ngân hàng từ."`
- **Các thuộc tính ARIA bắt buộc:**
  - Chip trong Word Bank: `aria-pressed={isSelected}`, `aria-label="Từ {word}{isSelected ? ', đang chọn' : ''}"` (không nhồi số đếm vào label).
  - Chip đã đặt trong cột: `aria-pressed={isSelected}`, `aria-label="Từ {word}, đang ở cột {colLabel}{isSelected ? ', đang chọn để chuyển' : ''}"`.
  - Nút `×` gỡ chip: `aria-label="Gỡ từ {word} khỏi cột {colLabel}"`.
  - Nút đặt vào cột: `aria-label="Đặt {selectedWord} vào cột {colLabel}"`.
  - Các icon trang trí (`GripVertical`, `CheckCircle2`, `VerdictIcon`) và các pill đếm (`Còn 7/10 từ`, số đếm trên cột): **bắt buộc** gắn `aria-hidden="true"`.
  - **High Contrast (`forced-colors: active`):** Chip được chọn và drop zone giữ viền thực (`border-2`) ngoài `ring`/`box-shadow` vì Windows High Contrast bỏ `box-shadow`.

---

## 7. Danh mục `data-testid` chuẩn hóa cho QA & E2E

| `data-testid` | Component | Bề mặt | Mục đích kiểm thử |
| :--- | :--- | :--- | :--- |
| `classify-board` | `QuizClassifyBoard` | Student Take / Review / Preview | Xác nhận bảng phân loại render thay `OptionBankList` + `QuizQuestionItem` |
| `classify-word-bank` | `QuizClassifyBoard` | Student Take / Preview | Kiểm tra khung dashed Word Bank, trạng thái rỗng khi hết từ, drop-back trả về |
| `classify-selection-banner` | `QuizClassifyBoard` | Student Take | Kiểm tra dải thông báo khi tap/keyboard chọn chip + nút Bỏ chọn |
| `classify-reset-btn` | `QuizClassifyBoard` | Student Take | Kiểm tra nút `Đặt lại` ẩn khi 0 từ đã xếp và reset đúng sau confirm |
| `classify-word-chip-{q}` | `QuizClassifyBoard` | Student Take / Review / Preview | Kiểm tra chip theo `q` (0-based), `data-selected`, `data-verdict` |
| `classify-columns` | `QuizClassifyBoard` | Student Take / Review / Preview | Kiểm tra lưới cột, chiều cao đồng đều, responsive grid |
| `classify-col-{colId}` | `QuizClassifyBoard` | Student Take / Review / Preview | Khối `<section>` từng cột (`A`..`H`) |
| `classify-col-header-{colId}` | `QuizClassifyBoard` | Student Take / Review / Preview | Kiểm tra nhãn IPA `/eɪ/` không bị uppercase hay cắt chữ |
| `classify-col-example-{colId}` | `QuizClassifyBoard` | Student Take / Review / Preview | Kiểm tra hiển thị ví dụ mẫu gạch chân + không kéo thả được |
| `classify-col-dropzone-{colId}` | `QuizClassifyBoard` | Student Take | Kiểm tra vùng thả & nút đặt nhanh khi đang chọn chip |
| `classify-col-place-btn-{colId}` | `QuizClassifyBoard` | Student Take | Click/Tap-to-place trực tiếp vào cột đích |
| `classify-chip-remove-{q}` | `QuizClassifyBoard` | Student Take | Nút `×` gỡ chip về Word Bank |
| `classify-live-region` | `QuizClassifyBoard` | Student Take | Khẳng định announcement `aria-live="polite"` cho screen reader |
| `classify-review-summary` | `QuizClassifyBoard` | Student Review / Grading | Đếm `Đúng / Sai / Bỏ qua` + chuyển tab `Bài làm` / `Đáp án chuẩn` |
| `classify-review-skipped` | `QuizClassifyBoard` | Student Review / Grading | Khối `"Từ chưa xếp"` khi có từ bị bỏ qua |
| `classify-review-explanations` | `QuizClassifyBoard` | Student Review / Grading | Danh sách giải thích từng từ + link dẫn chứng `#1244` |
| `classify-editor` | `ClassifyBoardEditor` | Teacher Composer / Admin | Bảng soạn thảo cột `classify` trong `QuestionKeyEditor` |
| `classify-editor-summary` | `ClassifyBoardEditor` | Teacher Composer / Admin | Bộ đếm `{N}/8 cột · {M}/40 từ` và lỗi tổng |
| `classify-editor-add-col` | `ClassifyBoardEditor` | Teacher Composer / Admin | Nút `+ Thêm cột` (disabled ở 8 cột) |
| `classify-editor-col-{colId}` | `ClassifyBoardEditor` | Teacher Composer / Admin | Thẻ cấu hình cột `A`..`H` (tên, ví dụ, di chuyển, xóa) |
| `classify-editor-add-word-{colId}` | `ClassifyBoardEditor` | Teacher Composer / Admin | Ô thêm nhanh & smart multi-paste trong cột |

---

## 8. Điểm cần chốt khi Align Đợt 1 & Checklist Kiểm thử

### 8.1. Năm quyết định cần đồng bộ giữa UX — PO — System Architect
1. **Lưu trữ Ví dụ mẫu (`example`) của từng cột:** Đề xuất Architect bổ sung mảng tùy chọn song song `columnExamples` hoặc cấu trúc mở rộng nhẹ trong `optionBank` / metadata cột (giữ nguyên tương thích với `optionBank: string[]` hiện hành để cột luôn tối đa `8`, khuyết ví dụ = `""`). UX spec chỉ đọc qua interface `ClassifyColumn.example`.
2. **Giới hạn cột thống nhất `2–8` cho cả Teacher & Admin:** `ASSIGNMENT_OPTION_BANK_MAX = 8` đã khớp `LIBRARY_ANSWER_CHOICES.letter` (`A`–`H`). Đề xuất khóa trần `8` cột cho `classify` ở cả Teacher Composer và Admin Library (thay vì `20` như matching) để đảm bảo hiển thị lưới cột gọn gàng trên Desktop/Tablet/Mobile.
3. **Thứ tự `questions` chống lộ đáp án (Anti-spoil):** Khi `ClassifyBoardEditor` lưu danh sách từ theo từng cột, nếu lưu tuần tự hết cột A rồi tới cột B và hiển thị số câu `1..N` trên chip thì học viên sẽ đoán được cụm cột. UX đã ẩn số câu trên chip ở Take Mode và dùng deterministic shuffle cho Word Bank; đề xuất backend/schema cân nhắc thêm hoặc giữ shuffle ổn định khi phát hành.
4. **Thư viện kéo thả (`@dnd-kit/core` vs HTML5/Pointer):** `packages/ui/package.json` hiện **chưa** cài `@dnd-kit/*`. Nếu Architect chọn Pointer/HTML5 Drag & Drop thuần hoặc cài `@dnd-kit/core`, toàn bộ tương tác **Tap-to-Place**, **bàn phím `1..8`**, và **nút `×` gỡ** trong đặc tả này vẫn giữ nguyên 100% bất biến.
5. **`AttemptCompactList` & Ẩn Band IELTS:** Xác nhận bổ sung nhãn cột + từ (`stem`, `answerDisplay`, `keyDisplay`) cho `QuizAttemptItem` (hoặc payload summary) để màn kết quả học viên/giáo viên không hiện chữ cái `"A"`, `"B"` thô; và tắt ước tính Band IELTS trên `AttemptScoreCard` cho bài `classify` thuần.

### 8.2. Checklist kiểm thử UX trước khi Ship (theo `REVIEW.md`)
- [ ] **3 Viewport + `320px` reflow:** Kiểm tra `1440×900`, `768×1024`, `375×812` và `320px` trên Student Take, Student Review, Student Summary (`AttemptCompactList`), Teacher Composer (`ClassifyBoardEditor`), `PromptPreviewPanel` (`360px`/`392px`), `AutoSubmissionView` (`320px` aside), và Admin `GroupCard`.
- [ ] **Light mặc định + Dark mode:** Chụp ảnh đối chiếu cả 2 theme cho Take Mode (đặc biệt thanh tiêu đề cột `bg-primary` ở Light vs `dark:bg-secondary` ở Dark) và Review Mode (`--verdict-correct` / `--verdict-wrong`).
- [ ] **Kiểm thử tương tác đa phương thức:**
  - Kéo thả chuột từ Word Bank → Cột, Cột → Cột, Cột → Word Bank.
  - Chạm/click chọn chip → click cột đặt → bấm `×` gỡ về (trên viewport touch `375×812` và `768×1024`, kiểm tra sticky Word Bank không che nút bấm hoặc gây kẹt cuộn trang).
  - Toàn bộ luồng **chỉ dùng bàn phím**: `Tab`, `Enter`/`Space`, phím số `1..8`, `Backspace`/`Delete`, `Escape`, kiểm tra `focus-visible:shadow-[var(--focus-ring)]` và không có focus drop về `document.body`.
- [ ] **Kiểm thử chống spoil & IPA:** Xác minh Word Bank có thứ tự xáo trộn ổn định sau reload; mọi cột có chiều cao bằng nhau kể cả khi đáp án lệch `3-2-2-3` hoặc có cột `0` từ; các ký tự IPA `/eɪ/ /ɒ/ /ɪ/ /ʌ/` hiển thị đúng, không bị `uppercase` hay mất dấu.
- [ ] **Gates hệ thống:** `pnpm check`, `pnpm run check-types`, `pnpm --filter web test`, `pnpm --filter @teacher-os/ui test`, `pnpm design:compare` (exit 0) và E2E cho luồng `classify`.
