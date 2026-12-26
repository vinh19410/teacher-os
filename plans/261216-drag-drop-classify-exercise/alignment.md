# Tài liệu Hợp nhất Thiết kế (Alignment — Single Source of Truth): Dạng bài `classify`

- **Mã kế hoạch:** `261216-drag-drop-classify-exercise`
- **Nhánh / Worktree:** `feat/drag-drop-classify-exercise` (`/data/projects/teacher-os-feat-drag-drop-classify`, nền `origin/develop` `b0333675`)
- **Ngày chốt:** 2026-12-16
- **Tài liệu nguồn:**
  - [po-spec.md](./po-spec.md) — Thảo (Product Owner)
  - [ux-spec.md](./ux-spec.md) — Linh (UX Designer)
  - [tech-spec.md](./tech-spec.md) — Khoa (System Architect)
  - [reference-book.png](./reference-book.png) — Nguyên mẫu giáo trình `4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/`

> **Quy tắc hiệu lực:** `alignment.md` là **Nguồn sự thật duy nhất (Single Source of Truth)** cho toàn bộ Đợt 2 (Implement), Đợt 3 (Quality Gate) và Đợt 4 (PR/CI). Mọi điểm khác biệt giữa 3 bản spec của Đợt 1 đã được phân giải dứt điểm bên dưới; các chi tiết AC (`AC-1`..`AC-35`), Edge Case (`EC-01`..`EC-18`), Fixture, Token Design v2, Responsive & A11y không mâu thuẫn vẫn áp dụng nguyên vẹn từ 3 tài liệu nguồn.

---

## 1. Bảng Phân giải Các Điểm Giao nhau (Cross-Spec Decisions)

| Chủ đề | Khác biệt ở Đợt 1 | Quyết định chốt trong `alignment.md` |
| :--- | :--- | :--- |
| **Copy `QUIZ_TYPE_DISPLAY.classify` & `TYPE_HINTS.classify`** | PO đề xuất `"Classify into columns"` / `"Drag and drop each word into the correct column."`; UX đề xuất `"Classify (Drag & Drop)"` song ngữ; Tech đề xuất `"Sort each item into the correct column."` | - `QUIZ_TYPE_DISPLAY.classify`: `{ label: "Classify into columns", instruction: "Drag and drop each word into the correct column." }` (tiếng Anh nhất quán toàn bộ `QUIZ_TYPE_DISPLAY`).<br>- Preset label trong `SKILLS` (`assignment-presets.ts`): `"Phân loại cột"`.<br>- `TYPE_HINTS.classify`: `"Nghe (nếu có audio) và kéo thả hoặc chọn từng từ đặt vào đúng cột phân loại."`. |
| **Lưu trữ Ví dụ mẫu cột (`example`)** | PO đề xuất mảng riêng `columnExamples`; UX dùng ViewModel `ClassifyColumn.example`; Tech đề xuất Phương án C (`\t` codec trên `optionBank` + `quiz_attempt.option_bank_snapshot`). | **Chốt Phương án C (Tech Spec):** encode `<Title>\t<Example>` (hoặc `<Title>` nếu không có ví dụ) trong `optionBank: string[]`, kết hợp cột DB mới `quiz_attempt.option_bank_snapshot` (migration `0135`) để đóng băng 100% lúc start attempt và giữ nguyên mọi `.strict()` schema hiện hành. |
| **Số ví dụ mẫu mỗi cột** | PO nêu `0..3` ví dụ/cột; UX & Tech nêu `0..1` ví dụ/cột (`place`, `hot`, `quick`, `up`). | **Chốt `0..1` ví dụ mẫu/cột** (tối đa `79` ký tự trong chuỗi `<Title>\t<Example>`, khớp cấu trúc sách giáo trình). Nếu giáo viên cần ghi ngắn 2 từ tham khảo vẫn gõ được trong 1 chuỗi như `"place, make"`. |
| **Số từ tối thiểu khi `ready`** | PO & Tech nêu `1..40` từ; UX đề xuất cân nhắc `>= 2` từ. | **Chốt `1..40` từ (`>= 1` từ)** để đồng bộ 100% giữa PO Spec, Tech Spec và contract `questions.min(1).max(40)` hiện hành. |
| **Giới hạn độ dài tiêu đề cột / từ** | PO nêu `80` / `120`; UX nêu `100` / `200`; Tech nêu `120` / `79` (cộng `1` byte `\t` = `200`). | **Chốt theo Tech Spec + giới hạn contract:**<br>- Tiêu đề cột: `1..120` ký tự (`CLASSIFY_TITLE_MAX = 120`).<br>- Ví dụ mẫu cột: `0..79` ký tự (`CLASSIFY_EXAMPLE_MAX = 79`) → tổng chuỗi trong `optionBank` luôn `<= 200` ký tự.<br>- Từ/cụm từ (`stem`): `1..200` ký tự ở UI editor (schema giữ `max(2000)` cho plain text). |
| **Giới hạn số cột trên Admin Library** | `LIBRARY_OPTION_BANK_MAX` là `20`, trong khi `ASSIGNMENT_OPTION_BANK_MAX` là `8`. | **Chốt trần cứng `2..8` cột (`CLASSIFY_COLUMN_MIN = 2`, `CLASSIFY_COLUMN_MAX = 8`) trên CẢ Teacher Composer lẫn Admin Library** (để `study-pack-clone` materialize sang `assignment_prompt` không bao giờ bị cắt cụt). |
| **Component Editor & Tên component Quiz** | UX gọi `ClassifyBoardEditor` + `QuizClassifyBoard` (gộp take/review/preview); Tech gọi `ClassifyColumnsEditor` + `AnswerKeyGrid` và tách `ClassifyBoard` + `ClassifyPreviewBoard`. | **Chốt theo kiến trúc UX `ClassifyBoardEditor` + tách Runtime/Preview sạch của Tech:**<br>- **Editor (`packages/ui`):** `QuestionKeyEditor` khi `typeId === "classify"` render duy nhất **`ClassifyBoardEditor`** (file `classify-columns-editor.tsx` hoặc `classify-board-editor.tsx`, export rõ tên `ClassifyBoardEditor`) thay cho `OptionBankEditor` + `AnswerKeyGrid` rời.<br>- **Quiz Runtime & Preview (`packages/ui`):** `QuizClassifyBoard` (file `classify-board.tsx`, export cả `ClassifyBoard` / `QuizClassifyBoard`) cho `mode="take" | "review"` và `ClassifyPreviewBoard` (file `classify-preview-board.tsx`) cho static preview (`StudentPreviewPaper`, `PromptStudentPaper`, `TestPreviewPaper`, `StudyPackItemViewer`, `TestPreviewOverlay`). |
| **Xóa cột đang có từ trong Editor** | PO `AC-5` yêu cầu reset `answer = ""` + giữ từ & dịch lùi cột sau; UX mô tả xóa cột kèm xóa từ thuộc cột đó. | **Chốt hành vi an toàn theo `AC-5` (không mất dữ liệu):** Mặc định khi xóa cột có `>= 1` từ, hỏi xác nhận rồi chuyển các từ đang chọn cột đó về khu **"Từ chưa gán cột"** (`answer = ""`), gỡ mã cột đó khỏi `alts`, và dịch lùi 1 bậc mọi mã `> removeIndex` trong cả `answer` lẫn `alts` (kèm tuỳ chọn nút phụ *"Xóa luôn K từ của cột này"* nếu giáo viên chủ động muốn xóa). |
| **Công nghệ Drag & Drop** | UX để mở giữa `@dnd-kit/core` vs Native HTML5/Pointer; Tech chốt Native HTML5 DnD + Tap-to-Place + Keyboard. | **Chốt Native HTML5 DnD + Click/Tap-to-Place + Keyboard A11y (0 dependency mới)** — tương thích Vite 8, Vitest 4 (`jsdom`), Playwright và mobile touch không kẹt cuộn dọc. |
| **Visual Token Word Bank & Column Header** | UX dùng `border-input bg-muted/30` + header cột `bg-primary` (Light) / `dark:bg-secondary` (Dark); Tech gợi ý `border-primary/40`. | **Chốt 100% bộ Token Design v2 từ UX Spec (§1–§7)** là chuẩn bắt buộc (Word Bank `border-dashed border-input bg-muted/30`, header Dark `dark:bg-secondary dark:border-t-2 dark:border-t-primary`, toàn bộ `data-testid`). |
| **Ước tính Band IELTS trên `AttemptScoreCard`** | PO ẩn Band cho `classType === "communication"`; UX đề xuất ẩn Band cho mọi bài `classify` thuần. | **Chốt ẩn Band IELTS cho bài `classify` thuần** qua cờ `isClassify?: boolean` trong `estimateObjectiveIeltsBand` (giống `isShadowing`), kết hợp giữ nguyên quy tắc ẩn level/Band của `classType === "communication"`. |

---

## 2. Định danh, Phạm vi kỹ năng & Nhãn hiển thị

- **Type ID chuẩn:** `"classify"` (8 ký tự ≤ `max(20)`).
- **Answer Kind:** `answerKindByType.classify = "letter"` (đồng bộ `KIND.classify = "letter"` trong `assignment-presets.ts` — test sync `#269`).
- **Phạm vi kỹ năng (cả 4 kỹ năng trong `AUTO_GRADABLE_SKILLS`):**
  - `listening`: `s1`, `s2`, `s3`, `s4` (hỗ trợ upload MP3/R2 như `Track 1.1`; giữ rule `ready` bắt buộc có audio của Listening).
  - `vocabulary`: `v1`.
  - `grammar`: `g1` (**Lưu ý quan trọng:** `ASSIGNMENT_OPTION_BANK_TYPES.grammar` lần đầu chuyển từ `[]` sang `["classify"]` → `BANKABLE_PAIRS` tăng `7 → 11`, cần cập nhật vòng lặp ở `assignment-rich-text-contract.test.ts`).
  - `reading`: `p1`, `p2`, `p3` (chạy mượt trong `QuizReadingSplitLayout`, giữ rule `ready` bắt buộc có `passage` của Reading).
  - **Admin Library:** thêm `"classify"` vào `LIBRARY_READING_TYPES` (15→16), `LIBRARY_LISTENING_TYPES` (tự động nhận từ `ASSIGNMENT_PART_TYPES.listening`, 20→21), `libraryExerciseAllowedTypes` cho cả 4 skill (`listening`, `vocabulary`, `grammar`, `reading`), `LIBRARY_OPTION_BANK_TYPES.reading`, `READING_REQUIRED_BANK_KIND`, `LISTENING_REQUIRED_BANK_KIND`, `REUSABLE_READING_BANK_TYPES`, `REUSABLE_LISTENING_BANK_TYPES`.
  - **Loại trừ:** Không mở cho `writing` thuần và `speaking`; vẫn hỗ trợ phần Writing gộp (`#574`) trên đề `classify` thuộc 4 skill trên.
- **Nhãn chuẩn:**
  - `QUIZ_TYPE_DISPLAY.classify`:
    ```ts
    classify: {
      label: "Classify into columns",
      instruction: "Drag and drop each word into the correct column.",
    }
    ```
  - Nhãn chip trong `SKILLS` (`assignment-presets.ts`): `"Phân loại cột"`.
  - `TYPE_HINTS.classify`: `"Nghe (nếu có audio) và kéo thả hoặc chọn từng từ đặt vào đúng cột phân loại."`.

---

## 3. Kiến trúc Dữ liệu, Codec `\t` & DB Snapshot Bất biến

### 3.1 Module thuần `packages/api/src/lib/classify.ts` (export `@teacher-os/api/lib/classify`)

Hằng số chuẩn:
- `CLASSIFY_TYPE = "classify"`
- `CLASSIFY_COLUMN_MIN = 2`
- `CLASSIFY_COLUMN_MAX = 8` (`"A".."H"`)
- `CLASSIFY_EXAMPLE_DELIMITER = "\t"`
- `CLASSIFY_TITLE_MAX = 120`
- `CLASSIFY_EXAMPLE_MAX = 79`

Hàm và interface bắt buộc:
1. `ClassifyColumn`: `{ index: number; label: string; title: string; example: string }`
2. `isClassifyType(type: string | null | undefined): boolean`
3. **Cặp helper Live-Typing (bắt buộc cho Input trong Editor để không mất dấu cách `"Past Simple"` hay rớt ký tự khi gõ ví dụ trước khi gõ tên cột):**
   - `parseClassifyColumnRaw(raw: string, index?: number): ClassifyColumn` — tách tại `\t` đầu tiên, thay `\r\n` nếu có, **KHÔNG `.trim()`** `title` hay `example`.
   - `encodeClassifyColumnLive(title: string, example?: string): string` — thay `[\r\n\t]+` bằng `" "`, **KHÔNG `.trim()`**, cắt giới hạn độ dài hợp lệ (`120` / `79`), luôn giữ `"\t" + cleanExample` ngay cả khi `title` đang tạm rỗng lúc đang nhập liệu trong editor (`"" + "\t" + example`).
4. **Cặp helper Canonical (dùng cho validation, server persist, hiển thị):**
   - `parseClassifyColumn(raw: string, index?: number): ClassifyColumn` — tách tại `\t` đầu tiên rồi `.trim()`.
   - `parseClassifyColumns(optionBank: readonly string[]): ClassifyColumn[]` — cắt tối đa `CLASSIFY_COLUMN_MAX` (`8`) phần tử.
   - `formatClassifyColumn(title: string, example?: string): string` — thay `[\r\n\t]+` bằng `" "`, `.trim()`, trả `""` nếu `title` rỗng sau trim; ngược lại trả `cleanExample ? "${cleanTitle}\t${cleanExample}" : cleanTitle`.
   - `classifyColumnTitle(raw: string): string` — trả về `parseClassifyColumn(raw).title`.
   - `normalizeClassifyColumnTitle(title: string): string` — chuẩn hoá Unicode `.normalize("NFC")`, `.trim()`, gộp khoảng trắng liên tiếp (`/\s+/g` → `" "`), `.toLowerCase()` (dùng để kiểm tra trùng tên cột khi `ready` và trùng từ/ví dụ).
   - `hasLeadingEmptyClassifyTitle(raw: string): boolean` — kiểm tra xem raw string có chứa `\t` với phần trước `\t` sau `.trim()` bị rỗng hay không (vd `"\tplace"` hoặc `"  \tplace"`). **Bắt buộc dùng kiểm tra trước khi `.trim()` trong Zod schema!**
5. **Hiển thị đáp án sạch:**
   - `formatClassifyAnswerDisplay(rawLabel: string | null, optionBank: readonly string[]): string | null` — đổi `"A"` → `"/eɪ/"`, `"A / C"` → `"/eɪ/ / /ɪ/"`; nếu trong `optionBank` (dữ liệu draft/cũ) có 2 cột trùng `title`, tự thêm tiền tố `"A · Title"` để phân biệt; `null` hoặc chuỗi rỗng trả `null`; fallback về nhãn gốc nếu thiếu `optionBank`; tuyệt đối không để lộ `\t`.
6. **Xáo trộn Word Bank tất định:**
   - `shuffleClassifyIndices(stems: readonly string[], seed: string): number[]` — dùng `hashSeed32` (FNV-1a) + `mulberry32` + Fisher-Yates, kèm anti-identity guard cho `n >= 3` (nếu kết quả trùng `[0, 1, 2, ...]` thì hoán đổi phần tử `0` và `1`).
   - Chiến lược `seed`:
     - Student Take / Resume / Review: `attemptId ?? assignmentId ?? testId ?? "classify"`.
     - Preview Simulation: `simKey` (tăng khi bấm "Làm lại").
     - Static Preview: `promptId ?? title ?? "preview"`.
7. **Thao tác cột an toàn trên cả `answer` và `alts` (`AC-5`):**
   - `removeClassifyColumn(bank: readonly string[], items: readonly T[], removeIndex: number)`:
     - Xóa cột tại `removeIndex` khỏi `bank`.
     - Với mỗi câu hỏi: reset `answer = ""` nếu `answer` đang trỏ tới `removeIndex`; gỡ nhãn `removeIndex` khỏi `alts`; dịch lùi 1 bậc (`C→B`, `D→C`...) mọi nhãn vị trí `> removeIndex` trong cả `answer` lẫn `alts` (chuẩn hóa `ALT_SEPARATOR = " / "`).
   - `swapClassifyColumns(bank: readonly string[], items: readonly T[], fromIndex: number, toIndex: number)`:
     - Hoán đổi 2 cột trong `bank` và ánh xạ lại cả `answer` lẫn từng phần tử trong `alts` giữa `fromIndex` ↔ `toIndex`.
8. **Snapshot Codec:**
   - `QuizOptionBankSnapshot`: `{ optionBank: string[]; groups?: Array<{ id: string; type: string; startIndex: number; count: number; optionBank: string[] }> }`.
   - `parseQuizOptionBankSnapshot(raw: string | null | undefined): QuizOptionBankSnapshot | null`.

### 3.2 Migration DB & Snapshot Bất biến (`packages/db` + `apps/server`)

- **Schema:** `packages/db/src/schema/quiz-attempt.ts` — thêm `optionBankSnapshot: text("option_bank_snapshot")` (nullable).
- **Migration:** `packages/db/src/migrations/0135_quiz_attempt_option_bank_snapshot.sql`:
  ```sql
  ALTER TABLE `quiz_attempt` ADD `option_bank_snapshot` text;
  ```
  Cập nhật `packages/db/src/migrations/meta/_journal.json` (`idx: 135`, đối chiếu định dạng các migration `0133`/`0134` gần nhất; kiểm tra xem repo có lưu snapshot JSON Drizzle ở `meta/` hay chỉ `_journal.json`).
- **Write-Once khi Start Attempt:**
  - `POST /api/student/assignments/:assignmentId/quiz/start` (`apps/server/src/routes/student.ts`): khi đề hoặc nhóm có `optionBank` không rỗng, ghi JSON `QuizOptionBankSnapshot` vào `quiz_attempt.option_bank_snapshot`.
  - `POST /api/student/practice/:testId/attempts` (`apps/server/src/routes/student-practice.ts`): tương tự cho practice mode, lưu ý tính đúng `startIndex` cộng dồn qua từng part trong bài thi nhiều part!
- **Read Precedence (`attempt.optionBankSnapshot` > dữ liệu live):**
  - Take/Resume (`GET /assignments/:id/quiz`, `GET /practice/:testId`): ghi đè `optionBank` và `groups[].optionBank` bằng snapshot nếu `optionBankSnapshot != null`.
  - Summary (`GET /attempts/:id`): dùng resolver ưu tiên snapshot truyền vào `buildQuizReviewItems` (`apps/server/src/lib/quiz-review.ts`) để resolve `answer` và `key` sang tên cột qua `formatClassifyAnswerDisplay`, gắn `stem` plain text cho câu `classify`, và phát `type: "classify"` trên `quizAttemptSummarySchema` khi đề là bài `classify` thuần.
  - Detail (`GET /attempts/:id/detail`): đọc từ snapshot trước, fallback live.
  - Teacher Grading (`GET /api/grading/:attemptId?v=2` trong `apps/server/src/routes/grading.ts`): đọc `detail.optionBank`, `groups` và `items` từ `attempt.optionBankSnapshot` trước, fallback live.
- **Bảo vệ `.strict()` khi rolling deploy:**
  - `quizAttemptItemSchema`: thêm `stem: z.string().optional()` — server **CHỈ** emit key `stem` đối với câu hỏi có dạng hiệu dụng `"classify"`.
  - `quizAttemptDetailSchema`: thêm `optionBank: z.array(z.string()).optional()` và `groups: z.array(studentQuizGroupSchema).optional()` — server **CHỈ** emit các key này khi attempt có câu `"classify"`.
  - Attempt không có `"classify"` giữ nguyên 100% shape JSON cũ, không có thêm key lạ.

---

## 4. Quy tắc Validation, Bank Reuse & Chống bẫy Logic

### 4.1 Ngân hàng cột tái sử dụng (`allowsOptionBankReuse`)
- Khai báo `REUSABLE_ASSIGNMENT_BANK_TYPES = new Set(["classify"])` và `allowsOptionBankReuse(type: string): boolean` dùng chung tại:
  1. `packages/api/src/contracts.ts` (`assignmentPromptCreateSchema`, `validateLibraryExercise`).
  2. `packages/api/src/library-contracts.ts` (`REUSABLE_READING_BANK_TYPES`, `REUSABLE_LISTENING_BANK_TYPES`, `partIssues`).
  3. `apps/server/src/lib/assignments/assignment-service.ts` (`updateAssignmentPrompt` khi `nextStatus === "ready"`).
  4. `apps/web/src/components/assignments/composer-transitions.ts` (`optionBankIssue`).
- Khi toàn bộ câu bankable dùng `classify`:
  - **KHÔNG** áp dụng `optionBank.length < bankQuestions.length` và **KHÔNG** áp dụng `bankQuestions.length > ASSIGNMENT_OPTION_BANK_MAX`.
  - Cho phép `questions` tối đa `40` từ (`1..40` khi `ready`), cho phép cột có `0` từ đáp án đúng (cột nhiễu).
  - Bắt buộc `2 <= optionBank.length <= 8` khi `ready` (áp dụng cả Teacher lẫn Admin Library).

### 4.2 Bẫy bắt buộc phải chặn đồng bộ Client & Server
1. **Bẫy Zod `.trim()` nuốt `\t` ở `"\tplace"`:**
   - Trong `assignmentPromptBaseSchema`, `libraryQuestionGroupSchema`, `libraryExerciseCreateSchema`, và `optionBankIssue`: phải kiểm tra `hasLeadingEmptyClassifyTitle(row)` **TRƯỚC** `.trim()`, từ chối mọi phần tử có tiêu đề cột rỗng mà chỉ có ví dụ mẫu (khi ở dạng `classify` — ở `draft` nếu người dùng chưa gõ gì thì `ClassifyBoardEditor` không đẩy phần tử rác vào `optionBank`, hoặc nếu có `example` mà trống `title` thì báo lỗi đỏ ngay dưới ô tên cột không cho lưu/báo lỗi rõ).
   - Thực tế ở `ClassifyBoardEditor`: khi cột có `example` nhưng chưa nhập `title`, `encodeClassifyColumnLive("", example)` tạo `"\t" + example` để giữ state trên UI; `optionBankIssue` bắt ngay lỗi `"Nhập tên cho mọi cột phân loại."` cả ở `draft` lẫn `ready` (khớp quy tắc mỗi item trong `optionBank` phải có tên 1–120 ký tự), và schema server dùng `z.preprocess` hoặc `.superRefine` kiểm tra tiêu đề không rỗng sau tách `\t`.
2. **Chống trùng tên cột khi `ready`:**
   - Khi `status === "ready"` trên `classify`, kiểm tra tập `normalizeClassifyColumnTitle(title)` không chứa 2 cột trùng nhau (từ chối cả client `optionBankIssue` lẫn server `contracts.ts` / `library-contracts.ts` / `assignment-service.ts`).
3. **Kiểm tra `answer` và `alts` theo biên cột:**
   - Khi `ready`: `100%` câu `classify` phải có `!isEmptyRichText(q.stem)` (và plain text `1..200` ký tự trên UI), `q.answer` nằm trong `A..bankLabel(optionBank.length - 1)`.
   - Nếu `q.alts` khác rỗng: tách theo `ALT_SEPARATOR = " / "`, mọi token phải khác rỗng, nằm trong `A..bankLabel(optionBank.length - 1)`, không trùng `q.answer`, và không lặp lại trong `alts`.
4. **Cô lập dạng bài trộn trên org prompt (`AC-8`):**
   - Trong `assignmentPromptCreateSchema` và `updateAssignmentPrompt`:
     - Nếu `value.type !== "classify"`, cấm bất kỳ phần tử nào trong `questions[]` đặt `question.type === "classify"`.
     - Nếu `value.type === "classify"`, mọi phần tử trong `questions[]` phải có `question.type == null || question.type === "classify"`.
   - Trong `AnswerKeyGrid` (Teacher `PromptComposer`): loại `"classify"` khỏi dropdown chọn `question.type` lẻ của từng câu. Đề hỗn hợp có nhóm `classify` đi cùng dạng khác được hỗ trợ đầy đủ qua `groups[]` trong Admin Library.
5. **Bẫy `keepBank` ở `composer-transitions.ts`:**
   - Khi đổi `type` trong cùng skill (ví dụ `classify ↔ match`), `keepBank` **CHỈ** giữ `optionBank` khi `(current.type === "classify") === (merged.type === "classify")`, tránh mang chuỗi chứa `\t` sang `OptionBankEditor` của `match` hoặc ngược lại.
   - `emptyComposer` giữ `optionBank: []` để lưu `draft` rỗng luôn hợp lệ không vướng lỗi schema.

---

## 5. Kiến trúc Frontend Soạn đề, Học viên, Review & Admin

### 5.1 Teacher & Admin Editor (`ClassifyBoardEditor`)
- **Điểm gắn kết:** Trong `packages/ui/src/components/assignments/editor/question-key-editor.tsx`, khi `typeId === "classify"`, render `<ClassifyBoardEditor />` thay cho cả `OptionBankEditor` lẫn `AnswerKeyGrid` (vẫn giữ chung block `Hướng dẫn đề` + nút `Chèn câu lệnh chuẩn` bên trên và prop `view="all" | "intro" | "questions"` cho `GroupCard`).
- **Trạng thái khởi tạo mượt:**
  - Khi `optionBank.length === 0` (đề mới chọn `classify`), `ClassifyBoardEditor` hiển thị sẵn 2 thẻ cột ảo trống (`A`, `B`) để giáo viên gõ trực tiếp; chỉ ghi mảng `optionBank` thực khi giáo viên bắt đầu nhập vào 1 trong 2 cột hoặc bấm `+ Thêm cột`.
  - Khi `items` chỉ đang giữ 1 `emptyItem("classify")` rỗng mặc định từ `emptyComposer`, thao tác thêm từ đầu tiên vào một cột sẽ **thay thế** dòng rỗng đó (tránh sót câu #1 rỗng).
- **Tính năng đầy đủ:**
  - Thêm/xóa `2..8` cột (`A..H`), di chuyển trái/phải (`←` / `→` gọi `swapClassifyColumns`), xóa cột gọi `removeClassifyColumn` (hiện xác nhận inline khi cột có `>= 1` từ, mặc định chuyển từ sang vùng **"Từ chưa gán cột"** + giữ tuỳ chọn xóa luôn nếu muốn).
  - Mỗi cột có ô **Tiêu đề cột** (`maxLength={120}`, giữ nguyên IPA Unicode, không `uppercase`), ô **Ví dụ mẫu (tuỳ chọn)** (`maxLength={79}`), danh sách từ thuộc cột + ô thêm nhanh bằng `Enter` + **Smart Multi-Paste** (tách theo `·`, `,`, `;`, xuống dòng, dừng tại `maxQuestions`).
  - Drawer chi tiết từng từ: chuyển cột (`<Select>` hiển thị `A · /eɪ/`), chọn cột phụ `alts` (checkbox các cột còn lại, lưu `"B / C"`), và `RichTextEditor` cho `explanation` (khi `showExplanation = true`).
  - Cảnh báo mềm (`border-warn/60 bg-warn-soft text-foreground`): trùng `stem` giữa các từ, `stem` trùng ví dụ mẫu bất kỳ, và ghi chú nhẹ cho cột chưa có từ đáp án (`0` từ vẫn cho lưu `ready`).

### 5.2 Student Take & Review (`QuizClassifyBoard` + `QuizPaper`)
- **3 phương thức tương tác dùng chung 1 hàm cập nhật `onAnswer(q, colLabel)`:**
  1. **Native HTML5 Drag & Drop:** Word Bank ↔ Cột, Cột ↔ Cột (`draggable`, `select-none`, `application/x-classify-q` + `text/plain` + `draggingQRef`, đếm `dragEnterCount` chống nhấp nháy border).
  2. **Click/Tap-to-Place & nút `×`:** Bấm/chạm chip để chọn → bấm/chạm cột đích (hoặc nút `+ Đặt “{word}” vào {colLabel}`) để xếp; nút `×` đặt làm sibling `<button>` cạnh nút chip (KHÔNG lồng button); chạm Word Bank khi đang chọn chip từ cột để trả về.
  3. **Keyboard A11y:** `Tab`/`Shift+Tab`, `Enter`/`Space` chọn/đặt, phím số `1..8` (hoặc `a..h`) đặt nhanh khi đang chọn, `Backspace`/`Delete` gỡ chip trong cột về Word Bank, `Escape` hủy chọn, và duy nhất 1 vùng `<div role="status" aria-live="polite">` (`data-testid="classify-live-region"`).
- **Chống spoil & Layout:**
  - `QuizPaper` thêm `"classify"` vào `NON_INLINE_QUESTION_TYPES`, `REQUIRED_BANK_QUESTION_TYPES`, `NON_INLINE_PART_TYPES`, `REQUIRED_BANK_TYPES_BY_SKILL`; tắt `OptionBankList` thừa khi group/part là `classify`; đặt `QuizClassifyBoard` **ngoài** `AnnotatableTextSurface`.
  - Mọi cột dùng `items-stretch`, cùng `min-h-[144px] sm:min-h-[168px]`, KHÔNG hiển thị `0/3` hay dòng kẻ cố định theo số đáp án đúng; ẩn số thứ tự `#1..#N` trên chip ở Take Mode; giữ `id={questionAnchorId(q)}` đồng bộ `QuizNavigator`.
  - Responsive `@container` theo bảng §5 `ux-spec.md` (4 cột ở `@[700px]`, 2 cột ở `375px` trừ `isLongContent`, 1 cột dưới `@[330px]` cho `320px` reflow); mobile sticky Word Bank (`sticky top-14 z-10 max-h-[28svh] overflow-y-auto md:static`) khi còn từ chưa xếp & tổng `>= 4`.
  - Container `<main>` ở `QuizTakeView` và `AttemptDetailScreen` nới lên `max-w-[960px]` khi `!splitPane` và đề có ít nhất 1 part `classify`.
- **Visual Tokens Design v2 & Typography IPA (theo `ux-spec.md` §1):**
  - Không hard-code hex; dùng 100% token trong `packages/ui/src/styles/globals.css`.
  - Word Bank: `rounded-xl border-[1.5px] border-dashed border-input bg-muted/30`.
  - Header cột: Light `bg-primary text-primary-foreground`; Dark `dark:bg-secondary dark:text-foreground dark:border-b dark:border-border dark:border-t-2 dark:border-t-primary`.
  - Tiêu đề cột & chip: `font-sans font-semibold` (Be Vietnam Pro), **tuyệt đối cấm `uppercase` và `font-mono` cho IPA**.
  - Review mode: thanh `classify-review-summary` với tab **`Bài làm của bạn`** (`Bài làm của học viên` ở Teacher `AutoSubmissionView`) / **`Đáp án chuẩn`**, dải `Từ chưa xếp`, `<VerdictIcon>` + `--verdict-correct`/`--verdict-wrong` + pill sửa `→ /eɪ/`, và `<QuizExplanationDisclosure>` giữ dẫn chứng `#1244`.
  - Bảo toàn trọn bộ `data-testid` ở `ux-spec.md` §7.

### 5.3 Summary, IELTS Band, AI Explanation & Admin
- **`AttemptCompactList`:** Khi `item.stem` có mặt, render `{index + 1}` + `{item.stem}` + verdict (`{item.answer ?? "Chưa xếp"}`) + `Đáp án: {item.key}` (dùng `font-sans` thay `font-mono` cho cột IPA); khi không có `item.stem`, giữ nguyên 100% DOM cũ.
- **`estimateObjectiveIeltsBand`:** Thêm `isClassify?: boolean` → trả `null` khi `isClassify === true` (áp dụng tại `attempt/$attemptId.tsx` và `auto-submission-view.tsx`).
- **`openai-generator.ts`:** Khi format đề/nhóm `classify`, dùng nhãn `A, B, C...` kết hợp `parseClassifyColumn` (`A. /eɪ/ (ví dụ mẫu: place)`), không lộ `\t`.
- **Admin & Preview:**
  - `ClassifyPreviewBoard` dùng cho `StudentPreviewPaper`, `PromptStudentPaper`, `TestPreviewPaper`, `StudyPackItemViewer`, `TestPreviewOverlay`.
  - `library-quiz-preview.ts`: bỏ `"dragDrop"` khỏi `UnsupportedGroupFlag` khi `group.type === "classify"`.
  - `GroupCard`: tab `Thiết lập` khóa `answersInline = false` và vô hiệu hóa checkbox `dragDrop` kèm chú thích *"Dạng Phân loại cột tích hợp sẵn kéo thả và chạm chọn"* (giữ nguyên giá trị stored `dragDrop` khi lưu).
  - `AnswersCheckingPanel`: hiển thị `{number} · {stem} → {formatClassifyAnswerDisplay(...)}` cho nhóm `classify`.

---

## 6. Lộ trình Thực thi & Phân công Tiếp theo

1. **Đợt 2A (Song song — đang giao ngay):**
   - **Hải (Developer):** Triển khai Foundation & Backend trong `packages/db`, `packages/api`, `apps/server` + unit/integration/sync tests (bao gồm test Snapshot Immutability & fixture `4.2 Vowel sounds`).
   - **Trang (Test Architect):** Lập `plans/261216-drag-drop-classify-exercise/test-plan.md` với ma trận traceability `AC-1`..`AC-35`, `EC-01`..`EC-18`, kịch bản bảo mật/snapshot, kịch bản kiểm định Design v2 / 3 viewport / Light-Dark / A11y và thiết kế `student-quiz-classify.spec.ts`.
2. **Đợt 2B (Sau khi Đợt 2A xanh):**
   - **Hải (Developer):** Triển khai Shared UI (`packages/ui`), 3 apps (`apps/web`, `apps/student`, `apps/admin`), targeted E2E `apps/e2e/specs/student-quiz-classify.spec.ts` và toàn bộ gates (`biome check`, `check-types`, tests, `build`).
3. **Đợt 3 (Quality Gate):**
   - **Trang (Test Architect):** Kiểm định độc lập end-to-end (`trace`/`test-review`/`nfr`/`gate`), kiểm tra 3 viewport + `320px` + Light/Dark + keyboard/touch, xuất quyết định `PASS`/`CONCERNS`/`FAIL`/`WAIVED`.
4. **Đợt 4 (PR & CI):**
   - **Đức (PR & Release):** Mở PR vào `develop` và theo dõi CI xanh.
