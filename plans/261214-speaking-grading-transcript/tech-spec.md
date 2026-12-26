# Technical Specification — Transcript, Highlight Ngữ pháp & Gợi ý Mở rộng Ý cho Chấm bài Speaking

- **Worktree:** `/data/projects/teacher-os-feat-speaking-transcript`
- **Nhánh:** `feat/speaking-grading-transcript` (base `origin/develop` @ `e94c80b3`)
- **Ngày lập:** 2026-12-14
- **Phạm vi:** Trang chấm bài giáo viên `/grading/$attemptId` (`apps/web`), áp dụng cho **mọi bài Speaking đã nộp có media (`mediaKey !== null`)** gồm cả bài giao theo lớp (`mode = 'assignment'`) lẫn tự luyện (`mode = 'practice'`), trên cả 2 thang chấm (`ielts` 0–9 và `communication_100` 0–100).

---

## Tóm tắt Quyết định Kiến trúc (ADR)

### ADR-001: Tách bảng riêng `speaking_transcript_analysis` khỏi `ai_grading_draft`
- **Bối cảnh:** Bảng `ai_grading_draft` hiện quản lý chấm nháp điểm/nhận xét theo máy trạng thái Credit (`ai_processing → ai_drafted → teacher_reviewing → published`) với `version` khóa lạc quan cho `use-grading-auto-save` (`409 E-selfomy-alignment-011`) và bị ràng buộc bởi cờ `AI_ENABLED` của Workers AI cũng như Ví Credit của tổ chức.
- **Quyết định:** Tạo bảng mới `speaking_transcript_analysis` tách hoàn toàn khỏi `ai_grading_draft`, **không sửa** `version`/`status` của `ai_grading_draft` và **không tiêu Credit**.
- **Hệ quả:**
  - Chỉnh sửa highlight/gợi ý Speaking trên transcript không bao giờ gây xung đột `E-selfomy-alignment-011` với form chấm điểm auto-save đang mở.
  - Tính năng hoạt động độc lập với `AI_ENABLED` (Workers AI), sẵn sàng cho bài cũ lẫn bài không có `ai_grading_draft`.
  - Cô lập cấu trúc tuyệt đối với cổng học viên (BR-001): `apps/server/src/routes/student.ts` không query bảng này.

### ADR-002: Pipeline 2 pha an toàn Cloudflare Workers (`waitUntil` ~30s)
- **Bối cảnh:** Giới hạn hậu-response của Cloudflare Workers `waitUntil` chỉ khoảng ~30 giây. File Speaking tối đa của quiz là 50 MB (`QUIZ_MEDIA_MAX_BYTES`), việc chờ cả STT lẫn LLM đồng bộ trong một lượt `waitUntil` có nguy cơ bị isolate kill giữa chừng.
- **Quyết định:** Áp dụng mô hình 2 pha tương tự `placement-ai` (`apps/server/src/lib/placement-ai/run-placement-grading.ts`) và `quiz-explanation` (`apps/server/src/lib/quiz-explanation/service.ts`):
  1. **Pha nền (`waitUntil`, ngân sách `22_000 ms`):** Đọc media từ R2 `MEDIA` (kiểm MIME + trần `25 MB`), gọi STT đồng bộ → **lưu ngay `transcript` & `word_count` vào DB (`status = 'transcribed'`)** → gọi OpenAI Responses API với `background: true, store: true` để lấy `ai_response_id` và lưu lại DB.
  2. **Pha hoàn tất lười (`GET /api/grading/:attemptId`):** Khi giáo viên mở bài và bản ghi đang `processing`/`transcribed`, server poll ngắn (`≤ 5_000 ms`) trạng thái `GET /v1/responses/{id}`, định vị offset trên `transcript` bằng server-side locator, rồi CAS ghi kết quả `ready` hoặc xử lý timeout (`stale` / `missing id` / `hard timeout`). Nếu bước LLM lỗi, `transcript` đã lưu vẫn được bảo toàn để giáo viên đọc và tự highlight.

### ADR-003: Gated theo `OPENAI_API_KEY`, pure TypeScript interface cho E2E/Node
- **Bối cảnh:** Các binding `OPENAI_API_KEY`, `OPENAI_TRANSCRIBE_MODEL`, `OPENAI_GRADING_MODEL` đã được khai báo sẵn trong `packages/infra/alchemy.run.ts`. Ngoài ra, `apps/e2e/src/boot.ts` import `server/app` và type-check dưới Node (`@types/node`, không có `@cloudflare/workers-types`).
- **Quyết định:**
  - Gate kích hoạt theo `OPENAI_API_KEY` (độc lập `AI_ENABLED`), dùng mặc định `OPENAI_TRANSCRIBE_MODEL = "gpt-4o-transcribe"` và `OPENAI_GRADING_MODEL = "gpt-6-luna"` (tái sử dụng `DEFAULT_OPENAI_TRANSCRIBE_MODEL`, `DEFAULT_OPENAI_GRADING_MODEL`, `PlacementAiEnv` trong `apps/server/src/lib/placement-ai/openai-grader.ts`).
  - Định nghĩa interface `SpeakingTranscriptAnalyzer` thuần TypeScript trong `apps/server/src/lib/speaking-analysis/analyzer.ts` (không import `cloudflare:workers` hay `@cloudflare/workers-types`); `apps/server/src/index.ts` là nơi duy nhất truyền `waitUntil` và `env`.

### ADR-004: Tích hợp `POST /api/grading/:attemptId/suggest-comment` theo chế độ Read-Only
- **Quyết định:** Mở rộng `POST /api/grading/:attemptId/suggest-comment` (`#1180`) đọc `speaking_transcript_analysis` (pure `SELECT`, **tuyệt đối không mutate DB**, không gọi `finalize` hay `autoTrigger`) để nạp `speakingTranscriptExcerpt`, `speakingGrammarIssues` và `speakingIdeaSuggestions` vào `buildGradingCommentContext` và `buildGradingUserPrompt`, thay thế dòng fallback `"AI không nghe audio trực tiếp"` mỗi khi đã có transcript.

---

## 1. Database Schema & Migration `0134`

### 1.1. Drizzle Schema mới (`packages/db/src/schema/speaking-transcript-analysis.ts`)
Tạo file mới `packages/db/src/schema/speaking-transcript-analysis.ts` và export thêm dòng `export * from "./speaking-transcript-analysis";` trong `packages/db/src/schema/index.ts`.

Bảng `speaking_transcript_analysis` tách hoàn toàn khỏi `ai_grading_draft` và `quiz_attempt`:

```ts
import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { organization } from "./organization";
import { quizAttempt } from "./quiz-attempt";

export type SpeakingAnalysisStatus =
	| "processing"
	| "transcribed"
	| "ready"
	| "failed";

/**
 * Kết quả STT + phân tích lỗi ngữ pháp + gợi ý mở rộng ý Speaking cho giáo viên.
 * Tách khỏi `ai_grading_draft` để không đụng `version`/`status` (E-011) và Credit;
 * tách khỏi `quiz_attempt` để cô lập cấu trúc khỏi cổng học viên (BR-001).
 */
export const speakingTranscriptAnalysis = sqliteTable(
	"speaking_transcript_analysis",
	{
		attemptId: text("attempt_id")
			.primaryKey()
			.references(() => quizAttempt.id, { onDelete: "cascade" }),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		mediaKey: text("media_key").notNull(),
		/** "processing" | "transcribed" | "ready" | "failed" */
		status: text("status")
			.$type<SpeakingAnalysisStatus>()
			.notNull()
			.default("processing"),
		transcript: text("transcript").notNull().default(""),
		wordCount: integer("word_count").notNull().default(0),
		/** JSON `SpeakingGrammarIssue[]` (đã qua server-side locator + chỉnh sửa của GV). */
		grammarIssuesJson: text("grammar_issues_json"),
		/** JSON `SpeakingIdeaSuggestion[]` (gợi ý mở rộng ý + chỉnh sửa của GV). */
		ideaSuggestionsJson: text("idea_suggestions_json"),
		/** ID job OpenAI Responses API (`background: true, store: true`) đang chạy. */
		aiResponseId: text("ai_response_id"),
		errorCode: text("error_code"),
		transcribeModel: text("transcribe_model").notNull().default(""),
		analysisModel: text("analysis_model").notNull().default(""),
		/** Mốc bắt đầu lượt chạy hiện tại — vừa làm fencing token CAS vừa tính stale timeout. */
		startedAt: integer("started_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		completedAt: integer("completed_at", { mode: "timestamp_ms" }),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		index("speaking_transcript_analysis_org_status_idx").on(
			table.orgId,
			table.status,
		),
	],
);
```

### 1.2. Migration SQL `0134` (`packages/db/src/migrations/0134_speaking_transcript_analysis.sql`)

```sql
CREATE TABLE `speaking_transcript_analysis` (
	`attempt_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`media_key` text NOT NULL,
	`status` text DEFAULT 'processing' NOT NULL,
	`transcript` text DEFAULT '' NOT NULL,
	`word_count` integer DEFAULT 0 NOT NULL,
	`grammar_issues_json` text,
	`idea_suggestions_json` text,
	`ai_response_id` text,
	`error_code` text,
	`transcribe_model` text DEFAULT '' NOT NULL,
	`analysis_model` text DEFAULT '' NOT NULL,
	`started_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`completed_at` integer,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`attempt_id`) REFERENCES `quiz_attempt`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `speaking_transcript_analysis_org_status_idx` ON `speaking_transcript_analysis` (`org_id`,`status`);
```

### 1.3. Drizzle Journal, Snapshot Chain & Tương thích `/readyz`
- **`packages/db/src/migrations/meta/_journal.json`:**
  - Migration cuối hiện tại trên `origin/develop` là `idx: 133`, `tag: "0133_dictionary_vi_entries"`, `when: 1797331200000`.
  - Entry kế tiếp **bắt buộc**:
    ```json
    {
      "idx": 134,
      "version": "6",
      "when": 1797417600000,
      "tag": "0134_speaking_transcript_analysis",
      "breakpoints": true
    }
    ```
    (`when: 1797417600000` > `1797331200000`, đúng quy tắc kiểm tra liên hoàn của migration test).
- **`packages/db/src/migrations/meta/0134_snapshot.json`:**
  - Sinh bằng `pnpm --filter @teacher-os/db db:generate` (hoặc tạo snapshot nối tiếp) với `prevId: "7f9cbe61-7ef9-4514-ac67-4b723362c256"` (chính là `id` của `0133_snapshot.json`).
  - Khai báo đầy đủ bảng `speaking_transcript_analysis` (15 cột, 2 FK cascade, 1 index `speaking_transcript_analysis_org_status_idx`).
- **Tương thích `/readyz` (`apps/server/src/routes/readiness.ts`) & `flat-migrations.ts`:**
  - `readiness.ts` tự động lấy `REQUIRED_OBJECTS` (tên bảng + tên index) và `REQUIRED_COLUMN_TOTAL` từ `packages/db/src/schema/index.ts`. Do đó, schema Drizzle và file `.sql` phải khớp tuyệt đối **15 cột** và **1 index** (`speaking_transcript_analysis_org_status_idx`).
  - `packages/infra/src/flat-migrations.ts` copy nguyên các file `.sql` sang thư mục phẳng cho Alchemy D1 nên không đổi tên file `.sql` đã tạo.

### 1.4. Sơ đồ máy trạng thái (`speaking_transcript_analysis.status`)

```mermaid
stateDiagram-v2
    [*] --> processing : "Submit Speaking / Auto-trigger GET / POST mode='full'"
    [*] --> transcribed : "Không có — lần đầu luôn qua STT"

    processing --> transcribed : "STT thành công -> lưu transcript + word_count ngay"
    processing --> failed : "Media lỗi / >25MB / Unsupported / STT lỗi / NO_TRANSCRIPT / Missing-ID stale"

    transcribed --> transcribed : "Lưu ai_response_id -> chờ OpenAI background hoàn tất"
    transcribed --> ready : "Poll OpenAI completed -> parse & locate -> CAS ghi JSON"
    transcribed --> failed : "Start/Poll OpenAI lỗi hoặc Stale/Hard timeout (GIỮ NGUYÊN transcript)"

    ready --> transcribed : "POST mode='reanalyze' (đã có transcript khớp mediaKey, giữ JSON cũ tới khi job mới xong)"
    ready --> processing : "POST mode='full' (chạy lại từ STT)"
    ready --> ready : "PATCH lưu chỉnh sửa grammarIssues & ideaSuggestions của giáo viên"

    failed --> transcribed : "POST mode='reanalyze' (khi transcript != '' và khớp mediaKey)"
    failed --> processing : "POST mode='full' (hoặc POST mode='reanalyze' khi chưa có transcript)"
    failed --> failed : "PATCH lưu highlight/gợi ý thủ công khi transcript != ''"
```

---

## 2. Kiến trúc Pipeline STT + AI Analysis an toàn Cloudflare Workers (`waitUntil` ~30s)

### 2.1. Sơ đồ tuần tự End-to-End

```mermaid
sequenceDiagram
    actor Student as "Học viên (Portal)"
    participant StudentAPI as "POST /student/attempts/:id/submit"
    participant WorkerBG as "waitUntil (~22s budget)"
    participant R2 as "R2 MEDIA Store"
    participant OpenAI as "OpenAI API (STT + Responses)"
    participant D1 as "D1 (speaking_transcript_analysis)"
    actor Teacher as "Giáo viên (/grading/:attemptId)"
    participant GradingAPI as "Grading Routes"

    Student->>StudentAPI: "Nộp bài Speaking (có mediaKey)"
    StudentAPI->>D1: "UPDATE quiz_attempt status='submitted'"
    StudentAPI->>D1: "INSERT speaking_transcript_analysis (status='processing')"
    StudentAPI-->>WorkerBG: "scheduleSpeakingAnalysisTask (waitUntil)"
    StudentAPI-->>Student: "200 OK (không lộ thông tin phân tích)"

    WorkerBG->>R2: "Kiểm mediaSize <= 25MB -> get(mediaKey) -> kiểm MIME"
    R2-->>WorkerBG: "Audio/Video bytes"
    WorkerBG->>OpenAI: "POST /v1/audio/transcriptions (gpt-4o-transcribe, file=speaking.<ext>)"
    OpenAI-->>WorkerBG: "{ text }"
    WorkerBG->>D1: "UPDATE status='transcribed', transcript, word_count (CAS started_at)"
    WorkerBG->>OpenAI: "POST /v1/responses (gpt-6-luna, background:true, store:true, json_schema strict)"
    OpenAI-->>WorkerBG: "{ id: 'resp_...' }"
    WorkerBG->>D1: "UPDATE ai_response_id='resp_...' (CAS started_at)"

    Teacher->>GradingAPI: "GET /api/grading/:attemptId"
    GradingAPI->>D1: "Đọc speaking_transcript_analysis"
    alt "status='transcribed' và có ai_response_id"
        GradingAPI->>OpenAI: "GET /v1/responses/{id} (timeout 5s)"
        alt "completed"
            OpenAI-->>GradingAPI: "JSON output"
            GradingAPI->>D1: "CAS UPDATE status='ready', grammar_issues_json, idea_suggestions_json"
        else "in_progress / queued"
            OpenAI-->>GradingAPI: "pending"
            Note over Teacher,GradingAPI: "UI poll lại mỗi 3s (tối đa 60 lần)"
        else "failed / stale timeout"
            GradingAPI->>D1: "CAS UPDATE status='failed', error_code (GIỮ NGUYÊN transcript)"
        end
    end
    GradingAPI-->>Teacher: "200 TeacherSubmission + speakingAnalysis"

    Teacher->>GradingAPI: "PATCH /api/grading/:attemptId/speaking-analysis"
    GradingAPI->>D1: "Validate span + overlap -> UPDATE JSON (không đụng ai_grading_draft)"
    Teacher->>GradingAPI: "POST /api/grading/:attemptId/suggest-comment"
    GradingAPI->>D1: "Read-only SELECT speaking_transcript_analysis"
    GradingAPI->>OpenAI: "POST /v1/responses (gpt-6-luna, store:false)"
    GradingAPI-->>Teacher: "200 CommentSuggestionResponse"
```

### 2.2. Cấu trúc Module Backend (`apps/server/src/lib/speaking-analysis/`)

| File | Trách nhiệm chính |
| :--- | :--- |
| `analyzer.ts` | Interface thuần TS `SpeakingTranscriptAnalyzer`, `SpeakingAnalysisAudio`, `SpeakingAnalysisPromptContext`, `SpeakingAnalysisPollResult`, `SpeakingAnalysisError`, hàm chuẩn hóa & gắn ID/offset `normalizeSpeakingAnalysisOutput`. Không import Cloudflare types. |
| `openai-analyzer.ts` | Factory `createSpeakingTranscriptAnalyzer(env)` + `createOpenAiSpeakingAnalyzer(opts)` gọi `fetch` thuần tới `OPENAI_API_BASE` (`/audio/transcriptions` và `/responses` background mode). |
| `media.ts` | Helper đọc media từ R2 `MediaStore`, kiểm MIME (`audio/*`, `video/webm`, `video/mp4`) & trần `25 MB`, map tên file ẩn danh `speaking.<ext>`. |
| `rate-limit.ts` | Rate-limiter chống spam retrigger (`SPEAKING_ANALYSIS_RETRIGGER_COOLDOWN_MS = 30_000` DB-backed + sliding window 5 req/phút/user & 10 req/giờ/attempt). |
| `service.ts` | Điều phối vòng đời DB + CAS + `waitUntil`: `triggerSpeakingAnalysisOnSubmit`, `resolveSpeakingAnalysisForGrading`, `retriggerSpeakingAnalysis`, `runClaimedSpeakingAnalysis`, `finalizeSpeakingAnalysis`, `patchSpeakingAnalysis`, `loadSpeakingAnalysis`, `scheduleSpeakingAnalysisTask`. |
| `fake-analyzer.ts` | Adapter offline deterministic cho unit test & `apps/e2e/src/boot.ts`. |

### 2.3. Kiểm soát Media & Định dạng gửi STT (`media.ts`)
- Giới hạn byte upload OpenAI Audio Transcriptions: `SPEAKING_ANALYSIS_AUDIO_MAX_BYTES = 25 * 1024 * 1024` (25 MB), trong khi `QUIZ_MEDIA_MAX_BYTES = 50 * 1024 * 1024` (50 MB).
- Kiểm tra theo thứ tự fail-fast để bảo vệ RAM Workers (~128 MB):
  1. Nếu `deps.getMediaStore?.()` trả `undefined` hoặc `attempt.mediaKey` rỗng → lỗi `SPEAKING_ANALYSIS_MEDIA_MISSING`.
  2. Nếu `attempt.mediaSize !== null && attempt.mediaSize > SPEAKING_ANALYSIS_AUDIO_MAX_BYTES` → thoát ngay trước khi gọi `store.get(mediaKey)` → trả lỗi `SPEAKING_ANALYSIS_MEDIA_TOO_LARGE`.
  3. Kiểm MIME sơ bộ từ `attempt.mediaType` (nếu có) trước khi gọi `store.get`; sau khi `store.get` trả `object`:
     - Nếu `!object` → `SPEAKING_ANALYSIS_MEDIA_MISSING`.
     - Chuẩn hóa `mime = normalizeMediaType(attempt.mediaType ?? object.contentType ?? "")`.
     - Hàm `isTranscribableSpeakingMime(mime)`: chỉ cho phép `mime.startsWith("audio/") || mime === "video/webm" || mime === "video/mp4"`. **Từ chối `video/quicktime` (`.mov`)** dù có mặt trong `QUIZ_MEDIA_TYPES`, vì OpenAI `/audio/transcriptions` không hỗ trợ container `.mov`: hủy stream (`await object.body.cancel().catch(() => {})`) và trả `SPEAKING_ANALYSIS_UNSUPPORTED_MEDIA`.
     - Kiểm lại `object.size > SPEAKING_ANALYSIS_AUDIO_MAX_BYTES` → hủy stream và trả `SPEAKING_ANALYSIS_MEDIA_TOO_LARGE`.
  4. Chỉ sau khi qua hết 3 kiểm tra trên mới đọc `const bytes = await new Response(object.body).arrayBuffer()`.
  5. Tên file gửi trong `FormData` lên `/v1/audio/transcriptions` **luôn dùng `audioFilename(mime)`** (ví dụ `speaking.webm`, `speaking.mp3`, `speaking.m4a`, `speaking.mp4`, `speaking.wav`, `speaking.ogg`, `speaking.aac`), **tuyệt đối không dùng `attempt.mediaName`** để tránh gửi tên file chứa tên thật học viên lên OpenAI.

### 2.4. Ngân sách thời gian & Timeout an toàn Workers
| Hằng số | Giá trị | Ý nghĩa |
| :--- | :--- | :--- |
| `SPEAKING_ANALYSIS_AUDIO_MAX_BYTES` | `25 * 1024 * 1024` | Trần kích thước file audio/video gửi STT. |
| `SPEAKING_ANALYSIS_BACKGROUND_BUDGET_MS` | `22_000` | Ngân sách tổng cho pha nền trong `waitUntil` (~30s của Workers), chừa ~8s cho truy vấn D1 trước/sau. |
| `OPENAI_CALL_TIMEOUT_MS` | `25_000` | Timeout per-call HTTP tới OpenAI (tái sử dụng từ `openai-grader.ts`), kết hợp với `budget` qua `AbortSignal.any`. |
| `SPEAKING_ANALYSIS_POLL_TIMEOUT_MS` | `5_000` | Timeout poll ngắn trong `GET /api/grading/:attemptId` để trang chấm bài không bị treo. |
| `SPEAKING_ANALYSIS_MISSING_ID_STALE_MS` | `90_000` | Sau 90 giây kể từ `started_at` mà `ai_response_id` vẫn `NULL` (isolate bị kill giữa `waitUntil` ở bước STT hoặc trước khi lưu job id) → chuyển `failed` với mã `SPEAKING_ANALYSIS_TIMEOUT`. Nếu `transcript` đã được lưu trước đó thì **giữ nguyên `transcript`**. |
| `SPEAKING_ANALYSIS_STALE_AFTER_MS` | `15 * 60 * 1000` | Job OpenAI (`ai_response_id !== null`) chạy quá 15 phút mà poll không có lỗi tạm thời → `failed` (`SPEAKING_ANALYSIS_TIMEOUT`). |
| `SPEAKING_ANALYSIS_HARD_TIMEOUT_MS` | `2 * 60 * 60 * 1000` | Trần cứng 2 giờ: quá mốc này chuyển `failed` (`SPEAKING_ANALYSIS_TIMEOUT`) kể cả khi poll gặp lỗi mạng/429/5xx liên tục. |
| `SPEAKING_ANALYSIS_RETRIGGER_COOLDOWN_MS` | `30_000` | Khoảng chờ tối thiểu giữa 2 lần kích hoạt phân tích lại (so với `started_at`); test/E2E inject `0`. |

### 2.5. Thiết kế Prompt & JSON Schema `strict: true` (`openai-analyzer.ts`)

1. **Bước STT (`POST /v1/audio/transcriptions`):**
   - `model`: `OPENAI_TRANSCRIBE_MODEL` (mặc định `gpt-4o-transcribe`).
   - `language`: `"en"`.
   - `response_format`: `"json"`.
   - Không kèm PII; nếu `text.trim().length === 0` → `SPEAKING_ANALYSIS_NO_TRANSCRIPT` (không gọi bước LLM).

2. **Bước Phân tích Ngữ pháp & Gợi ý Mở rộng Ý (`POST /v1/responses`):**
   - `model`: `OPENAI_GRADING_MODEL` (mặc định `gpt-6-luna`).
   - `background`: `true`, `store`: `true`.
   - `text.format`: `{ type: "json_schema", name: "speaking_transcript_analysis", strict: true, schema }`:

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["grammarIssues", "ideaSuggestions"],
  "properties": {
    "grammarIssues": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["category", "quote", "correction", "explanation"],
        "properties": {
          "category": {
            "type": "string",
            "enum": ["grammar", "lexical", "fluency", "pronunciation"]
          },
          "quote": { "type": "string" },
          "correction": { "type": "string" },
          "explanation": { "type": "string" }
        }
      }
    },
    "ideaSuggestions": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["category", "title", "suggestion", "samplePhrase", "targetQuote"],
        "properties": {
          "category": {
            "type": "string",
            "enum": ["expand", "example", "follow_up", "vocabulary", "structure"]
          },
          "title": { "type": "string" },
          "suggestion": { "type": "string" },
          "samplePhrase": { "type": "string" },
          "targetQuote": { "type": ["string", "null"] }
        }
      }
    }
  }
}
```

3. **Ngữ cảnh đầu vào gửi LLM (`SpeakingAnalysisPromptContext` — 0 PII):**
   - `gradingScale`: `"ielts" | "communication_100"` (để AI điều chỉnh văn phong/trọng tâm phù hợp: IELTS chú trọng cấu trúc phức, từ vựng học thuật, tiêu chí mạch lạc Part 1/2/3; Giao tiếp chú trọng phản xạ tự nhiên, mẫu câu giao tiếp thực tế).
   - `title`: tiêu đề bài tập (`assignment.title` / `test.title` — không chứa tên học viên).
   - `part`: `"part1" | "part2" | "part3" | ""`.
   - `promptParts`: danh sách từng phần đề Speaking (hỗ trợ cả đề 1 phần lẫn đề nhiều phần):
     - `part`: nhãn phần.
     - `prompt`: nội dung đề đã strip HTML bằng `htmlToPlainText` / `stripHtml`.
     - `cueTopic`, `cuePoints`: thông tin Cue Card (IELTS Part 2) để AI phát hiện ý nào học viên chưa khai thác hoặc trả lời còn nông.
     - `wordBank`: danh sách từ/cụm từ gợi ý từ `parseSpeakingGuidance({ intro, note, wordBank, hideTeacherAnswerKey: false }).chunks` để AI đối chiếu gợi ý mở rộng vốn từ nếu học viên chưa vận dụng hết.
   - `transcript`: toàn văn bản ghi âm sau STT (cắt tối đa `SPEAKING_TRANSCRIPT_MAX = 20_000` ký tự).

4. **System Prompt Rules:**
   - **Vai trò:** Trợ lý sư phạm tiếng Anh cho giáo viên Việt Nam phân tích bài nói (transcript tự động từ giọng nói, AI không nghe trực tiếp audio).
   - **Quy tắc `grammarIssues` (tối đa 25 mục):**
     - Ưu tiên lỗi ảnh hưởng rõ đến ý nghĩa hoặc độ chính xác (`grammar` ưu tiên cao nhất, sau đó `lexical`, `fluency`; `pronunciation` chỉ gắn khi transcript cho thấy sai từ/âm rõ rệt, không suy đoán).
     - `quote`: trích **nguyên văn ngắn nhất** từ `transcript` (giữ nguyên chữ hoa/thường, dấu câu, không dùng `...`).
     - `correction`: cụm/câu sửa tự nhiên bằng tiếng Anh.
     - `explanation`: giải thích súc tích 1–2 câu bằng tiếng Việt để giáo viên tham khảo hoặc chia sẻ khi nhận xét.
   - **Quy tắc `ideaSuggestions` (tối đa 6 mục):**
     - Đối chiếu chặt chẽ `transcript` với câu hỏi, `cueTopic`, `cuePoints` và `wordBank` của đề bài.
     - Gợi ý cách **mở rộng ý** (`expand`), **thêm ví dụ/trải nghiệm cá nhân** (`example`), **trả lời sâu hơn cho câu hỏi nối tiếp** (`follow_up`), **nâng cấp từ vựng/collocation** (`vocabulary`, có thể tận dụng từ trong `wordBank` mà học viên chưa dùng), **cấu trúc triển khai mạch lạc** (`structure`).
     - `title`: tiêu đề ngắn gọn tiếng Việt (≤ 160 ký tự).
     - `suggestion`: hướng dẫn cụ thể tiếng Việt (≤ 600 ký tự).
     - `samplePhrase`: 1–2 câu hoặc cụm diễn đạt mẫu bằng tiếng Anh tự nhiên học viên có thể áp dụng (≤ 300 ký tự).
     - `targetQuote`: đoạn nguyên văn ngắn trong `transcript` nơi có thể chèn/mở rộng ý (hoặc `null` nếu là góp ý tổng thể cho cả câu trả lời/cue point bị bỏ sót).
   - **Cấm tuyệt đối:** Không chấm điểm/đoán band/điểm số; không chèn HTML, URL, domain ngoài; không nhắc tên người dùng/PII.

5. **Chuẩn hóa & Giới hạn đầu ra (`normalizeSpeakingAnalysisOutput`):**
   - Cắt độ dài từng field theo hằng số trong Section 3, loại bỏ ký tự điều khiển & HTML tag nếu lọt, gán ID ổn định (`g-ai-1..N`, `i-ai-1..M`), giới hạn tối đa `25` lỗi từ AI (tổng giới hạn khi GV thêm thủ công là `40`) và `6` gợi ý từ AI (tổng giới hạn là `12`), rồi chạy `locateSpeakingGrammarIssues(transcript, issues)` để tính `start`/`end` UTF-16 trên `transcript`.

### 2.6. Cơ chế CAS, Bảo toàn Transcript & Chiến lược Trigger

1. **Auto-trigger khi học viên nộp bài (`apps/server/src/routes/student.ts`):**
   - Trong `POST /api/student/attempts/:attemptId/submit`, ngay sau `flipped` thắng (`flipped.length > 0`) và `header.skill === "speaking"` và `attempt.mediaKey !== null`:
     - Gọi `triggerSpeakingAnalysisOnSubmit(deps, attemptId)` qua `scheduleSpeakingAnalysisTask` (chạy song song, độc lập với `scheduleAiGrading`).
     - Nếu `deps.getSpeakingTranscriptAnalyzer?.()` trả `undefined` (chưa cấu hình `OPENAI_API_KEY`): **thoát im lặng, không ghi dòng `failed` rác vào DB** (giống pattern `quiz-explanation`).
     - Dùng `INSERT INTO speaking_transcript_analysis (...) VALUES (...) ON CONFLICT(attempt_id) DO NOTHING RETURNING attempt_id` để chống double-submit tuyệt đối.

2. **Auto-trigger lười & Lazy Finalize khi giáo viên mở bài (`GET /api/grading/:attemptId`):**
   - Trong `apps/server/src/routes/grading.ts`, khi `loaded.skill === "speaking"` và `loaded.row.mediaKey !== null`:
     - Đọc row từ `speaking_transcript_analysis` (predicate `attempt_id = ? AND org_id = ?`).
     - **Trường hợp 1 — Chưa có row (`!row`):** Áp dụng cho bài Speaking đã nộp trước khi tính năng ra mắt. Nếu query param `autoAnalyze !== "0"` và có `getSpeakingTranscriptAnalyzer()`, thực hiện `INSERT ... ON CONFLICT DO NOTHING` (`status = 'processing'`) rồi gọi `scheduleSpeakingAnalysisTask` chạy `runClaimedSpeakingAnalysis`. Trả về ngay row `processing` để UI hiện trạng thái đang phân tích & poll sau 3s.
     - **Trường hợp 2 — Row đang `processing` hoặc `transcribed`:** Gọi `finalizeSpeakingAnalysis(deps, loaded.row, row, now)`:
       - Nếu `!row.aiResponseId`: kiểm tra `age = now - row.startedAt`. Nếu `age <= SPEAKING_ANALYSIS_MISSING_ID_STALE_MS` (90s) → giữ nguyên trạng thái hiện tại để chờ pha nền; nếu `age > 90s` → CAS chuyển `status = 'failed'`, `error_code = 'SPEAKING_ANALYSIS_TIMEOUT'` (giữ nguyên `transcript`, `word_count`, `grammar_issues_json`, `idea_suggestions_json` nếu đã có).
       - Nếu có `row.aiResponseId`: gọi `analyzer.poll(row.aiResponseId, row.transcript, AbortSignal.timeout(5_000))`:
         - `ready` → chuẩn hóa + `locateSpeakingGrammarIssues(row.transcript, ...)` → CAS cập nhật `status = 'ready'`, `grammar_issues_json`, `idea_suggestions_json`, `ai_response_id = null`, `error_code = null`, `completed_at = now`, `updated_at = now`.
         - `error` → CAS cập nhật `status = 'failed'`, `error_code = result.code`, `ai_response_id = null`, `updated_at = now` (**không xóa `transcript`**).
         - `pending` → kiểm tra `(stale && !result.transient) || hardStale`; quá hạn thì CAS `failed` với `SPEAKING_ANALYSIS_TIMEOUT`.
     - **Trường hợp 3 — Row là `ready` hoặc `failed`:** Không tự động trigger lại trên `GET` (tránh lặp vô hạn và tốn chi phí OpenAI); giáo viên bấm nút "Phân tích lại" (`POST`) khi muốn thử lại.
     - **Trường hợp `mediaKey === null`:** (bài Speaking legacy nộp trước quy định bắt buộc media hoặc thiếu media): `speakingAnalysis` trả `null` (không trigger).

3. **Fencing CAS ở `runClaimedSpeakingAnalysis`:**
   - Mọi câu `UPDATE` từ pha nền trong `waitUntil` đều phải mang điều kiện CAS:
     `WHERE attempt_id = ? AND org_id = ? AND started_at = ? AND status IN ('processing', 'transcribed')`
   - Điều này đảm bảo nếu lượt chạy bị treo và giáo viên bấm "Phân tích lại" (tạo `started_at` mới), lượt cũ tỉnh dậy muộn sẽ trượt CAS (0 rows affected) và không ghi đè dữ liệu mới.
   - **Lưu `transcript` ngay sau STT:** Ngay sau khi `analyzer.transcribe()` thành công và `text.length > 0`, thực hiện ngay `UPDATE` đặt `status = 'transcribed'`, `transcript = text`, `word_count = countWords(text)`, `transcribe_model`, `updated_at = now` (với `mode = 'full'`, đồng thời reset `grammar_issues_json = null, idea_suggestions_json = null` vì offset cũ theo transcript cũ không còn hợp lệ). Sau đó mới gọi `analyzer.startAnalysis(...)` rồi lưu `ai_response_id`. Nhờ tách làm 2 câu SQL tuần tự, nếu worker bị kill khi gọi `startAnalysis`, `transcript` vẫn nằm an toàn trong D1.

4. **Chế độ `reanalyze` vs `full` khi bấm "Phân tích lại" (`POST /api/grading/:attemptId/speaking-analysis`):**
   - `mode = "reanalyze"` (mặc định khi đã có `transcript` và `row.mediaKey === loaded.row.mediaKey`):
     - Bỏ qua bước đọc R2 & gọi STT (`gpt-4o-transcribe`), CAS sang `status = 'transcribed'` (giữ nguyên `transcript`, `word_count`, đồng thời tạm giữ `grammar_issues_json` và `idea_suggestions_json` cũ cho đến khi job mới hoàn tất hoặc bị lỗi — tránh làm mất highlight cũ của giáo viên nếu OpenAI lỗi; chỉ ghi đè khi job mới trả `ready`).
     - Nếu chưa có row, chưa có `transcript`, hoặc `row.mediaKey !== loaded.row.mediaKey` → tự động nâng cấp thành `mode = "full"`.
   - `mode = "full"`:
     - CAS sang `status = 'processing'`, chạy lại từ đầu (đọc R2 → STT → lưu `transcript` mới → gọi LLM).

5. **Frontend Polling & Cô lập Auto-Save (`apps/web/src/routes/_auth/grading/$attemptId.tsx`):**
   - Trong `useQuery` `refetchInterval`: ngoài điều kiện `current.aiDraft?.status === "ai_processing"` (poll 1s), bổ sung điều kiện:
     nếu `current.skill === "speaking"` và `(current.speakingAnalysis?.status === "processing" || current.speakingAnalysis?.status === "transcribed")` và `query.state.dataUpdateCount <= 60` → poll mỗi `3_000 ms`.
   - Không đưa `speakingAnalysis` vào `formKey` của `<GradeForm>` và không gắn vào `useGradingAutoSave` để việc transcript hoàn tất hay giáo viên chỉnh sửa highlight/ý tưởng **không bao giờ remount form điểm** hoặc trigger cảnh báo `409 E-selfomy-alignment-011`.

---

## 3. API Contracts & Routes

### 3.1. Helper định vị thuần (`packages/api/src/lib/speaking-analysis.ts`)
Tạo module thuần TS (không phụ thuộc Node/DOM/Cloudflare) để dùng chung cho Server (validate & auto-locate) và Web (render đoạn transcript bôi màu, tránh vỡ UI nếu có overlap). Export lại các helper chính qua `packages/api/src/contracts.ts`.

Hàm trọng tâm `locateSpeakingGrammarIssues(transcript: string, issues: readonly SpeakingGrammarIssue[]): SpeakingGrammarIssue[]`:
1. Duyệt từng issue theo thứ tự đầu vào, giữ mảng `taken: Array<[number, number]>`.
2. Nếu `issue.start !== null && issue.end !== null && issue.end > issue.start && issue.end <= transcript.length` và `transcript.slice(issue.start, issue.end) === issue.quote` và không overlap với `taken` → giữ nguyên `[start, end]`, đẩy vào `taken`.
3. Ngược lại tìm `issue.quote` trong `transcript`:
   - Pass 1: khớp chính xác (`indexOf`), bỏ qua vị trí trùng `taken`.
   - Pass 2: khớp không phân biệt hoa/thường (`toLowerCase()`), chỉ chạy khi `transcript.toLowerCase().length === transcript.length` và `quote.toLowerCase().length === quote.length` (tránh lệch offset UTF-16 với ký tự Unicode đặc biệt như `İ`).
4. Tìm được `[s, e]` → gán `start = s, end = e`, đẩy vào `taken`; không tìm được → `start = null, end = null` (thẻ lỗi vẫn hiển thị ở danh sách bên cạnh transcript, không tô sáng inline).
5. Sắp xếp kết quả theo `start` tăng dần (các mục `start === null` xếp cuối, giữ nguyên thứ tự tương đối).

Cung cấp thêm `segmentSpeakingTranscript(transcript, issues)` (tương đồng `segmentEssay` trong `packages/api/src/lib/essay-annotations.ts`) để Web tách `transcript` thành các đoạn thường và đoạn highlight theo thứ tự `1..N`.

### 3.2. Zod Schemas & Types (`packages/api/src/contracts.ts`)

```ts
export const SPEAKING_ANALYSIS_STATUSES = [
	"processing",
	"transcribed",
	"ready",
	"failed",
] as const;
export type SpeakingAnalysisStatus =
	(typeof SPEAKING_ANALYSIS_STATUSES)[number];

export const SPEAKING_ANALYSIS_ERROR_CODES = {
	DISABLED: "SPEAKING_ANALYSIS_DISABLED",
	MEDIA_MISSING: "SPEAKING_ANALYSIS_MEDIA_MISSING",
	MEDIA_TOO_LARGE: "SPEAKING_ANALYSIS_MEDIA_TOO_LARGE",
	UNSUPPORTED_MEDIA: "SPEAKING_ANALYSIS_UNSUPPORTED_MEDIA",
	NO_TRANSCRIPT: "SPEAKING_ANALYSIS_NO_TRANSCRIPT",
	TIMEOUT: "SPEAKING_ANALYSIS_TIMEOUT",
	FAILED: "SPEAKING_ANALYSIS_FAILED",
	RATE_LIMITED: "SPEAKING_ANALYSIS_RATE_LIMITED",
} as const;
export type SpeakingAnalysisErrorCode =
	(typeof SPEAKING_ANALYSIS_ERROR_CODES)[keyof typeof SPEAKING_ANALYSIS_ERROR_CODES];

export const SPEAKING_GRAMMAR_CATEGORIES = [
	"grammar",
	"lexical",
	"fluency",
	"pronunciation",
] as const;
export type SpeakingGrammarCategory =
	(typeof SPEAKING_GRAMMAR_CATEGORIES)[number];

export const SPEAKING_IDEA_CATEGORIES = [
	"expand",
	"example",
	"follow_up",
	"vocabulary",
	"structure",
] as const;
export type SpeakingIdeaCategory = (typeof SPEAKING_IDEA_CATEGORIES)[number];

export const SPEAKING_ITEM_SOURCES = ["ai", "teacher"] as const;
export type SpeakingItemSource = (typeof SPEAKING_ITEM_SOURCES)[number];

export const SPEAKING_TRANSCRIPT_MAX = 20_000;
export const SPEAKING_GRAMMAR_ISSUES_MAX = 40;
export const SPEAKING_IDEA_SUGGESTIONS_MAX = 12;
export const SPEAKING_QUOTE_MAX = 300;
export const SPEAKING_CORRECTION_MAX = 300;
export const SPEAKING_EXPLANATION_MAX = 600;
export const SPEAKING_IDEA_TITLE_MAX = 160;
export const SPEAKING_IDEA_SUGGESTION_MAX = 600;
export const SPEAKING_IDEA_SAMPLE_MAX = 300;

export const speakingGrammarIssueSchema = z
	.object({
		id: z.string().trim().min(1).max(64),
		category: z.enum(SPEAKING_GRAMMAR_CATEGORIES),
		quote: z.string().trim().min(1).max(SPEAKING_QUOTE_MAX),
		start: z.number().int().min(0).nullable().default(null),
		end: z.number().int().min(1).nullable().default(null),
		correction: z.string().max(SPEAKING_CORRECTION_MAX).default(""),
		explanation: z.string().max(SPEAKING_EXPLANATION_MAX).default(""),
		source: z.enum(SPEAKING_ITEM_SOURCES).default("ai"),
	})
	.strict()
	.refine(
		(v) =>
			(v.start === null && v.end === null) ||
			(v.start !== null && v.end !== null && v.end > v.start),
		"start and end must both be null or form a valid non-empty span",
	);
export type SpeakingGrammarIssue = z.infer<typeof speakingGrammarIssueSchema>;

export const speakingIdeaSuggestionSchema = z
	.object({
		id: z.string().trim().min(1).max(64),
		category: z.enum(SPEAKING_IDEA_CATEGORIES),
		title: z.string().trim().min(1).max(SPEAKING_IDEA_TITLE_MAX),
		suggestion: z.string().trim().min(1).max(SPEAKING_IDEA_SUGGESTION_MAX),
		samplePhrase: z.string().max(SPEAKING_IDEA_SAMPLE_MAX).default(""),
		targetQuote: z.string().trim().min(1).max(SPEAKING_QUOTE_MAX).nullable().default(null),
		source: z.enum(SPEAKING_ITEM_SOURCES).default("ai"),
	})
	.strict();
export type SpeakingIdeaSuggestion = z.infer<typeof speakingIdeaSuggestionSchema>;

export const speakingTranscriptAnalysisViewSchema = z
	.object({
		status: z.enum(SPEAKING_ANALYSIS_STATUSES),
		transcript: z.string(),
		wordCount: z.number().int().min(0),
		grammarIssues: z.array(speakingGrammarIssueSchema),
		ideaSuggestions: z.array(speakingIdeaSuggestionSchema),
		errorCode: z.string().nullable(),
		transcribeModel: z.string().nullable().optional(),
		analysisModel: z.string().nullable().optional(),
		startedAt: z.string(),
		completedAt: z.string().nullable(),
		updatedAt: z.string(),
	})
	.strict();
export type SpeakingTranscriptAnalysisView = z.infer<
	typeof speakingTranscriptAnalysisViewSchema
>;

export const speakingAnalysisTriggerInputSchema = z
	.object({
		mode: z.enum(["reanalyze", "full"]).default("reanalyze"),
	})
	.strict();
export type SpeakingAnalysisTriggerInput = z.infer<
	typeof speakingAnalysisTriggerInputSchema
>;

export const speakingAnalysisPatchInputSchema = z
	.object({
		grammarIssues: z
			.array(speakingGrammarIssueSchema)
			.max(SPEAKING_GRAMMAR_ISSUES_MAX)
			.optional(),
		ideaSuggestions: z
			.array(speakingIdeaSuggestionSchema)
			.max(SPEAKING_IDEA_SUGGESTIONS_MAX)
			.optional(),
	})
	.strict()
	.refine(
		(v) => v.grammarIssues !== undefined || v.ideaSuggestions !== undefined,
		"at least one field must be provided",
	);
export type SpeakingAnalysisPatchInput = z.infer<
	typeof speakingAnalysisPatchInputSchema
>;
```

- **Mở rộng `teacherSubmissionSchema`:**
  Thêm field optional:
  ```ts
  speakingAnalysis: speakingTranscriptAnalysisViewSchema.nullable().optional(),
  ```
  **Tương thích ngược (`LMS-FB-17`):** Chỉ gắn key `speakingAnalysis` trong payload của `GET /api/grading/:attemptId` khi `loaded.skill === "speaking"`; với bài `writing`, bỏ qua key này (tương tự cách `promptParts`, `practice`, `objective` được serialize có điều kiện) để không làm bất kỳ test/client cũ nào dùng `.strict()` bị lỗi.

### 3.3. Chi tiết Endpoints (`apps/server/src/routes/grading.ts`)

1. **`GET /api/grading/:attemptId`**
   - Auth & Scope: `kernelCtx` (mọi staff của org), IDOR theo `orgId`.
   - Hành vi cho bài Speaking (`loaded.skill === "speaking"`):
     - Gọi `resolveSpeakingAnalysisForGrading(deps, loaded.row, { autoTrigger: c.req.query("autoAnalyze") !== "0" })`.
     - Khi `speakingAnalysis` đang `processing` hoặc `transcribed` → đặt header `Cache-Control: no-store`.
     - Trả `speakingAnalysis` trong JSON response (là `SpeakingTranscriptAnalysisView | null`; `null` nếu `mediaKey === null` hoặc chưa cấu hình `OPENAI_API_KEY` và chưa từng có bản ghi).

2. **`POST /api/grading/:attemptId/speaking-analysis`** (Khởi chạy / Phân tích lại)
   - Guard:
     - `401`: thiếu `kernelCtx`.
     - `403`: `!canReviewGrade(ctx.role)` (chặn vai lạ; `owner`, `admin`, `teacher`, `class_teacher`, `ta` được phép).
     - CSRF Origin & `Content-Type: application/json` đã được middleware ở `kernel.ts` bảo vệ (403/415); client gửi `{}` hoặc `{ "mode": "reanalyze" | "full" }`.
     - `404` / `409 NOT_SUBMITTED` / `400 SKILL_NOT_GRADABLE` qua `loadGradableAttempt`.
     - `400 SKILL_NOT_SPEAKING`: khi `loaded.skill !== "speaking"`.
     - `409 SPEAKING_ANALYSIS_NO_MEDIA`: khi `loaded.row.mediaKey === null`.
     - `503 SPEAKING_ANALYSIS_DISABLED`: khi `!deps.getSpeakingTranscriptAnalyzer?.()`.
   - Chống spam & Race:
     - Gọi `finalizeSpeakingAnalysis` trước để chốt nếu job cũ thực ra đã hoàn thành trên OpenAI.
     - Nếu vẫn đang `processing` hoặc `transcribed` → trả `409` `{ error: "speaking analysis in progress", code: "SPEAKING_ANALYSIS_IN_PROGRESS" }`.
     - Kiểm tra cooldown DB-backed (`now - row.startedAt < cooldownMs`) và rate limiter (5/phút/user, 10/giờ/attempt) → vi phạm trả `429` kèm header `Retry-After` và `{ error: "rate limited", code: "SPEAKING_ANALYSIS_RATE_LIMITED", retryAfterSeconds }`.
     - CAS/UPSERT sang `processing` (hoặc `transcribed` nếu `mode === "reanalyze"` và có sẵn transcript khớp `mediaKey`), hẹn `scheduleSpeakingAnalysisTask(...)`, trả **`202 Accepted`** với body `SpeakingTranscriptAnalysisView` mới nhất (header `Cache-Control: no-store`).

3. **`PATCH /api/grading/:attemptId/speaking-analysis`** (Lưu chỉnh sửa/thêm/xóa highlight lỗi & gợi ý ý tưởng)
   - Guard:
     - `401`: thiếu `kernelCtx`.
     - `403`: `!canReviewGrade(ctx.role)`.
     - `400`: `speakingAnalysisPatchInputSchema` fail.
     - `404` / `409 NOT_SUBMITTED` qua `loadGradableAttempt`; `400 SKILL_NOT_SPEAKING` nếu không phải Speaking.
     - Đọc row `speaking_transcript_analysis` theo `(attemptId, orgId)`:
       - Không có row hoặc `row.transcript.trim().length === 0` → `409` `{ error: "no transcript", code: "SPEAKING_ANALYSIS_NO_TRANSCRIPT" }`.
       - `row.status === "processing" || row.status === "transcribed"` → `409` `{ error: "speaking analysis in progress", code: "SPEAKING_ANALYSIS_IN_PROGRESS" }`.
       - Cho phép chỉnh sửa khi `status === "ready"` **hoặc** `status === "failed"` nhưng đã có `transcript` (cho phép giáo viên tự highlight/thêm gợi ý khi bước LLM lỗi).
   - Server-side Validation (khi `grammarIssues` có mặt):
     - Kiểm tra `id` không trùng lặp trong mảng (`400 DUPLICATE_ISSUE_ID`).
     - Với mỗi phần tử có `start !== null && end !== null`: bắt buộc `end <= row.transcript.length` và `row.transcript.slice(start, end) === quote` (`400 INVALID_SPAN`, không bao giờ tin offset sai của client).
     - Kiểm tra không chồng lấn bằng `overlapsAny` giữa các phần tử đã có `start/end` hợp lệ (`409 OVERLAP`).
     - Chạy `locateSpeakingGrammarIssues(row.transcript, body.data.grammarIssues)` để chuẩn hóa offset cho các mục mới gửi `start: null, end: null` (hoặc giữ nguyên span đã kiểm hợp lệ) và sắp xếp theo vị trí xuất hiện.
   - Server-side Validation (khi `ideaSuggestions` có mặt):
     - Kiểm tra `id` không trùng lặp (`400 DUPLICATE_IDEA_ID`).
   - Persistence:
     - Ghi CAS theo `WHERE attempt_id = ? AND org_id = ? AND status IN ('ready', 'failed')` — chỉ cập nhật các cột JSON tương ứng (`grammar_issues_json`, `idea_suggestions_json`, `updated_at`) — **không đụng `ai_grading_draft`**.
     - Trả `200 OK` với `SpeakingTranscriptAnalysisView`.

### 3.4. Tích hợp `POST /api/grading/:attemptId/suggest-comment` (`#1180`)

1. **`apps/server/src/lib/comment-suggestion/suggester.ts`:**
   Mở rộng `GradingCommentSuggestionContext` (thêm các field optional để không phá vỡ caller/test cũ):
   ```ts
   speakingTranscriptExcerpt?: string;
   speakingGrammarIssues?: Array<{
   	category: string;
   	quote: string;
   	correction: string;
   	explanation: string;
   }>;
   speakingIdeaSuggestions?: Array<{
   	category: string;
   	title: string;
   	suggestion: string;
   }>;
   ```

2. **`apps/server/src/routes/grading.ts` (`POST /:attemptId/suggest-comment`):**
   - Trong `Promise.all`, khi `loaded.skill === "speaking"`, gọi `loadSpeakingAnalysis(db, loaded.row.id, ctx.orgId)` (**pure SELECT, zero DB mutation** — giữ nguyên bất biến `#1180` không mutate DB và không kích hoạt job OpenAI ngầm khi bấm gợi ý nhận xét).
   - Truyền `speakingAnalysis` vào `buildGradingCommentContext(...)`.

3. **`apps/server/src/lib/comment-suggestion/service.ts` (`buildGradingCommentContext`):**
   - Nhận thêm param optional `speakingAnalysis?: SpeakingTranscriptAnalysisView | null`.
   - Khi `skill === "speaking"` và `speakingAnalysis?.transcript.trim().length`:
     - `speakingTranscriptExcerpt`: `clipText(speakingAnalysis.transcript, MAX_EXCERPT_CHARS)` (tối đa `2_400` ký tự).
     - `speakingGrammarIssues`: sắp xếp ưu tiên `source === "teacher"` trước `"ai"`, lấy tối đa `10` mục, map `{ category, quote: clipText(quote, 120), correction: clipText(correction, 120), explanation: clipText(explanation, 180) }`.
     - `speakingIdeaSuggestions`: ưu tiên `source === "teacher"` trước `"ai"`, lấy tối đa `5` mục, map `{ category, title: clipText(title, 100), suggestion: clipText(suggestion, 220) }`.

4. **`apps/server/src/lib/comment-suggestion/openai-suggester.ts` (`buildGradingUserPrompt`):**
   - Cập nhật nhánh `if (ctx.skill === "speaking")`:
     - **Nếu có `ctx.speakingTranscriptExcerpt`:**
       - Bỏ câu fallback `"AI không nghe audio trực tiếp..."`.
       - Nạp `- Transcript bài nói của học viên:\n  ${ctx.speakingTranscriptExcerpt}`.
       - Nếu `ctx.speakingGrammarIssues?.length`: nạp danh sách lỗi (ghi chú `"[category] \"quote\" → \"correction\" (explanation)"`).
       - Nếu `ctx.speakingIdeaSuggestions?.length`: nạp danh sách gợi ý mở rộng ý (`"[category] title: suggestion"`).
       - Giữ dòng lưu ý ngắn: `"Lưu ý: AI phân tích dựa trên transcript văn bản (không đánh giá ngữ điệu/âm sắc trực tiếp từ audio)."`
     - **Nếu chưa có `ctx.speakingTranscriptExcerpt`:** giữ nguyên fallback hiện tại (`học viên đã nộp bản ghi âm/video (AI không nghe audio trực tiếp, bám sát điểm và ghi chú của giáo viên)` hoặc `chưa có file ghi âm`).

### 3.5. Dây nối Dependency Injection (DI Wiring)

| File | Thay đổi cần thực hiện ở Đợt 2 |
| :--- | :--- |
| `apps/server/src/app.ts` | Thêm `getSpeakingTranscriptAnalyzer?(): SpeakingTranscriptAnalyzer \| undefined;`, `speakingAnalysisRateLimiter?: SpeakingAnalysisRateLimiter;`, `speakingAnalysisRetryCooldownMs?: number;` vào `AppDeps`. Re-export types/factory cần cho E2E nếu cần. |
| `apps/server/src/index.ts` | Khai báo biến memoized `let speakingTranscriptAnalyzer: SpeakingTranscriptAnalyzer \| null \| undefined;` và truyền `getSpeakingTranscriptAnalyzer: () => { speakingTranscriptAnalyzer ??= createSpeakingTranscriptAnalyzer(env) ?? null; return speakingTranscriptAnalyzer ?? undefined; }` vào `buildApp(...)`. |
| `apps/server/src/routes/kernel.ts` | Khởi tạo `speakingAnalysisRateLimiter` (tương tự `commentSuggestionRateLimiter`) và truyền deps sang `gradingRoutes(deps, { commentSuggestionRateLimiter, speakingAnalysisRateLimiter })`. |
| `apps/server/src/routes/student.ts` | Thêm `getSpeakingTranscriptAnalyzer` vào `StudentRouteDeps`, gọi `triggerSpeakingAnalysisOnSubmit` sau `flipped.length > 0` khi `header.skill === "speaking"` và `attempt.mediaKey !== null`. |
| `apps/server/src/routes/grading.ts` | Nhận `getSpeakingTranscriptAnalyzer`, `speakingAnalysisRateLimiter`, `speakingAnalysisRetryCooldownMs`; gắn vào `GET /:attemptId`, `POST /:attemptId/speaking-analysis`, `PATCH /:attemptId/speaking-analysis`, `POST /:attemptId/suggest-comment`. |
| `apps/server/package.json` | Export thêm `"./lib/speaking-analysis/fake-analyzer": "./src/lib/speaking-analysis/fake-analyzer.ts"` và `"./lib/comment-suggestion/fake-comment-suggester": "./src/lib/comment-suggestion/fake-comment-suggester.ts"` để `apps/e2e/src/boot.ts` import hợp lệ. |
| `apps/web/src/lib/repos/grading.ts` | Thêm `triggerSpeakingAnalysis(attemptId, input)` (`POST`) và `patchSpeakingAnalysis(attemptId, input)` (`PATCH`) dùng `gradingFetch` + Zod parse `speakingTranscriptAnalysisViewSchema`. |

---

## 4. Bảo mật, Quyền riêng tư & Hiệu năng

### 4.1. Phân quyền (RBAC) & Kiểm soát truy cập
| Vai trò | `GET /grading/:id` | `POST .../speaking-analysis` | `PATCH .../speaking-analysis` | `POST .../suggest-comment` | `POST /grade` | `GET /student/attempts/:id/*` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `owner` / `admin` / `teacher` / `class_teacher` | Cho phép | Cho phép (`canReviewGrade`) | Cho phép (`canReviewGrade`) | Cho phép (`canReviewGrade`) | Cho phép (`canPublishGrade`) | 403 (`bootstrapMiddleware`) |
| `ta` (Trợ giảng) | Cho phép | Cho phép (`canReviewGrade`) | Cho phép (`canReviewGrade`) | Cho phép (`canReviewGrade`) | **403** (`canPublishGrade`) | 403 |
| `student` (Học viên) | **403** | **403** | **403** | **403** | **403** | Chỉ xem `media`, `grade` khi đã chốt |
| Org khác (cùng role teacher) | **404** (IDOR guard) | **404** (IDOR guard) | **404** (IDOR guard) | **404** (IDOR guard) | **404** (IDOR guard) | **404** / **403** |

### 4.2. Phòng chống IDOR & Rò rỉ dữ liệu học viên (BR-001)
- **IDOR theo `orgId`:** Mọi truy vấn vào `speaking_transcript_analysis` (đọc, CAS cập nhật, patch, retrigger) đều bắt buộc lọc `and(eq(speakingTranscriptAnalysis.attemptId, attemptId), eq(speakingTranscriptAnalysis.orgId, ctx.orgId))` và luôn đi qua `loadGradableAttempt(db, attemptId, orgId)` đã kiểm `quizAttempt.orgId = orgId` + `student.orgId = orgId`.
- **Ranh giới hiển thị (BR-001):**
  - `apps/server/src/routes/student.ts` (bao gồm `GET /attempts/:attemptId/summary` và `GET /attempts/:attemptId/detail`) **tuyệt đối không query và không trả** `speakingAnalysis`, `transcript`, `grammarIssues`, `ideaSuggestions` hay bất kỳ trạng thái/lỗi AI Speaking nào (cả trước lẫn sau khi giáo viên chấm điểm).
  - Trong trường hợp bài Speaking được giáo viên chọn lọc nhận xét qua `POST /suggest-comment`, học viên chỉ nhìn thấy `grade.feedback` cuối cùng sau khi giáo viên có quyền `canPublishGrade` bấm "Chốt trả bài" (`POST /grade`).

### 4.3. Zero-PII, Logging & CSRF/XSS
- **Zero-PII gửi lên OpenAI:**
  - Payload gửi `/audio/transcriptions` dùng tên file cố định `speaking.<ext>` (tuyệt đối không gửi `mediaName`).
  - Payload gửi `/responses` chỉ chứa tên bài tập, loại đề/prompt/cue card/word bank, thang điểm và transcript — **không chứa** `studentId`, `studentName`, `email`, `phone`, `className` (tránh trường hợp tên lớp có chứa tên học viên 1-1), hay `attemptId`.
  - Lưu ý đánh đổi của Responses API background mode: OpenAI yêu cầu `store: true` khi dùng `background: true`; vì vậy kiểm soát Zero-PII đầu vào là bắt buộc để dữ liệu lưu tạm trên job OpenAI không định danh được học viên hay tổ chức nào. Riêng `POST /suggest-comment` tiếp tục dùng `store: false`.
- **Logging an toàn:** Mọi `console.warn` / `console.error` chỉ ghi `attemptId` + mã lỗi chuẩn (`SpeakingAnalysisErrorCode`) + HTTP status; hủy đọc body lỗi HTTP upstream (`await res.body?.cancel().catch(() => {})`); tuyệt đối không log `OPENAI_API_KEY`, raw response body, nội dung `transcript` hoặc bytes media.
- **CSRF & XSS:**
  - `POST` và `PATCH` nằm dưới `kernel.ts`, tự động hưởng Origin allowlist check (SameSite=None cookie defense) và `Content-Type: application/json` cho `POST`.
  - Frontend render `transcript`, `quote`, `correction`, `explanation`, `title`, `suggestion`, `samplePhrase` hoàn toàn qua JSX text nodes, không dùng `dangerouslySetInnerHTML`, kết hợp sanitizer phía server strip HTML tags/URL ngoài khi parse JSON từ LLM.

### 4.4. Hiệu năng & Giới hạn tài nguyên Workers / D1
- **Bảo vệ RAM Worker:** Chặn sớm `mediaSize > 25 MB` trước khi đọc stream R2; hủy stream ngay khi MIME không hợp lệ hoặc vượt size.
- **Không ảnh hưởng hàng chờ chấm (`GET /api/grading`):** Không join `speaking_transcript_analysis` vào `loadGradingQueue`; chỉ tải 1 dòng theo PK `attempt_id` ở màn chi tiết `GET /api/grading/:attemptId`.
- **Giới hạn kích thước dòng D1:** Tổng dung lượng tối đa 1 row `speaking_transcript_analysis` được chặn cứng ở mức ~70–80 KB (`transcript ≤ 20 KB`, `grammarIssues ≤ 40` mục × ~1.2 KB, `ideaSuggestions ≤ 12` mục × ~1.1 KB), rất an toàn dưới trần `1 MB`/row của SQLite/D1.
- **Không chạy nền dư thừa:** Polling ở frontend tự dừng khi `status` sang `ready` hoặc `failed`, hoặc quá `60` chu kỳ (~3 phút), tránh giữ request định kỳ vô hạn.

---

## 5. Fake Adapter cho E2E/Test & Test Plan chi tiết

### 5.1. Thiết kế Fake Adapter (`apps/server/src/lib/speaking-analysis/fake-analyzer.ts`)
Thiết kế tương tự `createFakePlacementAiGrader` + `createFakeQuizExplanationGenerator`, chạy 100% offline và deterministic:

```ts
export const FAKE_SPEAKING_TRANSCRIPT =
	"In my free time, I really enjoy go to the coffee shop with my friends. Yesterday we talk about our favorite travel plans and share many stories.";
```
- Mặc định `poll` trả 2 lỗi ngữ pháp khớp chính xác trong `FAKE_SPEAKING_TRANSCRIPT` (`"go"` → `"going"`, category `"grammar"`; `"talk"` → `"talked"`, category `"grammar"`) và 2 gợi ý mở rộng ý (`category: "expand"`, `"Thêm lý do và cảm xúc cá nhân"`; `category: "vocabulary"`, `"Nâng cấp cụm từ miêu tả hoạt động"`, kèm `samplePhrase` tiếng Anh và `targetQuote: "our favorite travel plans"`).
- **Options & Runtime Controls cho Test/E2E:**
  - `FakeSpeakingAnalyzerOptions`: `transcript?`, `transcribeError?`, `failStart?`, `failPoll?`, `transientPoll?`, `pendingPolls?`, `delayMs?`, `signals?`, `calls?: { transcribe: number; start: number; poll: number }`.
  - Hỗ trợ `setRuntimeConfig(patch)` trên instance dùng trong `apps/e2e/src/boot.ts` (và reset về mặc định trong `beforeEach`/`afterEach` của spec E2E).

### 5.2. Tích hợp `apps/e2e/src/boot.ts`
- Import `createFakeSpeakingAnalyzer` từ `"server/lib/speaking-analysis/fake-analyzer"` và `createFakeCommentSuggester` từ `"server/lib/comment-suggestion/fake-comment-suggester"`.
- Truyền vào `buildApp(...)`:
  - `getSpeakingTranscriptAnalyzer: () => fakeSpeakingAnalyzer`
  - `getCommentSuggester: () => fakeCommentSuggester` (giúp E2E kiểm thử được toàn trình `suggest-comment` có nạp transcript mà không cần `OPENAI_API_KEY`)
  - `speakingAnalysisRetryCooldownMs: 0` (tránh phải đợi 30s cooldown khi test nút "Phân tích lại" trong E2E)
- Bổ sung 1 endpoint loopback-only (`if (!isLoopbackRequest(c)) return 403`) `POST /__e2e/speaking-analysis` trong `boot.ts` để spec E2E có thể giả lập kịch bản lỗi LLM (`{ failStart: true }` / `{ failPoll: true }` / `{ pendingPolls: 1 }` / `{ reset: true }`) mà vẫn upload audio thật có magic bytes hợp lệ.

### 5.3. Test Plan Chi tiết

#### Nhóm 1: Migration & Schema Readiness Test
- **File:** `apps/server/src/speaking-transcript-analysis-migration.test.ts` (theo mẫu `dictionary-vi-entry-migration.test.ts`).
- **Cases:**
  1. Kiểm tra `_journal.json` có entry `idx: 134`, `tag: "0134_speaking_transcript_analysis"`, `when > entry133.when`.
  2. Kiểm tra `0134_snapshot.json` nối đúng `prevId` tới `0133_snapshot.json` (`7f9cbe61-7ef9-4514-ac67-4b723362c256`).
  3. Chạy toàn bộ migration `0000` → `0134` trên SQLite `:memory:`, kiểm tra `PRAGMA table_info('speaking_transcript_analysis')` đủ đúng 15 cột và index `speaking_transcript_analysis_org_status_idx`.
  4. Kiểm tra FK `ON DELETE CASCADE` khi xóa `quiz_attempt` hoặc `organization`.
  5. Kiểm tra `readinessRoute` (`/readyz`) trả `200 { ok: true }` trên DB đã migrate `0134`, và trả `503` nếu thiếu bảng/cột.

#### Nhóm 2: Unit Tests (Pure Logic, OpenAI Adapter, Service, Rate Limiter)
- **`packages/api/src/lib/speaking-analysis.test.ts`:**
  - `locateSpeakingGrammarIssues`: exact match, case-insensitive fallback, bỏ qua trùng lặp/overlap (`taken`), Unicode chữ hoa có độ dài lệch không bị lệch offset, item không khớp giữ `start: null, end: null` ở cuối, sort đúng theo `start`.
  - `segmentSpeakingTranscript`: tách văn bản + đánh số 1-based, an toàn trước span sai biên/overlap.
  - Validate Zod `speakingTranscriptAnalysisViewSchema`, `speakingAnalysisPatchInputSchema`, `speakingAnalysisTriggerInputSchema`.
- **`apps/server/src/lib/speaking-analysis/openai-analyzer.test.ts`:**
  - `createSpeakingTranscriptAnalyzer` trả `undefined` khi thiếu/rỗng `OPENAI_API_KEY` (không phụ thuộc `AI_ENABLED`); dùng model mặc định `gpt-4o-transcribe` & `gpt-6-luna` và override theo env.
  - `transcribe`: gửi `FormData` với filename ẩn danh `speaking.<ext>`, `language=en`, `response_format=json`; map HTTP error/timeout/empty text đúng mã lỗi, không đọc/log body lỗi.
  - `startAnalysis`: gửi `POST /v1/responses` với `background: true, store: true` và JSON schema `strict: true` gồm cả `grammarIssues` & `ideaSuggestions`; truyền đúng prompt context (prompt, cue card, wordBank, gradingScale `ielts` & `communication_100`).
  - `poll`: xử lý `queued`/`in_progress` → `pending`; `429`/`5xx`/timeout → `pending { transient: true }`; `400`/`404`/`failed`/`incomplete`/JSON sai → `error`; `completed` → parse + normalize + locate offset.
- **`apps/server/src/lib/speaking-analysis/service.test.ts`:**
  - Kiểm tra 3 tầng media guard: thiếu store/key → `MEDIA_MISSING`; `mediaSize > 25MB` (chưa gọi `store.get`) → `MEDIA_TOO_LARGE`; `video/quicktime` (`.mov`) → `UNSUPPORTED_MEDIA` + stream đã bị cancel; `object.size > 25MB` → `MEDIA_TOO_LARGE` + stream đã bị cancel.
  - Kiểm tra bảo toàn `transcript`: STT xong lưu `status='transcribed'` ngay trước khi `startAnalysis` chạy; nếu `startAnalysis` hoặc `poll` lỗi, `status='failed'` nhưng `transcript` & `word_count` vẫn giữ nguyên.
  - Kiểm tra fencing `started_at` CAS: lượt chạy cũ hoàn tất trễ sau khi lượt mới đã claim bị bỏ qua.
  - Kiểm tra 3 ngưỡng timeout trong `finalizeSpeakingAnalysis`: `missing ai_response_id > 90s`, `stale > 15m`, `hardTimeout > 2h`.
  - Kiểm tra `reanalyze` (không gọi lại R2/`transcribe`, giữ bản cũ tới khi job mới xong) vs `full` (chạy lại STT và reset JSON lỗi/gợi ý cũ).
- **`apps/server/src/lib/speaking-analysis/rate-limit.test.ts`:**
  - Giới hạn 5 req/phút/user và 10 req/giờ/attempt; request bị chặn 429 không trừ quota; cửa sổ trượt hết hạn cho phép gọi lại.

#### Nhóm 3: Integration / Route Tests (`apps/server/src/routes/`)
- **`apps/server/src/routes/grading-speaking-analysis.test.ts`** (SQLite `:memory:` với migrations thật):
  1. Auto-trigger khi học viên submit bài Speaking `mode='assignment'` và `mode='practice'` có `mediaKey !== null`; bài không có `mediaKey` hoặc Writing không trigger; double-submit không tạo job trùng; thiếu `OPENAI_API_KEY` không tạo row `failed`.
  2. `GET /api/grading/:attemptId`: bài Speaking cũ chưa từng phân tích được auto-trigger idempotent (khi `autoAnalyze !== "0"`); bài đang `transcribed` tự động finalize thành `ready` khi poll OpenAI xong; bài `writing` không chứa key `speakingAnalysis`.
  3. `POST /api/grading/:attemptId/speaking-analysis`: kiểm tra đủ mã `202`, `400 SKILL_NOT_SPEAKING`, `409 SPEAKING_ANALYSIS_NO_MEDIA`, `503 SPEAKING_ANALYSIS_DISABLED`, `409 SPEAKING_ANALYSIS_IN_PROGRESS`, `429` cooldown 30s & rate-limit; test cả `mode: "reanalyze"` lẫn `mode: "full"`.
  4. `PATCH /api/grading/:attemptId/speaking-analysis`: thêm/sửa/xóa `grammarIssues` & `ideaSuggestions` ở `status='ready'` và `status='failed'` (có transcript); chặn `409 SPEAKING_ANALYSIS_IN_PROGRESS`, `409 SPEAKING_ANALYSIS_NO_TRANSCRIPT`, `400 INVALID_SPAN` (lệch quote), `409 OVERLAP`, `400` trùng ID / vượt max items; xác minh `ai_grading_draft.version` không bị tăng.
  5. RBAC & IDOR: `ta` được `GET`/`POST`/`PATCH` (`canReviewGrade`) nhưng vẫn bị `403` ở `POST /grade` (`canPublishGrade`); org khác nhận `404` trên mọi endpoint.
  6. **BR-001 Leak Test:** Gọi `GET /api/student/attempts/:attemptId/summary` và `GET /api/student/attempts/:attemptId/detail` (trước và sau khi giáo viên chấm điểm) với bài Speaking đã có `speakingAnalysis` `ready` → khẳng định response text không chứa `transcript`, `grammarIssues`, `ideaSuggestions`, `speakingAnalysis` hay nội dung lỗi/gợi ý đã chỉnh.
- **Mở rộng `apps/server/src/routes/comment-suggestion.test.ts`:**
  - Bài Speaking đã có `speaking_transcript_analysis` (gồm highlight/gợi ý AI và chỉnh sửa của GV) gọi `POST /api/grading/:attemptId/suggest-comment`: kiểm tra `context` truyền cho `CommentSuggester` có `speakingTranscriptExcerpt`, ưu tiên mục `source="teacher"`, không còn chuỗi fallback `"AI không nghe audio trực tiếp"`, **0 PII**, và **zero DB mutation** (kể cả khi bản ghi đang `transcribed` có `ai_response_id` sẵn sàng poll, `suggest-comment` cũng không gọi `poll`/`UPDATE`).
  - Bài Speaking chưa có transcript vẫn dùng fallback an toàn cũ.

#### Nhóm 4: Frontend Component & Route Tests (`apps/web/`)
- **`apps/web/src/components/grading/speaking-transcript-panel.test.tsx`:**
  - Hiển thị đủ 4 trạng thái: đang tạo transcript (`processing`), đã có transcript đang phân tích gợi ý (`transcribed`), hoàn tất (`ready`), lỗi kèm transcript (`failed` có transcript) và lỗi không có transcript (`failed` rỗng).
  - Render highlight inline trên transcript, click highlight đối chiếu thẻ lỗi, chọn văn bản để thêm lỗi ngữ pháp thủ công, chỉnh sửa/xóa lỗi và gợi ý mở rộng ý, thông báo lỗi overlap/quá độ dài tiếng Việt.
  - Kiểm tra cả 2 thang điểm `ielts` và `communication_100` đều hiển thị panel.
- **Mở rộng `apps/web/src/routes/_auth/grading/` tests:**
  - Khi `speakingAnalysis` chuyển `processing → transcribed → ready` qua polling, `<GradeForm>` đang nhập dở điểm/nhận xét **không bị remount**, `useGradingAutoSave` không mất dữ liệu đang gõ và không phát sinh `409 E-011`.

#### Nhóm 5: E2E Spec lẻ (`apps/e2e/specs/teacher-speaking-transcript.spec.ts`)
- Chạy độc lập bằng lệnh tiêu chuẩn theo `AGENTS.md`:
  ```bash
  E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 \
    pnpm --filter e2e e2e apps/e2e/specs/teacher-speaking-transcript.spec.ts
  ```
- **6 kịch bản serial trong spec:**
  1. **Nộp bài Speaking & BR-001:** Học viên tải file `.webm`/`.mp3` hợp lệ lên bài Speaking và nộp bài; kiểm tra trên Portal học viên & API `/api/student/attempts/:id/detail` không lộ bất kỳ dữ liệu transcript/highlight/gợi ý nào.
  2. **Hiển thị tự động trên `/grading/$attemptId`:** Giáo viên (và TA ở org có TA) mở trang chấm bài → thấy `FAKE_SPEAKING_TRANSCRIPT`, số từ, 2 thẻ highlight ngữ pháp tô màu đúng vị trí, và 2 thẻ gợi ý mở rộng ý.
  3. **Chỉnh sửa/Thêm thủ công & Cô lập Auto-save:** Giáo viên sửa điểm/nhận xét trên `GradeForm` (đang auto-save `ai_grading_draft`) rồi bôi đen từ mới trên transcript để thêm lỗi ngữ pháp + thêm 1 gợi ý mở rộng ý → `PATCH /speaking-analysis` thành công, F5 tải lại vẫn giữ nguyên, và sau đó bấm "Chốt trả bài" không dính `409 E-011`.
  4. **Tích hợp Gợi ý nhận xét AI (`#1180`):** Bấm nút "Gợi ý nhận xét AI" trên `GradeForm` → kiểm tra request/UI nhận gợi ý phản ánh ngữ cảnh transcript mà không mutate bảng `speaking_transcript_analysis` hay `quiz_attempt`.
  5. **Lỗi bước LLM bảo toàn Transcript & Phân tích lại:** Gọi `POST /__e2e/speaking-analysis` bật `failPoll: true`, mở bài Speaking mới hoặc bấm "Phân tích lại" (`full`) → UI báo lỗi phân tích gợi ý nhưng vẫn hiển thị đầy đủ transcript & cho phép highlight thủ công; sau đó tắt `failPoll` và bấm "Phân tích lại" (`reanalyze`) → chuyển `ready`.
  6. **Responsive & Accessibility:** Kiểm tra 3 viewport (`1440x900`, `768x1024`, `375x812`) không tràn ngang và thao tác keyboard focus qua tab/phím trên panel transcript.

---

## 6. Lưu ý Cạm bẫy Triển khai (Implementation Pitfalls)

1. **Quên `0134_snapshot.json` hoặc sai số cột/index:** `/readyz` sẽ trả `503` sau deploy vì `REQUIRED_COLUMN_TOTAL` và `REQUIRED_OBJECTS` tự động derive từ `packages/db/src/schema/index.ts`.
2. **Import `@cloudflare/workers-types` hoặc `cloudflare:workers` trong `analyzer.ts` / `service.ts`:** Sẽ làm `apps/e2e` fail `check-types` khi import `server/app`. Phải giữ toàn bộ `lib/speaking-analysis/*` thuần TypeScript + Web Fetch/Streams API.
3. **Thiếu `exports` trong `apps/server/package.json`:** `apps/e2e/src/boot.ts` import package `"server"` qua `exports` map; nếu quên khai báo `./lib/speaking-analysis/fake-analyzer` và `./lib/comment-suggestion/fake-comment-suggester`, TypeScript/tsx sẽ báo lỗi không tìm thấy module.
4. **File `.mov` (`video/quicktime`) và file 25–50 MB:** `QUIZ_MEDIA_TYPES` cho phép `.mov` và `QUIZ_MEDIA_MAX_BYTES` là 50 MB, nhưng OpenAI STT chỉ hỗ trợ `audio/*`, `video/webm`, `video/mp4` và giới hạn `25 MB`. Bắt buộc check `mediaSize > 25 MB` trước `store.get()` và hủy stream ngay khi vượt ngưỡng hoặc sai MIME.
5. **Gửi `attempt.mediaName` lên OpenAI:** Tên file gốc do học viên upload có thể chứa họ tên/PII; luôn thay bằng `speaking.<ext>`.
6. **Gắn `speakingAnalysis` vào `formKey` hoặc payload `useGradingAutoSave`:** Làm remount `GradeForm` khi polling hoàn tất hoặc gây xung đột `409 E-011` giả tạo với `ai_grading_draft`.
7. **Gọi `finalize` hoặc `autoTrigger` trong `POST /suggest-comment`:** Vi phạm nguyên tắc zero DB mutation của `#1180`; endpoint này chỉ được gọi `loadSpeakingAnalysis` (pure `SELECT`).
8. **Chặn `GET /api/grading` hàng chờ hoặc làm vỡ `.strict()` trên Writing:** Không join bảng mới vào `loadGradingQueue` và không gửi key `speakingAnalysis` trong JSON response của bài `writing`.
