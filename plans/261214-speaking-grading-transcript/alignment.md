# Tài liệu Đồng bộ Liên-Spec (Alignment) — Speaking Transcript, Highlight Ngữ pháp & Mở rộng Ý

- **Nhánh làm việc:** `feat/speaking-grading-transcript` (worktree `/data/projects/teacher-os-feat-speaking-transcript`, nền `origin/develop` @ `e94c80b3`)
- **Ngày chốt:** 2026-12-14
- **Phạm vi:** Tài liệu chuẩn hợp nhất các điểm giao nhau giữa [po-spec.md](./po-spec.md), [ux-spec.md](./ux-spec.md) và [tech-spec.md](./tech-spec.md). **Khi có sai khác giữa 3 bản spec gốc, quyết định trong `alignment.md` là chuẩn duy nhất cho Dev (Hải) và QA (Trang).**

---

## 1. Shape thống nhất cho `SpeakingIdeaSuggestion` (`packages/api/src/contracts.ts`)

Hợp nhất đầy đủ các trường dữ liệu từ PO, UX và Tech spec:

- `id: string` (`trim().min(1).max(64)`)
- `category: "expand" | "example" | "follow_up" | "vocabulary" | "structure"` (mặc định `"expand"` khi giáo viên thêm thủ công)
- `title: string` (`trim().min(1).max(160)` — tiêu đề / điểm ý)
- `currentGap: string` (`max(400).default("")` — phân tích điểm cần cải thiện / thiếu ý; không hiển thị khối nếu rỗng)
- `suggestion: string` (`trim().min(1).max(800)` — hướng dẫn mở rộng ý tiếng Việt)
- `samplePhrase: string` (`max(400).default("")` — cụm hoặc 1–2 câu mẫu tham khảo bằng tiếng Anh; không hiển thị hộp nếu rỗng)
- `targetQuote: string | null` (`trim().min(1).max(300).nullable().default(null)` — trích đoạn neo trên transcript; `null` nếu góp ý toàn bài nói)
- `start: number | null` (`int().min(0).nullable().default(null)`)
- `end: number | null` (`int().min(1).nullable().default(null)`) — cặp offset UTF-16 trên `transcript` do server định vị từ `targetQuote` bằng `locateSpeakingIdeaSuggestions(transcript, ideas)` (không chồng lấn giữa các mục `idea` với nhau; **cho phép giao hoặc lồng với `grammarIssues`**).
- `source: "ai" | "teacher"` (default `"ai"`)

**Schema OpenAI Responses API (`strict: true` trong `openai-analyzer.ts`):**
- Cập nhật `ideaSuggestions.items` với `required: ["category", "title", "currentGap", "suggestion", "samplePhrase", "targetQuote"]` và `additionalProperties: false` (server chịu trách nhiệm tính `start`, `end` từ `targetQuote` qua `locateSpeakingIdeaSuggestions`).

---

## 2. Hằng số giới hạn thống nhất (theo PO + UX)

Khai báo tập trung trong `packages/api/src/contracts.ts` để dùng chung giữa Server, Shared Lib và Web UI:

| Hằng số | Giá trị | Ghi chú |
| :--- | :---: | :--- |
| `SPEAKING_TRANSCRIPT_MAX` | `20_000` | Trần ký tự transcript lưu D1 |
| `SPEAKING_ANALYSIS_MIN_WORDS_FOR_AI` | `15` | Ngưỡng từ tối thiểu (`countWords`) để gọi LLM phân tích |
| `SPEAKING_GRAMMAR_ISSUES_AI_MAX` | `20` | Số lỗi ngữ pháp tối đa AI đề xuất |
| `SPEAKING_GRAMMAR_ISSUES_MAX` | `60` | Tổng số lỗi ngữ pháp tối đa trên 1 bài (AI + GV) |
| `SPEAKING_IDEA_SUGGESTIONS_AI_MAX` | `8` | Số gợi ý ý tưởng tối đa AI đề xuất |
| `SPEAKING_IDEA_SUGGESTIONS_MAX` | `20` | Tổng số mục ý tưởng tối đa trên 1 bài (AI + GV) |
| `SPEAKING_QUOTE_MAX` | `300` | Trần ký tự `quote` / `targetQuote` |
| `SPEAKING_CORRECTION_MAX` | `300` | Trần ký tự `correction` |
| `SPEAKING_EXPLANATION_MAX` | `600` | Trần ký tự `explanation` |
| `SPEAKING_IDEA_TITLE_MAX` | `160` | Trần ký tự `title` |
| `SPEAKING_IDEA_GAP_MAX` | `400` | Trần ký tự `currentGap` |
| `SPEAKING_IDEA_SUGGESTION_MAX` | `800` | Trần ký tự `suggestion` |
| `SPEAKING_IDEA_SAMPLE_MAX` | `400` | Trần ký tự `samplePhrase` |

**Validation form thủ công (UI & Server):**
- **Grammar (`SpeakingGrammarIssue`):** Bắt buộc có `quote` (`1..300`) và nhập **ít nhất một trong hai** trường `correction` hoặc `explanation` (không cho lưu nếu cả hai cùng rỗng sau `trim()`). Mặc định `category: "grammar"` khi tạo tay.
- **Idea (`SpeakingIdeaSuggestion`):** Bắt buộc `title` (`1..160`) và `suggestion` (`1..800`); `currentGap`, `samplePhrase`, `targetQuote` tuỳ chọn.

---

## 3. Quy tắc bài nói ngắn `< 15 từ` (`AC-6`)

- Trong `runClaimedSpeakingAnalysis` (`apps/server/src/lib/speaking-analysis/service.ts`), ngay sau khi STT trả về `text` không rỗng, tính `wordCount = countWords(text)` bằng `@teacher-os/api/lib/word-count`.
- Nếu `wordCount < SPEAKING_ANALYSIS_MIN_WORDS_FOR_AI` (`< 15`):
  - **Bỏ qua** hoàn toàn bước gọi OpenAI Responses LLM.
  - CAS ghi ngay `status = "ready"`, `transcript = text`, `wordCount`, `grammarIssuesJson = "[]"`, `ideaSuggestionsJson = "[]"`, `aiResponseId = null`, `errorCode = null`, `completedAt = now`, `updatedAt = now`.
- UI hiển thị đầy đủ transcript, badge trạng thái `"Bài nói ngắn"`, `speaking-transcript-short-banner`, và vẫn cho phép giáo viên tự bôi đen thêm highlight hoặc thêm gợi ý ý tưởng thủ công khi `!readOnly`.

---

## 4. Quy tắc khóa bài đã chốt điểm (`grade !== null`, `AC-25`)

- **`GET /api/grading/:attemptId`:**
  - Nếu `loaded.row.gradedAt !== null` (đã chốt điểm) và **chưa có bản ghi** trong `speaking_transcript_analysis` → **KHÔNG** auto-trigger OpenAI; trả `speakingAnalysis: null`.
  - Nếu đã có bản ghi đang ở trạng thái `processing` hoặc `transcribed` (trường hợp giáo viên chấm và gửi điểm trong lúc AI đang chạy nền — `EC-16`) → vẫn cho phép `finalizeSpeakingAnalysis` chốt nốt kết quả vào `speaking_transcript_analysis` mà tuyệt đối không chạm vào `quiz_attempt.grade_*`.
- **`POST /api/grading/:attemptId/speaking-analysis` và `PATCH /api/grading/:attemptId/speaking-analysis`:**
  - Nếu `loaded.row.gradedAt !== null && loaded.row.gradeScores !== null` → trả HTTP **`409`**:
    `{ error: "speaking analysis locked after publish", code: "SPEAKING_ANALYSIS_LOCKED" }`.
- **UI khi `isPublished` (`data.grade !== null`):**
  - Đặt `readOnly = true` (`data-readonly="true"`), hiển thị `speaking-transcript-readonly-notice`.
  - Vẫn cho xem transcript, tương tác nhảy 2 chiều mark ↔ thẻ và bấm `Sao chép`.
  - Ẩn thanh bôi đen tạo ghi chú và các nút `Sửa`, `Xoá`, `+ Thêm gợi ý ý tưởng`, `Tạo transcript & phân tích`, `Phân tích lại`, `Thử lại`.
  - Disable nút `Chèn vào nhận xét` kèm `title="Bài đã chốt điểm — chế độ chỉ đọc"`.

---

## 5. Mã lỗi chuẩn hóa & Fail-closed khi thiếu `OPENAI_API_KEY` (`AC-8`)

Dùng bộ mã chuẩn `SPEAKING_ANALYSIS_ERROR_CODES` trong `packages/api/src/contracts.ts`, bổ sung `LOCKED: "SPEAKING_ANALYSIS_LOCKED"`:

| Nhóm | Mã lỗi (`errorCode`) | Hành vi UI (`retryable`) |
| :--- | :--- | :--- |
| **Non-retryable** (`retryable = false`) | `SPEAKING_ANALYSIS_DISABLED`<br>`SPEAKING_ANALYSIS_MEDIA_TOO_LARGE`<br>`SPEAKING_ANALYSIS_UNSUPPORTED_MEDIA` | Ẩn nút `Thử lại`; dùng banner tone trung tính (`DISABLED`) hoặc `warn-soft` (`TOO_LARGE`, `UNSUPPORTED_MEDIA`), **không** dùng `--destructive`. Không chặn chấm tay. |
| **Retryable** (`retryable = true`) | `SPEAKING_ANALYSIS_MEDIA_MISSING`<br>`SPEAKING_ANALYSIS_NO_TRANSCRIPT`<br>`SPEAKING_ANALYSIS_TIMEOUT`<br>`SPEAKING_ANALYSIS_FAILED`<br>`SPEAKING_ANALYSIS_RATE_LIMITED` | Hiện nút `Thử lại` (khi `!readOnly`); bảo toàn `transcript` nếu bước LLM lỗi sau khi STT đã thành công (partial failure). |
| **Lock / Conflict** | `SPEAKING_ANALYSIS_LOCKED` | HTTP `409` khi gọi `POST` / `PATCH` sau khi đã chốt điểm (`grade !== null`). |

**Hợp đồng Fail-closed khi thiếu `OPENAI_API_KEY` (`!deps.getSpeakingTranscriptAnalyzer?.()`):**
- Trên `POST /api/student/attempts/:attemptId/submit`: thoát im lặng, không ghi dòng `failed` xuống DB.
- Trên `GET /api/grading/:attemptId` khi `loaded.skill === "speaking"` và `loaded.row.mediaKey !== null`:
  - Nếu đã có row trong DB (từng chạy trước đó): trả về row đó bình thường.
  - Nếu chưa có row trong DB và bài chưa chốt điểm (`gradedAt === null`): **không ghi dòng rác xuống DB**, trả về object view tổng hợp không lỗi HTTP 500:
    `{ status: "failed", transcript: "", wordCount: 0, grammarIssues: [], ideaSuggestions: [], errorCode: "SPEAKING_ANALYSIS_DISABLED", transcribeModel: null, analysisModel: null, startedAt: nowIso, completedAt: null, updatedAt: nowIso }`.
  - UI nhận `SPEAKING_ANALYSIS_DISABLED` hiển thị thông báo nhẹ nhàng trung tính và giữ nguyên 100% trình phát media + form chấm tay.

---

## 6. Bảo toàn ghi chú giáo viên (`source === "teacher"`) khi "Phân tích lại" (`mode: "reanalyze"`)

- Khi `finalizeSpeakingAnalysis` ghi kết quả mới từ OpenAI cho lượt `reanalyze` (transcript giữ nguyên từ cache cũ):
  1. Đọc lại danh sách `grammarIssues` và `ideaSuggestions` cũ đang có `source === "teacher"` trong row hiện tại.
  2. Giữ nguyên toàn bộ các mục `source === "teacher"`.
  3. Ghép thêm các mục AI mới (`source === "ai"`); với `grammarIssues`, chạy `locateSpeakingGrammarIssues` ưu tiên giữ span của các mục `teacher` trước rồi mới cấp phát cho mục `ai` (loại bỏ mục `ai` bị trùng/overlap với span của giáo viên hoặc hợp nhất sạch), sau đó sắp xếp theo `start` tăng dần và cắt trần `60` grammar / `20` idea.
- Chỉ khi gọi `mode === "full"` (chạy lại STT tạo transcript mới) mới reset JSON gợi ý cũ.
- Trên UI (`ux-spec.md` §2.1): khi có ít nhất 1 mục `source === "teacher"`, bấm `Phân tích lại` mở hộp xác nhận inline `speaking-transcript-reanalyze-confirm` xác nhận làm mới gợi ý AI và giữ nguyên ghi chú giáo viên.

---

## 7. Đánh dấu 4 kênh UX v2 & Giao cắt khác loại (`ux-spec.md` §2.2–§2.3)

- **Lỗi ngữ pháp (`grammar`):** nền `bg-class-5-soft` + gạch sóng `underline decoration-wavy decoration-2 decoration-class-5 underline-offset-4` + badge pill `rounded-full` ký hiệu **`G1`, `G2`, …**
- **Gợi ý mở rộng ý (`idea` có `start !== null && end !== null`):** nền `bg-class-1-soft` + gạch đứt `underline decoration-dashed decoration-2 decoration-class-1 underline-offset-4` + badge bo vuông `rounded` ký hiệu **`Ý1`, `Ý2`, …**
- **Phân đoạn hỗ trợ giao cắt khác loại:**
  - `segmentSpeakingTranscript(transcript, grammarIssues, ideaSuggestions)` trong `packages/api/src/lib/speaking-analysis.ts` cắt theo tập hợp ranh giới `[start, end)` thành các atomic segments.
  - Đoạn giao giữa `grammar` và `idea` mang `data-overlap="true"`, giữ nền `bg-class-5-soft` + `underline decoration-wavy decoration-class-5` + `border-b-2 border-dashed border-class-1`.
  - `<sup data-at={end} aria-hidden="true">` (`G{n}` / `Ý{m}`) luôn đặt làm sibling bên ngoài text node `data-start` để không làm lệch `domPointToOffset` khi giáo viên bôi đen hay sao chép văn bản.
- **Bảng `data-testid`:** Tuân thủ đầy đủ §5.5 của `ux-spec.md` (`speaking-transcript-*`, `speaking-grammar-*`, `speaking-idea-*`).

---

## 8. Kết nối 1 chạm "Chèn vào nhận xét" không làm remount `GradeForm`

- Trong `apps/web/src/components/grading/grade-form.tsx`, bổ sung 2 prop **optional** (để giữ tương thích ngược 100% với các test/caller hiện tại):
  - `appendFeedbackRef?: MutableRefObject<((snippet: string) => { inserted: boolean; truncated: boolean }) | null>`
  - `onFeedbackLengthChange?: (length: number) => void`
- Khi bấm **Chèn vào nhận xét** trên thẻ Grammar hoặc Idea:
  - Dùng `appendSuggestedComment(currentFeedback, formattedSnippet, QUIZ_FEEDBACK_MAX)` (`QUIZ_FEEDBACK_MAX = 5000`).
  - Cập nhật `setFeedback(next)` và gọi `triggerAutoSave(scores, next)`.
  - **Tuyệt đối không** đưa `speakingAnalysis` vào `formKey` của `<GradeForm>` hay vào payload auto-save của `ai_grading_draft`.
- Trên thẻ Grammar, chế độ Sửa tại chỗ cho phép sửa `quote` (tuỳ chọn sửa khớp trong transcript), `correction`, `explanation` (server re-locate & kiểm `409 OVERLAP` / `400 INVALID_SPAN`); trên thẻ Idea cho phép sửa `title`, `currentGap`, `suggestion`, `samplePhrase`.

---

## 9. Migration `0134`, `/readyz` & Tích hợp `suggest-comment`

- **Migration `0134`:**
  - `packages/db/src/schema/speaking-transcript-analysis.ts` + export trong `packages/db/src/schema/index.ts`.
  - `packages/db/src/migrations/0134_speaking_transcript_analysis.sql`.
  - `packages/db/src/migrations/meta/_journal.json`: `idx: 134`, `version: "6"`, `when: 1797417600000` (`> 1797331200000` của `0133`), `tag: "0134_speaking_transcript_analysis"`, `breakpoints: true`.
  - `packages/db/src/migrations/meta/0134_snapshot.json` nối `prevId: "7f9cbe61-7ef9-4514-ac67-4b723362c256"` (từ `0133_snapshot.json`).
  - Khớp chính xác **15 cột** và **1 index** (`speaking_transcript_analysis_org_status_idx`) để `/readyz` (`apps/server/src/routes/readiness.ts`) trả `200 { ok: true }`.
- **Tích hợp `POST /api/grading/:attemptId/suggest-comment`:**
  - `apps/server/src/routes/grading.ts` chỉ gọi `loadSpeakingAnalysis(db, loaded.row.id, ctx.orgId)` (**pure SELECT, zero DB mutation** — không `finalize`, không `autoTrigger`).
  - Nạp `speakingTranscriptExcerpt` (tối đa `2_400` ký tự), `speakingGrammarIssues` (ưu tiên `source === "teacher"` trước `"ai"`, tối đa 10), `speakingIdeaSuggestions` (ưu tiên `source === "teacher"` trước `"ai"`, tối đa 5) vào `buildGradingCommentContext` & `buildGradingUserPrompt`, bỏ dòng fallback *"AI không nghe audio trực tiếp..."* khi đã có transcript.
