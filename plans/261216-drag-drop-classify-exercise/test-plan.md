# Kế hoạch Kiểm thử & Ma trận Truy vết (Test Plan & Traceability Matrix): Dạng bài Drag & Drop phân loại theo cột (`classify`)

- **Mã kế hoạch:** `261216-drag-drop-classify-exercise`
- **Nhánh / Worktree:** `feat/drag-drop-classify-exercise` (`/data/projects/teacher-os-feat-drag-drop-classify`, nền `origin/develop` `b0333675`)
- **Tác giả:** Trang (Test Architect — BMAD Method)
- **Ngày lập:** 2026-12-16
- **Giai đoạn:** Đợt 2A — Song song với triển khai Backend Đợt 2A; dùng làm chuẩn kiểm định cho Đợt 2B và Quality Gate Đợt 3
- **Tài liệu nguồn (tham chiếu):**
  - [alignment.md](./alignment.md) — **Nguồn sự thật duy nhất (Single Source of Truth)**
  - [po-spec.md](./po-spec.md) — `AC-1`..`AC-35`, `EC-01`..`EC-18`, Fixture `4.2 Vowel sounds`
  - [ux-spec.md](./ux-spec.md) — Token Design v2, Light/Dark, IPA typography, 3 viewport + `320px`, A11y, danh mục `data-testid` (§7)
  - [tech-spec.md](./tech-spec.md) — Phương án C (`\t` codec + migration `0135`), Snapshot Immutability, Sync-Tests (§8.6), HTML5 DnD
  - [reference-book.png](./reference-book.png) — Nguyên mẫu giáo trình `4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/`

---

## 1. Phạm vi, Quy chuẩn SSOT & Đánh giá Rủi ro (BMAD Risk Profile)

### 1.1 Quy chuẩn Single Source of Truth (SSOT từ `alignment.md`)
Để tránh kiểm thử lệch giữa các bản nháp Đợt 1 (`po-spec.md`, `ux-spec.md`, `tech-spec.md`), toàn bộ test case, assertion và tiêu chí Quality Gate **bắt buộc** tuân theo các điểm đã phân giải trong `alignment.md`:

| Hạng mục | Giá trị SSOT chốt để kiểm thử | Điểm cần tránh nhầm từ spec nháp |
| :--- | :--- | :--- |
| **Copy & Nhãn** | - `QUIZ_TYPE_DISPLAY.classify`: `{ label: "Classify into columns", instruction: "Drag and drop each word into the correct column." }`<br>- Preset chip `SKILLS`: `"Phân loại cột"`<br>- `TYPE_HINTS.classify`: `"Nghe (nếu có audio) và kéo thả hoặc chọn từng từ đặt vào đúng cột phân loại."` | Không assert `"Classify (Drag & Drop)"`, `"Phân loại theo cột"` hay `"Sort each item..."` |
| **Lưu ví dụ mẫu cột** | **Phương án C:** `<Title>\t<Example>` trong `optionBank: string[]` + cột DB mới `quiz_attempt.option_bank_snapshot` (migration `0135`). **`0..1` ví dụ mẫu/cột**, `CLASSIFY_TITLE_MAX = 120`, `CLASSIFY_EXAMPLE_MAX = 79` (cộng `\t` = `200`). | Không tồn tại field `columnExamples[][]` hay giới hạn `0..3` ví dụ/cột rời |
| **Số từ tối thiểu khi `ready`** | **`1..40` từ** (`>= 1` từ, khớp contract `questions.min(1).max(40)`). | Không chặn `1` từ khi `ready` (loại bỏ ngưỡng `>= 2` của UX nháp) |
| **Độ dài `stem` từ/cụm từ** | `1..200` ký tự ở UI editor (`maxLength={200}`), schema giữ `max(2000)` plain text. | Không khóa UI ở `120` ký tự như PO nháp |
| **Giới hạn số cột** | Trần cứng **`2..8` cột** (`CLASSIFY_COLUMN_MIN = 2`, `CLASSIFY_COLUMN_MAX = 8`, `"A".."H"`) trên **CẢ** Teacher Composer lẫn Admin Library. | Không cho phép Admin Library giãn lên `20` cột cho `classify` |
| **Xóa cột có `>= 1` từ (`AC-5`)** | Mặc định an toàn: hiện xác nhận inline, chuyển các từ về **"Từ chưa gán cột"** (`answer = ""`), gỡ mã cột khỏi `alts`, dịch lùi 1 bậc mọi mã `> removeIndex` trong cả `answer` & `alts`; kèm nút phụ tùy chọn *"Xóa luôn K từ của cột này"*. | Không tự ý xóa mất từ khi bấm nút xóa cột mặc định |
| **Công nghệ DnD** | **Native HTML5 DnD + Click/Tap-to-Place + Keyboard A11y** (`0` dependency mới). | Không cài hay mock `@dnd-kit/core` |
| **Visual Design v2 & `data-testid`** | 100% token từ `ux-spec.md` §1–§7 (Word Bank `border-[1.5px] border-dashed border-input bg-muted/30`; Header Light `bg-primary text-primary-foreground` vs Dark `dark:bg-secondary dark:text-foreground dark:border-b dark:border-border dark:border-t-2 dark:border-t-primary`). | Không dùng `border-primary/40` ở Word Bank như Tech nháp |
| **Ẩn Band IELTS** | Ẩn ước tính Band IELTS cho **mọi bài `classify` thuần** (`isClassify?: boolean` trong `estimateObjectiveIeltsBand`), kết hợp giữ nguyên rule ẩn Band/level cho `classType === "communication"`. | Không chỉ ẩn riêng lớp Giao tiếp mà quên ẩn bài `classify` thuần |
| **Tên component** | - Editor (`packages/ui`): `ClassifyBoardEditor` (trong `classify-columns-editor.tsx` hoặc `classify-board-editor.tsx`, export `ClassifyBoardEditor`) thay cho `OptionBankEditor` + `AnswerKeyGrid`.<br>- Runtime (`packages/ui`): `QuizClassifyBoard` (trong `classify-board.tsx`, export cả `ClassifyBoard` / `QuizClassifyBoard`) cho cả `mode="take"` và `mode="review"`; `ClassifyPreviewBoard` (`classify-preview-board.tsx`) cho static preview. | Không render song song `OptionBankEditor` + `AnswerKeyGrid` khi `typeId === "classify"` |

### 1.2 Risk Profile (Đánh giá Rủi ro theo hướng Risk-Based Testing)

| Mã rủi ro | Mức độ | Khả năng × Tác động | Mô tả rủi ro | Chiến lược & Tầng kiểm thử chặn rủi ro |
| :--- | :---: | :---: | :--- | :--- |
| **`R-01`** | **P0 Blocker** | Trung bình × Nghiêm trọng | Rò rỉ đáp án, `alts`, `explanation`, `transcript` qua `GET /quiz`, hoặc bypass `409 in_progress`, hoặc spoil số đáp án cột (`3-2-2-3`) qua chiều cao/độ dài/số `#1..#N`. | Leak-check 3 lớp (JSON keys, body text, 409 in-progress) trong `student-quiz.test.ts` + E2E Test 1; assert `items-stretch` & `boundingBox` bằng nhau trong `classify-board.test.tsx` + E2E. |
| **`R-02`** | **P0 Blocker** | Cao × Nghiêm trọng | Mất tính bất biến Snapshot (`quiz_attempt.option_bank_snapshot`): sửa/đảo thứ tự cột, propagate Study Pack hoặc xóa `assignment_test` (`testId = null`) làm sai kết quả bài đã nộp; hoặc lệch `startIndex` khi practice nhiều part. | Test write-once & read-precedence + kịch bản phá hoại sửa/đảo cột + `DELETE assignment_test` trên cả 4 endpoint (`quiz`, `summary`, `detail`, `grading?v=2`) ở `student-quiz.test.ts`, `student-practice.test.ts`, `grading.test.ts`. |
| **`R-03`** | **P0 Blocker** | Cao × Nghiêm trọng | Vỡ `.strict()` Zod schema khi rolling deploy nếu server emit thừa `item.stem`, `type: "classify"`, `detail.optionBank`, hoặc `detail.groups` cho các attempt non-classify. | Snapshot contract test trên payload non-classify (`mcq`, `tfng`, `gap`, `match`, `writing`) parse qua bản `.strict()` cũ trong `student-quiz.contracts.test.ts` & `student-quiz.test.ts`. |
| **`R-04`** | **P0 Blocker** | Cao × Cao | Bẫy Zod `.trim()` nuốt `\t` đầu chuỗi (`"\tplace"` → `"place"`), khiến cột không có tiêu đề nhưng có ví dụ mẫu vượt qua schema `ready`. | Test `hasLeadingEmptyClassifyTitle` trước `.trim()` trên `assignmentPromptCreateSchema`, `libraryQuestionGroupSchema`, `libraryExerciseCreateSchema`, `updateAssignmentPrompt` và `optionBankIssue`. |
| **`R-05`** | **P0 Blocker** | Cao × Cao | Lệch chỉ số `answer`/`alts` khi xóa hoặc đổi chỗ cột (`AC-5`), hoặc `409 PROMPT_CONTENT_LOCKED` bỏ lọt thay đổi ví dụ mẫu sau `\t` hoặc báo `409` giả khi sửa metadata. | Unit test `removeClassifyColumn` & `swapClassifyColumns` (`classify.test.ts`); integration test `prompt-content-lock.test.ts` đổi riêng ví dụ mẫu sau `\t` → 409, đổi metadata → 200. |
| **`R-06`** | **P0 Blocker** | Trung bình × Cao | Lộ ký tự `\t` thô hoặc chữ cái `"A"/"B"` vô nghĩa trên `AttemptCompactList`, `/detail`, `AutoSubmissionView`, `AnswersCheckingPanel`, `OptionBankList`, hoặc prompt AI (`openai-generator.ts`). | Assert không chứa `"\t"` và không hiện mã cột trần trên `quiz-review.ts`, `openai-generator.test.ts`, `attempt-compact-list.test.tsx`, `auto-submission-view.test.tsx`, `answers-checking-panel.test.tsx`, và E2E Test 2. |
| **`R-07`** | **P1 High** | Cao × Cao | Vỡ ký tự IPA (`/eɪ/`, `/ɒ/`, `/ɪ/`, `/ʌ/`) do CSS `uppercase` / `font-mono`, hoặc tràn ngang tại `375×812` / `320px` reflow, hoặc vỡ tương phản header cột ở Dark mode. | Computed-style check (`textTransform === "none"`, không `font-mono`) + reflow `0px` horizontal overflow across `1440/768/375/320` × `Light/Dark` + `design:compare`. |
| **`R-08`** | **P1 High** | Cao × Cao | Mobile sticky Word Bank che nút hoặc kẹt cuộn dọc; `AnnotatableTextSurface` kích hoạt từ điển nhanh khi kéo/tap chip; DOM lồng `<button>` trong `<button>`. | Mobile E2E touch test (`375×812` / `390×844`), kiểm tra DOM `button button` count = 0, xác nhận `QuizClassifyBoard` nằm ngoài `AnnotatableTextSurface`. |
| **`R-09`** | **P1 High** | Trung bình × Cao | Lỗi Keyboard A11y: rơi focus về `document.body` khi Word Bank hoặc cột vừa rỗng; lặp vùng `aria-live`; phím `1..8` kích hoạt nhầm trong `<input>` hoặc khi giữ `Alt/Ctrl/Meta`. | Component test bàn phím chi tiết trong `classify-board.test.tsx` + kiểm tra focus target & 1 `classify-live-region` duy nhất. |
| **`R-10`** | **P1 High** | Cao × Trung bình | Cắt cụt số cột `20 → 8` khi materialize Study Pack; bẫy `keepBank` kéo chuỗi `\t` sang `match`; 7 file sync-test hiện hữu fail khi thêm `classify`. | Test `study-pack-clone.test.ts` + `admin-library.test.ts`, `composer-transitions.test.ts`, và kiểm tra đủ 7 file sync-tests trong `tech-spec.md` §8.6. |

### 1.3 Phát hiện trực tiếp từ Codebase (Pitfalls cần xử lý ở Đợt 2B & Đợt 3)
Qua đối chiếu trực tiếp worktree `/data/projects/teacher-os-feat-drag-drop-classify` trước khi lập test plan, ghi nhận **4 điểm lưu ý thực địa** sau:

1. **`apps/e2e/specs/helpers-quiz.ts` chưa hỗ trợ `audioName`/`audioKey` và `classMeta.type`:** Hàm `seedQuizFixture` hiện hardcode `audio_name = ""` (dòng 277), không insert `audio_key` và `classMeta` chỉ nhận `level | mode | schedule | startDate` (dòng 129–134), chưa có `type` (`"communication"`). Vì vậy khi viết `student-quiz-classify.spec.ts` ở Đợt 2B, cần tạo bài Listening bằng luồng upload MP3 thật qua Teacher UI (`composer-audio-input` như `teacher-listening-audio-upload.spec.ts`) hoặc helper upload/DB cục bộ cho `speaking-sample.mp3` + đặt `class.type = 'communication'` để test thật cả `<audio data-testid="quiz-audio-player">` lẫn ẩn Band lớp Giao tiếp.
2. **`packages/db/src/migrations/meta/` lưu cả `_journal.json` lẫn `013X_snapshot.json`:** Hiện repo đang có tới `0134_snapshot.json` và `idx: 134` trong `_journal.json`. Khi Hải tạo migration `0135_quiz_attempt_option_bank_snapshot.sql`, Đợt 3 cần kiểm tra cả `_journal.json` (`idx: 135`) lẫn test migration kiểu `apps/server/src/quiz-attempt-option-bank-snapshot-migration.test.ts` chạy `migrate()` trên DB có sẵn bản ghi `quiz_attempt` cũ (`option_bank_snapshot IS NULL`).
3. **Độ lệch nhỏ về tên `data-testid` ngay trong `ux-spec.md`:** Mục §4.3 (dòng 436) ghi `classify-editor-add-{colId}`, trong khi bảng chuẩn QA/E2E §7 (dòng 624) ghi `classify-editor-add-word-{colId}`. **Chốt chuẩn bắt buộc dùng `classify-editor-add-word-{colId}`** theo §7 (bảng chuẩn QA & E2E) và kiểm chứng đúng tên này ở cả component test lẫn Đợt 3.
4. **Tên file test thực tế trong `apps/server`:** Repo dùng `apps/server/src/routes/student-quiz.test.ts` (không phải `student.test.ts`), tách riêng `apps/server/src/routes/assignments/prompt-content-lock.test.ts` (`#630`) và `apps/server/src/routes/hybrid-assignment.test.ts` (`#574`). Toàn bộ ma trận bên dưới ánh xạ theo đúng đường dẫn thật của repo.

---

## 2. Ma trận Traceability Đầy đủ: `AC-1` .. `AC-35`

### 2.1 Story 1 — Giáo viên tạo, chỉnh sửa, xem trước & chạy thử đề `classify` (`AC-1`..`AC-12`)

| ID | Tóm tắt yêu cầu (SSOT `alignment.md` + `po-spec.md`) | Tầng kiểm thử | File test dự kiến | Điều kiện PASS cụ thể |
| :---: | :--- | :--- | :--- | :--- |
| **`AC-1`** | Hiện chip `"Phân loại cột"` (`type = "classify"`) trong `PromptComposer` cho toàn bộ parts của 4 skill (`listening s1..s4`, `vocabulary v1`, `grammar g1`, `reading p1..p3`); ẩn trên `writing`/`speaking`; hỗ trợ gắn thêm phần Writing (`#574`). | Unit, Component, Server Integration | `packages/ui/src/components/assignments/editor/assignment-presets.test.ts`, `apps/web/src/components/assignments/prompt-composer.test.tsx`, `apps/server/src/routes/hybrid-assignment.test.ts` | - `SKILLS` chứa `classify` với nhãn `"Phân loại cột"` ở đúng 11 part (`s1..s4`, `v1`, `g1`, `p1..p3`), `KIND.classify === "letter"`.<br>- Chọn `writing` hoặc `speaking` không thấy chip `classify`.<br>- Bật "Thêm phần Writing" trên đề `classify` lưu & nộp bài giữ tách biệt `answers[]` và `essay`. |
| **`AC-2`** | `ClassifyBoardEditor` quản lý `2..8` cột (`A..H`) khi `ready`, giữ nguyên IPA Unicode (`/eɪ/`, `/ɒ/`, `/ɪ/`, `/ʌ/`, `ˈ`, `ˌ`) và tiếng Việt không bị `uppercase`, hỗ trợ thêm/xóa/đổi chỗ cột (`←`/`→`). | Unit, Component, Visual | `packages/api/src/lib/classify.test.ts` *(MỚI)*, `packages/ui/src/components/assignments/editor/classify-board-editor.test.tsx` *(MỚI)*, `packages/ui/src/components/assignments/editor/question-key-editor.test.tsx` | - Khi `typeId === "classify"`, `QuestionKeyEditor` chỉ render `ClassifyBoardEditor` (không render `OptionBankEditor`/`AnswerKeyGrid`).<br>- Hiển thị 2 thẻ cột ảo ban đầu khi `optionBank` rỗng; thêm tới tối đa 8 cột (`A..H`), nút `+ Thêm cột` disabled ở cột 8.<br>- Nhập `/eɪ/` giữ nguyên lowercase IPA Unicode, computed CSS không `uppercase`. |
| **`AC-3`** | Mỗi cột cho phép `0..1` ví dụ mẫu (`0..79` ký tự, Phương án C `\t`, tùy chọn); nhập từ trùng ví dụ mẫu bất kỳ hiển thị cảnh báo mềm (`bg-warn-soft`, không chặn lưu). | Unit, Component | `packages/api/src/lib/classify.test.ts` *(MỚI)*, `packages/ui/src/components/assignments/editor/classify-board-editor.test.tsx` *(MỚI)* | - Cột `0` ví dụ mẫu (`"/eɪ/"`) và cột có ví dụ mẫu (`"/eɪ/\tplace"`) đều hợp lệ.<br>- `encodeClassifyColumnLive("", "place")` giữ `"\tplace"` khi đang gõ.<br>- Nhập từ `"place"` (hoặc `"PLACE"`) khi cột có ví dụ `"place"` → hiện cảnh báo mềm `bg-warn-soft` vẫn cho bấm lưu `ready`. |
| **`AC-4`** | Thêm/sửa `1..40` từ (`1..200` ký tự UI), chọn đáp án bằng tên cột (`A · /eɪ/`), chọn `alts` nhiều cột (`" / "`), nhập `explanation` RTE, Smart Multi-Paste (`·`, `,`, `;`, `\n`), cảnh báo mềm trùng `stem`. | Unit, Component | `packages/ui/src/components/assignments/editor/classify-board-editor.test.tsx` *(MỚI)*, `packages/ui/src/components/assignments/editor/bulk-key-paste.test.ts` | - Enter tại `classify-editor-add-word-{colId}` thêm từ vào cột & giữ focus (thay dòng rỗng mặc định từ `emptyComposer`).<br>- Dán `"say · space · strange"` tách đúng 3 từ, dừng ở `maxQuestions = 40`.<br>- Drawer chi tiết từ đổi được cột (`<Select>`), chọn `alts` checkbox serialize `"B / C"`, nhập được `explanation`.<br>- Trùng `stem` hiện cảnh báo mềm không chặn lưu. |
| **`AC-5`** | Xóa cột vị trí `k` có `>= 1` từ: hỏi xác nhận inline, mặc định chuyển từ sang **"Từ chưa gán cột"** (`answer = ""`), xóa `k` khỏi `alts`, dịch lùi 1 bậc mọi mã `> k` trong cả `answer` & `alts`; kèm nút phụ *"Xóa luôn K từ"*. | Unit, Component | `packages/api/src/lib/classify.test.ts` *(MỚI)*, `packages/ui/src/components/assignments/editor/classify-board-editor.test.tsx` *(MỚI)* | - `removeClassifyColumn` với cột `B` đang có từ trỏ `B`, `C`, `D` và `alts: "B / D"` → từ trỏ `B` về `""`, `C→B`, `D→C`, `alts` thành `"C"`.<br>- Xóa cột ở UI khi có `>= 1` từ yêu cầu xác nhận inline; chọn mặc định chuyển từ sang vùng "Từ chưa gán cột" không mất dữ liệu; chọn nút phụ thì xóa cả K từ. |
| **`AC-6`** | Đồng bộ validation `draft` vs `ready` giữa UI (`composer-transitions.ts`) và API (`contracts.ts`, `assignment-service.ts`): `ready` yêu cầu `2..8` cột không rỗng/không trùng, `1..40` từ có `stem` & `answer`, `alts` hợp lệ, Listening có audio, Reading có passage; cho phép cột `0` đáp án & `questions.length > optionBank.length`. | Unit, Server Integration | `packages/api/src/assignment-question-schema.test.ts`, `apps/web/src/components/assignments/composer-transitions.test.ts`, `apps/server/src/lib/assignments/assignment-service.test.ts` | - `draft`: cho lưu `< 2` cột, `0` từ, chưa audio; chặn `> 8` cột, `"\tplace"` thiếu tên cột, hoặc vượt max length.<br>- `ready`: chấp nhận `4` cột + `10` từ (`3-2-2-3`) và cột nhiễu `0` từ + `40` từ; từ chối `< 2` cột, trùng tên cột NFC/case, `"\tplace"`, `answer`/`alts` vượt biên, thiếu audio Listening / passage Reading trên cả `POST` và `PATCH draft → ready`. |
| **`AC-7`** | Đổi skill/part/type khi đã có nội dung `classify` (tên cột, ví dụ, từ, giải thích) bật `ConfirmDialog`; đổi part/type trong Listening giữ nguyên audio & transcript; đổi `classify ↔ match` không rò `optionBank` chứa `\t` (`keepBank`). | Unit, Component | `apps/web/src/components/assignments/composer-transitions.test.ts`, `apps/web/src/components/assignments/prompt-composer.test.tsx` | - `hasPrimaryAuthoringContent` / `structuralChangeLosesContent` trả `true` khi mới chỉ nhập tên cột hoặc ví dụ mẫu.<br>- Đổi `s1 → s2` hoặc `classify → mcq` trong Listening giữ `audioFileId`, `audioName`, `transcript`; đổi `classify ↔ match` trong cùng skill xóa sạch `optionBank` thay vì giữ `\t`. |
| **`AC-8`** | Cô lập mixed-type trên Teacher `PromptComposer`: đề non-classify cấm `question.type === "classify"`; đề `classify` cấm câu mang `type` khác; `AnswerKeyGrid` loại `classify` khỏi dropdown từng câu. | Unit, Server Integration, Component | `packages/api/src/assignment-question-schema.test.ts`, `apps/server/src/lib/assignments/assignment-service.test.ts`, `packages/ui/src/components/assignments/editor/answer-key-grid.test.tsx` | - `POST`/`PATCH` đề `mcq` có câu `type: "classify"` → `400`.<br>- `POST`/`PATCH` đề `classify` có câu `type: "mcq"` → `400`.<br>- `AnswerKeyGrid` không hiển thị option `"classify"` trong select đổi dạng câu lẻ. |
| **`AC-9`** | Autosave nháp trình duyệt (`assignment-draft-store.ts`, `assignment-preview-draft.ts`) bảo toàn đầy đủ cột, ví dụ mẫu `\t`, danh sách từ, `answer`/`alts`, `explanation` qua reload & qua `/assignments/preview`. | Unit | `apps/web/src/lib/assignment-draft-store.test.ts`, `apps/web/src/lib/assignment-preview-draft.test.ts`, `apps/web/src/routes/_auth/assignments/new.test.tsx` | - Round-trip lưu `ComposerValue` có `optionBank: ["/eɪ/\tplace", ...]` vào `localStorage` rồi đọc lại giữ nguyên 100% ví dụ mẫu, `alts` và `questions`. |
| **`AC-10`** | Xem trước tĩnh (`StudentPreviewPaper`, `PromptStudentPaper`, `PromptPreviewPanel` `/assignments`) dùng `ClassifyPreviewBoard` khớp bố cục sách (Word Bank nét đứt + lưới cột + ví dụ mẫu + vùng thả đồng đều, không lộ đáp án hay đếm slot). | Component, Visual | `packages/ui/src/components/quiz/classify-preview-board.test.tsx` *(MỚI)*, `apps/web/src/components/assignments/student-preview-paper.test.tsx`, `apps/web/src/components/assignments/prompt-preview-aside.test.tsx` | - Tab học viên của `ClassifyPreviewBoard` render Word Bank xáo trộn tất định theo `promptId ?? title ?? "preview"`, không lộ `answer`/`alts`/tổng đáp án.<br>- Không chứa `\t` thô trên DOM; panel `360px` không tràn ngang. |
| **`AC-11`** | Chạy thử & Soi bài mô phỏng (`PreviewQuizSimulation` / `buildQuizSim`) hoạt động client-side không lưu DB: xáo trộn theo `simKey`, kéo/tap/chọn, nộp chấm bằng `gradeQuiz`, xem `AttemptScoreCard` & `AttemptCompactList` tên cột sạch, bấm "Làm lại" tăng `simKey`. | Unit, Component | `apps/web/src/lib/assignment-quiz-sim.test.ts`, `apps/web/src/components/assignments/preview-quiz-simulation.test.tsx` | - Đề `classify` chạy thử đặt đủ 10 từ → nộp bài chấm đúng `correctCount`, `AttemptCompactList` hiện `/eɪ/` (không hiện `"A"` hay `"\tplace"`).<br>- Bấm "Làm lại" reset toàn bộ từ về Word Bank và đổi `simKey`. |
| **`AC-12`** | Đề `classify` đã có `quiz_attempt` (kể cả `in_progress`) bị khóa `409 PROMPT_CONTENT_LOCKED` khi `PATCH` sửa cột, ví dụ mẫu sau `\t`, từ, `answer`/`alts`, hoặc `type`; vẫn cho sửa metadata (`title`, `band`, `source`, `status`) trả `200` không lỗi 409 giả. | Server Integration | `apps/server/src/routes/assignments/prompt-content-lock.test.ts`, `apps/server/src/lib/assignments/assignment-service.test.ts` | - `PATCH` đổi `"/eɪ/\tplace"` → `"/eɪ/\tmake"` hoặc `"/eɪ/"` khi đã có attempt → `409` mã `PROMPT_CONTENT_LOCKED`.<br>- `PATCH` sửa `title`/`band`/`source`/`status` với `optionBank` giữ nguyên → `200` (0 false positive). |

### 2.2 Story 2 — Học viên làm bài `classify` (`AC-13`..`AC-22`)

| ID | Tóm tắt yêu cầu (SSOT `alignment.md` + `po-spec.md`) | Tầng kiểm thử | File test dự kiến | Điều kiện PASS cụ thể |
| :---: | :--- | :--- | :--- | :--- |
| **`AC-13`** | `GET /api/student/assignments/:id/quiz` & `GET /api/student/practice/:testId` trả `optionBank` (tên cột + `\t` ví dụ), `questions[].stem` theo snapshot (nếu đã start) và **tuyệt đối không** rò rỉ `answer`, `alts`, `explanation`, `note`, `transcript`. | Server Integration, Playwright E2E | `apps/server/src/routes/student-quiz.test.ts`, `apps/server/src/routes/student-practice.test.ts`, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - Quét đệ quy JSON response: 0 key thuộc tập `{"answer", "alts", "explanation", "note", "transcript", "correctCount"}` và 0 giá trị đáp án/transcript trước khi nộp bài. |
| **`AC-14`** | `QuizPaper` render đúng thứ tự: Audio/Passage → Intro/Instruction → Word Bank nét đứt → Lưới cột phân loại có tiêu đề Unicode IPA + ví dụ mẫu cố định; tắt `OptionBankList` thừa; đặt `QuizClassifyBoard` ngoài `AnnotatableTextSurface`; audio không remount khi kéo thả. | Component, Playwright E2E | `packages/ui/src/components/quiz/quiz-paper.test.tsx`, `packages/ui/src/components/quiz/classify-board.test.tsx` *(MỚI)*, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - `QuizPaper` ẩn `OptionBankList` cho part/group `classify`.<br>- `[data-testid="classify-board"]` không nằm trong `[data-annotatable-surface]`.<br>- Ví dụ mẫu có nhãn `"Ví dụ"`, `draggable={false}`, không có nút `×`.<br>- DOM `<audio data-testid="quiz-audio-player">` giữ nguyên reference khi kéo thả chip. |
| **`AC-15`** | Anti-spoiler: mọi cột dùng `items-stretch` & cùng `min-h-[144px] sm:min-h-[168px]`, không hiện `0/3` hay dòng kẻ cố định theo số đáp án, không khóa giới hạn thả vào 1 cột (thả được `0..N` từ). | Component, Playwright E2E, Visual | `packages/ui/src/components/quiz/classify-board.test.tsx` *(MỚI)*, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - Ở trạng thái ban đầu của Fixture `3-2-2-3`, chiều cao `boundingBox().height` của 4 cột chênh lệch `<= 1px`.<br>- Text board không chứa `"0/3"`, `"0/2"`, `"Còn ... chỗ"`.<br>- Thả toàn bộ 10 từ vào duy nhất cột `A` thành công không bị chặn. |
| **`AC-16`** | Word Bank xáo trộn tất định (`shuffleClassifyIndices`) theo `attemptId ?? assignmentId ?? testId ?? "classify"`; anti-identity với `n >= 3`; ổn định sau F5; giữ nguyên `q` gốc; ẩn số `#1..#N` trên chip ở Take Mode. | Unit, Component, Playwright E2E | `packages/api/src/lib/classify.test.ts` *(MỚI)*, `packages/ui/src/components/quiz/classify-board.test.tsx` *(MỚI)*, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - Thứ tự hiển thị chip khác `[0..9]` ban đầu của fixture.<br>- Sau F5 reload, các chip chưa xếp trong Word Bank giữ nguyên chính xác thứ tự cũ.<br>- Chip ở Take Mode không hiển thị prefix `#1`, `#2`... |
| **`AC-17`** | Native HTML5 Drag & Drop 3 chiều: Word Bank → Cột, Cột X → Cột Y, Cột X → Word Bank; feedback highlight dropzone (`dragEnterCount` không nhấp nháy); không tạo bản sao trùng chip. | Component, Playwright E2E | `packages/ui/src/components/quiz/classify-board.test.tsx` *(MỚI)*, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - `dragStart` đặt cả `application/x-classify-q`, `text/plain` và `draggingQRef`.<br>- Kéo chip `q` qua 3 luồng gọi đúng `onAnswer(q, "A")`, `onAnswer(q, "B")`, `onAnswer(q, "")`; tổng số `[data-testid^="classify-word-chip-"]` luôn đúng bằng `N` (0 duplicate). |
| **`AC-18`** | Click/Tap-to-place & nút `×`: bấm chip đánh dấu `data-selected="true"` + hiện `classify-selection-banner` + nút `classify-col-place-btn-{colId}`; bấm lại để hủy; nút `×` (`classify-chip-remove-{q}`) là sibling `<button>` chạm `min-h-11`/`size-10`. | Component, Playwright E2E | `packages/ui/src/components/quiz/classify-board.test.tsx` *(MỚI)*, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - Chạm chip → chọn cột → chip chuyển vào cột & clear selection.<br>- Bấm chip đang trong cột → chạm `classify-word-bank` → trả về Word Bank.<br>- Không có `<button>` lồng trong `<button>` trong DOM; bấm `×` chỉ gỡ từ, không kích hoạt chọn cột. |
| **`AC-19`** | Keyboard A11y & Screen Reader: `Tab`/`Shift+Tab`, `Enter`/`Space`, `1..8` (`a..h`), `Backspace`/`Delete`, `Escape`, focus restoration không rơi về `document.body`, duy nhất 1 `classify-live-region` (`aria-live="polite"`). | Component, Playwright E2E | `packages/ui/src/components/quiz/classify-board.test.tsx` *(MỚI)*, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - Luồng chỉ dùng bàn phím đặt & gỡ hết bài không chạm chuột; khi Word Bank vừa rỗng hoặc cột vừa rỗng, `document.activeElement !== document.body`.<br>- Đếm `[data-testid="classify-live-region"]` = `1` và text cập nhật tiếng Việt sau mỗi thao tác.<br>- Nhấn `1..8` khi đang gõ ở `<input>` ngoài board hoặc giữ `Ctrl+1` không kích hoạt đặt từ. |
| **`AC-20`** | Autosave tức thì (`QuizAttemptStore` + `localStorage` mirror + `PATCH /api/student/attempts/:id/answers`) & khôi phục nguyên vẹn sau F5 reload hoặc `QuizResumeDialog`; thao tác nhanh liên tiếp trên cùng `q` giữ giá trị cuối. | Server Integration, Playwright E2E | `apps/server/src/routes/student-quiz.test.ts`, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - Đặt 1 từ → chuyển cột liên tiếp → trả về Word Bank → đặt lại → đợi `save-state[data-state="saved"]` → F5 + bấm "Tiếp tục" khôi phục chính xác 100% vị trí từng từ. |
| **`AC-21`** | Đồng bộ `QuizNavigator`: đếm chính xác `Đã trả lời X/N câu` (không tính ví dụ mẫu); đổi trạng thái nút `1..N` khi đặt/gỡ; bấm nút số `i` cuộn tới & highlight/focus chip `q = i - 1` (kể cả trong cột hay Word Bank). | Component, Playwright E2E | `packages/ui/src/components/quiz/quiz-paper.test.tsx`, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - Đặt 3 từ → `navigator-progress` hiện `Đã trả lời 3/10 câu`; gỡ 1 từ → `2/10 câu`.<br>- Bấm nút navigator số 5 làm `[data-testid="classify-word-chip-4"]` nhận focus/ring nhấn và badge `#5` tạm thời. |
| **`AC-22`** | Nộp bài: nếu còn từ ở Word Bank → mở `QuizSubmitGuardDialog` báo đúng số từ chưa làm; nếu đủ `N/N` → mở `Xác nhận nộp bài`; submit 2 lần idempotent trả cùng `QuizSubmitResult`. | Server Integration, Playwright E2E | `apps/server/src/routes/student-quiz.test.ts`, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - Chừa 1 từ chưa xếp → bấm Nộp bài hiện `"Bạn còn 1 câu hỏi chưa làm."`; bấm Nộp trong dialog chuyển về `/learn/quizzes/attempt/:id`.<br>- Gửi `POST /submit` 2 lần trả 200 cùng kết quả điểm. |

### 2.3 Story 3 — Chấm điểm tự động, Kết quả / Chi tiết & Giáo viên xem bài (`AC-23`..`AC-29`)

| ID | Tóm tắt yêu cầu (SSOT `alignment.md` + `po-spec.md`) | Tầng kiểm thử | File test dự kiến | Điều kiện PASS cụ thể |
| :---: | :--- | :--- | :--- | :--- |
| **`AC-23`** | Chấm tự động `gradeQuiz` trên `questionsSnapshot` + `optionBankSnapshot`: rỗng → `skipped`, khớp `answer` hoặc `alts` (`" / "`) → `correct`, khác → `wrong`; bất biến thứ tự từ trong cột; ví dụ mẫu không tính vào `totalCount`/điểm. | Unit, Server Integration | `packages/api/src/lib/grade-quiz.test.ts`, `apps/server/src/lib/grade-quiz.test.ts`, `apps/server/src/routes/student-quiz.test.ts`, `apps/server/src/routes/student-practice.test.ts` | - Fixture `4.2 Vowel sounds` kịch bản A (`7` đúng, `2` sai, `1` bỏ) trả `totalCount: 10`, `correctCount: 7`, `wrongCount: 2`, `skippedCount: 1`.<br>- Kịch bản B (nhập ngược thứ tự trong cột) trả `10/10`.<br>- Kịch bản C (`alts: "B"`) chấm đúng cả `"A"` lẫn `"B"`. |
| **`AC-24`** | Trang Summary `/learn/quizzes/attempt/$attemptId`: `AttemptScoreCard` hiện điểm tổng, **ẩn Band IELTS** cho bài `classify` thuần và lớp `communication`; `AttemptCompactList` hiện `stem` + tên cột thật (`/eɪ/`, `/ɒ/`, hoặc `/iː/ / /aɪ/`) — không hiện `A/B/C` hay `\t`. | Unit, Component, Server Integration, Playwright E2E | `packages/api/src/lib/ielts-band.test.ts`, `packages/ui/src/components/quiz/attempt-compact-list.test.tsx` *(MỚI)*, `packages/ui/src/components/quiz/attempt-score-card.test.tsx`, `apps/server/src/routes/student-quiz.test.ts`, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - `estimateObjectiveIeltsBand({ skill: "listening", correctCount: 7, totalCount: 10, isClassify: true }) === null`.<br>- `AttemptCompactList` render `under` + `/ɒ/` (gạch ngang) + `Đáp án: /ʌ/`; `strange` + `Chưa xếp` (hoặc `—`) + `Đáp án: /eɪ/`; 0 ký tự `\t` hoặc chữ cái cột `"A"`/`"B"`/`"C"`/`"D"` trần. |
| **`AC-25`** | Trang Chi tiết `/learn/quizzes/attempt/$attemptId/detail` (`mode="review"`): khóa kéo/chọn/gỡ (`disabled`), 2 tab **`Bài làm của bạn`** / **`Đáp án chuẩn`**, chip đúng (`✓`), chip sai (`✗` + gạch ngang + `→ /ʌ/`), dải `classify-review-skipped`, ví dụ mẫu `Ví dụ` vẫn giữ nguyên. | Component, Playwright E2E, Visual | `packages/ui/src/components/quiz/classify-board.test.tsx` *(MỚI)*, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - Tất cả chip có `draggable={false}`, không có nút `classify-chip-remove-*`.<br>- Tab `Bài làm của bạn` hiện `7✓`, `2✗` kèm `→ /ʌ/`, `→ /ɒ/`, dải `classify-review-skipped` chứa `strange → /eɪ/`.<br>- Chuyển tab `Đáp án chuẩn` gom đủ 10 từ về đúng 4 cột chuẩn kèm status badge từng từ. |
| **`AC-26`** | Hiển thị khối `classify-review-explanations` (`QuizExplanationDisclosure`) cho từ có `explanation` (cả đúng/sai/bỏ qua, hỗ trợ dẫn chứng `#1244`); bài Listening mở khóa `Transcript bài nghe` + `<audio>`; AI explanation (`openai-generator.ts`) sạch `\t`. | Server Integration, Component, Playwright E2E | `apps/server/src/lib/quiz-explanation/openai-generator.test.ts`, `apps/server/src/routes/student-quiz-ai-explanation.test.ts`, `packages/ui/src/components/quiz/classify-board.test.tsx` *(MỚI)*, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - Bấm mở giải thích hiện đúng text HTML giải thích & link dẫn chứng cuộn tới Transcript.<br>- Transcript Listening hiển thị ở `/detail` sau nộp.<br>- `openai-generator` build prompt có `A. /eɪ/ (ví dụ mẫu: place)`, 0 raw `\t`. |
| **`AC-27`** | `QuizNavigator` ở `mode="review"` gắn đúng icon/màu verdict cho từng nút `1..N`; bấm nút `i` cuộn tới & highlight chip `i - 1` trên bảng cột + dòng giải thích tương ứng. | Component, Playwright E2E | `packages/ui/src/components/quiz/quiz-paper.test.tsx`, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - `navigator-progress` hiện `Đúng 7 câu · Sai 2 · Bỏ qua 1`.<br>- Bấm nút câu sai số `5` (`under`) highlight chip `#5` trên cột và dòng giải thích #5. |
| **`AC-28`** | Giáo viên xem bài tự chấm trên `/grading/$attemptId` (`GET /api/grading/:attemptId?v=2` → `AutoSubmissionView`): chỉ đọc (0 `grade-form`), ẩn Band cho bài `classify` thuần / lớp Giao tiếp, `AttemptCompactList` sạch tên cột, tab dùng nhãn **`Bài làm của học viên`**, nhãn `"Học viên trả lời"` / `"Học viên chọn"` (`#978`). | Server Integration, Component, Playwright E2E | `apps/server/src/routes/grading.test.ts`, `apps/web/src/components/grading/auto-submission-view.test.tsx`, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - `GET /api/grading/:attemptId?v=2` đọc `optionBankSnapshot` ưu tiên trước live prompt.<br>- UI hiển thị `auto-submission-view`, `grade-form` count `= 0`, tab hiển thị `"Bài làm của học viên"`, 0 nhãn `"Bạn trả lời"` hay `"A/B/C"` thô. |
| **`AC-29`** | Bảo mật `409` khi `status === "in_progress"` trên summary/detail; chống IDOR/RBAC (`401`/`403`/`404`) trên student quiz, summary, detail và teacher grading. | Server Integration | `apps/server/src/routes/student-quiz.test.ts`, `apps/server/src/routes/student-practice.test.ts`, `apps/server/src/routes/grading.test.ts`, `apps/server/src/security.test.ts` | - Gọi summary/detail khi chưa submit → `409`.<br>- Học viên khác org / không có target → `404`/`403`.<br>- Giáo viên org B gọi `/api/grading/:attemptId?v=2` → `404`/`403`. |

### 2.4 Story 4 — Quản trị Thư viện đề, Self-Study Plan & Đồng bộ Study Pack (`AC-30`..`AC-35`)

| ID | Tóm tắt yêu cầu (SSOT `alignment.md` + `po-spec.md`) | Tầng kiểm thử | File test dự kiến | Điều kiện PASS cụ thể |
| :---: | :--- | :--- | :--- | :--- |
| **`AC-30`** | `LibraryExerciseEditor` (`apps/admin`) hỗ trợ `classify` trên 4 skill (`listening`, `vocabulary`, `grammar`, `reading`), dùng `ClassifyBoardEditor` khóa trần cứng **`2..8` cột** (không giãn 20 cột), `0..1` ví dụ mẫu, `1..40` từ, audio R2/URL, khớp `libraryExerciseCreateSchema`/`UpdateSchema`. | Unit, Server Integration, Component | `packages/api/src/assignment-question-schema.test.ts`, `apps/server/src/routes/admin-library.test.ts`, `apps/admin/src/components/library/library-exercise-editor.test.tsx` | - `libraryExerciseAllowedTypes` chứa `"classify"` ở cả 4 skill.<br>- Nhập cột thứ 9 ở Admin Library bị chặn (khớp trần 8 cột, không dùng `LIBRARY_OPTION_BANK_MAX = 20`).<br>- `exercise-groups-summary` hiện `{N} cột · {M} từ`. |
| **`AC-31`** | `PartForm` / `GroupCard` hỗ trợ `classify` trong `LIBRARY_READING_TYPES` (15→16) & `LIBRARY_LISTENING_TYPES` (20→21): part thuần hoặc mixed-group (`mcq` + `classify`) mỗi nhóm giữ `optionBank` & `startIndex..startIndex+count` độc lập; tab Thiết lập khóa `answersInline = false` & disable checkbox `dragDrop` kèm chú thích. | Unit, Component, Server Integration | `packages/api/src/library-contracts.test.ts`, `apps/server/src/routes/admin-library.test.ts`, `apps/admin/src/components/library/part-form.test.tsx`, `apps/admin/src/components/library/group-card.test.tsx` | - Tạo part Reading có Nhóm 1 `mcq` (câu 1–3) + Nhóm 2 `classify` (câu 4–13) lưu `ready` thành công, không vướng `optionBank.length < bankQuestions.length`.<br>- Tab Thiết lập của `GroupCard` dạng `classify` vô hiệu hóa `answersInline` và checkbox `dragDrop`, giữ nguyên giá trị boolean `dragDrop` khi lưu. |
| **`AC-32`** | `TestPreviewOverlay` (`test-preview-model.ts`) & `AnswersCheckingPanel`: bỏ cảnh báo giả `UnsupportedGroupFlag` `"dragDrop"` cho `classify`; render `ClassifyPreviewBoard` (không truyền `answer`/`alts`/`explanation`/`transcript` qua props học viên); `AnswersCheckingPanel` hiển thị `stem → tên cột`. | Unit, Component | `packages/api/src/lib/library-quiz-preview.test.ts`, `apps/admin/src/components/library/test-preview-model.test.ts`, `apps/admin/src/components/library/test-preview-overlay.test.tsx`, `apps/admin/src/components/library/answers-checking-panel.test.tsx`, `apps/web/src/components/assignment-tests/answers-checking-panel.test.tsx` | - `group.type === "classify"` + `dragDrop: true` → không xuất hiện cảnh báo chưa hỗ trợ kéo thả.<br>- Preview props phía học viên rỗng key đáp án/transcript.<br>- `AnswersCheckingPanel` render `1 · say → /eɪ/` sạch `\t`. |
| **`AC-33`** | Materialize & Propagate Study Pack (`study-pack-clone.ts`, `admin-library.ts`): clone `classify` bảo toàn đầy đủ `optionBank` chứa `\t` ví dụ, `questions`, `explanation`, audio; propagate phát hiện diff khi Admin sửa tên cột hoặc ví dụ mẫu sau `\t`, chỉ update prompt chưa có `quiz_attempt`, giữ `@superseded` cho lớp đã làm bài. | Server Integration | `apps/server/src/lib/study-pack-clone.test.ts`, `apps/server/src/routes/study-pack.test.ts`, `apps/server/src/routes/admin-library.test.ts` | - Gán Study Pack có `classify` 8 cột → `assignment_prompt` nhận nguyên vẹn `8` cột + `\t` ví dụ (0 cắt cụt).<br>- Admin sửa chỉ ví dụ mẫu `"/eɪ/\tplace"` → `"/eɪ/\tmake"` → lớp chưa attempt nhận bản mới; lớp có attempt giữ nguyên bản cũ (`@superseded`). |
| **`AC-34`** | Giáo viên xem & chạy thử bài `classify` trong Study Pack (`StudyPackItemViewer`, `TestPreviewPaper`) sử dụng `ClassifyPreviewBoard` / `PreviewQuizSimulation` hiển thị tên cột sạch không lộ `\t`. | Component | `apps/web/src/components/study-packs/study-pack-item-viewer.test.tsx`, `apps/web/src/components/assignment-tests/test-preview-paper.test.tsx` | - `StudyPackItemViewer` và `TestPreviewPaper` render `ClassifyPreviewBoard` với 4 cột + ví dụ mẫu sạch, không hiện chuỗi `"\tplace"`. |
| **`AC-35`** | Tương thích ngược Wire Contract cho `.strict()` rolling deploy: `quizAttemptItemSchema.stem` và `quizAttemptDetailSchema.optionBank/groups` chỉ emit khi có câu `classify`; attempt cũ/non-classify giữ nguyên 100% shape JSON cũ. | Unit, Server Integration | `packages/api/src/student-quiz.contracts.test.ts`, `apps/server/src/routes/student-quiz.test.ts`, `apps/server/src/routes/student-practice.test.ts` | - Kiểm chứng JSON response của attempt `mcq` không có bất kỳ key `stem`, `optionBank`, `groups` hay `type: "classify"`, parse qua schema `.strict()` trước PR thành công 100%. |

---

## 3. Ma trận Traceability Edge Cases: `EC-01` .. `EC-18`

| ID | Edge Case | AC liên kết | Tầng kiểm thử | File test dự kiến | Kịch bản kích hoạt & Điều kiện PASS cụ thể |
| :---: | :--- | :---: | :--- | :--- | :--- |
| **`EC-01`** | Hai từ trùng văn bản `stem` trong cùng Word Bank (vd 2 chip `"read"`) | `AC-4`, `AC-17`, `AC-20` | Unit, Component, Server Integration | `packages/api/src/lib/classify.test.ts` *(MỚI)*, `packages/ui/src/components/quiz/classify-board.test.tsx` *(MỚI)*, `apps/server/src/routes/student-quiz.test.ts` | - Định danh React `key={q}`, `data-testid="classify-word-chip-{q}"`, `id="quiz-q-{q+1}"` theo index `q`, không theo `stem`.<br>- Đặt chip 1 vào `A`, chip 2 vào `B` hoạt động độc lập không ghi đè; editor hiện cảnh báo mềm trùng `stem`. |
| **`EC-02`** | Cột rỗng (`0` đáp án đúng — cột nhiễu) | `AC-6`, `AC-15`, `AC-23` | Unit, Component, Server Integration | `packages/api/src/assignment-question-schema.test.ts`, `packages/ui/src/components/assignments/editor/classify-board-editor.test.tsx` *(MỚI)*, `packages/api/src/lib/grade-quiz.test.ts` | - Đề 4 cột mà cột `B` có `0` câu trỏ tới vẫn lưu `ready` 200 (editor chỉ nhắc nhẹ xám không chặn).<br>- Khi làm bài cột `B` vẫn cao bằng các cột khác và cho thả từ; nộp trống cột `B` chấm đúng 100% các cột kia. |
| **`EC-03`** | Phân bố lệch (`3-2-2-3`, `10-0-0-0`) & thả hết `N` từ vào 1 cột | `AC-15`, `AC-23` | Component, Unit, Playwright E2E | `packages/ui/src/components/quiz/classify-board.test.tsx` *(MỚI)*, `packages/api/src/lib/grade-quiz.test.ts`, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - Thả toàn bộ 10/10 từ vào cột `/eɪ/` không bị chặn hay tràn khung; 3 cột trống giữ nguyên `min-h`; `gradeQuiz` chấm đúng 3 câu `/eɪ/` và sai 7 câu còn lại. |
| **`EC-04`** | Từ có nhiều cột hợp lệ (`alts = "B"` hoặc `"B / C"`) | `AC-4`, `AC-23`, `AC-24` | Unit, Component, Playwright E2E | `packages/api/src/lib/classify.test.ts` *(MỚI)*, `packages/api/src/lib/grade-quiz.test.ts`, `packages/ui/src/components/quiz/attempt-compact-list.test.tsx` *(MỚI)*, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - Từ `"either"` (`answer: "A"`, `alts: "B"` với `/iː/` và `/aɪ/`): thả vào `/iː/` hay `/aɪ/` đều chấm `correct`; Summary & `/detail` hiển thị `/iː/ / /aɪ/`. |
| **`EC-05`** | Từ trong Word Bank trùng ví dụ mẫu của cột (vd `place`) | `AC-3`, `AC-14`, `AC-23` | Component, Unit | `packages/ui/src/components/assignments/editor/classify-board-editor.test.tsx` *(MỚI)*, `packages/ui/src/components/quiz/classify-board.test.tsx` *(MỚI)*, `packages/api/src/lib/grade-quiz.test.ts` | - Editor hiện cảnh báo mềm `bg-warn-soft` vẫn cho lưu `ready`.<br>- Take mode: `place` trong Word Bank kéo thả độc lập với `place` ví dụ mẫu của cột `/eɪ/`; `totalCount` chỉ đếm câu trong `questions[]`. |
| **`EC-06`** | Cột có `0` ví dụ mẫu vs cột có `1` ví dụ mẫu (tối đa `79` ký tự) | `AC-3`, `AC-14` | Unit, Component, Visual | `packages/api/src/lib/classify.test.ts` *(MỚI)*, `packages/ui/src/components/quiz/classify-board.test.tsx` *(MỚI)* | - Cột không ví dụ không render `classify-col-example-{colId}`, vẫn căn chỉnh cân đối bằng `items-stretch` với cột có ví dụ (`0..1` ví dụ, tối đa 79 ký tự). |
| **`EC-07`** | Tiêu đề cột chứa IPA Unicode & dấu `" / "` (vd `"Noun / Pronoun"`) gần `ALT_SEPARATOR` | `AC-2`, `AC-14`, `AC-23` | Unit, Component | `packages/api/src/lib/classify.test.ts` *(MỚI)*, `packages/api/src/lib/grade-quiz.test.ts`, `packages/ui/src/components/quiz/classify-board.test.tsx` *(MỚI)* | - `answer`/`alts` lưu mã vị trí `"A".."H"` nên tiêu đề `"Noun / Pronoun"` không làm vỡ tách `alts`.<br>- `formatClassifyAnswerDisplay("A / B", ["Noun / Pronoun", "Verb"])` trả `"Noun / Pronoun / Verb"` chính xác, không uppercase IPA. |
| **`EC-08`** | Tiêu đề cột dài (`60–120` ký tự) hoặc cụm từ dài (`isLongContent`) | `AC-14`, `AC-18` | Component, Visual 3-VP + 320px | `packages/ui/src/components/quiz/classify-board.test.tsx` *(MỚI)*, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - Khi `isLongContent` đúng (`maxColumnLabelLength > 20` hoặc `maxWordLength > 22`), Mobile `375px` chuyển sang `1` cột; mọi chip & header dùng `break-words min-w-0`, không tràn ngang, không che nút `×`. |
| **`EC-09`** | Số cột lớn (`5–8` cột) & Nhiều từ (`25–40` từ) | `AC-2`, `AC-14`, `AC-18` | Component, Visual 3-VP | `packages/ui/src/components/quiz/classify-board.test.tsx` *(MỚI)*, `packages/api/src/assignment-question-schema.test.ts` | - Desktop `@[700px]`: `5–6` cột xếp `3×2`, `7–8` cột xếp `4×2` (không nén 8 cột trên 1 hàng).<br>- 40 từ lưu & submit thành công, sticky Word Bank trên mobile cuộn được (`max-h-[28svh] overflow-y-auto`). |
| **`EC-10`** | Mobile/Tablet cảm ứng (`375×812`, `768×1024`) — vuốt cuộn vs chạm chọn | `AC-18`, `AC-19` | Component, Playwright E2E, Visual | `packages/ui/src/components/quiz/classify-board.test.tsx` *(MỚI)*, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - Tap-to-place hoạt động không cần kéo giữ; vuốt cuộn dọc trang & bên trong Word Bank không bị khóa bởi touch drag; nút `×` đạt `min-h-11` (`44px`) và `stopPropagation` không chọn nhầm cột. |
| **`EC-11`** | Xóa hoặc đổi chỗ cột trong Editor sau khi đã gán `answer` & `alts` | `AC-5` | Unit, Component | `packages/api/src/lib/classify.test.ts` *(MỚI)*, `packages/ui/src/components/assignments/editor/classify-board-editor.test.tsx` *(MỚI)* | - `swapClassifyColumns` hoán đổi đúng `answer` và từng token trong `alts`.<br>- `removeClassifyColumn` reset `answer = ""`, xóa mã cột khỏi `alts`, dịch lùi `C→B`, `D→C`. |
| **`EC-12`** | Đổi skill/part/type giữa chừng khi soạn (`s1 → s2`, `classify → mcq`, `classify → match`, `listening → vocabulary`) | `AC-7` | Unit, Component | `apps/web/src/components/assignments/composer-transitions.test.ts`, `apps/web/src/components/assignments/prompt-composer.test.tsx` | - Hiện `ConfirmDialog` khi đã có cột/ví dụ/từ.<br>- Đổi trong Listening giữ audio + transcript; đổi sang `vocabulary` xóa cả audio/transcript; đổi `classify ↔ match` trong cùng skill xóa sạch `optionBank` chứa `\t`. |
| **`EC-13`** | Sửa đề sau khi có attempt (`in_progress` / `submitted`) & Propagate Study Pack | `AC-12`, `AC-33` | Server Integration | `apps/server/src/routes/assignments/prompt-content-lock.test.ts`, `apps/server/src/routes/admin-library.test.ts` | - `PATCH` sửa cột/ví dụ sau `\t`/từ → `409 PROMPT_CONTENT_LOCKED`; sửa `title`/`status` → `200`.<br>- Study Pack propagate giữ nguyên bản `@superseded` cho lớp đã có attempt. |
| **`EC-14`** | Listening có audio (giữ ổn định `<audio>`) vs Vocab/Grammar/Reading (không bắt buộc audio, Reading bắt buộc `passage`) | `AC-1`, `AC-6`, `AC-14` | Server Integration, Component, Playwright E2E | `apps/server/src/lib/assignments/assignment-service.test.ts`, `packages/ui/src/components/quiz/quiz-paper.test.tsx`, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - Listening `ready` thiếu audio → `400`; Reading `ready` thiếu `passage` → `400`; Vocab/Grammar `ready` không audio/passage → `200`.<br>- `<audio>` không bị remount khi thao tác trên `QuizClassifyBoard`. |
| **`EC-15`** | Đổi cột nhanh liên tiếp, F5 reload & Double-submit | `AC-20`, `AC-22` | Server Integration, Playwright E2E | `apps/server/src/routes/student-quiz.test.ts`, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - Đổi đáp án cùng `q` (`A → B → "" → C`) liên tiếp rồi F5 giữ đúng giá trị cuối `"C"`.<br>- Bấm/gọi submit 2 lần trả cùng `QuizSubmitResult` idempotent, không lỗi 500. |
| **`EC-16`** | Nộp bài trắng (`0/N`) hoặc nộp thiếu từ (`skipped > 0`) | `AC-22`, `AC-23`, `AC-24`, `AC-25` | Unit, Server Integration, Playwright E2E | `packages/api/src/lib/grade-quiz.test.ts`, `apps/server/src/routes/student-quiz.test.ts`, `apps/e2e/specs/student-quiz-classify.spec.ts` *(MỚI)* | - Submit guard hiện đúng số từ chưa làm; confirm nộp chấm `skipped = N`, `correctCount = 0`, `AttemptCompactList` hiện `"—"` + tên cột đúng, `/detail` hiện đủ ở `classify-review-skipped`. |
| **`EC-17`** | Đề nhiều nhóm (`groups[]` `tfng` + `classify`) trên Admin Library & Đề gộp Writing (`#574`) | `AC-1`, `AC-31`, `AC-33` | Server Integration, Component | `apps/server/src/routes/admin-library.test.ts`, `apps/server/src/routes/student-practice.test.ts`, `apps/server/src/routes/hybrid-assignment.test.ts`, `packages/ui/src/components/quiz/quiz-paper.test.tsx` | - Practice nhiều part & nhiều nhóm chỉ đóng băng và render `optionBank` đúng dải `startIndex..startIndex+count` (offset cộng dồn giữa các part).<br>- Bài `classify` gộp Writing chấm đúng phần trắc nghiệm & lưu riêng `essay`. |
| **`EC-18`** | Lớp `communication` vs IELTS, XSS injection & `.strict()` rolling deploy | `AC-24`, `AC-28`, `AC-35` | Unit, Server Integration, Component | `packages/api/src/lib/ielts-band.test.ts`, `packages/api/src/student-quiz.contracts.test.ts`, `packages/ui/src/components/quiz/classify-board.test.tsx` *(MỚI)*, `apps/server/src/routes/student-quiz.test.ts` | - Lớp `communication` & bài `classify` thuần ẩn Band IELTS trên Student & Teacher.<br>- Nhập `<script>alert(1)</script>` vào tên cột/ví dụ/từ render literal string, 0 DOM script execution.<br>- Payload attempt thường pass `.strict()` cũ. |

---

## 4. Checklist Kiểm định Backend, Contract, DB Migration & Bảo mật

Mục này là cổng bắt buộc cho Đợt 2A Backend và phải được kiểm chứng lại bằng chứng thật ở Đợt 3:

### 4.1 Codec `\t` (`packages/api/src/lib/classify.ts`) & Migration DB (`0135`)
- [ ] **`BE-01` Live-typing vs Canonical Codec:**
  - `parseClassifyColumnRaw` & `encodeClassifyColumnLive` bảo toàn khoảng trắng đang gõ (vd `"Past Simple"` không mất dấu cách giữa) và luôn giữ `"\t" + example` ngay cả khi `title` đang tạm rỗng lúc gõ ví dụ trước.
  - `parseClassifyColumn`, `formatClassifyColumn`, `classifyColumnTitle` thay `[\r\n\t]+` thành `" "`, `.trim()`, cắt chuẩn `CLASSIFY_TITLE_MAX = 120` và `CLASSIFY_EXAMPLE_MAX = 79` (`120 + 1 + 79 = 200`).
  - `formatClassifyColumn("", "place")` trả về `""` (không tạo chuỗi mồ côi `"\tplace"`).
- [ ] **`BE-02` Hiển thị sạch tên cột (`formatClassifyAnswerDisplay`):**
  - `"A"` → `"/eɪ/"`; `"A / C"` → `"/eɪ/ / /ɪ/"`; `null` / `""` → `null`; thiếu `optionBank` → fallback nhãn gốc an toàn; 2 cột trùng tiêu đề (draft/dữ liệu cũ) → tự phân biệt `"A · Noun"`.
  - **Bất biến:** Output tuyệt đối không bao giờ chứa `"\t"` hay lộ ví dụ mẫu trong kết quả đáp án.
- [ ] **`BE-03` Deterministic Shuffle & Thao tác cột an toàn:**
  - `shuffleClassifyIndices(stems, seed)` cho kết quả giống hệt 100% với cùng `seed` giữa Node/Workers/Browser; với `n >= 3` không bao giờ trả thứ tự identity `[0, 1, ..., n-1]`; giữ nguyên vẹn hoán vị tập `[0..n-1]` kể cả khi có `stem` trùng nhau (`EC-01`).
  - `removeClassifyColumn` và `swapClassifyColumns` cập nhật nhất quán cả `answer` và mọi token trong `alts` (`ALT_SEPARATOR = " / "`).
- [ ] **`BE-04` DB Migration `0135_quiz_attempt_option_bank_snapshot.sql`:**
  - Kiểm tra SQL chỉ là `ALTER TABLE \`quiz_attempt\` ADD \`option_bank_snapshot\` text;` (nullable, zero-downtime cho dữ liệu cũ), `packages/db/src/schema/quiz-attempt.ts` khai báo `optionBankSnapshot: text("option_bank_snapshot")`, và `packages/db/src/migrations/meta/_journal.json` có `idx: 135` (cùng snapshot Drizzle nếu repo yêu cầu đồng bộ).
  - Test migration riêng (`apps/server/src/quiz-attempt-option-bank-snapshot-migration.test.ts` *(MỚI)*) chứng minh `migrate()` chạy xanh cả trên DB mới lẫn DB đã có sẵn `quiz_attempt` cũ (`option_bank_snapshot IS NULL`).

### 4.2 Snapshot Immutability (`quiz_attempt.option_bank_snapshot`)
- [ ] **`BE-05` Write-once khi Start Attempt (Assignment & Practice):**
  - `POST /api/student/assignments/:assignmentId/quiz/start` ghi `QuizOptionBankSnapshot` (`{ optionBank, groups }`) vào `quiz_attempt.option_bank_snapshot` khi prompt hoặc groups có `optionBank` không rỗng.
  - `POST /api/student/practice/:testId/attempts` ghi `QuizOptionBankSnapshot` đầy đủ và **tính đúng `startIndex` cộng dồn** qua từng part đối với bài luyện tập nhiều part / nhiều group.
- [ ] **`BE-06` Read Precedence & Kịch bản Phá hoại Đề gốc:**
  - Kiểm chứng thứ tự ưu tiên đọc (`attempt.optionBankSnapshot` > live prompt/part) trên **cả 4 endpoint**:
    1. `GET /api/student/assignments/:id/quiz` & `GET /api/student/practice/:testId` (Take / Resume)
    2. `GET /api/student/attempts/:attemptId` (Summary + `AttemptCompactList`)
    3. `GET /api/student/attempts/:attemptId/detail` (Student Review Detail)
    4. `GET /api/grading/:attemptId?v=2` (Teacher `AutoSubmissionView`)
  - **Kịch bản test phá hoại bắt buộc:** Sau khi học viên start & submit bài `4.2 Vowel sounds`, trực tiếp trong DB/Admin sửa đổi tiêu đề cột, sửa ví dụ mẫu, đảo thứ tự cột `A ↔ B` ở bảng gốc, propagate Study Pack, và **xóa bản ghi `assignment_test` (`quiz_attempt.test_id` thành `NULL` qua `ON DELETE SET NULL`)** → cả 4 endpoint vẫn trả nguyên vẹn 4 cột + ví dụ mẫu ban đầu, điểm và `AttemptCompactList` không bị lệch.

### 4.3 Bảo vệ `.strict()` Rolling Deploy
- [ ] **`BE-07` Zero New Keys cho Non-Classify:**
  - `quizAttemptItemSchema` (`stem?: string`) và `quizAttemptDetailSchema` (`optionBank?: string[]`, `groups?: StudentQuizGroup[]`) là optional.
  - Với mọi attempt không chứa câu `classify` (`mcq`, `tfng`, `gap`, `match`, `writing`, `speaking`):
    - `GET /attempts/:id` **KHÔNG** phát key `stem` trong `items[]` và **KHÔNG** phát `type: "classify"`.
    - `GET /attempts/:id/detail` **KHÔNG** phát key `optionBank` hay `groups`.
    - Kết quả JSON parse qua bản schema `.strict()` trước PR pass 100%, không gây lỗi trong cửa sổ rolling deploy.

### 4.4 Validation Biên, Bẫy Logic & 7 Sync-Tests
- [ ] **`BE-08` Bẫy Zod `.trim()` nuốt `\t` đầu chuỗi (`"\tplace"`):**
  - Kiểm tra `hasLeadingEmptyClassifyTitle(row)` chạy **TRƯỚC `.trim()`** trong `assignmentPromptBaseSchema`, `libraryQuestionGroupSchema`, `libraryExerciseCreateSchema`, `updateAssignmentPrompt` và client `optionBankIssue`.
  - Gửi `optionBank: ["\tplace", "/ɒ/\thot"]` hoặc `["  \tplace", "/ɒ/\thot"]` phải bị từ chối ở cả `draft` lẫn `ready` (client & server), tuyệt đối không để `.trim()` biến thành `"place"`.
- [ ] **`BE-09` Chống trùng tên cột Unicode NFC khi `ready`:**
  - `normalizeClassifyColumnTitle` chuẩn hóa `.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase()`.
  - Từ chối khi `ready` nếu 2 cột trùng nhau qua khác biệt hoa/thường (`"Noun"` vs `"noun"`), khoảng trắng (`"Past  Simple"` vs `"Past Simple"`), hoặc NFD vs NFC tiếng Việt/IPA.
- [ ] **`BE-10` Trần cứng `2..8` cột & Ngân hàng tái sử dụng (`allowsOptionBankReuse`):**
  - Đồng nhất `2..8` cột trên **CẢ** Teacher Composer (`assignmentPromptCreateSchema`, `updateAssignmentPrompt`, `optionBankIssue`) **LẪN** Admin Library (`library-contracts.ts`, `validateLibraryExercise`, `LibraryExerciseEditor`, `GroupCard`).
  - Cho phép `1..40` từ (`questions.length > optionBank.length`) và cho phép cột có `0` đáp án đúng (cột nhiễu); tắt `enforceDistinct` cho `classify` ở `AnswerKeyGrid` & `BulkKeyPaste`.
- [ ] **`BE-11` Biên `answer` & `alts` ở cả `POST` và `PATCH draft → ready`:**
  - `updateAssignmentPrompt` (`apps/server/src/lib/assignments/assignment-service.ts`) khi chuyển `nextStatus === "ready"` chạy cùng rule kiểm tra `optionBank`, `answer` (`A..bankLabel(len-1)`), và từng token `alts` (không rỗng, trong biên cột, không trùng `answer`, không lặp trong `alts`).
- [ ] **`BE-12` Cô lập Mixed-Type (`AC-8`) & Bẫy `keepBank` (`composer-transitions.ts`):**
  - `type !== "classify"` cấm `question.type === "classify"`; `type === "classify"` cấm `question.type` khác (`400`).
  - Chuyển `classify ↔ match` trong cùng skill ở Teacher Composer **KHÔNG** giữ lại `optionBank` chứa `\t` (`keepBank` kiểm tra `(current.type === "classify") === (merged.type === "classify")`).
  - `emptyComposer` giữ `optionBank: []` để lưu nháp rỗng hợp lệ.
- [ ] **`BE-13` Ẩn Band IELTS & Sạch `\t` toàn chuỗi hạ nguồn:**
  - `estimateObjectiveIeltsBand` trả `null` khi `isClassify === true` (bất kể `skill` hay `classType`); giữ nguyên rule `classType === "communication"` ẩn Band & level.
  - `openai-generator.ts` render nhóm `classify` theo nhãn `A, B, C...` + `parseClassifyColumn` (`A. /eɪ/ (ví dụ mẫu: place)`), 0 raw `\t`.
  - `study-pack-clone.ts` materialize trọn vẹn `\t` (tới 8 cột); `admin-library.ts` propagate so sánh diff gồm cả phần sau `\t` và chỉ sync prompt chưa có `quiz_attempt`.
  - `OptionBankList` phòng vệ gọi `classifyColumnTitle`; `MCP` (`create_prompt`/`update_prompt`) chấp nhận & validate chuẩn `"Title\tExample"`.
- [ ] **`BE-14` Cập nhật & Chạy xanh 7 Sync-Tests cố định số lượng (`tech-spec.md` §8.6):**

| STT | File Sync-Test | Thay đổi kỳ vọng bắt buộc kiểm tra |
| :---: | :--- | :--- |
| 1 | `packages/ui/src/components/assignments/editor/assignment-presets.test.ts` | `readingTypes: 14→17` (`p1` 5→6, `p2` 5→6, `p3` 4→5); `listeningTypes: 8→12` (`s1..s4` 2→3); `grammarTypes: 3→4`; `vocabularyTypes: 3→4`; `totalTypes: 43→52`; `BANKABLE_PAIRS.size: 7→11`; `kindOf("classify") === "letter"`; `TYPE_HINTS.classify`. |
| 2 | `packages/api/src/assignment-question-schema.test.ts` | `libraryExerciseAllowedTypes("grammar")` gồm `"classify"`; `libraryExerciseAllowedTypes("vocabulary")` gồm `"classify"`; `answerKindByType.classify === "letter"`; `QUIZ_TYPE_DISPLAY.classify`. |
| 3 | `packages/api/src/library-contracts.test.ts` | `LIBRARY_READING_TYPES` chứa `"classify"` và `toHaveLength(16)` (từ 15). |
| 4 | `apps/server/src/routes/admin-library.test.ts` | `LIBRARY_READING_TYPES` chứa `"classify"` và `toHaveLength(16)` (từ 15). |
| 5 | `apps/server/src/assignment-rich-text-contract.test.ts` | Vòng lặp kiểm tra `QUIZ_TYPE_DISPLAY` bao gồm thêm `...ASSIGNMENT_OPTION_BANK_TYPES.grammar`. |
| 6 | `packages/api/src/lib/practice-type-catalog.test.ts` | `"classify"` có metadata & nhãn trong catalog cho cả `reading` và `listening`. |
| 7 | `packages/api/src/lib/library-quiz-preview.test.ts` | `group.type === "classify"` với `dragDrop: true` không phát sinh cảnh báo `UnsupportedGroupFlag`. |

### 4.5 Bảo mật (Lock, Leak-Check, IDOR/RBAC, XSS)
- [ ] **`BE-15` `409 PROMPT_CONTENT_LOCKED` chính xác tuyệt đối:**
  - Khi đề `classify` đã có `>= 1` `quiz_attempt` (kể cả `in_progress`), `PATCH /api/assignments/prompts/:id` đổi tên cột, đổi/thêm/xóa **chỉ ví dụ mẫu sau `\t`**, đổi `stem`, đổi `answer`/`alts`, hay đổi `type` → phải trả `409` mã `PROMPT_CONTENT_LOCKED`.
  - Khi sửa chỉ metadata (`title`, `band`, `source`, `status`) hoặc save-lại-y-nguyên (giữ nguyên `optionBank` chứa `\t`) → phải trả `200`, không báo 409 giả do sai lệch baseline.
- [ ] **`BE-16` Gate `409 in_progress` & Leak-Check `GET /quiz`:**
  - `GET /api/student/attempts/:id` và `GET /api/student/attempts/:id/detail` trả `409` nếu `status === "in_progress"`.
  - `GET /quiz` / `GET /practice/:testId` trước và trong lúc làm bài không chứa bất kỳ field `answer`, `alts`, `explanation`, `note`, `transcript`.
- [ ] **`BE-17` IDOR & RBAC:**
  - Học viên ngoài org / ngoài lớp gọi start/answers/submit/summary/detail → `404` / `403`.
  - Giáo viên org B gọi `GET /api/grading/:attemptId?v=2` hoặc `PATCH /api/assignments/prompts/:id` → `404` / `403`.
  - Request không có session → `401`; non-admin gọi `/api/admin/library/*` → `403`.
- [ ] **`BE-18` Phòng chống XSS:**
  - Tiêu đề cột, ví dụ mẫu sau `\t`, và chip `stem` chứa `<script>alert(1)</script>`, `<img src=x onerror=alert(1)>`, `<b>bold</b>` khi render qua `ClassifyBoard`, `ClassifyBoardEditor`, `AttemptCompactList`, `AnswersCheckingPanel` phải xuất hiện nguyên văn dạng text node, tuyệt đối không dùng `dangerouslySetInnerHTML` cho dữ liệu cột/chip.

---

## 5. Checklist Kiểm định UI/UX, A11y & Design v2 (cho Đợt 3)

### 5.1 Ma trận 3 Viewport (`1440×900`, `768×1024`, `375×812`) + `320px` Reflow
- [ ] **`UI-01` Kiểm chứng Reflow 0px Overflow (`documentElement.scrollWidth <= window.innerWidth`):**
  Kiểm tra trên đủ **4 kích thước × 2 theme (Light + Dark)** ở các bề mặt sau:
  1. Student Take Standalone (`QuizTakeView` container `max-w-[960px]`)
  2. Reading Split-Pane (`QuizReadingSplitLayout`, pane phải ~`640px` trên 1440px)
  3. Student Review Detail (`AttemptDetailScreen` cả 2 tab `Bài làm của bạn` & `Đáp án chuẩn`)
  4. Student Summary (`AttemptCompactList` & `AttemptScoreCard`)
  5. Teacher Composer (`ClassifyBoardEditor` trong `PromptComposer`)
  6. Teacher Preview Panel (`PromptStudentPaper` `w-[360px] 2xl:w-[392px]`)
  7. Teacher Auto-Grading (`AutoSubmissionView` cột trái + aside `320px`)
  8. Admin (`GroupCard` 3 tab + `TestPreviewOverlay`)
- [ ] **`UI-02` Quy tắc chia cột `@container` thích ứng:**
  - `4` cột chuẩn (`/eɪ/`, `/ɒ/`, `/ɪ/`, `/ʌ/`): `@[700px]` (`1440×900` standalone và `768×1024` padding `px-4`) hiển thị **4 cột ngang 1 hàng**; Split-pane / Preview (`@480px–@699px`) xếp **2×2**; Mobile `375×812` xếp **2×2**; `320px` reflow (`< @[330px]`) xếp **1 cột dọc**.
  - `5–6` cột ở `@[700px]` xếp **3 cột × 2 hàng**; `7–8` cột xếp **4 cột × 2 hàng** (không ép 8 cột trên 1 hàng).
  - `isLongContent` (`maxColumnLabelLength > 20 || maxWordLength > 22`) ở Mobile `375×812` tự động chuyển về **1 cột xếp dọc**.

### 5.2 Design v2 Token & Đối chiếu Light / Dark Mode
- [ ] **`UI-03` Theme Toggle & Persistence:**
  - Mặc định Light mode; bật Dark mode hoạt động tức thì, F5 reload giữ nguyên `localStorage.theme` không nháy sáng/tối sai trước render (`/theme-init.js`).
- [ ] **`UI-04` Kiểm tra Token Design v2 (`ux-spec.md` §1.2, 0 hard-code hex / 0 `bg-white`):**
  - **Khung Word Bank (`classify-word-bank`):** `rounded-xl border-[1.5px] border-dashed border-input bg-muted/30` (khi nhận kéo/chọn từ cột chuyển sang `border-primary bg-muted/60 ring-2 ring-primary/25`).
  - **Thanh tiêu đề cột (`classify-col-header-{colId}`):**
    - Light mode: `bg-primary text-primary-foreground` (tương phản sắc nét như sách).
    - Dark mode: `dark:bg-secondary dark:text-foreground dark:border-b dark:border-border dark:border-t-2 dark:border-t-primary` (không tạo khối sáng trắng chói trên nền tối).
  - **Chip từ (Idle / Selected / Dragging):** Selected dùng `border-primary bg-primary text-primary-foreground ring-2 ring-ring ring-offset-2 ring-offset-background`; Dragging nguồn `opacity-40 scale-[0.98] border-dashed`.
  - **Hàng Ví dụ mẫu (`classify-col-example-{colId}`):** `border-b border-border/70 bg-muted/30`, chữ gạch chân `underline decoration-muted-foreground/70 underline-offset-4` + nhãn `Ví dụ` `text-muted-foreground`.
  - **Review Mode:** `correct` dùng `border-verdict-correct/60 bg-verdict-correct-soft text-verdict-correct` + `<VerdictIcon>`; `wrong` dùng `border-verdict-wrong/60 bg-verdict-wrong-soft text-verdict-wrong` + gạch ngang + pill `→ {col}` màu `text-verdict-correct`; `skipped` dùng `border-dashed border-input bg-background text-muted-foreground`; cảnh báo mềm Editor dùng `border-warn/60 bg-warn-soft text-foreground`.

### 5.3 Typography IPA (`/eɪ/`, `/ɒ/`, `/ɪ/`, `/ʌ/`)
- [ ] **`UI-05` Cấm `uppercase` và `font-mono` trên IPA:**
  - Kiểm tra computed styles trên `classify-col-header-{colId}`, `classify-word-chip-{q}`, và nhãn cột trong `AttemptCompactList`:
    - `getComputedStyle(el).textTransform === "none"` (tuyệt đối không `uppercase` biến `/eɪ/` thành `/Eɪ/`).
    - `getComputedStyle(el).fontFamily` dùng `Be Vietnam Pro` (`font-sans`), không dùng `font-mono` cho tiêu đề/chip IPA.
  - `font-mono tabular-nums` chỉ dùng cho bộ đếm số (`Còn 7/10 từ`), mã cột Editor (`A..H`), số câu Navigator (`1..10`).
  - Cụm từ dài dùng `break-words`, không `truncate` mất chữ trong thẻ cột.

### 5.4 Anti-Spoiler & Bất biến Sư phạm
- [ ] **`UI-06` Chiều cao đồng đều & 0 chỉ số spoiler:**
  - Mọi thẻ cột dùng `items-stretch` + vùng thả `min-h-[144px] sm:min-h-[168px]` đồng nhất bất kể phân bố `3-2-2-3` hay có cột `0` đáp án.
  - Tuyệt đối không hiển thị `0/3`, `Còn 2 chỗ` hay số dòng kẻ cố định theo đáp án đúng.
  - Ẩn số `#1..#N` trên chip ở Take Mode (chỉ hiện badge tạm `#k` khi nhảy từ `QuizNavigator` tới đúng câu đang focus).
- [ ] **`UI-07` Tách biệt Ví dụ mẫu & Deterministic Shuffle:**
  - Hàng ví dụ mẫu có `draggable={false}`, không `tabIndex`, không có nút `×`, không tính vào `navigator-progress` (`X/10 câu`).
  - Word Bank giữ nguyên thứ tự xáo trộn trước và sau F5 reload; khi trả chip về Word Bank, chip quay lại đúng vị trí ổn định theo thứ tự đã xáo trộn.

### 5.5 Mobile Touch, Sticky Word Bank & Cô lập `AnnotatableTextSurface`
- [ ] **`UI-08` Sticky Word Bank trên Mobile:**
  - Lớp CSS `sticky top-14 z-10 max-h-[28svh] overflow-y-auto bg-background/95 backdrop-blur md:static md:max-h-none md:overflow-visible` chỉ dính khi `unplacedItems.length > 0 && totalCount >= 4`.
  - Khi đã xếp hết từ (`unplacedItems.length === 0`), Word Bank thu gọn không chiếm màn hình, không che nút `Đặt` trong cột và không khóa cuộn dọc trang.
- [ ] **`UI-09` Tap-to-Place, Nút `×` & DOM Sạch:**
  - Cột là `<section role="region" aria-labelledby={headerId}>` (không bọc `<button>` ngoài `<section>`).
  - Trong cột, nút chip và nút `×` (`classify-chip-remove-{q}`) là **2 sibling `<button>` ngang hàng** trong `<li>` (kiểm tra `locator("button button").count() === 0`).
  - Chạm `min-h-11` (`44px`) trên mobile cho chip và `size-10` (`40px`) cho nút `×`; class `scroll-mt-44 sm:scroll-mt-24` trên mỗi chip để `QuizNavigator` không cuộn che dưới header + sticky Word Bank.
- [ ] **`UI-10` Cô lập khỏi `StudyAnnotationProvider` (`AnnotatableTextSurface`):**
  - `QuizClassifyBoard` đặt **bên ngoài** `AnnotatableTextSurface` và chip mang `select-none`.
  - Kéo hoặc nhấn giữ nhẹ trên chip không kích hoạt `QuickDictionaryPopover`, trong khi `intro`, `passage`, `transcript` và `explanation` vẫn tra từ điển & bấm dẫn chứng `#1244` bình thường.

### 5.6 Keyboard-Only A11y, Focus Restoration & Kiểm chứng 21 `data-testid`
- [ ] **`UI-11` Luồng Keyboard-only & Focus Restoration:**
  - `Tab` / `Shift+Tab` đi tuần tự không bẫy focus qua `Đặt lại` → `Bỏ chọn` → chip Word Bank → từng cột (chip → `×` → `+ Đặt vào cột`) → `QuizNavigator`.
  - `Enter` / `Space` chọn/bỏ chọn chip; phím số `1..8` (hoặc `a..h`, bỏ qua khi giữ `Alt/Ctrl/Meta` hoặc đang focus trong `<input>`) đặt ngay vào cột tương ứng; `Backspace` / `Delete` trên chip trong cột gỡ về Word Bank; `Escape` hủy chọn và trả focus về chip khởi phát.
  - **Focus restoration:** Khi đặt chip cuối cùng của Word Bank, focus chuyển sang chip vừa đặt trong cột đích (KHÔNG rơi về `document.body`); khi gỡ chip cuối cùng khỏi 1 cột, focus chuyển sang chip vừa trả về trong Word Bank (KHÔNG rơi về `document.body`).
  - `focus-visible:shadow-[var(--focus-ring)]`, hỗ trợ `forced-colors: active` (`border-2`) và `motion-reduce:transition-none`.
- [ ] **`UI-12` Region `aria-live="polite"` & Thuộc tính ARIA:**
  - Có **duy nhất 1** `<div role="status" aria-live="polite" aria-atomic="true" data-testid="classify-live-region" class="sr-only">` trong `QuizClassifyBoard`.
  - Kiểm tra đủ các thông báo tiếng Việt: chọn chip, đặt vào cột (`Còn X từ chưa xếp`), chuyển cột, gỡ về ngân hàng từ, xếp hết toàn bộ, hủy chọn, đặt lại toàn bộ.
  - Các icon trang trí (`GripVertical`, `CheckCircle2`, `VerdictIcon`) và pill đếm (`Còn 7/10 từ`, số lượng trên cột) gắn `aria-hidden="true"`.
- [ ] **`UI-13` Kiểm chứng đủ 21 `data-testid` chuẩn hóa (`ux-spec.md` §7):**

| STT | `data-testid` | Component & Bề mặt | Điều kiện kiểm chứng Đợt 3 |
| :---: | :--- | :--- | :--- |
| 1 | `classify-board` | `QuizClassifyBoard` (Take/Review/Preview) | Hiện diện thay cho `OptionBankList` + `QuizQuestionItem` |
| 2 | `classify-word-bank` | `QuizClassifyBoard` (Take/Preview) | Hiển thị viền nét đứt, nhận drop trả về từ cột |
| 3 | `classify-selection-banner` | `QuizClassifyBoard` (Take) | Chỉ hiện khi `selectedWordQ !== null`, chứa nút `Bỏ chọn` |
| 4 | `classify-reset-btn` | `QuizClassifyBoard` (Take) | Ẩn khi `placedCount === 0`; hiện khi `placedCount > 0`; confirm khi `>= 3` |
| 5 | `classify-word-chip-{q}` | `QuizClassifyBoard` (Take/Review/Preview) | Đúng `q` (0-based), gắn `data-selected` (Take) / `data-verdict` (Review) |
| 6 | `classify-columns` | `QuizClassifyBoard` (Take/Review/Preview) | CSS Grid `@container` với `items-stretch` |
| 7 | `classify-col-{colId}` | `QuizClassifyBoard` (Take/Review/Preview) | `<section role="region">` cho từng cột `A..H` |
| 8 | `classify-col-header-{colId}` | `QuizClassifyBoard` (Take/Review/Preview) | Giữ nguyên IPA (`textTransform: none`, `font-sans`) |
| 9 | `classify-col-example-{colId}` | `QuizClassifyBoard` (Take/Review/Preview) | Chỉ hiện khi cột có ví dụ mẫu, `draggable="false"` |
| 10 | `classify-col-dropzone-{colId}` | `QuizClassifyBoard` (Take) | Vùng thả đồng đều `min-h-[144px] sm:min-h-[168px]` |
| 11 | `classify-col-place-btn-{colId}` | `QuizClassifyBoard` (Take) | Hiện rõ khi `selectedWordQ !== null`, click/Enter đặt chip |
| 12 | `classify-chip-remove-{q}` | `QuizClassifyBoard` (Take) | Nút `×` sibling `<button>` bên cạnh chip trong cột |
| 13 | `classify-live-region` | `QuizClassifyBoard` (Take) | Duy nhất 1 node `role="status" aria-live="polite"` |
| 14 | `classify-review-summary` | `QuizClassifyBoard` (Review/Grading) | Đếm `Đúng / Sai / Bỏ qua` + 2 tab `Bài làm...` / `Đáp án chuẩn` |
| 15 | `classify-review-skipped` | `QuizClassifyBoard` (Review/Grading) | Dải `"Từ chưa xếp"` (ẩn khi `skippedCount === 0`) |
| 16 | `classify-review-explanations` | `QuizClassifyBoard` (Review/Grading) | Khối `QuizExplanationDisclosure` kèm link dẫn chứng `#1244` |
| 17 | `classify-editor` | `ClassifyBoardEditor` (Web/Admin) | Thay `OptionBankEditor` + `AnswerKeyGrid` trong `QuestionKeyEditor` |
| 18 | `classify-editor-summary` | `ClassifyBoardEditor` (Web/Admin) | Hiển thị `{N}/8 cột · {M}/40 từ` và lỗi tổng |
| 19 | `classify-editor-add-col` | `ClassifyBoardEditor` (Web/Admin) | Nút `+ Thêm cột` (disabled ở 8 cột) |
| 20 | `classify-editor-col-{colId}` | `ClassifyBoardEditor` (Web/Admin) | Thẻ cột `A..H` (tên, ví dụ, `←`/`→`, xóa, danh sách từ) |
| 21 | `classify-editor-add-word-{colId}` | `ClassifyBoardEditor` (Web/Admin) | Ô thêm nhanh & Smart Multi-Paste đáy cột *(ưu tiên chuẩn §7 thay cho tên `classify-editor-add-{colId}` ở §4.3)* |

---

## 6. Bản thiết kế Chi tiết Playwright E2E (`apps/e2e/specs/student-quiz-classify.spec.ts`)

### 6.1 Kiến trúc Spec & Chiến lược Seed
- **Tuân thủ convention repo (`apps/e2e/specs/`):**
  - Import từ `./origins` (`API_ORIGIN`, `LMS_ORIGIN`, `STUDENT_BASE_URL`, `TEACHER_BASE_URL`), `./helpers` (`signUpViaApi`, `orgIdForTeacherEmail`, `seedUserViaE2e`, `expectNoHorizontalOverflow`), `./helpers-quiz` (`seedQuizFixture`).
  - Học viên là tài khoản thực (`seedUserViaE2e` + đăng nhập qua form `/login` `#tab-signin` giống `student-quiz-take-review.spec.ts`), múi giờ `Asia/Ho_Chi_Minh`.
- **Xử lý 2 gap ở `helpers-quiz.ts`:**
  - Gap 1 (`class.type = "communication"`): Sau khi `seedQuizFixture` tạo lớp, spec chạy 1 câu lệnh `UPDATE class SET type = 'communication', level = 'Giao tiếp' WHERE id = ?` trên `local.db` (hoặc mở rộng `classMeta.type` ở `helpers-quiz.ts` trong Đợt 2B).
  - Gap 2 (Audio MP3 thật `Track 1.1`): Tải file MP3 thật `apps/e2e/fixtures/speaking-sample.mp3` lên qua API upload audio của giáo viên (`POST ${API_ORIGIN}/api/assignments/prompts/audio` bằng cookie phiên giáo viên vừa `signUpViaApi`) lấy `audioKey` rồi cập nhật `assignment_prompt` (hoặc tạo thẳng đề Listening fixture qua UI `PromptComposer` ở `Test 1` nếu muốn phủ luôn luồng authoring E2E, đảm bảo không vượt budget 60s–120s/test). Khi mở màn Take, assert cả `<audio data-testid="quiz-audio-player">` có `currentSrc !== ""` lẫn `GET /api/student/assignments/:id/audio` trả `200` & `206`.

### 6.2 Bộ Fixture Chuẩn trong Spec
- **Prompt 1 — Fixture sách giáo trình (`4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/`):**
  - `skill: "listening"`, `part: "s1"`, `type: "classify"`, `title: "4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/"`, `source: "Track 1.1 · Whole class · 2 min"`, `intro: "<p>Listen to Track 1.1. Repeat each word and write it in the correct vowel column.</p>"`, `transcript: "<p>Track 1.1: built, hundreds, long, say, under, space, rock, bridge, lunch, strange.</p>"`, `audioName: "Track 1.1.mp3"`.
  - `optionBank` (Phương án C): `["/eɪ/\tplace", "/ɒ/\thot", "/ɪ/\tquick", "/ʌ/\tup"]`.
  - `questions` (10 từ theo đúng thứ tự đề `3-2-2-3`, để kiểm chứng shuffle chống spoil):
    - `q=0`: `"built"` → `"C"` (`/ɪ/`)
    - `q=1`: `"hundreds"` → `"D"` (`/ʌ/`)
    - `q=2`: `"long"` → `"B"` (`/ɒ/`)
    - `q=3`: `"say"` → `"A"` (`/eɪ/`)
    - `q=4`: `"under"` → `"D"` (`/ʌ/`, `explanation: "<p>/ˈʌndə(r)/ — nguyên âm ngắn /ʌ/ ở âm tiết đầu, cùng nhóm với \"up\".</p>"`)
    - `q=5`: `"space"` → `"A"` (`/eɪ/`)
    - `q=6`: `"rock"` → `"B"` (`/ɒ/`)
    - `q=7`: `"bridge"` → `"C"` (`/ɪ/`)
    - `q=8`: `"lunch"` → `"D"` (`/ʌ/`)
    - `q=9`: `"strange"` → `"A"` (`/eɪ/`, `explanation: "<p>/streɪndʒ/ — nguyên âm đôi /eɪ/, cùng nhóm với \"place\".</p>"`)
  - **Cũng dùng biến thể hoặc Prompt 2 (Vocabulary `classify`)** với `optionBank: ["/iː/", "/aɪ/"]` và 2–3 từ gồm `"either"` (`answer: "A"`, `alts: "B"`) để kiểm thử `EC-04` (`alts`) & Kịch bản B (bất biến thứ tự trong cột `10/10`) mà vẫn sạch, độc lập.

### 6.3 Thiết kế Chi tiết 4 Test Cases trong `student-quiz-classify.spec.ts`

1. **`test("1. Leak-check 3 lớp, anti-spoiler, deterministic shuffle & ổn định <audio>")`:**
   - Gắn `captureJsonGets(page, "/api/student/assignments/")` trước khi vào bài `4.2 Vowel sounds`.
   - Mở bài từ tổng quan → bấm `Bắt đầu` tại `alertdialog` `"Bắt đầu làm bài"` → đợi `navigator-progress` hiện `"Đã trả lời 0/10 câu"`.
   - **Leak-check 3 lớp:**
     1. Payload JSON của `GET .../quiz` không chứa các key `answer`, `alts`, `explanation`, `note`, `transcript`.
     2. `document.body.innerText` ở Take Mode không chứa chuỗi transcript (`"Track 1.1: built"`), không chứa explanation (`"nguyên âm đôi /eɪ/"`), không chứa `"\t"`.
     3. Gọi trực tiếp `GET /api/student/attempts/:attemptId` và `/detail` khi đang `in_progress` → xác nhận trả `409`.
   - **Audio:** `[data-testid="quiz-audio-player"]` visible, `currentSrc` khác rỗng, `GET .../audio` trả `200` + `Range` trả `206`.
   - **Shuffle & Anti-spoiler:**
     - Đọc danh sách `[data-testid^="classify-word-chip-"]` trong `classify-word-bank`: khẳng định `order !== [0..9]`, không hiện chữ `#1..#10` trên chip, F5 reload giữ nguyên chính xác thứ tự chip vừa đọc.
     - Đo `boundingBox()` 4 cột `classify-col-A..D` khi trống: `Math.max(...heights) - Math.min(...heights) <= 1`. Không có text `"0/3"`, `"0/2"`.
     - Kiểm tra `classify-col-example-A..D` hiển thị `place`, `hot`, `quick`, `up` với `draggable="false"` và không có nút `×`.

2. **`test("2. Desktop full flow: dragTo + click-to-place + keyboard + F5 reload + submit 7/2/1 + summary + /detail + teacher /grading")`:**
   - Đặt `page.setViewportSize({ width: 1440, height: 900 })`.
   - Thực hiện phân bố **Kịch bản A (`7 đúng · 2 sai · 1 bỏ qua`)** bằng đủ 3 phương thức tương tác:
     - **HTML5 `dragTo`:** Kéo `built` (`q=0` → `C`), `hundreds` (`q=1` → `D`), `long` (`q=2` → `B`), `say` (`q=3` → `A`), và thử kéo chuyển `under` (`q=4`) từ `A` → `B` (sai có chủ đích) + kéo 1 từ từ cột về `classify-word-bank` rồi đặt lại để kiểm chứng kéo 3 chiều. Lưu lại `audioElementReference` bằng `page.evaluate` để kiểm tra `<audio>` **không bị remount** sau khi kéo thả.
     - **Click-to-place & nút `×`:** Bấm `space` (`q=5`) → khẳng định `classify-selection-banner` hiện → bấm `classify-col-place-btn-A`; bấm `rock` (`q=6`) → bấm `classify-col-place-btn-D` (sai có chủ đích); bấm `bridge` (`q=7`) → đặt vào `B` rồi bấm `classify-chip-remove-7` (`×`) gỡ về Word Bank → đặt lại vào `C`.
     - **Keyboard A11y:** Focus `lunch` (`q=8`) → nhấn `Enter` chọn → nhấn phím `4` đặt vào cột `D` (`/ʌ/`); verify `classify-live-region` chứa thông báo tiếng Việt có `/ʌ/`; chừa `strange` (`q=9`) ở Word Bank. Verify `document.activeElement` không bị rơi về `document.body`.
   - **Autosave & F5 Reload:** Đợi `[data-testid="save-state"][data-state="saved"]` và `navigator-progress` hiện `"Đã trả lời 9/10 câu"` → `page.reload()` → bấm `"Tiếp tục"` tại `alertdialog` `"Tiếp tục bài làm"` → kiểm tra 9 chip vẫn nằm đúng 4 cột đã xếp, `strange` (`q=9`) vẫn nằm trong Word Bank, tổng `9/10 câu`.
   - **Submit Guard & Summary:** Bấm `"Nộp bài"` → `alertdialog` `"Bạn còn câu hỏi chưa làm"` chứa `"Bạn còn 1 câu hỏi chưa làm."` → bấm `"Nộp bài"` → chuyển tới `/learn/quizzes/attempt/:attemptId`.
     - `attempt-correct` = `"7"`, `attempt-wrong` = `"2"`, `attempt-skipped` = `"1"`.
     - **Ẩn Band IELTS (lớp Giao tiếp + bài `classify`):** không hiển thị `Band` / `~Band` trên `AttemptScoreCard`.
     - **`AttemptCompactList`:** `li` có 10 hàng; hàng `under` (`q=4`) hiện `/ɒ/` gạch ngang & `Đáp án: /ʌ/`; hàng `strange` (`q=9`) hiện `—` / `Chưa xếp` & `Đáp án: /eɪ/`; 0 hàng chứa `"\t"` hay chữ cái cột `"A"`/`"B"`/`"C"`/`"D"` trần.
   - **Student Detail (`/detail`):** Bấm `"Xem chi tiết bài làm"` → `navigator-progress` = `"Đúng 7 câu · Sai 2 · Bỏ qua 1"`; toàn bộ chip `draggable="false"` & 0 nút `classify-chip-remove-*`; `classify-review-skipped` chứa `strange`; chip sai `under` & `rock` có `data-verdict="wrong"` kèm pill `→ /ʌ/` và `→ /ɒ/`; chuyển tab `"Đáp án chuẩn"` kiểm tra 10 từ gom về đúng 4 cột chuẩn; mở `classify-review-explanations` & kiểm tra `"Transcript bài nghe"` hiển thị đầy đủ; bấm nút số `5` trên `QuizNavigator` cuộn & highlight chip `under`.
   - **Teacher Auto-Grading (`/teacher/grading/$attemptId`):** Trên `teacherContext` đã đăng nhập giáo viên, mở `${TEACHER_BASE_URL}/grading/${attemptId}?from=class`:
     - `auto-submission-view` hiển thị `7/10`, không có `grade-form`, không có Band IELTS, không có `"Bạn trả lời"`; có tab `"Bài làm của học viên"` và `"Học viên trả lời"` / `"Học viên chọn"`; `AttemptCompactList` hiển thị tên cột thật sạch `\t`.

3. **`test("3. Mobile viewport (375×812 & 390×844), 320px reflow, Light/Dark & Typography IPA")`:**
   - Mở đề `classify` ở chế độ làm bài và chế độ review trên `390×844`, `375×812`, `768×1024`, `1440×900`, `320×812` ở cả **Light** và **Dark** (`localStorage.theme = "dark"` + `document.documentElement.classList.toggle("dark", true)`).
   - Xác minh `expectNoHorizontalOverflow` (`0px` overflow) trên mọi tổ hợp viewport × theme.
   - Ở `375×812`: kiểm tra `classify-word-bank` có `position: sticky`, chạm tap-to-place + bấm nút `×` (`boundingBox.height >= 40`) mượt mà, cuộn trang xuống cuối lưới cột không bị kẹt.
   - Ở `320×812`: kiểm tra `classify-columns` hiển thị `1` cột xếp dọc.
   - Kiểm tra computed styles trên `classify-col-header-A`: `textTransform === "none"`, `fontFamily` không phải monospace, và màu nền/viền Dark khác Light (`dark:bg-secondary` vs `bg-primary`).
   - Hỗ trợ biến môi trường `CAPTURE_POT_CLASSIFY=1` lưu ảnh vào `plans/reports/classify-<surface>-<viewport>-<theme>.png` phục vụ POT Đợt 3.

4. **`test("4. Bất biến thứ tự trong cột (10/10) & từ có cột phụ alts (A / B)")`:**
   - Dùng Prompt 2 (Vocabulary `classify` có `"either"` `answer: "A"`, `alts: "B"` với `/iː/` & `/aɪ/`) và/hoặc đề 4 cột thả ngược thứ tự trong cùng cột (`strange` → `space` → `say`).
   - Nộp bài xác nhận `correctCount` đạt 100%, `wrongCount === 0`, và `AttemptCompactList` + `/detail` hiển thị `/iː/ / /aɪ/`.

### 6.4 Lệnh chạy Playwright Targeted E2E (không đụng dev server 8000–8005)
```bash
E2E_API_PORT=8100 E2E_LMS_PORT=8101 E2E_WEB_PORT=8101 E2E_PROFILE_PORT=8105 \
  pnpm --filter e2e e2e specs/student-quiz-classify.spec.ts
```
Khi chạy chụp ảnh POT cho Đợt 3:
```bash
CAPTURE_POT_CLASSIFY=1 E2E_API_PORT=8100 E2E_LMS_PORT=8101 E2E_WEB_PORT=8101 E2E_PROFILE_PORT=8105 \
  pnpm --filter e2e e2e specs/student-quiz-classify.spec.ts
```

---

## 7. Tiêu chí Chấm điểm Quality Gate Đợt 3 (BMAD Test Architect)

### 7.1 Phân loại Mức độ Lỗi (Severity Taxonomy)

| Mức độ | Định nghĩa | Ví dụ cụ thể với tính năng `classify` |
| :---: | :--- | :--- |
| **`P0 Blocker`** | Lỗi bảo mật, mất/hỏng dữ liệu, sai chấm điểm, vỡ tương thích `.strict()`, lộ đáp án, hoặc gãy luồng chính không thể hoàn thành. | Lộ `answer`/`transcript` ở `GET /quiz`; `option_bank_snapshot` không đóng băng khi sửa/xóa đề; `"\tplace"` lọt qua `ready`; sai điểm `gradeQuiz`; xóa cột lệch `answer`/`alts`; vỡ `.strict()` attempt cũ; `409 PROMPT_CONTENT_LOCKED` cho sửa ví dụ mẫu không chặn; XSS; không đặt/gỡ được chip. |
| **`P1 High`** | Lỗi chức năng lớn, lệch SSOT `alignment.md`, lỗi A11y nghiêm trọng hoặc vỡ layout mobile/dark mode làm khó thao tác. | Vỡ IPA vì `uppercase`/`font-mono`; tràn ngang `375px` hoặc `320px`; sticky Word Bank kẹt cuộn/che nút; rơi focus về `document.body`; lồng `<button>` trong `<button>`; `AnnotatableTextSurface` bật popover khi kéo chip; lộ `\t` hoặc chữ cái `A/B/C` trên `AttemptCompactList`/AI prompt; còn hiện Band IELTS cho bài `classify` thuần; thiếu sync-test làm fail CI. |
| **`P2 Medium`** | Lỗi UX nhỏ, thông báo chưa tối ưu nhưng có workaround tự nhiên và không làm sai dữ liệu/chấm điểm. | Thông báo cảnh báo mềm chưa rõ chữ, tinh chỉnh khoảng cách padding/gap nhỏ không gây overflow, thứ tự `tabIndex` phụ chưa mượt hoàn toàn nhưng vẫn Tab qua hết được. |
| **`P3 Low`** | Vấn đề thẩm mỹ rất nhỏ hoặc đề xuất cải tiến không ảnh hưởng hành vi hay contract. | Micro-copy phụ hoặc ghi chú tooltip nhẹ không bắt buộc trong `alignment.md`. |

### 7.2 Ma trận Quyết định Gate (`PASS` / `CONCERNS` / `FAIL` / `WAIVED`)

| Quyết định | Điều kiện bắt buộc | Hành động tiếp theo |
| :---: | :--- | :--- |
| **`PASS`** | - `0` lỗi `P0`, `0` lỗi `P1`.<br>- `100%` gates ở §7.3 chạy thật & exit `0` sau edit cuối (`biome check`, `check-types`, unit/integration/component tests trên `@teacher-os/api`, `@teacher-os/db`, `server`, `@teacher-os/ui`, `web`, `student`, `admin`, `build`, `design:compare`, `student-quiz-classify.spec.ts`).<br>- `35/35 AC` và `18/18 EC` có bằng chứng đối chiếu; `21/21 data-testid` hợp lệ; ảnh chụp `3` viewport + `320px` (Light/Dark) khớp `reference-book.png` & Design v2. | Báo `@Minh Teacher OS` duyệt sang **Đợt 4 (PR & CI)**. |
| **`CONCERNS`** | - `0` lỗi `P0`, `0` lỗi `P1`.<br>- Có `>= 1` lỗi `P2` có thể chấp nhận tạm thời (không vi phạm SSOT `alignment.md` hay A11y lõi), hoặc `1` mục kiểm thử visual phụ có ghi nhận rủi ro rõ ràng kèm kế hoạch xử lý tiếp. | Ghi rõ danh sách `P2` + điều kiện theo dõi để `@Minh Teacher OS` quyết định cho qua Đợt 4 hoặc fix trước khi mở PR. |
| **`FAIL`** | - Tồn tại bất kỳ `>= 1` lỗi `P0` **hoặc** `>= 1` lỗi `P1`.<br>- Hoặc bất kỳ gate lệnh nào ở §7.3 đỏ / bị bỏ qua / sửa lỏng assertion để pass.<br>- Hoặc chưa xác minh được bất biến snapshot / leak-check / 3 viewport / Light-Dark. | Trả về Hải kèm danh sách lỗi tái hiện chi tiết; **chặn tuyệt đối** mở PR Đợt 4 cho tới khi sửa và chạy lại toàn bộ gate. |
| **`WAIVED`** | - Chỉ áp dụng cho hạng mục `P2` (hoặc biên giới `P1` không đụng dữ liệu/bảo mật) đã được **người dùng (`Tran Huu Vinh`) / `@Minh Teacher OS` phê duyệt miễn trừ tường minh** kèm lý do, phạm vi và deadline xử lý.<br>- **TUYỆT ĐỐI CẤM `WAIVED`** đối với: IDOR/RBAC, XSS, rò rỉ đáp án (`GET /quiz`, `409 in_progress`), sai chấm điểm `gradeQuiz`, mất Snapshot Immutability, vỡ `.strict()` rolling deploy, hoặc fail `check-types`/`biome`. | Lưu biên bản miễn trừ vào báo cáo gate Đợt 3, đánh dấu rõ phần còn nợ kỹ thuật. |

### 7.3 Playbook Lệnh Kiểm chứng Bắt buộc tại Đợt 3 (Thực thi sau Edit cuối của Hải)

1. **Static, Lint, Type & Seed Gates:**
   ```bash
   pnpm exec biome check .
   pnpm run check-types
   pnpm validate:study-packs
   ```
2. **Backend, DB Migration, Sync-Tests & Contracts Gates:**
   ```bash
   pnpm --filter @teacher-os/api test
   pnpm --filter @teacher-os/db test
   pnpm --filter server test
   ```
3. **Shared UI & 3-Portal Component Gates:**
   ```bash
   pnpm --filter @teacher-os/ui test
   pnpm --filter web test
   pnpm --filter student test
   pnpm --filter admin test
   ```
4. **Full Build & Visual Regression Gate (`design:compare` exit 0):**
   ```bash
   pnpm build
   pnpm design:compare
   ```
5. **Targeted Playwright E2E + POT Visual Capture (cổng cô lập `8100–8105`):**
   ```bash
   CAPTURE_POT_CLASSIFY=1 E2E_API_PORT=8100 E2E_LMS_PORT=8101 E2E_WEB_PORT=8101 E2E_PROFILE_PORT=8105 \
     pnpm --filter e2e e2e specs/student-quiz-classify.spec.ts
   ```
6. **Kiểm tra thủ công / đối chiếu bổ trợ trước khi xuất Gate Report:**
   - Mở ảnh chụp trong `plans/reports/` cho đủ 3 viewport (`1440×900`, `768×1024`, `375×812`) + `320px` reflow ở cả **Light** và **Dark**, đối chiếu trực tiếp với [reference-book.png](./reference-book.png) và bảng token Design v2 (`ux-spec.md` §1.2).
   - Chạy walkthrough chỉ dùng bàn phím (`Tab`, `Enter`/`Space`, `1..8`, `Backspace`, `Escape`) và kiểm tra live announcement `classify-live-region`.
   - Rà soát `git diff --stat` trên worktree `/data/projects/teacher-os-feat-drag-drop-classify` bảo đảm không chạm mã ngoài phạm vi, không còn secret/log thừa, toàn bộ báo cáo POT không chứa dữ liệu nhạy cảm.
