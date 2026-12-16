# Tech Spec: Dạng bài Drag & Drop Phân loại theo cột (`classify`)

- **Mã kế hoạch:** `261216-drag-drop-classify-exercise`
- **Worktree / Nhánh:** `/data/projects/teacher-os-feat-drag-drop-classify` (`feat/drag-drop-classify-exercise`, nền `origin/develop`)
- **Tác giả:** System Architect (Khoa / Winston)
- **Ngày:** 2026-12-16
- **Nguyên mẫu sách giáo trình:** [`reference-book.png`](./reference-book.png)
- **Trạng thái:** Đợt 1 — Tech Spec chốt kiến trúc cho Đợt 2 (Implement + Test + E2E)

---

## 1. Bối cảnh & Yêu cầu Sư phạm

Giáo viên lớp Giao tiếp cần một dạng bài tập **Drag & Drop phân loại từ/cụm từ vào các cột** đồng bộ với giáo trình giấy (`reference-book.png`):

- **Header mẫu:** `4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/` · `Track 1.1` · `Whole class · 2 min`.
- **Hướng dẫn:** `Listen to Track 1.1. Repeat each word and write it in the correct vowel column.`
- **Word Bank (khung viền nét đứt bo góc):** `built · hundreds · long · say · under · space · rock · bridge · lunch · strange` (10 từ).
- **4 cột phân loại có tiêu đề nổi bật:**
  1. `/eɪ/` — ví dụ mẫu điền sẵn: `place` (đáp án đúng: `say`, `space`, `strange` — 3 từ)
  2. `/ɒ/` — ví dụ mẫu điền sẵn: `hot` (đáp án đúng: `long`, `rock` — 2 từ)
  3. `/ɪ/` — ví dụ mẫu điền sẵn: `quick` (đáp án đúng: `built`, `bridge` — 2 từ)
  4. `/ʌ/` — ví dụ mẫu điền sẵn: `up` (đáp án đúng: `hundreds`, `under`, `lunch` — 3 từ)

### Các bất biến sư phạm bắt buộc (Pedagogical Invariants)
1. **Không làm lộ số lượng đáp án mỗi cột (Anti-spoiler):** Số đáp án đúng mỗi cột có thể không đều (vd: `3-2-2-3`, thậm chí có cột nhiễu `0` đáp án). Vùng thả của tất cả các cột phải có chiều cao tối thiểu đồng nhất, **tuyệt đối không** hiển thị số ô trống cố định hay chỉ báo `0/3`.
2. **Ví dụ mẫu theo cột là tuỳ chọn & chỉ để minh hoạ:** Một cột có thể có hoặc không có ví dụ mẫu (`place`, `hot`, `quick`, `up`). Ví dụ mẫu hiển thị cố định dưới header cột, **không kéo thả**, **không đếm vào tiến độ**, **không chấm điểm**.
3. **Thứ tự từ bên trong cùng một cột không ảnh hưởng điểm số:** Chỉ cần từ được đặt đúng cột (hoặc một trong các cột thay thế ở `alts`) là tính đúng.
4. **Word Bank tự động xáo trộn ổn định (Deterministic Shuffle):** Ngay cả khi giáo viên soạn danh sách từ theo từng cột liên tiếp, học viên luôn thấy Word Bank đã xáo trộn ổn định theo phiên làm bài mà không làm lệch chỉ số câu `q`.

---

## 2. Phạm vi Kỹ năng & Type ID (Scope Decision)

### 2.1 Type ID chuẩn hoá
- **Type ID:** `classify` (8 ký tự ≤ giới hạn `max(20)` trên mọi schema).
- **Answer Kind:** `answerKindByType.classify = "letter"` (lưu nhãn cột vị trí `"A".."H"` — nhất quán với `match`, `match2`, `features`, `info`).
- **Số cột:** `CLASSIFY_COLUMN_MIN = 2`, `CLASSIFY_COLUMN_MAX = 8` (nhãn `"A".."H"`, khớp `ASSIGNMENT_OPTION_BANK_MAX = 8` và `effectiveAnswerChoices("letter")`).
- **Số từ cần phân loại:** `1..40` câu (`questions.max(40)` sẵn có trên toàn hệ thống).
- **`QUIZ_TYPE_DISPLAY.classify`:**
  - `label`: `"Classify into columns"`
  - `instruction`: `"Sort each item into the correct column."`
  - `viLabel` / `TYPE_HINTS.classify` (gợi ý hướng dẫn khi tạo đề): `"Listen and sort each word into the correct column."` (Listening) hoặc mặc định `"Sort each word or phrase into the correct column."`.

### 2.2 Phạm vi kỹ năng (Skills)
**Quyết định:** Hỗ trợ `classify` đồng nhất trên **cả 4 kỹ năng tự chấm (`AUTO_GRADABLE_SKILLS`)**, kèm Admin Library & Study Pack:

| Kỹ năng | Parts trong `ASSIGNMENT_PART_TYPES` | Admin Library / Study Pack | Giá trị sư phạm |
| :--- | :--- | :--- | :--- |
| **Listening** (Core) | `s1`, `s2`, `s3`, `s4` | `LIBRARY_LISTENING_TYPES`, `libraryExerciseAllowedTypes("listening")` | Khớp 100% nguyên mẫu `Track 1.1` (upload audio R2 + phát âm/nghe phân loại). |
| **Vocabulary** (Core) | `v1` | `libraryExerciseAllowedTypes("vocabulary")` | Phân loại từ vựng theo chủ đề, collocations, sắc thái nghĩa, word families. |
| **Grammar** (Core) | `g1` | `libraryExerciseAllowedTypes("grammar")` | Phân loại đuôi `-ed` (`/t/ /d/ /ɪd/`), `-s/-es`, giới từ `in/on/at`, danh từ đếm được/không đếm được. |
| **Reading** (Khuyến nghị bao gồm) | `p1`, `p2`, `p3` | `LIBRARY_READING_TYPES`, `libraryExerciseAllowedTypes("reading")` | Phân loại Fact/Opinion, Pros/Cons, quan điểm tác giả; đảm bảo đối xứng 100% cho `AUTO_GRADABLE_SKILLS` không tạo nhánh ngoại lệ trong `QuizPaper` hay `practice-type-catalog`. |

> **Lưu ý khi thêm vào `grammar`:** Hiện tại `ASSIGNMENT_OPTION_BANK_TYPES.grammar = []`. Khi thêm `"classify"` vào `grammar`, `grammar` lần đầu trở thành skill có bankable type (`BANKABLE_PAIRS` tăng từ 7 lên 11). Mọi vòng lặp test duyệt `ASSIGNMENT_OPTION_BANK_TYPES` (như `assignment-rich-text-contract.test.ts:305`) cần bao gồm cả `grammar`.

---

## 3. ADR-1: Mô hình Dữ liệu, Ví dụ mẫu cột & Tính bất biến Snapshot

### 3.1 Cấu trúc câu hỏi (`AssignmentQuestion`)
Mỗi từ/cụm từ trong Word Bank = **1 phần tử `AssignmentQuestion`** (giữ nguyên schema hiện hành):
- `stem`: từ/cụm từ cần phân loại (vd: `"say"`, `"hundreds"`). Plain text không rỗng (UI giới hạn gợi ý ≤ 200 ký tự, schema giữ `max(2000)`).
- `answer`: nhãn cột đúng `"A".."H"` (ứng với `optionBank[0..7]`).
- `alts`: tuỳ chọn — các cột khác cũng được chấm đúng, ngăn cách bằng `" / "` (vd: `"C"` hoặc `"B / D"`).
- `type`: `"classify"` (hoặc `null` nếu kế thừa `prompt.type === "classify"` / `group.type === "classify"`).
- `opts`: `null` (không dùng danh sách lựa chọn per-question).
- `pin`: `null`.
- `explanation`: tuỳ chọn — giải thích đáp án (rich text hoặc AI-generated sau khi nộp).

### 3.2 Sửa bắt buộc lỗ hổng validation "tái sử dụng cột" (Bank Reuse)
Qua kiểm tra trực tiếp codebase, hiện tồn tại **2 ràng buộc chặn đứng** bài `classify` (4 cột, 10 từ) ở org prompt:
1. `packages/api/src/contracts.ts:1633-1645` (`assignmentPromptCreateSchema`):
   - `optionBank.length < bankQuestions.length` → từ chối 4 cột / 10 câu!
   - `bankQuestions.length > ASSIGNMENT_OPTION_BANK_MAX` (8) → từ chối 10 câu!
2. `apps/web/src/components/assignments/composer-transitions.ts:240-247` (`optionBankIssue`):
   - Lặp lại cùng điều kiện `optionBank.length < bankQuestions.length` và `bankQuestions.length > ASSIGNMENT_OPTION_BANK_MAX`.
3. `packages/ui/src/components/assignments/editor/answer-key-grid.tsx:782` (`enforceDistinct`):
   - `AnswerKeyGrid` đang khoá không cho 2 câu chọn cùng 1 đáp án ở các dạng bankable của org prompt.
4. `apps/server/src/lib/assignments/assignment-service.ts` (`updateAssignmentPrompt`):
   - `PATCH /api/assignments/prompts/:id` khi chuyển `draft → ready` chưa chạy kiểm tra `optionBank` & đáp án thuộc biên `optionBank.length` (hiện chỉ MCP chạy qua `mergedCandidate`).

**Giải pháp nguồn sự thật duy nhất (Single Source of Truth):**
- Khai báo `REUSABLE_ASSIGNMENT_BANK_TYPES = new Set(["classify"])` và hàm thuần `allowsOptionBankReuse(type: string): boolean` trong `packages/api/src/contracts.ts` (re-export từ `packages/api/src/lib/classify.ts`).
- Khi toàn bộ câu bankable có `allowsOptionBankReuse(effectiveType) === true` (tức `classify`):
  - **Bỏ qua** `optionBank.length < bankQuestions.length` và `bankQuestions.length > ASSIGNMENT_OPTION_BANK_MAX`.
  - **Vẫn bắt buộc** khi `status === "ready"`:
    - `CLASSIFY_COLUMN_MIN (2) <= optionBank.length <= CLASSIFY_COLUMN_MAX (8)`.
    - Mọi phần tử `optionBank[i]` có `parseClassifyColumn(raw).title.length > 0` (chặn chuỗi chỉ có `\tplace` mà rỗng tiêu đề cột).
    - `1 <= questions.length <= 40`, mọi `stem` không rỗng (`!isEmptyRichText(q.stem)`).
    - Mọi `q.answer` thuộc tập nhãn hợp lệ `A..bankLabel(optionBank.length - 1)`.
    - Mọi token trong `q.alts` (tách bởi `" / "`, nếu không rỗng) thuộc tập nhãn hợp lệ `A..bankLabel(optionBank.length - 1)`.
- Đồng bộ quy tắc reuse trên cả 4 nơi:
  1. `assignmentPromptCreateSchema` (`packages/api/src/contracts.ts`)
  2. `updateAssignmentPrompt` khi `nextStatus === "ready"` (`apps/server/src/lib/assignments/assignment-service.ts`)
  3. `REUSABLE_READING_BANK_TYPES`, `REUSABLE_LISTENING_BANK_TYPES`, `partIssues` (`packages/api/src/library-contracts.ts`) + `reusableTypes` trong `validateLibraryExercise` (`packages/api/src/contracts.ts:6954`) — đồng thời cap `optionBank.length <= 8` cho `classify` ở thư viện để đảm bảo 100% clone/materialize sang `assignment_prompt` không bao giờ bị cắt cụt bởi `parseOptionBank(...).slice(0, 8)`.
  4. `optionBankIssue` (`apps/web/src/components/assignments/composer-transitions.ts`) & `AnswerKeyGrid` (`enforceDistinct = false` cho `classify`).

### 3.3 So sánh phương án lưu Ví dụ mẫu cột & Đóng băng Snapshot `quiz_attempt`

| Tiêu chí | Phương án A: Chỉ encode trong `optionBank` (không snapshot `quiz_attempt`) | Phương án B: Thêm cột/field `classifyColumns` riêng trên mọi bảng & mọi `.strict()` schema | **Phương án C (CHỌN): Canonical Codec `\t` trên `optionBank` + Cột `option_bank_snapshot` trên `quiz_attempt`** |
| :--- | :--- | :--- | :--- |
| **(i) Không vỡ `.strict()` schemas, migration & dữ liệu cũ** | Tốt (0 migration, 0 schema change) | **Rủi ro cao:** sửa 4 bảng DB + 10+ `.strict()` Zod schemas (`web`/`student`/`admin`/`server`), rủi ro deploy-skew & rơi dữ liệu ở clone/sync/draft/preview/MCP | **Xuất sắc:** 0 thay đổi trên `assignment_prompt`, `study_pack_exercise`, `library_test_part`, `libraryQuestionGroupSchema`, `studentQuizDetailSchema`, `study-pack-clone`, `library-test-sync`, `draft-store`, `MCP`. Chỉ thêm **1 cột nullable** trên `quiz_attempt` (`0135`) và optional fields có điều kiện trên `quizAttemptDetailSchema` / `quizAttemptItemSchema` (chỉ phát khi attempt có `classify`). |
| **(ii) Bất biến 100% trong `quiz_attempt` snapshot** | **KHÔNG ĐẠT:** `quiz_attempt` hiện chỉ freeze `questionsSnapshot`, không freeze `optionBank`/`groups`. Sửa đề thư viện, propagate Study Pack hoặc xoá practice test (`testId SET NULL`) sẽ làm sai lệch hoặc mất tên cột + ví dụ mẫu của bài làm cũ! | Đạt (nhưng phải đóng băng ở nhiều chỗ) | **ĐẠT 100%:** Đóng băng `{ optionBank, groups }` vào `quiz_attempt.option_bank_snapshot` ngay lúc `POST /quiz/start` và `POST /practice/:testId/attempts`. Cả đề đơn (org prompt) lẫn đề nhiều nhóm (library/practice/study-pack) bất biến tuyệt đối dù đề gốc đổi hay bị xoá. |
| **(iii) Hiển thị sạch tên cột, 0 lộ cú pháp nội bộ** | Phụ thuộc parser ở mọi điểm render | Sạch tự nhiên | **ĐẠT 100%:** Mọi bề mặt dùng duy nhất helper `@teacher-os/api/lib/classify`; ngay cả khi một lớp legacy chưa nâng cấp đọc thô `\t`, trình duyệt HTML thu gọn `\t` thành khoảng trắng đơn (không lộ ký tự lạ `||` hay `::`). |
| **Chi phí bảo trì & độ sạch** | Thấp nhưng lỗi bất biến | Cao, phân mảnh | **Tối ưu:** 1 module thuần `classify.ts` + 1 migration 1 dòng SQL. |

### 3.4 Thiết kế chi tiết Phương án C (Quy chuẩn triển khai)

#### A. Module thuần dùng chung: `packages/api/src/lib/classify.ts`
Export công khai qua `@teacher-os/api/lib/classify` (đã hỗ trợ sẵn bởi wildcard `"./*": "./src/*.ts"` trong `packages/api/package.json`):

```ts
export const CLASSIFY_TYPE = "classify" as const;
export const CLASSIFY_COLUMN_MIN = 2;
export const CLASSIFY_COLUMN_MAX = 8; // A..H, khớp ASSIGNMENT_OPTION_BANK_MAX
/**
 * Ký tự phân tách nội bộ giữa tiêu đề cột và ví dụ mẫu trong phần tử `optionBank`.
 * Chọn TAB (`\t`) vì:
 * - Không xung đột với ký hiệu IPA (`/eɪ/`), dấu gạch chéo `alts` (` / `), dấu hai chấm (`:`), gạch đứng (`|`) hay văn bản tiếng Việt/Anh.
 * - Người dùng không thể gõ `\t` trong `<input type="text">` (phím Tab chuyển focus).
 * - Được bảo toàn nguyên vẹn bởi `z.string().trim()` (chỉ trim 2 đầu), `JSON.stringify`, `parseOptionBank`, và `canonicalJson`.
 */
export const CLASSIFY_EXAMPLE_DELIMITER = "\t";
export const CLASSIFY_TITLE_MAX = 120;
export const CLASSIFY_EXAMPLE_MAX = 79; // 120 + 1 (\t) + 79 = 200 === optionBank item max

export interface ClassifyColumn {
  index: number;
  /** Nhãn cột vị trí "A".."H" */
  label: string;
  /** Tiêu đề cột hiển thị sạch, vd: "/eɪ/" */
  title: string;
  /** Ví dụ mẫu tuỳ chọn (không kéo thả, không chấm điểm), vd: "place" hoặc "" */
  example: string;
}

export function isClassifyType(type: string | null | undefined): boolean {
  return type === CLASSIFY_TYPE;
}

export function parseClassifyColumn(raw: string, index = 0): ClassifyColumn {
  const sep = raw.indexOf(CLASSIFY_EXAMPLE_DELIMITER);
  const title = (sep === -1 ? raw : raw.slice(0, sep)).trim();
  const example = (sep === -1 ? "" : raw.slice(sep + 1)).trim();
  const label = index >= 0 && index < 26 ? String.fromCharCode(65 + index) : String(index + 1);
  return { index, label, title, example };
}

export function parseClassifyColumns(optionBank: readonly string[]): ClassifyColumn[] {
  return optionBank.slice(0, CLASSIFY_COLUMN_MAX).map((raw, i) => parseClassifyColumn(raw, i));
}

export function formatClassifyColumn(title: string, example = ""): string {
  const cleanTitle = title.replace(/[\r\n\t]+/g, " ").trim().slice(0, CLASSIFY_TITLE_MAX);
  if (!cleanTitle) return "";
  const cleanExample = example.replace(/[\r\n\t]+/g, " ").trim().slice(0, CLASSIFY_EXAMPLE_MAX);
  return cleanExample ? `${cleanTitle}${CLASSIFY_EXAMPLE_DELIMITER}${cleanExample}` : cleanTitle;
}

export function classifyColumnTitle(raw: string): string {
  return parseClassifyColumn(raw).title;
}

/**
 * Chuyển nhãn đáp án ("A" hoặc "A / C") thành tên cột hiển thị sạch ("/eɪ/" hoặc "/eɪ/ / /ɪ/").
 * Nếu nhãn trùng tiêu đề giữa 2 cột thì tự thêm tiền tố "A · /eɪ/" để tránh nhầm lẫn.
 * Fallback an toàn về nhãn gốc nếu thiếu optionBank.
 */
export function formatClassifyAnswerDisplay(
  rawLabel: string | null,
  optionBank: readonly string[],
): string | null {
  if (rawLabel === null) return null;
  const trimmed = rawLabel.trim();
  if (!trimmed) return null;
  const cols = parseClassifyColumns(optionBank);
  if (cols.length === 0) return trimmed;

  const titleCounts = new Map<string, number>();
  for (const c of cols) {
    titleCounts.set(c.title, (titleCounts.get(c.title) ?? 0) + 1);
  }
  const byLabel = new Map(cols.map((c) => [c.label, c]));

  return trimmed
    .split(/\s*\/\s*/)
    .map((part) => {
      const code = part.trim().toUpperCase();
      const col = byLabel.get(code);
      if (!col || !col.title) return part.trim();
      return (titleCounts.get(col.title) ?? 0) > 1 ? `${col.label} · ${col.title}` : col.title;
    })
    .join(" / ");
}
```

#### B. Migration DB & Đóng băng Snapshot (`quiz_attempt.option_bank_snapshot`)
- **Migration mới:** `packages/db/src/migrations/0135_quiz_attempt_option_bank_snapshot.sql`
  ```sql
  ALTER TABLE `quiz_attempt` ADD `option_bank_snapshot` text;
  ```
- **Schema Drizzle:** `packages/db/src/schema/quiz-attempt.ts` — thêm `optionBankSnapshot: text("option_bank_snapshot")` (nullable — `NULL` cho mọi row cũ và cho bài thi không dùng `optionBank`, chi phí lưu trữ 0 byte với dữ liệu hiện có).
- **Cấu trúc JSON trong `option_bank_snapshot`:**
  ```ts
  export interface QuizOptionBankSnapshot {
    /** optionBank cấp đề (org prompt hoặc practice 1 part) */
    optionBank: string[];
    /** optionBank cấp từng group (đề thư viện / study-pack / practice nhiều group) */
    groups?: Array<{
      id: string;
      type: string;
      startIndex: number;
      count: number;
      optionBank: string[];
    }>;
  }
  ```
- **Ghi snapshot (Write-once khi tạo attempt):**
  - `POST /api/student/assignments/:assignmentId/quiz/start` (`apps/server/src/routes/student.ts:2872`): nếu `prompt.optionBank` không rỗng HOẶC có group nào có `optionBank` không rỗng → serialize `QuizOptionBankSnapshot` vào `quiz_attempt.option_bank_snapshot`.
  - `POST /api/student/practice/:testId/attempts` (`apps/server/src/routes/student-practice.ts:880`): tương tự, đóng băng `optionBank` cấp đề + `groups` của toàn bộ các part đã flatten (có hiệu chỉnh `startIndex` theo offset từng part trong bài practice!).
- **Đọc snapshot (Read precedence & `.strict()` deploy-skew safety):**
  1. **Take / Resume (`GET /api/student/assignments/:id/quiz` & `GET /api/student/practice/:testId`):**
     - `studentQuizDetailSchema` **đã có sẵn** `optionBank` và `groups` → **0 thay đổi wire schema**.
     - Nếu có `attempt` và `attempt.optionBankSnapshot != null`: ghi đè `optionBank` (và `group.optionBank` khớp `id`/`startIndex`) bằng dữ liệu đóng băng trước khi trả về client.
  2. **Student Review Detail (`GET /api/student/attempts/:attemptId/detail`):**
     - Bổ sung 2 field optional vào `quizAttemptDetailSchema`:
       - `optionBank: z.array(z.string()).optional()`
       - `groups: z.array(studentQuizGroupSchema).optional()`
     - **Chính sách `.strict()` an toàn:** Server **CHỈ** phát `optionBank`/`groups` trên payload detail khi attempt có câu `classify` (hoặc có `optionBankSnapshot` với câu `classify`) — áp dụng đúng precedent của `type` và `classType` tại `packages/api/src/contracts.ts:4373-4379`. Mọi attempt không phải `classify` giữ nguyên payload 100%, không bao giờ vỡ bundle cũ trong cửa sổ rolling deploy!
     - Phía client (`apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx`): ưu tiên `detail.optionBank ?? quizPaper?.optionBank ?? []` và `detail.groups ?? quizPaper?.groups`. Nhờ đó, kể cả khi đề luyện tập gốc đã bị xoá (`testId = null`) hay bị sửa cột sau này, màn Review vẫn dựng nguyên vẹn cột & ví dụ mẫu gốc.
  3. **Student Summary & `AttemptCompactList` (`GET /api/student/attempts/:attemptId`):**
     - Trên `quizAttemptItemSchema` (`packages/api/src/contracts.ts:4316`): thêm field optional `stem: z.string().optional()` — server **CHỈ** phát cho câu có dạng hiệu dụng `"classify"`.
     - Trong helper dùng chung `buildQuizReviewItems` (`apps/server/src/lib/quiz-review.ts`), truyền thêm bộ giải `resolveOptionBankForQuestion(qIndex)` (ưu tiên từ `attempt.optionBankSnapshot`, fallback đề live):
       - Với câu `classify`: `answer = formatClassifyAnswerDisplay(rawAnswer, bank)`, `key = formatClassifyAnswerDisplay(combinedKey, bank)`, `stem = plainText(question.stem)`.
       - `AttemptCompactList` (`packages/ui/src/components/quiz/attempt-compact-list.tsx`) hiển thị gọn: `1 · say` → `/ɒ/` (Đúng: `/eɪ/`), **không bao giờ** hiển thị chữ cái rời rạc `"A"/"B"` hay chuỗi nội bộ `"\tplace"`.
  4. **Teacher Auto-Submission Review (`GET /api/grading/:attemptId?v=2`):**
     - `teacherAutoSubmissionSchema` **đã có sẵn** `detail.optionBank`, `groups`, `items` → **0 thay đổi wire schema** (chỉ hưởng lợi thêm `item.stem` optional từ `quizAttemptItemSchema`).
     - `apps/server/src/routes/grading.ts:1409, 1509` đọc `optionBank` và `groups` ưu tiên từ `attempt.optionBankSnapshot` (fallback live prompt) → bất biến 100% trên màn xem bài của giáo viên (`AutoSubmissionView`).
  5. **AI Explanation (`apps/server/src/lib/quiz-explanation/openai-generator.ts`):**
     - Khi định dạng `optionBank` / `group.optionBank` đưa vào prompt OpenAI:
       - Nếu nhóm/đề có câu `classify`: định dạng bằng nhãn chữ cái `A, B, C...` (thay vì `1, 2, 3...` ở dòng 150 & 160 hiện tại) và gọi `parseClassifyColumn` để render sạch `A. /eɪ/ (ví dụ mẫu: place)` — tuyệt đối không đưa raw `\t` vào prompt AI.
     - Ghi chú hành vi hiện hành (`service.ts:156-158`): AI explanation chạy tự động cho `vocabulary`, `grammar`, `reading`; riêng `listening` chỉ chạy khi có `transcript` không rỗng.

### 3.5 Ví dụ ánh xạ nguyên mẫu sách giáo trình (`4.2 Vowel sounds`) sang JSON thực tế

```json
{
  "skill": "listening",
  "part": "s1",
  "type": "classify",
  "title": "4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/",
  "band": "5.0",
  "source": "Communication Track 1.1",
  "intro": "<p>Listen to Track 1.1. Repeat each word and sort it into the correct vowel column.</p>",
  "audioName": "Track 1.1.mp3",
  "optionBank": [
    "/eɪ/\tplace",
    "/ɒ/\thot",
    "/ɪ/\tquick",
    "/ʌ/\tup"
  ],
  "questions": [
    { "stem": "say",      "opts": null, "answer": "A", "alts": "", "type": "classify", "pin": null },
    { "stem": "space",    "opts": null, "answer": "A", "alts": "", "type": "classify", "pin": null },
    { "stem": "strange",  "opts": null, "answer": "A", "alts": "", "type": "classify", "pin": null },
    { "stem": "long",     "opts": null, "answer": "B", "alts": "", "type": "classify", "pin": null },
    { "stem": "rock",     "opts": null, "answer": "B", "alts": "", "type": "classify", "pin": null },
    { "stem": "built",    "opts": null, "answer": "C", "alts": "", "type": "classify", "pin": null },
    { "stem": "bridge",   "opts": null, "answer": "C", "alts": "", "type": "classify", "pin": null },
    { "stem": "hundreds", "opts": null, "answer": "D", "alts": "", "type": "classify", "pin": null },
    { "stem": "under",    "opts": null, "answer": "D", "alts": "", "type": "classify", "pin": null },
    { "stem": "lunch",    "opts": null, "answer": "D", "alts": "", "type": "classify", "pin": null }
  ],
  "status": "ready"
}
```
> Dù giáo viên nhập 10 từ gom theo từng cột `A, A, A, B, B, C, C, D, D, D`, thuật toán xáo trộn ở ADR-3 bảo đảm học viên thấy Word Bank được trộn ngẫu nhiên ổn định, trong khi `answers` autosave vẫn neo chính xác theo chỉ số gốc `q = 0..9`.

---

## 4. ADR-2: Quan hệ với cờ `dragDrop: boolean` cũ trên `libraryQuestionGroupSchema`

### Hiện trạng codebase
- `libraryQuestionGroupSchema` (`packages/api/src/contracts.ts:6667`) và `studentQuizGroupSchema` (`contracts.ts:4229`) đang có cờ `dragDrop: boolean` (`default(false)`).
- Cờ này xuất hiện ở hàng trăm bản ghi seed trong `packages/db/seed-data/study-packs/*.json`, được render thành checkbox `"Cho phép kéo thả đáp án"` trong Admin `GroupCard` (`apps/admin/src/components/library/group-card.tsx:348-357`), nhưng trên runtime học viên đang là cờ metadata chưa triển khai — nằm trong danh sách `UnsupportedGroupFlag` của `packages/api/src/lib/library-quiz-preview.ts:25-28, 145` và hiện chú thích `"kéo thả"` trong `TestPreviewOverlay`.

### Quyết định kiến trúc
1. **Tách biệt hoàn toàn theo `type`:** Hành vi Drag & Drop phân loại cột được kích hoạt **duy nhất** khi `effectiveType === "classify"`, **không** phụ thuộc `group.dragDrop === true` hay `false`.
2. **Tương thích ngược 100%:** Giữ nguyên `dragDrop: z.boolean().default(false)` trên `libraryQuestionGroupSchema` và `dragDrop: z.boolean().optional()` trên `studentQuizGroupSchema` — không sửa seed cũ, không breaking change cho các dạng bài khác (`summary`, `flow`, `matching`…).
3. **Khử cảnh báo giả trên preview & Admin UI:**
   - Trong `packages/api/src/lib/library-quiz-preview.ts:145`: chỉ đẩy `"dragDrop"` vào `UnsupportedGroupFlag` khi `group.dragDrop && group.type !== "classify"`.
   - Trong `apps/admin/src/components/library/group-card.tsx:348`: khi `group.type === "classify"`, ẩn checkbox `"Cho phép kéo thả đáp án"` (hoặc thay bằng ghi chú gọn `"Dạng phân loại cột tích hợp sẵn kéo thả"`), giữ nguyên giá trị `dragDrop` khi lưu để không tạo diff nhiễu.

---

## 5. ADR-3: Thuật toán Xáo trộn Word Bank Xác định (Deterministic Shuffle)

### Yêu cầu
- Giáo viên thường soạn từ theo nhóm từng cột (`A, A, A, B, B…`). Nếu hiển thị Word Bank đúng thứ tự `questions[0..n-1]`, học viên sẽ đoán ra cụm đáp án.
- Khi học viên F5 / resume giữa chừng (hoặc chuyển tab review), thứ tự chip trong Word Bank phải **giữ nguyên ổn định**, không nhảy loạn.
- Chỉ số câu gốc `q` (`0..n-1`) **không bao giờ bị thay đổi** khi gửi `PATCH /attempts/:id/answer`, chấm điểm `gradeQuiz`, nhảy câu từ `QuizNavigator`, hay khớp `AttemptCompactList`.

### Thiết kế hàm thuần (`packages/api/src/lib/classify.ts`)

```ts
/** FNV-1a 32-bit hash — thuần JS, deterministic 100% giữa Node/Workers/Browser. */
function hashSeed32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Mulberry32 PRNG — chu kỳ đủ lớn, nhẹ, zero-dep. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Trả về mảng các chỉ số gốc `q` (trong phạm vi [0..items.length - 1] hoặc offset bất kỳ)
 * đã xáo trộn xác định theo `seed`.
 */
export function shuffleClassifyIndices(
  stems: readonly string[],
  seed: string,
): number[] {
  const n = stems.length;
  const indices = Array.from({ length: n }, (_, i) => i);
  if (n <= 1) return indices;

  const material = `${seed}\u001f${n}\u001f${stems.join("\u001f")}`;
  const rand = mulberry32(hashSeed32(material));

  // Fisher-Yates
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = indices[i]!;
    indices[i] = indices[j]!;
    indices[j] = tmp;
  }

  // Anti-identity guard cho n >= 3: bảo đảm danh sách >= 3 từ không tình cờ giữ nguyên thứ tự soạn
  if (n >= 3 && indices.every((val, idx) => val === idx)) {
    const first = indices[0]!;
    indices[0] = indices[1]!;
    indices[1] = first;
  }
  return indices;
}
```

### Chiến lược chọn `seed` theo từng bề mặt
| Bề mặt | `seed` truyền vào `shuffleClassifyIndices` | Hành vi đạt được |
| :--- | :--- | :--- |
| Student Take / Resume / Review (`QuizPaper`) | `attemptId ?? assignmentId ?? "classify"` | Ổn định 100% qua F5, đổi thiết bị và màn Review; mỗi lượt làm bài mới (practice attempt mới) có thứ tự trộn khác nhau. |
| Teacher Preview Simulation (`PreviewQuizSimulation`) | `simKey` (tăng khi bấm "Làm lại") | Trải nghiệm giống hệt học viên; bấm làm lại được thứ tự trộn mới. |
| Static Preview (`StudentPreviewPaper`, `PromptStudentPaper`, `TestPreviewPaper`, `StudyPackItemViewer`) | `promptId ?? title ?? "preview"` | Không rung lắc khi re-render; xem tab "Học viên" thấy Word Bank đã trộn. |

### Quy tắc bất biến Index `q`
- Mọi key React (`key={item.q}`), `data-question={item.q}`, `id={questionAnchorId(item.q)}`, payload DnD (`String(item.q)`), và callback `onAnswer(item.q, col.label)` **BẮT BUỘC** dùng chỉ số câu gốc `q` (tuyệt đối không dùng chuỗi `stem` làm key để tránh lỗi khi đề có 2 từ đồng âm/trùng chính tả).
- `gradeQuiz` (`packages/api/src/lib/grade-quiz.ts`) **không cần thay đổi thuật toán cốt lõi**: `gradeQuestion` đã xử lý sẵn `kind === "letter"` (chuẩn hoá uppercase/trim, tách `alts` theo `" / "`), chấm độc lập theo từng `q`.

---

## 6. ADR-4: Kiến trúc Drag & Drop Frontend

### 6.1 Đánh giá phương án công nghệ

| Tiêu chí | **Phương án 1 (CHỌN): Native HTML5 DnD + Click/Tap-to-Place + Keyboard A11y** | Phương án 2: `@dnd-kit/core` |
| :--- | :--- | :--- |
| **Dependencies & Bundle** | **0 dependency mới**, ~0 KB thêm vào `packages/ui` (hiện toàn repo không cài bất kỳ `@dnd-kit/*` nào). | Thêm `@dnd-kit/core` (+ `@dnd-kit/utilities`), tăng bundle & tải bảo trì peer deps với React 19 / Vite 8. |
| **Mobile / Touch (iOS Safari, Android Chrome)** | **Xuất sắc & tự nhiên:** Click/Tap-to-Select → Tap cột đích là luồng chính trên touch; không bao giờ xung đột `touch-action: none` hay khoá cuộn trang dọc của `QuizPaper` / Audio player. | TouchSensor/PointerSensor đòi hỏi delay/distance tuning dễ kẹt cuộn dọc trên mobile, phải tự thêm Click-to-place fallback song song. |
| **Tương thích Vite 8 + Vitest 4 (jsdom) + Playwright** | **100% deterministic:** Vitest test bằng `fireEvent.click`, `fireEvent.keyDown`, `fireEvent.dragStart/dragOver/drop` không cần polyfill `ResizeObserver`/`getBoundingClientRect`; Playwright chạy chuẩn `locator.dragTo()` + click + keyboard. | `jsdom` trả `getBoundingClientRect() = {0,0,0,0}`, phải mock layout/sensor phức tạp khi viết component test. |
| **Độ phù hợp bài toán** | Bài `classify` là **chip → bucket** (không cần sắp xếp lại thứ tự trong cột, không cần sortable animation). | Thiết kế tối ưu cho sortable list / multi-container reorder — thừa độ phức tạp cho bài toán phân loại cột. |

**Quyết định:** Chọn **Native HTML5 DnD + Click/Tap-to-Place + Keyboard A11y** (0 dependency mới).

### 6.2 Thiết kế Component `ClassifyBoard` (`packages/ui/src/components/quiz/classify-board.tsx`)

#### Props Contract
```ts
export interface ClassifyBoardQuestion {
  /** Chỉ số câu gốc 0-based trên toàn đề (dùng cho autosave, navigator, anchor) */
  q: number;
  stem: string;
  /** Chỉ có ở mode="review" */
  key?: string;
  alts?: string;
  verdict?: QuizVerdict;
  explanation?: string;
  explanationRefs?: readonly QuizExplanationRef[];
}

export interface ClassifyBoardProps {
  mode: "take" | "review";
  columns: readonly ClassifyColumn[];
  questions: readonly ClassifyBoardQuestion[];
  answers: Readonly<Record<string, string>>;
  shuffleSeed: string;
  disabled?: boolean;
  currentQuestion?: number | null;
  onFocusQuestion?: (q: number) => void;
  onAnswer?: (q: number, value: string) => void;
}
```

#### Máy trạng thái tương tác (3 phương thức dùng chung 1 reducer `assign(q, label)` / `unassign(q)`)
1. **Desktop HTML5 Drag & Drop:**
   - Chip đặt `draggable={!disabled && mode === "take"}` và class `select-none` (ngăn `StudyAnnotationProvider` kích hoạt bôi đen/từ điển nhanh khi kéo).
   - `onDragStart`: lưu `q` vào **cả** `e.dataTransfer.setData("application/x-classify-q", String(q))`, `e.dataTransfer.setData("text/plain", String(q))` **và** `draggingQRef.current = q` (bảo vệ trường hợp Safari/jsdom không truyền `dataTransfer` đúng chuẩn), `e.dataTransfer.effectAllowed = "move"`.
   - Dropzone cột & Word Bank: quản lý `dragOverTarget` bằng `dragEnterCount` (hoặc kiểm tra `!e.currentTarget.contains(e.relatedTarget)`) để viền highlight không nhấp nháy khi rê chuột qua chip con bên trong cột.
   - `onDrop` vào cột `col.label`: gọi `onAnswer(q, col.label)` (kể cả kéo từ Word Bank vào cột hay kéo chuyển từ cột A sang cột B).
   - `onDrop` ngược về Word Bank: gọi `onAnswer(q, "")` (bỏ chọn về lại ngân hàng từ).
2. **Click / Tap-to-Place (Mobile / Touch & Quick Desktop):**
   - State nội bộ `selectedQ: number | null`.
   - Chạm vào một chip (trong Word Bank hoặc trong cột) → toggle chọn `selectedQ = q` (chip nổi vòng ring `ring-2 ring-primary`, các cột sáng viền mời thả kèm thanh gợi ý gọn `"Đang chọn '<word>' — chạm cột để xếp"`).
   - Chạm vào một cột (header hoặc vùng thả cột) khi `selectedQ !== null` → gọi `onAnswer(selectedQ, col.label)` và reset `selectedQ = null`.
   - Chạm vào nút `×` trên chip đã xếp trong cột (hoặc chạm vào vùng Word Bank khi đang chọn chip trong cột) → gọi `onAnswer(q, "")`, trả từ về Word Bank.
   - Chạm nút `"Đặt lại"` (tuỳ chọn, chỉ khi có ≥1 từ đã xếp, hoặc bỏ từng từ bằng `×`) không xoá nhầm các nhóm câu khác trên cùng đề.
3. **Keyboard Accessibility (WCAG 2.1 AA):**
   - Mỗi chip là `<button type="button">` với `aria-pressed={selectedQ === q}` và `aria-describedby` trỏ hướng dẫn phím tắt ngắn.
   - Khi một chip đang `selectedQ`:
     - Nhấn `1`..`8` (hoặc `a`..`h` tương ứng số cột hiện có): xếp ngay chip vào cột `1..N`.
     - Nhấn `Backspace` / `Delete`: trả chip về Word Bank (`onAnswer(q, "")`).
     - Nhấn `Escape`: huỷ chọn (`selectedQ = null`).
   - Khi focus vào header/vùng thả cột và nhấn `Enter` / `Space` khi `selectedQ !== null`: xếp chip vào cột đó.
   - Vùng `<div role="status" aria-live="polite" className="sr-only">` đọc thông báo trạng thái (vd: `"Đã xếp 'say' vào cột /eɪ/"`, `"Đã trả 'say' về ngân hàng từ"`).

#### Quy tắc hiển thị & Layout (Khớp nguyên mẫu sách giáo trình)
- **Word Bank (trên cùng):**
  - Khung viền nét đứt bo góc (`rounded-xl border-2 border-dashed border-primary/40 bg-muted/20 p-3.5`).
  - Liệt kê các chip chưa xếp theo thứ tự `shuffleClassifyIndices(stems, shuffleSeed)`.
  - Mỗi chip hiển thị từ rõ ràng (font đậm vừa, min touch target `min-h-[36px] px-3 py-1.5` trên mobile).
  - Khi tất cả từ đã được xếp hết: giữ khung nhỏ gọn (`"Đã xếp hết từ — kéo chip giữa các cột hoặc bấm × để đưa lại đây"`) để vẫn làm vùng thả ngược về Word Bank.
- **Lưới cột phân loại (bên dưới):**
  - Responsive grid theo số cột `columns.length`:
    - `2` cột: `grid-cols-1 sm:grid-cols-2`
    - `3` cột: `grid-cols-1 sm:grid-cols-3`
    - `4` cột: `grid-cols-1 sm:grid-cols-2 lg:grid-cols-4` (khớp nguyên mẫu 4 cột ngang trên desktop, 2×2 trên tablet)
    - `5..8` cột: `grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4`
  - **Mỗi thẻ cột (`data-classify-column={col.label}`):**
    - Thanh tiêu đề nổi bật ở trên cùng (`bg-primary text-primary-foreground text-center font-semibold py-2 px-3 rounded-t-xl`), hiển thị sạch `col.title` (vd: `/eɪ/`).
    - **Dòng ví dụ mẫu (chỉ hiện nếu `col.example.length > 0`):** nằm ngay đầu thân cột, gạch chân tinh tế (`underline decoration-muted-foreground/60 underline-offset-4`), kèm micro-badge `"Ví dụ"` (`text-muted-foreground`), `draggable={false}`, `aria-label="Ví dụ mẫu: place"`.
    - **Vùng thả chip:** `min-h-[136px] flex flex-col gap-2 p-3`, hiển thị các chip học viên đã xếp vào cột này (mỗi chip có nút `×` nhỏ ở mode `"take"`). **Không** vẽ gạch ngang cố định theo số đáp án đúng (tránh spoil!).
- **Tích hợp `QuizNavigator` & `StudyAnnotationProvider`:**
  - Mỗi chip (dù đang ở Word Bank hay đã đặt trong cột) mang `id={questionAnchorId(q)}` và `data-question={q}`; khi `currentQuestion === q`, nổi viền focus để bấm số câu ở `QuizNavigator` cuộn tới đúng chip!
  - Trong `QuizPaper` (`packages/ui/src/components/quiz/quiz-paper.tsx`):
    - Thêm `"classify"` vào `NON_INLINE_QUESTION_TYPES` (`quiz-paper.tsx:146`), `REQUIRED_BANK_QUESTION_TYPES` (`quiz-paper.tsx:155`), `NON_INLINE_PART_TYPES` (`quiz-instruction.ts:178`), và `REQUIRED_BANK_TYPES_BY_SKILL` (`quiz-instruction.ts:203`).
    - Khi 1 group hoặc toàn đề là `classify`, **tắt hiển thị `OptionBankList` thừa** (`showDetailBank` / `showPartBank` = `false` với `classify`) vì bảng cột của `ClassifyBoard` đã hiển thị trực tiếp `optionBank`.
    - Đặt `ClassifyBoard` **ngoài** `AnnotatableTextSurface` để thao tác kéo thả / tap không kích hoạt popover chú thích học tập.
- **Chế độ Review (`mode="review"`):**
  - Toàn bộ chip ở chế độ chỉ đọc (`draggable={false}`, không có nút `×`).
  - Các chip học viên đã xếp nằm trong cột học viên chọn:
    - `verdict === "correct"`: nền xanh nhạt, icon `✓`.
    - `verdict === "wrong"`: nền đỏ nhạt, tên từ gạch ngang nhẹ + badge `"Đúng: /eɪ/"` (dùng `formatClassifyAnswerDisplay(q.key + alts, optionBank)` — không bao giờ lộ `\t`).
  - Các từ bỏ qua (`verdict === "skipped"`): gom vào khay `"Chưa trả lời"` ở đầu bảng, mỗi chip kèm badge `"Đúng: /eɪ/"`.
  - Nếu có ít nhất 1 câu có `explanation` hoặc `explanationRefs`: render danh sách giải thích thu gọn bên dưới bảng bằng `QuizExplanationDisclosure` hiện có (`"Giải thích đáp án (say · /eɪ/)"`).
- **Chế độ Xem trước tĩnh (`ClassifyPreviewBoard`):**
  - Component hiển thị read-only dùng chung cho `StudentPreviewPaper`, `PromptStudentPaper`, `TestPreviewPaper`, `StudyPackItemViewer`, `TestPreviewOverlay`:
    - Tab học viên / xem đề sạch: hiển thị Word Bank đã xáo trộn + các cột có ví dụ mẫu (không lộ đáp án).
    - Tab `"Đề & Đáp án"` (giáo viên / admin): hiển thị từ đặt sẵn trong đúng cột đáp án (kèm tag cột phụ nếu có `alts`).

---

## 7. ADR-5: Trải nghiệm Soạn đề (Teacher Composer & Admin Library)

Để giáo viên và admin soạn bài `classify` trực quan như sách giáo trình (không bao giờ phải gõ tay ký tự `\t` hay đếm chỉ số mảng):

1. **Component `ClassifyColumnsEditor` (`packages/ui/src/components/assignments/editor/classify-columns-editor.tsx`):**
   - Dùng chung cho cả Teacher `PromptComposer` (`apps/web`) và Admin `GroupCard` / `LibraryExerciseEditor` (`apps/admin`).
   - Cho phép thêm/xoá `2..8` cột (nhãn tự động `A..H`).
   - Mỗi hàng cột có 2 ô nhập:
     - **Tiêu đề cột** (bắt buộc, `maxLength={120}`, vd: `/eɪ/`).
     - **Ví dụ mẫu** (tuỳ chọn, `maxLength={79}`, vd: `place`).
   - Đọc/ghi trực tiếp sang `optionBank: string[]` thông qua `parseClassifyColumn` / `formatClassifyColumn` — giữ nguyên hoàn toàn state shape `optionBank: string[]` của `ComposerValue`, `StoredAssignmentDraft`, `PreviewDraft`, `EditBaseline` và `LibraryQuestionGroup`!
   - Khi xoá cột `k`: gọi helper dịch chỉ số (`removeBankRow` nâng cấp) để xoá đáp án đang trỏ tới cột `k`, dịch lùi các nhãn lớn hơn `k` trên **cả `answer` lẫn từng token trong `alts`** (tránh trỏ sai cột sau khi xoá!).
2. **Nâng cấp `AnswerKeyGrid` (`packages/ui/src/components/assignments/editor/answer-key-grid.tsx`):**
   - Khi câu có dạng hiệu dụng `classify`:
     - `enforceDistinct = false` (cho phép nhiều từ cùng chọn cột `A`).
     - Nút chọn đáp án hiển thị gọn `A · /eɪ/` (tên cột sạch qua `classifyColumnTitle`, truncate có `title` tooltip).
     - Placeholder của ô `stem`: `"Nhập từ / cụm từ cần phân loại (vd: bridge)..."`.
     - Hiển thị thêm tuỳ chọn gọn `"Cột khác cũng đúng (tuỳ chọn)"` cho phép bật/tắt chip cột phụ lưu vào `alts` (ngăn cách `" / "`) khi có từ hợp lệ ở nhiều cột.
     - Hiển thị cảnh báo nhẹ (non-blocking) nếu một cột chưa có từ nào được gán (`"Cột /ɒ/ chưa có đáp án nào"` — không chặn lưu để vẫn hỗ trợ cột nhiễu).
3. **Preset mặc định khi giáo viên chọn dạng `classify` (`assignment-presets.ts`):**
   - `emptyComposer` / chuyển sang `classify` khởi tạo sẵn 2 cột trống (`["", ""]` hoặc khởi tạo sạch khi thêm cột) và 4 hàng từ mẫu rỗng để giáo viên nhập nhanh.
   - `BulkKeyPaste` hỗ trợ dán danh sách từ + nhãn cột `A..H` mà không bị ràng buộc distinct.

---

## 8. Ma trận Tác động File & Sync-Tests (Full Impact Matrix)

### 8.1 `packages/api` (Contracts, Codec, Validation, Catalog)
| File | Thay đổi chi tiết |
| :--- | :--- |
| **`packages/api/src/lib/classify.ts`** *(MỚI)* | Export `CLASSIFY_TYPE`, `CLASSIFY_COLUMN_MIN/MAX`, `CLASSIFY_EXAMPLE_DELIMITER`, `ClassifyColumn`, `isClassifyType`, `parseClassifyColumn`, `parseClassifyColumns`, `formatClassifyColumn`, `classifyColumnTitle`, `formatClassifyAnswerDisplay`, `shuffleClassifyIndices`, `QuizOptionBankSnapshot`, `parseQuizOptionBankSnapshot`. |
| `packages/api/src/contracts.ts` | - Thêm `"classify"` vào `ASSIGNMENT_PART_TYPES` (`listening`: `s1`–`s4`; `vocabulary`: `v1`; `grammar`: `g1`; `reading`: `p1`–`p3`).<br>- Thêm `classify: "letter"` vào `answerKindByType`.<br>- Thêm `"classify"` vào `ASSIGNMENT_OPTION_BANK_TYPES` (`reading`, `listening`, `grammar`, `vocabulary`).<br>- Thêm `REUSABLE_ASSIGNMENT_BANK_TYPES` & `allowsOptionBankReuse(type)`.<br>- Thêm entry `classify` vào `QUIZ_TYPE_DISPLAY`.<br>- Sửa `assignmentPromptCreateSchema` (`~L1633-1645`): cho phép bank reuse với `classify`, enforce `2..8` cột, non-empty `classifyColumnTitle`, validate `answer` + `alts` nằm trong `A..bankLabel(len-1)`.<br>- Sửa `libraryExerciseAllowedTypes` (`~L6740`): thêm `"classify"` vào `grammar` & `vocabulary` (reading/listening kế thừa từ `LIBRARY_*_TYPES`).<br>- Sửa `libraryExerciseOptionBankKindFor` & `validateLibraryExercise` (`~L6751, L6954`): thêm `"classify"` vào required bank kind (`"letter"`), `reusableTypes`, giới hạn `2..8` cột, kiểm tra title & answer/alts.<br>- Bổ sung optional `stem?: string` trên `quizAttemptItemSchema` (`L4316`) và optional `optionBank?: string[]`, `groups?: StudentQuizGroup[]` trên `quizAttemptDetailSchema` (`L4415`). |
| `packages/api/src/library-contracts.ts` | - Thêm `"classify"` vào `LIBRARY_READING_TYPES` (15→16); `LIBRARY_LISTENING_TYPES` tự động nhận `"classify"` (20→21) qua `ASSIGNMENT_PART_TYPES.listening`.<br>- Thêm `"classify"` vào `READING_REQUIRED_BANK_KIND`, `LISTENING_REQUIRED_BANK_KIND`, `REUSABLE_READING_BANK_TYPES`, `REUSABLE_LISTENING_BANK_TYPES`, `LIBRARY_OPTION_BANK_TYPES.reading`.<br>- Trong `partIssues` / validation group: với `classify`, giới hạn `2..8` cột, kiểm tra non-empty column title và `answer`/`alts` trong biên cột. |
| `packages/api/src/lib/practice-type-catalog.ts` | Thêm entry `"classify"` vào bảng metadata phân loại đề luyện tập (không gộp alias với `matching`). |
| `packages/api/src/lib/library-quiz-preview.ts` | Bỏ qua cờ `dragDrop` khỏi `UnsupportedGroupFlag` khi `group.type === "classify"`. |
| `packages/api/src/lib/grade-quiz.ts` | Không cần đổi lõi chấm (đã hỗ trợ `"letter"` + `alts` `" / "`); bổ sung test xác nhận chấm không phụ thuộc thứ tự & chấp nhận `alts`. |

### 8.2 `packages/db` (Schema & Migration)
| File | Thay đổi chi tiết |
| :--- | :--- |
| `packages/db/src/schema/quiz-attempt.ts` | Thêm cột nullable `optionBankSnapshot: text("option_bank_snapshot")`. |
| **`packages/db/src/migrations/0135_quiz_attempt_option_bank_snapshot.sql`** *(MỚI)* | `ALTER TABLE \`quiz_attempt\` ADD \`option_bank_snapshot\` text;` (+ cập nhật journal `meta/_journal.json` theo quy trình Drizzle). |

### 8.3 `apps/server` (Routes, Services, Snapshot, AI, MCP)
| File | Thay đổi chi tiết |
| :--- | :--- |
| `apps/server/src/lib/assignments/assignment-service.ts` | Trong `updateAssignmentPrompt`: khi trạng thái đích là `"ready"` và prompt dùng `classify`, validate đầy đủ `optionBank` (`2..8` cột, title không rỗng) và `answer`/`alts` nằm trong biên cột (đồng nhất với `create`). |
| `apps/server/src/lib/quiz-review.ts` | Mở rộng `buildQuizReviewItems` nhận tuỳ chọn `resolveOptionBankForQuestion?: (q: number) => string[]`: với câu `classify`, format `answer`/`key` bằng `formatClassifyAnswerDisplay` và gắn `stem` sạch. |
| `apps/server/src/routes/student.ts` | - `POST /assignments/:id/quiz/start`: đóng băng `optionBankSnapshot` khi prompt/groups có `optionBank`.<br>- `GET /assignments/:id/quiz`: khi có `attempt.optionBankSnapshot`, override `optionBank`/`groups` từ snapshot.<br>- `GET /attempts/:id`: dùng `optionBankSnapshot` (fallback live) truyền vào `buildQuizReviewItems` để `items` sạch tên cột + `stem`.<br>- `GET /attempts/:id/detail`: khi attempt có câu `classify`, phát kèm `optionBank` (và `groups` nếu có) từ `optionBankSnapshot` (fallback live). |
| `apps/server/src/routes/student-practice.ts` | Tương tự `student.ts` cho practice mode (`POST /practice/:testId/attempts` đóng băng `optionBankSnapshot` đã gộp offset của các part; `GET /practice/:testId`, `GET /attempts/:id`, `GET /attempts/:id/detail` ưu tiên snapshot). |
| `apps/server/src/routes/grading.ts` | Trong `GET /api/grading/:attemptId?v=2` (`kind: "auto"`): đọc `detail.optionBank` & `groups` ưu tiên từ `attempt.optionBankSnapshot` (fallback live) và truyền resolver vào `buildQuizReviewItems`. |
| `apps/server/src/lib/quiz-explanation/openai-generator.ts` | Khi build prompt có `classify`, format `optionBank`/`group.optionBank` theo nhãn chữ cái `A, B, C...` với `parseClassifyColumn` (`A. /eɪ/ (ví dụ mẫu: place)`), tuyệt đối không gửi raw `\t`. |
| `apps/server/src/lib/mcp/server.ts` & `catalog.ts` | Cập nhật mô tả `optionBank` trên `create_prompt`/`update_prompt` (ghi chú hỗ trợ `"Title"` hoặc `"Title\tExample"` cho `classify`); `mergedCandidate` tự hưởng rule mới từ `assignmentPromptCreateSchema`. |
| `apps/server/src/routes/admin-library.ts` | Xác nhận routes exercise & library-part dùng `validateLibraryExercise` & `partIssues` đã cập nhật; không cần thay đổi cấu trúc lưu trữ vì `optionBank` giữ nguyên JSON `string[]`. |

### 8.4 `packages/ui` (Shared Quiz Runtime, Review, Editor Components)
| File | Thay đổi chi tiết |
| :--- | :--- |
| **`packages/ui/src/components/quiz/classify-board.tsx`** *(MỚI)* | Component `ClassifyBoard` (take + review: HTML5 DnD, Click/Tap-to-Place, Keyboard `1..8`/`a..h`/`Backspace`/`Esc`, `aria-live`, uniform column dropzones, non-draggable column example, `id={questionAnchorId(q)}` anchor, review verdicts + skipped tray + explanation disclosure). |
| **`packages/ui/src/components/quiz/classify-preview-board.tsx`** *(MỚI)* | Component xem trước tĩnh `ClassifyPreviewBoard` (mode đề sạch & mode đáp án) cho Web Preview, Admin Preview & Study Pack viewer. |
| **`packages/ui/src/components/assignments/editor/classify-columns-editor.tsx`** *(MỚI)* | Editor 2..8 cột (Tiêu đề cột + Ví dụ mẫu tuỳ chọn) dùng chung cho Teacher Composer và Admin Library. |
| `packages/ui/src/components/quiz/quiz-paper.tsx` | - Thêm `"classify"` vào `NON_INLINE_QUESTION_TYPES` & `REQUIRED_BANK_QUESTION_TYPES`.<br>- Ẩn `OptionBankList` thừa khi group/part là `classify`.<br>- Render block `ClassifyBoard` (đặt ngoài `AnnotatableTextSurface`) cho nhóm/run câu `classify` ở cả `mode="take"` và `mode="review"`, truyền `shuffleSeed`. |
| `packages/ui/src/components/quiz/attempt-compact-list.tsx` | Khi `item.stem` có mặt, hiển thị nhãn từ cạnh số câu (`1 · say`) trước kết quả cột sạch (`/ɒ/` → `/eɪ/`). |
| `packages/ui/src/components/quiz/option-bank-list.tsx` | Phòng vệ hiển thị: nếu được gọi với bank của `classify`, render `classifyColumnTitle(item)` (không bao giờ lộ `\t`). |
| `packages/ui/src/lib/quiz-instruction.ts` | Thêm `"classify"` vào `NON_INLINE_PART_TYPES` & `REQUIRED_BANK_TYPES_BY_SKILL` (`listening`, `vocabulary`, `grammar`, `reading`). |
| `packages/ui/src/components/assignments/editor/assignment-presets.ts` | Thêm `classify` vào `SKILLS` (các parts của `listening`, `vocabulary`, `grammar`, `reading`), `KIND.classify = "letter"`, `BANKABLE_PAIRS` (7→11), `TYPE_HINTS.classify`, `emptyComposer` defaults. |
| `packages/ui/src/components/assignments/editor/question-key-editor.tsx` | Render `ClassifyColumnsEditor` thay `OptionBankEditor` thường khi `effectiveType === "classify"`; nâng cấp `removeBankRow` để dịch/lọc cả `alts`. |
| `packages/ui/src/components/assignments/editor/answer-key-grid.tsx` | Tắt `enforceDistinct` cho `classify`; hiển thị label chip `A · /eɪ/` sạch; thêm UI chọn `alts` cột phụ tuỳ chọn. |
| `packages/ui/src/components/assignments/editor/bulk-key-paste.ts` | Cho phép trùng đáp án (bỏ distinct) khi parse bulk paste cho `classify`. |

### 8.5 `apps/web`, `apps/student`, `apps/admin`
| App / File | Thay đổi chi tiết |
| :--- | :--- |
| `apps/web/src/components/assignments/composer-transitions.ts` | Cập nhật `optionBankIssue` dùng `allowsOptionBankReuse(value.type)`: cho phép `questions.length > optionBank.length` (tối đa 40), kiểm tra `2..8` cột, tiêu đề cột không rỗng, `answer`/`alts` trong biên cột khi `ready`. |
| `apps/web/src/components/assignments/prompt-composer.tsx` | Kích hoạt panel cột `classify` cho cả 4 skill tự chấm; hiển thị hướng dẫn gợi ý cho `classify`. |
| `apps/web/src/components/assignments/student-preview-paper.tsx` | Render `ClassifyPreviewBoard` khi đề là `classify` (tab học viên ẩn đáp án, tab giáo viên hiện đáp án trong cột). |
| `apps/web/src/components/assignments/prompt-student-paper.tsx` | Render `ClassifyPreviewBoard` thay danh sách câu dọc khi `classify`. |
| `apps/web/src/components/assignments/preview-quiz-simulation.tsx` & `apps/web/src/lib/assignment-quiz-sim.ts` | Truyền `shuffleSeed={simKey}` vào `QuizPaper`; đảm bảo `buildQuizSimDetail` giữ nguyên `optionBank` và `classify` questions. |
| `apps/web/src/components/assignment-tests/test-preview-paper.tsx` & `apps/web/src/components/study-packs/study-pack-item-viewer.tsx` | Render `ClassifyPreviewBoard` cho part/exercise dạng `classify`, đảm bảo không lộ `\t`. |
| `apps/web/src/components/grading/auto-submission-view.tsx` | Truyền `attemptId` làm `shuffleSeed` xuống `QuizPaper mode="review"`; tận dụng `items` sạch tên cột trên `AttemptCompactList`. |
| `apps/student/src/components/quiz/quiz-take-view.tsx` | Truyền `shuffleSeed={detail.attempt?.id ?? detail.assignmentId}` xuống `QuizPaper`. |
| `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx` | Ưu tiên `detail.optionBank ?? quizPaper?.optionBank ?? []` và `detail.groups ?? quizPaper?.groups`; truyền `shuffleSeed={attemptId}` vào `QuizPaper mode="review"`. |
| `apps/admin/src/components/library/group-card.tsx` | Dùng `ClassifyColumnsEditor` khi `group.type === "classify"`, cap 8 cột, ẩn/disable checkbox `dragDrop` thừa với chú thích rõ. |
| `apps/admin/src/components/library/library-exercise-editor.tsx` & `part-form.tsx` | Dùng `ClassifyColumnsEditor` khi exercise/part là `classify`; đảm bảo `part-issues.ts` & `answers-overview` hiển thị sạch `classifyColumnTitle`. |
| `apps/admin/src/components/library/test-preview-overlay.tsx` | Render `ClassifyPreviewBoard` cho nhóm `classify` trong bản xem trước Admin. |

### 8.6 Danh sách Sync-Tests Cố định Số lượng Bắt buộc Cập nhật
Các test đồng bộ dưới đây đang assert cứng số lượng type và **sẽ fail nếu không cập nhật đồng bộ**:

1. `packages/ui/src/components/assignments/editor/assignment-presets.test.ts`:
   - `readingTypes`: `14 → 17` (`p1` 5→6, `p2` 5→6, `p3` 4→5)
   - `listeningTypes`: `8 → 12` (`s1..s4` mỗi part 2→3)
   - `grammarTypes`: `3 → 4` (`g1` 3→4)
   - `vocabularyTypes`: `3 → 4` (`v1` 3→4)
   - `totalTypes` (dòng 96 & 146): `43 → 52`
   - `BANKABLE_PAIRS.size` (dòng 279): `7 → 11` (thêm `reading:classify`, `listening:classify`, `grammar:classify`, `vocabulary:classify`)
   - Thêm assert `kindOf("classify") === "letter"` và kiểm tra `TYPE_HINTS.classify`.
2. `packages/api/src/assignment-question-schema.test.ts`:
   - `libraryExerciseAllowedTypes("grammar")` (dòng 436): `["mcq", "gap", "transform", "classify"]`
   - `libraryExerciseAllowedTypes("vocabulary")` (dòng 441): `["mcq", "match", "gap", "classify"]`
   - Thêm assert `answerKindByType.classify === "letter"` & `QUIZ_TYPE_DISPLAY.classify`.
3. `packages/api/src/library-contracts.test.ts`:
   - `LIBRARY_READING_TYPES` (dòng 651–670): cập nhật mảng có `"classify"`, `toHaveLength(16)` (từ `15`).
4. `apps/server/src/routes/admin-library.test.ts`:
   - `LIBRARY_READING_TYPES` (dòng 2105–2128): cập nhật mảng có `"classify"`, `toHaveLength(16)` (từ `15`).
5. `apps/server/src/assignment-rich-text-contract.test.ts`:
   - Dòng 305–309: bổ sung `...ASSIGNMENT_OPTION_BANK_TYPES.grammar` vào danh sách kiểm tra phủ `QUIZ_TYPE_DISPLAY`.
6. `packages/api/src/lib/practice-type-catalog.test.ts`:
   - Xác minh `"classify"` có nhãn trong catalog cho cả `reading` và `listening`.
7. `packages/api/src/lib/library-quiz-preview.test.ts`:
   - Thêm case `group.type === "classify"` + `dragDrop: true` không phát sinh cảnh báo `UnsupportedGroupFlag`.

---

## 9. Kế hoạch Kiểm thử (Test Plan)

### 9.1 Unit Tests (`packages/api`)
- **`packages/api/src/lib/classify.test.ts`** *(MỚI)*:
  - Codec round-trip: `formatClassifyColumn` ↔ `parseClassifyColumn` với IPA `/eɪ/`, dấu gạch chéo, tiếng Việt có dấu, không có ví dụ mẫu, ký tự `\t`/`\n` bị dán nhầm được sanitize sạch, tiêu đề rỗng trả `""`, độ dài max 120/79 (tổng ≤ 200).
  - `formatClassifyAnswerDisplay`: 1 đáp án (`"A" → "/eɪ/"`), nhiều đáp án `alts` (`"A / C" → "/eɪ/ / /ɪ/"`), xử lý 2 cột trùng tên (`"A · Noun"`), `null → null`, fallback khi `optionBank` rỗng.
  - `shuffleClassifyIndices`: cùng `seed` → kết quả giống hệt 100%; khác `seed` → khác nhau; giữ đủ tập `[0..n-1]`; xử lý `n=0`, `n=1`, `n=2`, danh sách trùng `stem`, anti-identity guard với `n >= 3`.
- **Contracts & Grading tests (`contracts`, `library-contracts`, `grade-quiz`):**
  - Chấp nhận `classify` 4 cột / 10 từ (và tới 40 từ) trên `assignmentPromptCreateSchema`, `libraryExerciseCreateSchema`, `libraryPartUpsertSchema`.
  - Từ chối khi `ready`: `< 2` cột, `> 8` cột, cột có tiêu đề rỗng (`"\tplace"`), `answer` vượt biên (vd `"E"` khi chỉ có 4 cột), `alts` chứa nhãn vượt biên.
  - `gradeQuiz`: chấm đúng bài 4 cột 10 từ (`3-2-2-3`), hỗ trợ `alts` (`"A / C"`), thứ tự trả lời/từ không ảnh hưởng kết quả, skipped tính đúng.

### 9.2 Server Integration Tests (`apps/server`)
- **Prompt CRUD & Lock (`assignment-service.test.ts`, `kernel.test.ts`):**
  - Tạo & cập nhật prompt `classify` (Listening có audio, Vocab, Grammar, Reading); kiểm tra PATCH `draft → ready` từ chối nếu cột/đáp án thiếu hoặc vượt biên; xác nhận `409 PROMPT_CONTENT_LOCKED` khi sửa `optionBank` sau khi đã có attempt.
- **Student Take, Review & Snapshot Immutability (`student.test.ts`, `student-practice.test.ts`):**
  - Start → autosave từng từ (`PATCH /attempts/:id/answer`) → unassign (`value: ""`) → submit → `GET /attempts/:id` (xác nhận `items[i]` trả tên cột sạch + `stem`, không chứa `\t` hay ví dụ mẫu) → `GET /attempts/:id/detail` (xác nhận có `optionBank` đóng băng).
  - **Snapshot Immutability Test (bắt buộc):**
    1. Học viên bắt đầu và nộp bài `classify` với 4 cột `["/eɪ/\tplace", "/ɒ/\thot", "/ɪ/\tquick", "/ʌ/\tup"]`.
    2. Cập nhật trực tiếp bảng gốc (`assignment_prompt` hoặc `library_test_part` / xoá practice test `testId = null`) đổi tiêu đề cột, đổi ví dụ mẫu hoặc đảo thứ tự cột `A ↔ B`.
    3. Gọi lại `GET /attempts/:id`, `GET /attempts/:id/detail`, và `GET /api/grading/:attemptId?v=2`: khẳng định cả 3 trả về **nguyên vẹn 4 cột + ví dụ mẫu đóng băng ban đầu**, điểm & kết quả không lệch.
- **Admin Library, Study Pack Clone, AI Explanation & MCP:**
  - Tạo exercise/part `classify` ở Admin, clone sang org prompt bảo toàn đầy đủ `\t` ví dụ mẫu; kiểm tra `openai-generator.ts` build prompt sạch `A. /eɪ/ (ví dụ mẫu: place)` không lộ `\t`.

### 9.3 Component Tests (`packages/ui`, `apps/web`, `apps/student`, `apps/admin`)
- **`packages/ui/src/components/quiz/classify-board.test.tsx`** *(MỚI)*:
  - Hiển thị Word Bank xáo trộn xác định, 4 cột với ví dụ mẫu `draggable={false}` không có trong danh sách đếm câu, không hiển thị slot trống cố định tiết lộ số đáp án.
  - Luồng HTML5 DnD: kéo chip từ Word Bank → cột `A`, kéo chuyển từ cột `A` → cột `B`, kéo trả về Word Bank (`onAnswer(q, "")`).
  - Luồng Click/Tap-to-Place: click chip → click cột → kiểm tra `onAnswer`; click `×` để gỡ.
  - Luồng Keyboard A11y: `Space` chọn chip → phím `2` đặt vào cột `B` → `Backspace` trả về Word Bank → `Escape` huỷ chọn + xác nhận `aria-live` cập nhật.
  - Chế độ Review: chip đúng (`✓`), chip sai (`✗` + badge `"Đúng: /eɪ/"` sạch), khay `"Chưa trả lời"` cho từ skipped, giải thích mở rộng.
- **`QuizPaper` + `AttemptCompactList` + `ClassifyColumnsEditor` + `AnswerKeyGrid`:**
  - `QuizPaper` với đề `classify` (đơn và multi-group): không render `OptionBankList` thừa, `QuizNavigator` anchor `#quiz-q-N` tồn tại đầy đủ.
  - `ClassifyColumnsEditor`: thêm/sửa tiêu đề + ví dụ mẫu, xoá cột giữa tự động dịch `answer` và `alts` của các câu sau.
  - `StudentPreviewPaper` / `PreviewQuizSimulation` / `AutoSubmissionView` / `GroupCard` (ẩn checkbox `dragDrop`).

### 9.4 Targeted Playwright E2E (`apps/e2e/specs/student-quiz-classify.spec.ts`)
- Kịch bản sử dụng đúng nguyên mẫu **`4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/`** (Listening + 4 cột có ví dụ mẫu `place`, `hot`, `quick`, `up` + 10 từ đáp án `3-2-2-3`):
  1. **Desktop Take + Drag & Drop + Click-to-Place:** xác nhận Word Bank đã xáo trộn, kéo thả một số từ bằng `dragTo()`, xếp một số từ bằng click-to-place, xếp một từ bằng phím tắt (`Enter` + `1`), bỏ qua 1 từ, kiểm tra không có gợi ý số lượng đáp án mỗi cột.
  2. **Reload Persistence:** F5 trang làm bài, xác nhận vị trí các từ đã xếp và thứ tự Word Bank còn lại giữ nguyên 100%.
  3. **Submit + Summary + Review Detail:** nộp bài → kiểm tra `AttemptCompactList` hiển thị tên từ + tên cột sạch (không có `\t`, không có `"A"/"B"` thô) → mở màn Review Detail kiểm tra chip đúng/sai/bỏ qua & ví dụ mẫu giữ nguyên.
  4. **Mobile Viewport (`390×844`):** kiểm tra tap-to-place hoạt động mượt, không bị kẹt cuộn trang.

---

## 10. Lộ trình Triển khai & Rollout (Đợt 2)

1. **Bước 1 — Foundation (`packages/db` + `packages/api`):**
   - Tạo `packages/api/src/lib/classify.ts` + unit tests.
   - Cập nhật `contracts.ts`, `library-contracts.ts`, `practice-type-catalog.ts`, `library-quiz-preview.ts` và sync-tests.
   - Thêm cột `option_bank_snapshot` + migration `0135_quiz_attempt_option_bank_snapshot.sql`.
2. **Bước 2 — Backend (`apps/server`):**
   - Cập nhật `assignment-service.ts`, `quiz-review.ts`, `student.ts`, `student-practice.ts`, `grading.ts`, `openai-generator.ts`, `mcp/*` + server integration tests (kèm test snapshot immutability).
3. **Bước 3 — Shared UI (`packages/ui`):**
   - Xây `ClassifyBoard`, `ClassifyPreviewBoard`, `ClassifyColumnsEditor`; tích hợp vào `QuizPaper`, `AttemptCompactList`, `OptionBankList`, `QuestionKeyEditor`, `AnswerKeyGrid`, `assignment-presets.ts` + component tests.
4. **Bước 4 — Surfaces (`apps/web`, `apps/student`, `apps/admin`):**
   - Nối Teacher Composer/Preview/Simulation/Grading, Student Take/Review, Admin Library Editor/GroupCard/Preview + component tests.
5. **Bước 5 — Verification & E2E:**
   - Chạy `pnpm check-types`, `pnpm lint` (Biome), full unit/integration tests và targeted Playwright spec `student-quiz-classify.spec.ts`.
   - **Thứ tự deploy production:** Chạy D1 migration `0135` (chỉ `ADD COLUMN` nullable — zero-downtime, backward-compatible) → deploy đồng thời `apps/server`, `apps/web`, `apps/student`, `apps/admin`.
