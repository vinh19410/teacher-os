# Technical Specification — Nộp Nhiều File Bài Nói Speaking (Tối đa 10 file × 50 MB)

- **Worktree:** `/data/projects/teacher-os-feat-speaking-multi-upload`
- **Nhánh:** `feat/speaking-multi-upload` (tách từ `origin/develop` @ `6e964515`)
- **Ngày lập:** `2026-12-17`
- **System Architect:** `Khoa (System Architect)`
- **Yêu cầu gốc:** *"Nộp speaking bây giờ sẽ cho phép học viên upload nhiều file 1 lượt (giới hạn 10 file) mỗi file tối đa 50 mb"*.
- **Phạm vi:** Áp dụng cho **mọi bài tập Speaking** trên hệ thống gồm bài giao lớp (`mode = "assignment"`, cả thang IELTS và Giao tiếp `communication_100`) và bài tự luyện (`mode = "practice"`), trên cả cổng học viên (`apps/student`: màn làm bài Take, màn kết quả Summary) và cổng giáo viên (`apps/web`: màn chấm bài `/grading/$attemptId`, Speaking Transcript Analysis & AI Grading).
- **Ngoài phạm vi (giữ nguyên 100%):** Vocab audio (`QUIZ_MEDIA_MAX_BYTES = 50 MB`, 1 file), Library Listening audio (`50 MB`), Materials (`materials`), Placement Test Speaking (`PLACEMENT_SPEAKING_MEDIA_MAX_BYTES = 50 MB`, 1 file), Recording Zoom, và Grading Feedback Audio (`15 MB`, 1 file).

---

## 1. Tóm tắt Quyết định Kiến trúc (ADR)

### ADR-001: Chuẩn hóa bảng con `quiz_attempt_media` kết hợp Dual-Read / Dual-Write Mirror vào `quiz_attempt.media_*`
- **Bối cảnh:** Bảng `quiz_attempt` (`packages/db/src/schema/quiz-attempt.ts`) hiện chỉ lưu 1 file qua 5 cột (`media_key`, `media_name`, `media_type`, `media_size`, `media_uploaded_at`). Nhiều query hiện hữu (`isNotNull(quizAttempt.mediaKey)`, `loaded.row.mediaKey !== null`), các fixture test raw DB (`apps/e2e/src/boot.ts`, `apps/server/src/lib/speaking-analysis/service.test.ts`, `apps/server/src/routes/grading-speaking-analysis.test.ts`), và cửa sổ rolling deploy (`serverWorker` trước `lmsWorker`) phụ thuộc trực tiếp vào 5 cột này.
- **Quyết định:**
  1. Tạo bảng mới `quiz_attempt_media` (`1..10` dòng/attempt) với cột `position` tăng đơn điệu (`COALESCE(MAX(position), 0) + 1`, `UNIQUE(attempt_id, position)`). **Không re-index `position`** khi xóa file ở giữa để tránh race condition cập nhật lại vị trí và đảm bảo thứ tự hiển thị giữ nguyên tính ổn định.
  2. Backfill toàn bộ dữ liệu cũ trong migration `0138` với ID tất định `'qam_' || qa.id` và `position = 1`.
  3. Duy trì bất biến **Dual-Write Mirror**: mọi thao tác ghi (`POST`, `PUT`, `DELETE`, và server legacy video auto-replacement) cập nhật nguyên tử trong cùng 1 `db.batch` sao cho 5 cột `quiz_attempt.media_*` luôn phản chiếu file đầu tiên (`ORDER BY position ASC, uploaded_at ASC, id ASC LIMIT 1`) hoặc `NULL` khi còn 0 file.
  4. Duy trì **Dual-Read Fallback**: helper dùng chung `loadAttemptMediaList` đọc `quiz_attempt_media`; nếu bảng con rỗng nhưng `quiz_attempt.media_key` khác `NULL` (trường hợp deploy-skew hoặc test seed trực tiếp `quiz_attempt`), tổng hợp phần tử ảo dùng đúng ID tất định `'qam_' || attempt.id`. Mọi write-path (`POST`, `DELETE`) chạy Statement 0 idempotent để promote dòng legacy này vào `quiz_attempt_media` trước khi thao tác.
- **Hệ quả:**
  - 100% bài cũ, raw test fixtures, query kiểm tra `isNotNull(quizAttempt.mediaKey)` và route legacy giữ tương thích tuyệt đối mà không cần sửa đồng loạt mọi test cũ.

### ADR-002: Nâng trần audio Speaking lên 50 MB & Tách bạch trần OpenAI STT 25 MB; Giữ nguyên trần Video 200 MB kèm tách video tuần tự (`concurrency = 1`)
- **Bối cảnh:** Hiện tại `apps/server/src/lib/speaking-analysis/media.ts:20` gán trực tiếp `SPEAKING_ANALYSIS_AUDIO_MAX_BYTES = SPEAKING_AUDIO_MAX_BYTES`. Nếu nâng `SPEAKING_AUDIO_MAX_BYTES` lên `50 MB` mà không tách hằng số, server sẽ cố buffer tới `50 MB` vào RAM isolate Cloudflare Workers (nguy cơ OOM ở ngưỡng ~128 MB RAM) và gửi vượt quá giới hạn cứng `25 MB` (`26,214,400` bytes) của OpenAI `/v1/audio/transcriptions`.
- **Quyết định:**
  1. Thêm `SPEAKING_MEDIA_MAX_FILES = 10` trong `packages/api/src/contracts.ts`.
  2. Nâng `SPEAKING_AUDIO_MAX_BYTES` từ `25 * 1024 * 1024` lên `50 * 1024 * 1024` (`50 MB`, an toàn dưới trần `100 MB` request body của Cloudflare Workers Free/Pro).
  3. Tách hằng số mới `SPEAKING_STT_MAX_BYTES = 25 * 1024 * 1024` (`25 MB`) trong `packages/api/src/contracts.ts` và gán `SPEAKING_ANALYSIS_AUDIO_MAX_BYTES = SPEAKING_STT_MAX_BYTES`.
  4. **Giữ nguyên** `QUIZ_MEDIA_MAX_BYTES = 50 MB`, `SPEAKING_VIDEO_INPUT_MAX_BYTES = 200 MB`, và `SPEAKING_VIDEO_WEBAUDIO_FALLBACK_MAX_BYTES = 100 MB`: video quay điện thoại 1080p/4K thường nặng `60–180 MB` trong khi track audio trích xuất bên trong chỉ nặng `2–10 MB`; hạ trần video đầu vào xuống `50 MB` sẽ gây hồi quy trực tiếp tính năng `#1294`.
  5. Để bảo vệ RAM tab trình duyệt di động (iOS Safari thường giới hạn ~300–500 MB/tab) khi học viên chọn nhiều video cùng lúc, bước tách audio trên trình duyệt chạy **tuần tự nghiêm ngặt (`SPEAKING_VIDEO_EXTRACT_CONCURRENCY = 1`)**, tách xong giải phóng ngay reference `File` video gốc rồi mới đẩy file audio kết quả sang hàng đợi upload song song (`SPEAKING_UPLOAD_CONCURRENCY = 2`).
- **Hệ quả:** Học viên nộp được tối đa 10 file audio `<= 50 MB/file` hoặc video `<= 200 MB/file` (sau tách `<= 50 MB`) mà không làm sập tab trình duyệt hay vượt giới hạn Worker.

### ADR-003: Zero-Downtime Deploy-Skew Safety với Zod `.strict()` bằng cơ chế Hybrid Opt-In (`?mediaV=2`)
- **Bối cảnh:** Theo pipeline `packages/infra/alchemy.run.ts` và `.github/workflows/deploy.yml`, thứ tự triển khai gồm: D1 migration `0138` → `serverWorker` → `lmsWorker` (SPA hợp nhất Teacher + Student). Tất cả các schema wire `studentQuizDetailSchema`, `quizAttemptSummarySchema`, `quizAttemptDetailSchema`, `teacherSubmissionSchema` và `quizAttemptMediaSchema` trong `packages/api/src/contracts.ts` đều dùng `.strict()`. Nếu server mới trả key lạ cho SPA cũ đang mở trong trình duyệt, Zod `.strict()` sẽ throw `Unrecognized key`.
- **Quyết định:**
  1. **Tuyệt đối không sửa** `quizAttemptMediaSchema` (giữ nguyên 4 key `{ name, type, size, uploadedAt }` `.strict()`).
  2. Định nghĩa schema mới `quizAttemptMediaItemSchema` (`.strict()`: `{ id, position, name, type, size, uploadedAt }`) và bổ sung trường `.optional()` `mediaItems: z.array(quizAttemptMediaItemSchema).max(SPEAKING_MEDIA_MAX_FILES).optional()` lên `StudentQuizDetail.attempt`, `QuizAttemptSummary`, `QuizAttemptDetail` (kế thừa từ summary), và `TeacherSubmission`.
  3. **Quy tắc serialize phía server:** trên `GET` detail/summary/submission, server **chỉ gắn key `mediaItems`** khi `skill === "speaking"` **VÀ** `(c.req.query("mediaV") === "2" || items.length > 1)`. Khi client chưa gửi `?mediaV=2` và `items.length <= 1`, server bỏ hẳn key `mediaItems` khỏi JSON response → **0% lỗi `Unrecognized key`** cho mọi tab SPA cũ trên 100% bài Reading/Listening/Writing và 100% bài Speaking 0–1 file.
  4. Client mới (`apps/student`, `apps/web`) chủ động gửi query `?mediaV=2` trên các request GET và luôn đọc danh sách qua helper `resolveAttemptMediaItems(source)` (fallback `[media]` có id tổng hợp nếu gặp server cũ trong reverse-skew).
  5. Giữ nguyên route legacy `PUT /DELETE /GET .../media` phục vụ tab SPA cũ trong suốt cửa sổ rolling deploy.
- **Hệ quả:** Đạt zero-downtime 2 chiều trong toàn bộ quá trình rolling deploy mà vẫn dùng `.strict()` kiểm soát chặt hợp đồng API.

### ADR-004: Chống Race Condition Vượt Trần 10 File trên D1 bằng Conditional `INSERT ... SELECT` + `db.batch` + Xóa Bù R2
- **Bối cảnh:** Cloudflare D1 không hỗ trợ multi-statement interactive transaction (`BEGIN ... COMMIT` qua nhiều round-trip). Khi client upload song song 2 luồng hoặc học viên mở 2 tab upload đồng thời tại mốc đang có 9 file, logic đọc-rồi-ghi (`SELECT COUNT` rồi `INSERT`) sẽ để lọt file thứ 11–12 vào DB và R2.
- **Quyết định:** Áp dụng đúng idiom đã kiểm chứng trên D1 của repo (`apps/server/src/lib/payments/record-manual-payment.ts` — Drizzle `db.insert(...).select(db.select(...).from(quizAttempt).where(...)).returning(...)` bên trong `db.batch`):
  1. Fast-fail trước khi đọc body stream/ghi R2: đếm số file hiện có; nếu `>= 10` → hủy stream và trả ngay `409 MEDIA_LIMIT_EXCEEDED`.
  2. Sau khi `peekStream(64)` kiểm magic bytes và `store.put` hoàn tất vào object key mới (`quiz-media/<orgId>/<attemptId>/<uuid>`), chạy **1 `db.batch` gồm 3 câu nguyên tử**:
     - **Stmt 0:** Promote legacy `quiz_attempt.media_*` sang `quiz_attempt_media` (`id = 'qam_' || qa.id`, `position = 1`, `onConflictDoNothing()`) nếu bảng con chưa có dòng nào.
     - **Stmt 1:** Typed Drizzle `db.insert(quizAttemptMedia).select(...)` từ `quiz_attempt` với đầy đủ predicate trong cùng 1 câu lệnh: `ownedAttempt`, `status = 'in_progress'`, `activeAssignmentAccessGuard`, và `(SELECT COUNT(*) FROM quiz_attempt_media m WHERE m.attempt_id = quiz_attempt.id) < 10`, tính `position = COALESCE((SELECT MAX(m.position) FROM quiz_attempt_media m WHERE m.attempt_id = quiz_attempt.id), 0) + 1`, trả `.returning(...)`.
     - **Stmt 2:** Đồng bộ idempotent mirror `quiz_attempt.media_*` theo dòng `ORDER BY position ASC, uploaded_at ASC, id ASC LIMIT 1` khi attempt đang `in_progress` và có dòng trong `quiz_attempt_media`.
  3. Nếu Stmt 1 trả về `0` dòng (thua race vượt trần 10, attempt vừa `submitted`, hoặc mất quyền truy cập) → gọi ngay `inBackground("discard new object", () => store.delete(newKey))`, đọc lại để phân biệt `404` / `409 ATTEMPT_SUBMITTED` / `409 MEDIA_LIMIT_EXCEEDED`.
  4. **Lưu ý kỹ thuật Drizzle D1:** tuyệt đối không đưa raw `sql\`INSERT ...\`` vào `db.batch` vì `drizzle-orm/d1` không prepare được `SQLiteRaw` trong batch (precedent `class-assignment-service.ts:1679`); phải dùng typed `db.insert(...).select(db.select(...))` + `.returning()`.
- **Hệ quả:** Bất biến `COUNT(quiz_attempt_media) <= 10` và `status = 'in_progress'` được bảo toàn tuyệt đối ở mức SQLite atomic statement, không bao giờ để lại object R2 mồ côi khi thua race.

### ADR-005: Xử lý File Audio `(25 MB, 50 MB]` vs Giới Hạn 25 MB OpenAI STT — Skip Có Cảnh Báo + Partial Success (Không Chunk Nhị Phân trên Workers)
- **Bối cảnh:** OpenAI `/v1/audio/transcriptions` đặt trần cứng **25 MB (`26,214,400` bytes)** cho mỗi request multipart. Cloudflare Workers chỉ có ~128 MB RAM isolate, không có `ffmpeg`, và ngân sách `waitUntil` là `22_000 ms`.
- **Phân tích đánh đổi 2 phương án:**
  - *Phương án A — Cắt chunk nhị phân phía Server Workers cho mọi định dạng (`MP3`, `M4A`, `AAC`, `WAV`, `OGG`, `WEBM`):*
    - `M4A/MP4` (chiếm đa số từ iOS Voice Memos và video tách audio) không thể cắt byte thô mà phải parse `moov` (`stsz/stco/stsc/stts`) và remux lại container từng đoạn; `OGG` phải dựng lại trang header OpusHead/Vorbis + CRC32 + `granulepos`; `WebM` phải parse/rebuild EBML Cluster + Cues. Để cắt/remux file `45 MB`, Workers phải giữ buffer input/chunk + output ~60–90 MB trong RAM, rất sát ngưỡng ~128 MB và dễ crash bởi sai lệch muxer di động.
    - Mỗi file `50 MB` cắt làm 2–3 chunk sẽ nhân đôi/ba số lần gọi HTTP OpenAI STT, làm vỡ ngân sách `22_000 ms` ngay cả khi bài chỉ có 2–3 file.
    - Về mặt thực tế ngôn ngữ học: audio giọng nói nén `64–128 kbps` (`MP3/M4A/Opus`) ở mức `25 MB` đã dài khoảng **26 đến 52 phút nói liên tục**. Ngưỡng `(25 MB, 50 MB]` chủ yếu xảy ra với `WAV` không nén hoặc bài ghi cực dài.
  - *Phương án B — Per-file guard `<= 25 MB` (`SPEAKING_STT_MAX_BYTES`) + Skip có cảnh báo + Partial Success cho các file `<= 25 MB` khác:*
    - Kiểm tra ngay `mediaSize` từ DB / `store.head` trước khi `store.get`: file `> 25 MB` **cấp phát 0 byte RAM**, không tốn R2 egress hay OpenAI latency.
    - Nếu bài chỉ có 1 file (hoặc 100% các file) `> 25 MB`: trả trạng thái `failed` kèm `errorCode = SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE` (non-retryable, giữ nguyên hành vi UX hiện tại).
    - Nếu bài có nhiều file hỗn hợp (vd 3 file: `4 MB`, `38 MB`, `6 MB`): **không làm hỏng cả bài** — bỏ qua riêng file `38 MB` (ghi vào `skippedFiles` trong `file_results_json`), vẫn chạy STT và phân tích ngữ pháp/ý tưởng bình thường cho file `4 MB` và `6 MB`, rồi hiển thị banner cảnh báo rõ tên & dung lượng file bị bỏ qua trên `SpeakingTranscriptPanel` để giáo viên bấm nghe trực tiếp ở player phía trên.
- **Quyết định:** Chọn **Phương án B**.
- **Lộ trình mở rộng tương lai (ngoài phạm vi PR này):** Nếu telemetry thực tế sau này ghi nhận nhiều học viên nộp WAV không nén `25–50 MB`, có thể bổ sung riêng WAV RIFF PCM chunking (chỉ cắt header 44 byte + PCM slice theo frame `blockAlign`) hoặc nén client-side nhẹ nhàng mà không phải thay đổi DB schema hay API contract.

### ADR-006: Pipeline STT Đa File Có Giới Hạn Bộ Nhớ & Checkpoint Đa Lượt (`file_results_json`) cho Ngân Sách `22 s` Workers
- **Bối cảnh:** Nếu học viên nộp 10 file (mỗi file mất 2–4 s STT), tổng thời gian tuần tự có thể đạt 25–40 s, vượt quá trần `SPEAKING_ANALYSIS_BACKGROUND_BUDGET_MS = 22_000 ms`. Ngược lại, nếu chạy `Promise.all` cả 10 file `20 MB` cùng lúc, peak RAM Workers sẽ vọt lên `200 MB+` → crash isolate OOM.
- **Quyết định:**
  1. **Bounded-Memory Semaphore:** Chạy tối đa `STT_CONCURRENCY = 2` luồng song song **ĐỒNG THỜI** ràng buộc tổng dung lượng đang nạp RAM `STT_MAX_INFLIGHT_BYTES = 26 * 1024 * 1024` (`26 MB`). Hệ quả tự động: các file nhỏ (`1–5 MB`) chạy song song 2 luồng (10 file xong trong ~12–15 s, gói gọn 1 lượt); các file lớn (`15–25 MB`) tự động tuần tự hóa về `concurrency = 1` nên peak RAM Workers luôn ≤ ~35 MB.
  2. **Checkpointed Multi-Pass Resume (`file_results_json`):** Thêm cột nullable `file_results_json` vào `speaking_transcript_analysis` (trong migration `0138`). Mỗi khi 1 file STT xong (hoặc bị skip/lỗi), pipeline ghi checkpoint ngay vào DB và cập nhật `updated_at` (CAS theo `started_at`). Nếu chạm ngưỡng mềm `SPEAKING_ANALYSIS_SOFT_BUDGET_MS = 18_500 ms` mà vẫn còn file `pending` (chừa `3.5 s` biên an toàn trước trần 22 s), đặt `passState = "yielded"` (giữ `status = "processing"`). Khi UI giáo viên poll `GET /api/grading/:attemptId`, `finalizeSpeakingAnalysis` phát hiện `passState = "yielded"` sẽ CAS `yielded → running` và kích hoạt tiếp `scheduleSpeakingAnalysisTask` trong `waitUntil` mới (tối đa `MAX_STT_PASSES = 6`), **tuyệt đối không đánh mất transcript các file đã hoàn tất**.
  3. **Zero-PII Transcript Format:**
     - Bài có `1` file thành công (và tổng file `= 1`): giữ nguyên chuỗi transcript thô (100% tương thích ngược).
     - Bài có `>= 2` file: ghép theo thứ tự `position ASC` với nhãn ẩn danh `[File ${ordinal}]\n${text}` nối bằng `\n\n` (`ordinal` là số thứ tự `1..N` theo danh sách nộp; **tuyệt đối không đưa `mediaName` gốc của học viên vào transcript** để tuân thủ tuyệt đối Zero-PII khi gửi OpenAI).
     - `wordCount`: tính thuần trên phần lời nói thực của các file (không cộng chữ `[File N]`).
     - Nâng `SPEAKING_TRANSCRIPT_MAX` từ `20_000` lên `40_000` ký tự và phân bổ ngân sách ký tự công bằng theo từng file khi vượt trần để các file cuối không bị cắt cụt.

---

## 2. Database Schema & Migration `0138`

### 2.1. Bảng mới `quiz_attempt_media` (`packages/db/src/schema/quiz-attempt-media.ts`)

Tạo file mới `packages/db/src/schema/quiz-attempt-media.ts` và export theo thứ tự alphabet trong `packages/db/src/schema/index.ts` (giữa `quiz-attempt-annotation` và `quiz-explanation-cache`):

```ts
import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { organization } from "./organization";
import { quizAttempt } from "./quiz-attempt";

/**
 * Danh sách file bài nói Speaking (tối đa 10 file / attempt, mỗi file tối đa 50 MB).
 * - File đầu tiên (`ORDER BY position ASC, uploaded_at ASC, id ASC LIMIT 1`) luôn
 *   được mirror đồng bộ sang 5 cột `quiz_attempt.media_*` trong cùng `db.batch`
 *   để bảo toàn tương thích ngược với query đọc nhanh, readiness/test fixtures và
 *   cửa sổ rolling deploy.
 * - `position` tăng đơn điệu (`COALESCE(MAX(position), 0) + 1`), không re-index
 *   khi xoá file ở giữa để tránh race condition vị trí.
 */
export const quizAttemptMedia = sqliteTable(
	"quiz_attempt_media",
	{
		id: text("id").primaryKey(),
		attemptId: text("attempt_id")
			.notNull()
			.references(() => quizAttempt.id, { onDelete: "cascade" }),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		position: integer("position").notNull(),
		mediaKey: text("media_key").notNull(),
		mediaName: text("media_name").notNull(),
		mediaType: text("media_type").notNull(),
		mediaSize: integer("media_size").notNull(),
		uploadedAt: integer("uploaded_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
	},
	(table) => [
		uniqueIndex("quiz_attempt_media_attempt_pos_uq").on(
			table.attemptId,
			table.position,
		),
		index("quiz_attempt_media_org_attempt_idx").on(
			table.orgId,
			table.attemptId,
			table.position,
		),
		index("quiz_attempt_media_org_idx").on(table.orgId),
		check("quiz_attempt_media_position_ck", sql`${table.position} >= 1`),
		check("quiz_attempt_media_size_ck", sql`${table.mediaSize} >= 0`),
	],
);
```

- **Lý do `media_size >= 0` (không phải `> 0`):** Khớp với `quizAttemptMediaSchema` (`size: z.number().int().min(0)`) và bảo đảm câu backfill từ dữ liệu `quiz_attempt` cũ (nếu có row bị thiếu `media_size` hoặc `media_size = 0`) không bị lỗi CHECK constraint khi chạy migration `0138` trên staging/prod.

### 2.2. Mở rộng bảng `speaking_transcript_analysis` (`packages/db/src/schema/speaking-transcript-analysis.ts`)

Bổ sung 1 cột nullable `fileResultsJson` phục vụ checkpoint multi-pass STT và danh sách file bị bỏ qua:

```ts
// Bổ sung vào speakingTranscriptAnalysis trong packages/db/src/schema/speaking-transcript-analysis.ts
/** JSON `SpeakingFileAnalysisProgress` lưu checkpoint STT từng file & danh sách file bỏ qua (> 25 MB / lỗi). */
fileResultsJson: text("file_results_json"),
```

- Với bảng `quiz_attempt` (`packages/db/src/schema/quiz-attempt.ts`): **giữ nguyên 100% các cột** `mediaKey`, `mediaName`, `mediaType`, `mediaSize`, `mediaUploadedAt` làm mirror file đầu tiên; cập nhật JSDoc đầu file ghi rõ nguồn chân lý multi-file là `quiz_attempt_media`.

### 2.3. Migration SQL `0138` (`packages/db/src/migrations/0138_quiz_attempt_media.sql`)

```sql
CREATE TABLE `quiz_attempt_media` (
	`id` text PRIMARY KEY NOT NULL,
	`attempt_id` text NOT NULL,
	`org_id` text NOT NULL,
	`position` integer NOT NULL,
	`media_key` text NOT NULL,
	`media_name` text NOT NULL,
	`media_type` text NOT NULL,
	`media_size` integer NOT NULL,
	`uploaded_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`attempt_id`) REFERENCES `quiz_attempt`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT `quiz_attempt_media_position_ck` CHECK(`position` >= 1),
	CONSTRAINT `quiz_attempt_media_size_ck` CHECK(`media_size` >= 0)
);--> statement-breakpoint
CREATE UNIQUE INDEX `quiz_attempt_media_attempt_pos_uq` ON `quiz_attempt_media` (`attempt_id`,`position`);--> statement-breakpoint
CREATE INDEX `quiz_attempt_media_org_attempt_idx` ON `quiz_attempt_media` (`org_id`,`attempt_id`,`position`);--> statement-breakpoint
CREATE INDEX `quiz_attempt_media_org_idx` ON `quiz_attempt_media` (`org_id`);--> statement-breakpoint
ALTER TABLE `speaking_transcript_analysis` ADD `file_results_json` text;--> statement-breakpoint
INSERT OR IGNORE INTO `quiz_attempt_media` (
	`id`,
	`attempt_id`,
	`org_id`,
	`position`,
	`media_key`,
	`media_name`,
	`media_type`,
	`media_size`,
	`uploaded_at`
)
SELECT
	'qam_' || `qa`.`id`,
	`qa`.`id`,
	`qa`.`org_id`,
	1,
	`qa`.`media_key`,
	COALESCE(`qa`.`media_name`, ''),
	COALESCE(`qa`.`media_type`, ''),
	CASE
		WHEN `qa`.`media_size` IS NOT NULL AND `qa`.`media_size` >= 0 THEN `qa`.`media_size`
		ELSE 0
	END,
	COALESCE(
		`qa`.`media_uploaded_at`,
		`qa`.`submitted_at`,
		`qa`.`started_at`,
		cast(unixepoch('subsecond') * 1000 as integer)
	)
FROM `quiz_attempt` AS `qa`
WHERE `qa`.`media_key` IS NOT NULL
	AND `qa`.`media_key` <> ''
	AND NOT EXISTS (
		SELECT 1
		FROM `quiz_attempt_media` AS `m`
		WHERE `m`.`attempt_id` = `qa`.`id`
	);
```

### 2.4. Cập nhật `packages/db/src/migrations/meta/_journal.json`

Thêm entry mới liền sau `idx: 137` (`0137_api_perf_total_questions_and_indexes`):

```json
{
  "idx": 138,
  "version": "6",
  "when": 1797763200000,
  "tag": "0138_quiz_attempt_media",
  "breakpoints": true
}
```

### 2.5. Tương tác với Readiness Probe (`/readyz`)

`apps/server/src/routes/readiness.ts` tự động suy xuất `REQUIRED_OBJECTS` (tên bảng + tên index) và `REQUIRED_COLUMN_TOTAL` từ `@teacher-os/db/schema/index`. Khi thêm `quizAttemptMedia` (9 cột, 3 index + 1 bảng) và `speakingTranscriptAnalysis.fileResultsJson` (+1 cột):
- Tổng số object tăng `+4` (`quiz_attempt_media`, `quiz_attempt_media_attempt_pos_uq`, `quiz_attempt_media_org_attempt_idx`, `quiz_attempt_media_org_idx`).
- Tổng số cột tăng `+10`.
- Không cần sửa `readiness.ts`; **bắt buộc** tên bảng/index/cột trong `0138_quiz_attempt_media.sql` khớp 100% với khai báo Drizzle để `/readyz` trả `200 {"ok":true}` sau deploy D1 migration.

### 2.6. Cơ chế Dual-Read & Dual-Write Mirror (`apps/server/src/lib/attempt-media.ts`)

Tạo module helper dùng chung `apps/server/src/lib/attempt-media.ts`:

```ts
export interface AttemptMediaRow {
	id: string;
	attemptId: string;
	orgId: string;
	position: number;
	mediaKey: string;
	mediaName: string;
	mediaType: string;
	mediaSize: number;
	uploadedAt: Date;
}

export interface AttemptMediaMirrorColumns {
	id: string;
	orgId: string;
	mediaKey: string | null;
	mediaName: string | null;
	mediaType: string | null;
	mediaSize: number | null;
	mediaUploadedAt: Date | null;
	startedAt?: Date | null;
}
```

1. **`loadAttemptMediaList(db, orgId, attempt)`:**
   - Truy vấn `quiz_attempt_media` với `WHERE org_id = orgId AND attempt_id = attempt.id ORDER BY position ASC, uploaded_at ASC, id ASC`.
   - Nếu `rows.length > 0` → trả về `rows`.
   - Nếu `rows.length === 0 && attempt.mediaKey !== null && attempt.mediaKey !== ""` → trả về phần tử fallback tổng hợp `[ { id: "qam_" + attempt.id, attemptId: attempt.id, orgId, position: 1, mediaKey: attempt.mediaKey, mediaName: attempt.mediaName ?? "", mediaType: attempt.mediaType ?? "", mediaSize: attempt.mediaSize ?? 0, uploadedAt: attempt.mediaUploadedAt ?? attempt.startedAt ?? new Date(0) } ]`.
2. **`buildPromoteLegacyMediaStmt(db, orgId, attemptId)` (Statement 0 idempotent trong mọi write batch):**
   - Dùng typed `db.insert(quizAttemptMedia).select(...).onConflictDoNothing()` để tự động đưa dữ liệu từ `quiz_attempt.media_*` vào `quiz_attempt_media` với `id = 'qam_' || qa.id`, `position = 1` nếu `qa.media_key IS NOT NULL AND qa.media_key <> '' AND NOT EXISTS (SELECT 1 FROM quiz_attempt_media m WHERE m.attempt_id = qa.id)`.
3. **`buildSyncAttemptMediaMirrorStmt(db, orgId, attemptId, extraAttemptWhere?)` (Statement cuối trong mọi write batch):**
   - Cập nhật 5 cột `quiz_attempt.media_*` về giá trị của dòng `SELECT ... FROM quiz_attempt_media WHERE attempt_id = quiz_attempt.id AND org_id = orgId ORDER BY position ASC, uploaded_at ASC, id ASC LIMIT 1` (tự thành `NULL` khi hết dòng).

---

## 3. Constants, Giới Hạn & Validation (`packages/api` & `packages/ui`)

### 3.1. Bảng Constants & Phạm vi Cô Lập (`packages/api/src/contracts.ts`)

| Hằng số | Giá trị cũ | Giá trị mới | Phạm vi áp dụng & Ghi chú |
| :--- | :--- | :--- | :--- |
| `SPEAKING_MEDIA_MAX_FILES` | *(chưa có)* | `10` | **Mới** — tối đa 10 file bài nói cho mỗi attempt Speaking. |
| `SPEAKING_AUDIO_MAX_BYTES` | `25 * 1024 * 1024` (25 MB) | `50 * 1024 * 1024` (50 MB) | Trần file audio Speaking đầu vào client, sau tách video, và raw upload `POST/PUT .../media` (dưới trần 100 MB request body Workers). |
| `SPEAKING_STT_MAX_BYTES` | *(chưa có)* | `25 * 1024 * 1024` (25 MB) | **Mới** — trần cứng OpenAI `/v1/audio/transcriptions` và guard RAM Workers cho `SPEAKING_ANALYSIS_AUDIO_MAX_BYTES`. |
| `SPEAKING_VIDEO_INPUT_MAX_BYTES` | `200 * 1024 * 1024` (200 MB) | `200 * 1024 * 1024` (giữ nguyên) | Trần file video Speaking đầu vào trình duyệt học viên (chỉ tách audio bằng `File.slice`). |
| `SPEAKING_VIDEO_WEBAUDIO_FALLBACK_MAX_BYTES` | `100 * 1024 * 1024` (100 MB) | `100 * 1024 * 1024` (giữ nguyên) | Trần file video cho nhánh fallback `decodeAudioData` trên trình duyệt. |
| `SPEAKING_TRANSCRIPT_MAX` | `20_000` | `40_000` | Nâng trần transcript tổng hợp để đủ sức chứa tối đa 10 file nói. |
| `QUIZ_MEDIA_MAX_BYTES` | `50 * 1024 * 1024` (50 MB) | `50 * 1024 * 1024` (giữ nguyên) | Giữ nguyên cho Vocab audio (`vocab-teacher.ts`, `vocab-word-row.tsx`), Library audio, và cap tối đa trong `media-magic.ts`. |
| `QUIZ_MEDIA_NAME_MAX` | `200` | `200` (giữ nguyên) | Giới hạn ký tự tên file sau `sanitizeMediaFileName`. |
| `PLACEMENT_SPEAKING_MEDIA_MAX_BYTES` | `50 * 1024 * 1024` | `50 * 1024 * 1024` (giữ nguyên) | Nằm trong `placement-test-contracts.ts` — không thay đổi. |
| `GRADING_FEEDBACK_AUDIO_MAX_BYTES` | `15 * 1024 * 1024` | `15 * 1024 * 1024` (giữ nguyên) | Nằm trong `lib/feedback-audio.ts` — không thay đổi. |

**Phạm vi cô lập tuyệt đối:**
- `apps/server/src/routes/vocab-teacher.ts`, `apps/web/src/components/vocab/*`: giữ nguyên `QUIZ_MEDIA_MAX_BYTES` (50 MB) và hành vi 1 file (`validateQuizMediaFiles`).
- `apps/server/src/routes/materials.ts`, `apps/web/src/lib/repos/materials.ts`: giữ nguyên.
- `apps/server/src/routes/public-placement-test.ts`, `apps/server/src/routes/student-placement-test.ts`: giữ nguyên.
- `packages/api/src/lib/media-audio-extract.ts`: cập nhật default `options?.maxOutputBytes` từ `SPEAKING_AUDIO_MAX_BYTES` (nay là 50 MB) — **Lưu ý quan trọng:** trên **client** (`apps/student/src/lib/speaking-video-audio-extractor.ts`), truyền `maxOutputBytes: SPEAKING_AUDIO_MAX_BYTES` (50 MB, giúp video tách ra audio ≤ 50 MB đều upload được); nhưng trên **server Speaking Analysis** (`apps/server/src/lib/speaking-analysis/media.ts`), truyền tường minh `maxOutputBytes: SPEAKING_ANALYSIS_AUDIO_MAX_BYTES` (= `SPEAKING_STT_MAX_BYTES` = **25 MB**) khi tách video legacy để gửi OpenAI STT!

### 3.2. Mã Lỗi Chuẩn Cho Media Học Viên (`packages/api/src/contracts.ts`)

Chuẩn hóa tập mã lỗi dùng chung giữa Server (`apps/server/src/routes/student.ts`) và Client (`apps/student/src/components/quiz/speaking-upload-state.ts`):

```ts
export const STUDENT_MEDIA_ERROR_CODES = {
	ATTEMPT_SUBMITTED: "ATTEMPT_SUBMITTED",
	MEDIA_CONFLICT: "MEDIA_CONFLICT",
	MEDIA_LIMIT_EXCEEDED: "MEDIA_LIMIT_EXCEEDED",
	MEDIA_REQUIRED: "MEDIA_REQUIRED",
} as const;
export type StudentMediaErrorCode =
	(typeof STUDENT_MEDIA_ERROR_CODES)[keyof typeof STUDENT_MEDIA_ERROR_CODES];
```

### 3.3. Phân Tích Xử Lý Video (`#1294`) Khi Upload Nhiều File & Ngân Sách RAM Trình Duyệt

| Kịch bản chọn file trên trình duyệt | Tier 1: Pure-TS `File.slice` Demux | Tier 2: Web Audio `decodeAudioData` → WAV 16 kHz | Chính sách áp dụng |
| :--- | :--- | :--- | :--- |
| 10 file video MP4/MOV/WebM tiêu chuẩn (`50–200 MB`/file) | Đọc slice audio (~`2–10 MB`/file), đỉnh RAM ~`15 MB` nếu chạy 1 file; nếu chạy 10 file song song → `150 MB+` + I/O nghẽn | Chỉ kích hoạt cho codec/container lạ khi video `<= 100 MB` (`~80–150 MB` PCM heap mỗi lần decode) | **Bắt buộc serialize tách video (`SPEAKING_VIDEO_EXTRACT_CONCURRENCY = 1`).** Tách xong 1 video → nhả reference file video thô → đưa file audio kết quả vào hàng đợi upload ngay lập tức. |
| Video trộn Audio (vd 3 video + 4 MP3) | Tách tuần tự từng video (FIFO) | Chỉ cho video lỗi demux `<= 100 MB` | File audio **không cần đợi** video tách: đi thẳng vào Tầng 2 Upload (`concurrency = 2`) trong lúc video đang tách ở Tầng 1. |
| Dung lượng audio sau khi tách | Nâng trần `maxOutputBytes` lên `SPEAKING_AUDIO_MAX_BYTES = 50 MB` | Nâng `wavBlob.size` check lên `SPEAKING_AUDIO_MAX_BYTES = 50 MB` | Cập nhật copy lỗi trong `speaking-video-audio-extractor.ts` (`formatAudioTooLargeMessage`): `25 MB` → `50 MB`. |

**Trả lời dứt khoát câu hỏi trần video đầu vào (50 MB vs 200 MB):** Giữ **200 MB** (`SPEAKING_VIDEO_INPUT_MAX_BYTES`) cho video đầu vào trên trình duyệt vì `extractAudioFileFromVideo` đọc bằng `File.slice` và chỉ gửi lên server phần audio đã tách (`<= 50 MB`). Không bao giờ gửi video gốc lên server từ client mới.

### 3.4. Helpers Validation Batch Mới (`packages/api/src/lib/quiz-media.ts`)

1. **Giữ nguyên hoàn toàn** `validateQuizMediaFiles(files, maxBytes, options)` để các caller 1 file (`vocab-word-row.tsx` và unit test cũ) không bị breaking change.
2. **Tách & bổ sung helper chuẩn cho từng file và batch nhiều file:**

```ts
export type QuizMediaSingleRejectReason =
	| "type"
	| "size"
	| "empty"
	| "name";

export type QuizMediaBatchRejectReason =
	| QuizMediaSingleRejectReason
	| "limit";

export interface ValidateQuizMediaBatchOptions extends ValidateQuizMediaOptions {
	/** Tổng trần số file cho phép (vd `SPEAKING_MEDIA_MAX_FILES = 10`). */
	maxFiles: number;
	/** Số file đã có sẵn (đã lưu trên server + đang xử lý trong hàng đợi, không tính item lỗi). */
	existingCount: number;
}

export interface QuizMediaBatchAcceptedItem {
	file: File;
	type: string;
}

export interface QuizMediaBatchRejectedItem {
	file: File;
	reason: QuizMediaBatchRejectReason;
}

export interface ValidateQuizMediaBatchResult {
	accepted: QuizMediaBatchAcceptedItem[];
	rejected: QuizMediaBatchRejectedItem[];
	/** Số slot còn lại tại thời điểm kiểm tra = Math.max(0, maxFiles - existingCount). */
	remainingSlots: number;
	/** true nếu có ít nhất 1 file hợp lệ bị từ chối vì chạm trần `maxFiles`. */
	limitExceeded: boolean;
}

/** Validate độc lập 1 file — dùng chung bởi single-file và batch validator. */
export function validateQuizMediaFile(
	file: File,
	maxBytes: number,
	options?: ValidateQuizMediaOptions,
):
	| { ok: true; file: File; type: string }
	| { ok: false; reason: QuizMediaSingleRejectReason; file: File };

/**
 * Validate lô nhiều file theo thứ tự chọn:
 * 1. Validate tính hợp lệ từng file trước (`name` → `type` → `empty` → `size`),
 *    để file lỗi KHÔNG bao giờ chiếm mất slot của file hợp lệ đứng sau.
 * 2. Cấp phát tối đa `remainingSlots` cho các file hợp lệ đầu tiên; phần dư
 *    đánh dấu `reason: "limit"` và bật `limitExceeded = true`.
 */
export function validateQuizMediaBatch(
	files: ArrayLike<File>,
	maxBytes: number,
	options: ValidateQuizMediaBatchOptions,
): ValidateQuizMediaBatchResult;
```

### 3.5. Mở rộng `MediaDropzone` (`packages/ui/src/components/quiz/media-dropzone.tsx`)

Mở rộng component theo hướng opt-in hoàn toàn tương thích ngược (caller hiện hữu như `vocab-word-row.tsx` không truyền prop mới vẫn giữ nguyên hành vi 1 file):

```ts
export interface MediaDropzoneProps {
	accept: string;
	maxBytes: number;
	videoMaxBytes?: number;
	disabled?: boolean;
	/** Bật chọn/kéo-thả nhiều file trong 1 lượt (mặc định `false`). */
	multiple?: boolean;
	/** Callback khi `multiple = true`; nhận toàn bộ danh sách file thô để caller đưa vào queue & validate theo slot. */
	onFiles?: (files: File[]) => void;
	onFile?: (file: File, type: string) => void;
	onReject?: (reason: QuizMediaRejectReason, file?: File) => void;
	/** Tùy biến nhãn chính và nút chọn (mặc định giữ nguyên copy cũ). */
	promptLabel?: ReactNode;
	buttonLabel?: string;
	hint?: ReactNode;
}
```

- Khi `multiple === true`:
  - Thẻ `<input type="file" multiple ... />` có thuộc tính `multiple`.
  - Khi `onDrop` hoặc `onChange` có `files.length > 0` → gọi `onFiles?.(Array.from(files))` (nếu thả văn bản/link `files.length === 0` thì gọi `onReject?.("none")`).
- Khi `multiple !== true`: giữ nguyên luồng `handlePickedFiles(files, maxBytes, onFile, onReject, pickOptions)`.

---

## 4. API Contracts, REST Endpoints, Concurrency, Security & R2 Cleanup

### 4.1. Wire Contracts (`packages/api/src/contracts.ts`)

```ts
/** Phần tử bài nói Speaking có định danh & thứ tự ổn định (multi-upload). */
export const quizAttemptMediaItemSchema = z
	.object({
		id: z.string(),
		position: z.number().int().min(1),
		name: z.string(),
		type: z.string(),
		size: z.number().int().min(0),
		/** ISO datetime. */
		uploadedAt: z.string(),
	})
	.strict();
export type QuizAttemptMediaItem = z.infer<typeof quizAttemptMediaItemSchema>;

/** Response 201 của POST /api/student/attempts/:attemptId/media. */
export const quizMediaItemUploadResponseSchema = z
	.object({
		item: quizAttemptMediaItemSchema,
		/** Mirror file đầu tiên (giữ đồng bộ cache/legacy consumers). */
		media: quizAttemptMediaSchema,
		count: z.number().int().min(1).max(SPEAKING_MEDIA_MAX_FILES),
	})
	.strict();
export type QuizMediaItemUploadResponse = z.infer<
	typeof quizMediaItemUploadResponseSchema
>;

/** Response 200 của DELETE /api/student/attempts/:attemptId/media/:mediaId. */
export const quizMediaItemDeleteResponseSchema = z
	.object({
		ok: z.literal(true),
		/** Mirror file đầu tiên còn lại, hoặc null nếu đã xoá hết. */
		media: quizAttemptMediaSchema.nullable(),
		count: z.number().int().min(0).max(SPEAKING_MEDIA_MAX_FILES),
	})
	.strict();
export type QuizMediaItemDeleteResponse = z.infer<
	typeof quizMediaItemDeleteResponseSchema
>;
```

**Cập nhật 4 schema wire hiện có (tất cả key mới đều `.optional()`):**
1. **`studentQuizDetailSchema.shape.attempt`** (`L4648-L4662`): thêm:
   ```ts
   mediaItems: z.array(quizAttemptMediaItemSchema).max(SPEAKING_MEDIA_MAX_FILES).optional(),
   ```
2. **`quizAttemptSummarySchema`** (`L4694-L4746`): thêm:
   ```ts
   mediaItems: z.array(quizAttemptMediaItemSchema).max(SPEAKING_MEDIA_MAX_FILES).optional(),
   ```
3. **`quizAttemptDetailSchema`** (`L4780-L4813`): tự động kế thừa `mediaItems` từ `quizAttemptSummarySchema.omit({ items: true })`.
4. **`teacherSubmissionSchema`** (`L4360-L4420`): thêm:
   ```ts
   mediaItems: z.array(quizAttemptMediaItemSchema).max(SPEAKING_MEDIA_MAX_FILES).optional(),
   ```
5. **`speakingTranscriptAnalysisViewSchema`** (`L4263-L4277`): thêm trường `.optional()` thông báo file bị bỏ qua trong quá trình STT đa file:
   ```ts
   export const SPEAKING_ANALYSIS_SKIPPED_REASONS = [
   	"media_too_large",
   	"unsupported_media",
   	"no_audio_track",
   	"audio_extract_failed",
   	"no_transcript",
   	"failed",
   ] as const;
   export type SpeakingAnalysisSkippedReason =
   	(typeof SPEAKING_ANALYSIS_SKIPPED_REASONS)[number];

   export const speakingAnalysisSkippedFileSchema = z
   	.object({
   		mediaId: z.string(),
   		position: z.number().int().min(1),
   		name: z.string(),
   		size: z.number().int().min(0),
   		reason: z.enum(SPEAKING_ANALYSIS_SKIPPED_REASONS),
   	})
   	.strict();
   export type SpeakingAnalysisSkippedFile = z.infer<
   	typeof speakingAnalysisSkippedFileSchema
   >;
   ```
   và thêm vào `speakingTranscriptAnalysisViewSchema`:
   ```ts
   skippedFiles: z.array(speakingAnalysisSkippedFileSchema).optional(),
   ```
   *(Server **CHỈ** serialize `skippedFiles` khi có ít nhất 1 file bị skip; bài thường/bài 1 file giữ nguyên payload 100%).*

**Helper đọc thống nhất phía Client & Pure-TS (`packages/api/src/lib/quiz-media.ts`):**

```ts
export function resolveAttemptMediaItems(source: {
	id?: string;
	attemptId?: string;
	media?: QuizAttemptMedia | null;
	mediaItems?: readonly QuizAttemptMediaItem[] | null;
} | null | undefined): QuizAttemptMediaItem[] {
	if (!source) return [];
	if (Array.isArray(source.mediaItems)) {
		return [...source.mediaItems];
	}
	if (source.media) {
		const idBase = source.id ?? source.attemptId ?? "legacy";
		return [
			{
				id: `qam_${idBase}`,
				position: 1,
				name: source.media.name,
				type: source.media.type,
				size: source.media.size,
				uploadedAt: source.media.uploadedAt,
			},
		];
	}
	return [];
}
```

### 4.2. Ma Trận An Toàn Rolling Deploy (Deploy-Skew Safety)

| Trạng thái Deploy | Endpoint / Query | Payload & Hành vi | Kết quả trên Zod `.strict()` |
| :--- | :--- | :--- | :--- |
| **Server v2 ↔ Client v1** (cửa sổ `serverWorker` deploy xong trước `lmsWorker`) | Client v1 gửi GET **không có** `?mediaV=2` | Bài non-speaking hoặc Speaking `0..1` file: server **KHÔNG gửi key `mediaItems`**. Speaking `>= 2` file (chỉ phát sinh từ client v2): có `mediaItems`. | **0 lỗi** với 100% dữ liệu đang tồn tại trước khi client v2 xuất hiện. |
| **Server v2 ↔ Client v1** | Client v1 gửi `PUT/DELETE/GET .../media` | Server v2 giữ nguyên các route legacy, đồng bộ cả 2 bảng `quiz_attempt_media` và `quiz_attempt.media_*`. | **100% tương thích.** |
| **Server v1 ↔ Client v2** (reverse-skew nếu rollback/cache) | Client v2 gửi GET có `?mediaV=2` | Server v1 bỏ qua query param lạ, trả `media` và vắng key `mediaItems`. `resolveAttemptMediaItems` tự fallback `[media]`. | **0 lỗi** (`mediaItems` là `.optional()`). |
| **Server v2 ↔ Client v2** (trạng thái ổn định) | Client v2 gửi GET có `?mediaV=2` | Server trả `mediaItems` đầy đủ (`0..10` phần tử) + `media` mirror; client dùng `POST .../media` & `DELETE .../media/:mediaId`. | **Đầy đủ tính năng multi-upload.** |

### 4.3. Thiết Kế REST Endpoints

#### (A) `POST /api/student/attempts/:attemptId/media` — Upload thêm 1 file bài nói (tối đa 10)
- **Request:** Raw binary body (không multipart), giới hạn `SPEAKING_AUDIO_MAX_BYTES = 50 MB`, header bắt buộc `Content-Length`, `Content-Type` (thuộc `QUIZ_MEDIA_TYPES` audio-only sau normalize `.m4a`), `X-File-Name` (`encodeURIComponent`, sanitize `<= 200` ký tự), và `Origin` (qua `createQuizWriteGuard`).
- **Luồng thực thi chi tiết (Cheap checks → Ownership & fast-fail limit → R2 stream → Atomic D1 batch → Compensate):**
  1. Kiểm tra `store = deps.getMediaStore?.()` (thiếu → `503`).
  2. Kiểm tra `Content-Length`: thiếu/NaN → `411`; `=== 0` → `400`; `> SPEAKING_AUDIO_MAX_BYTES` (`50 MB`) → `413`.
  3. Kiểm tra `Content-Type` & `X-File-Name` + khớp đuôi (`quizMediaExtensionMatches`) + **chỉ nhận audio-only** (`isAllowedSpeakingAudioMediaType`, từ chối `video/*` trực tiếp → `415`). Lưu ý: hủy `c.req.raw.body?.cancel()` trước khi trả lỗi sớm `415`/`400`.
  4. `loadOwnedAttemptWithSkill(attemptId, s.id, orgId)`:
     - Không tồn tại / chưa mở / không thuộc org/student → `404`.
     - `attempt.status === "submitted"` → `409 ATTEMPT_SUBMITTED`.
     - `attempt.skill !== "speaking"` → `400 media not allowed`.
  5. **Fast-fail đếm file trước khi ghi R2:** đọc `existingMedia = await loadAttemptMediaList(db, orgId, attempt)`. Nếu `existingMedia.length >= SPEAKING_MEDIA_MAX_FILES` (`10`) → hủy `body.cancel()`, trả ngay `409 { error: "media limit exceeded", code: "MEDIA_LIMIT_EXCEEDED" }` (không tốn băng thông ghi R2).
  6. **Kiểm magic bytes streaming (`peekStream` 64 byte, 0 buffer toàn file):**
     - `peekStream(body, Math.min(QUIZ_MEDIA_MAGIC_PEEK_BYTES, size + 1))`.
     - Kiểm `(peeked.ended && peeked.readBytes !== size) || peeked.readBytes > size` → `abort`, `400 size mismatch`.
     - Kiểm `matchesQuizMediaMagic(contentType, peeked.head, size)` → `abort`, `415 unsupported media type`.
  7. **Stream thẳng vào R2:**
     - `mediaId = crypto.randomUUID()`, `newKey = \`quiz-media/${orgId}/${attemptId}/${mediaId}\``.
     - `await store.put(newKey, peeked.stream, { contentType, size })` (bên trong `createR2MediaStore` đã bọc `enforceDeclaredSize` + `FixedLengthStream(size)` → lệch byte thật ném `MediaSizeMismatchError`, xóa object dở và trả `400`).
  8. **Ghi nguyên tử D1 (`db.batch` 3 statements):**
     - **Stmt 0:** `buildPromoteLegacyMediaStmt(db, orgId, attemptId)` (đưa file legacy nếu có vào `quiz_attempt_media` để tránh mất file cũ hoặc sai `COUNT(*)`).
     - **Stmt 1:** Conditional `INSERT ... SELECT` trên `quiz_attempt` + `.returning()`:
       ```ts
       const uploadedAt = getNow();
       const [_, insertedRows, __] = await db.batch([
         buildPromoteLegacyMediaStmt(db, orgId, attemptId),
         db
           .insert(quizAttemptMedia)
           .select(
             db
               .select({
                 id: sql`${mediaId}`.as("id"),
                 attemptId: quizAttempt.id,
                 orgId: quizAttempt.orgId,
                 position: sql<number>`COALESCE((SELECT MAX(m.position) FROM ${quizAttemptMedia} m WHERE m.attempt_id = ${quizAttempt.id}), 0) + 1`.as("position"),
                 mediaKey: sql`${newKey}`.as("media_key"),
                 mediaName: sql`${name}`.as("media_name"),
                 mediaType: sql`${contentType}`.as("media_type"),
                 mediaSize: sql`${size}`.as("media_size"),
                 uploadedAt: sql`${uploadedAt.getTime()}`.as("uploaded_at"),
               })
               .from(quizAttempt)
               .where(
                 and(
                   ownedAttempt(attemptId, s.id, orgId),
                   eq(quizAttempt.status, "in_progress"),
                   activeAssignmentAccessGuard(s.id, orgId),
                   sql`(SELECT COUNT(*) FROM ${quizAttemptMedia} m WHERE m.attempt_id = ${quizAttempt.id}) < ${SPEAKING_MEDIA_MAX_FILES}`,
                 ),
               ),
           )
           .returning(),
         buildSyncAttemptMediaMirrorStmt(db, orgId, attemptId),
       ]);
       ```
       *(Ghi chú triển khai: kiểm tra kỹ tên/thứ tự cột trong `db.select({...})` khớp chính xác 100% với khai báo cột của `quizAttemptMedia` trong schema, giống `recordManualPayment` ở `apps/server/src/lib/payments/record-manual-payment.ts#L107`.)*
  9. **Xử lý khi thua race (`insertedRows.length === 0`):**
     - `inBackground("discard over-limit/stale media", () => store.delete(newKey))`.
     - Re-read `loadOwnedAttemptWithSkill`:
       - `!reread` → `404`.
       - `reread.status === "submitted"` → `409 ATTEMPT_SUBMITTED`.
       - `count >= 10` → `409 MEDIA_LIMIT_EXCEEDED`.
       - Ngược lại (ví dụ enrollment vừa bị gỡ giữa chừng) → `404`.
  10. **Thành công:** Đọc danh sách media mới (hoặc lấy mirror từ dòng `position ASC` đầu tiên + `count`), trả **`201 Created`**:
      ```json
      {
        "item": { "id": "...", "position": 2, "name": "...", "type": "audio/mpeg", "size": 123456, "uploadedAt": "..." },
        "media": { "name": "...", "type": "audio/mpeg", "size": 123456, "uploadedAt": "..." },
        "count": 2
      }
      ```

#### (B) `DELETE /api/student/attempts/:attemptId/media/:mediaId` — Xóa 1 file trước khi nộp
- **Luồng thực thi:**
  1. Kiểm `store` (`503`), `loadOwnedAttemptWithSkill` (`404` / `409 ATTEMPT_SUBMITTED` / `400`).
  2. Chạy `db.batch` 3 statements:
     - **Stmt 0:** `buildPromoteLegacyMediaStmt(db, orgId, attemptId)` (bảo đảm cả trường hợp xóa file legacy `'qam_' || attemptId` đều xóa được).
     - **Stmt 1:** Xóa đúng file thuộc attempt & org với điều kiện `attempt` vẫn đang `in_progress` và active access:
       ```ts
       db
         .delete(quizAttemptMedia)
         .where(
           and(
             eq(quizAttemptMedia.id, mediaId),
             eq(quizAttemptMedia.attemptId, attemptId),
             eq(quizAttemptMedia.orgId, orgId),
             sql`EXISTS (SELECT 1 FROM ${quizAttempt} WHERE ${ownedAttempt(attemptId, s.id, orgId)} AND ${quizAttempt.status} = 'in_progress' AND ${activeAssignmentAccessGuard(s.id, orgId)})`,
           ),
         )
         .returning({ mediaKey: quizAttemptMedia.mediaKey })
       ```
     - **Stmt 2:** `buildSyncAttemptMediaMirrorStmt(db, orgId, attemptId)` (đẩy file nhỏ nhất kế tiếp lên `quiz_attempt.media_*`, hoặc đặt cả 5 cột về `NULL` nếu đã hết file).
  3. Nếu `deleted.length > 0`:
     - `inBackground("delete removed speaking media", () => store.delete(deleted[0].mediaKey))`.
  4. Nếu `deleted.length === 0`:
     - Re-read `loadOwnedAttemptWithSkill` → nếu `!reread` trả `404`; nếu `reread.status === "submitted"` trả `409 ATTEMPT_SUBMITTED`; ngược lại **giữ idempotent trả `200`** (double-click / 2 tab xóa cùng 1 `mediaId`).
  5. Đọc danh sách còn lại, trả `200 OK` `{ ok: true, media: firstOrNull, count }`.

#### (C) `GET /api/student/attempts/:attemptId/media/:mediaId` & `GET /api/grading/:attemptId/media/:mediaId` — Stream phát lại từng file
- **Quyền truy cập & IDOR:**
  - Phía học viên: `loadOwnedAttemptWithSkill(attemptId, s.id, orgId, { allowSubmittedWithoutEnrollment: true })`.
  - Phía giáo viên: `loadGradableAttempt(db, attemptId, ctx.orgId)` (`404` / `409` / `400`, chỉ khi `skill === "speaking"`).
- **Tra cứu file:**
  - Query `quiz_attempt_media` theo `(id = mediaId, attempt_id = attemptId, org_id = orgId)`.
  - Nếu không có trong bảng con nhưng `mediaId === \`qam_${attemptId}\`` và `attempt.mediaKey !== null`, fallback đọc `attempt.mediaKey / mediaName / mediaType / mediaSize`.
  - Không thấy hoặc R2 thiếu object → `404 { error: "media not found" }`.
- **Phát stream & HTTP Range (`200` / `206` / `416`):**
  - Hỗ trợ header `Range` qua `parseByteRange(rangeHeader, totalSize)` + `mediaObjectResponse(..., { acceptRanges: true, status: 206, contentRange, ... })` để Safari/iOS seek audio/video mượt (kể cả video legacy tới 50 MB).
  - Giữ nguyên allowlist `mediaObjectResponse` (`audio/*` và `video/*` hiển thị `inline`, MIME lạ ép `application/octet-stream` + `attachment`, `X-Content-Type-Options: nosniff`, `CSP: default-src 'none'; sandbox`, `Cross-Origin-Opener-Policy: same-origin`, `Cache-Control: private, no-store`, `Vary: Cookie, x-student-org-id` ở student / `Vary: Cookie` ở grading).

#### (D) Hành vi các Legacy Routes (`PUT /media`, `DELETE /media`, `GET /media`)
- **`GET /api/student/attempts/:attemptId/media` & `GET /api/grading/:attemptId/media`:** Stream file đầu tiên theo thứ tự `ORDER BY position ASC, uploaded_at ASC, id ASC LIMIT 1` (fallback `quiz_attempt.media_*`). Hỗ trợ thêm `Range` tương đồng route `/:mediaId`.
- **`PUT /api/student/attempts/:attemptId/media`:** Cho tab SPA cũ gọi "Thay file" đơn lẻ:
  - Sau khi `store.put(newKey)` thành công (cũng nâng cap lên `SPEAKING_AUDIO_MAX_BYTES = 50 MB` để nhất quán constant): trong 1 `db.batch` đọc trước các `mediaKey` cũ (hoặc `.returning({ mediaKey })` từ `DELETE quiz_attempt_media`), xóa hết các dòng cũ của `attemptId`, chèn 1 dòng mới `position = 1`, cập nhật mirror `quiz_attempt.media_*`, rồi `inBackground` xóa toàn bộ `oldKeys` cũ trên R2.
- **`DELETE /api/student/attempts/:attemptId/media`:** Cho tab SPA cũ: xóa toàn bộ dòng trong `quiz_attempt_media` của `attemptId` + xóa `quiz_attempt.media_* = NULL` trong 1 `db.batch` (guarded by `status = 'in_progress'`), dọn R2 toàn bộ key cũ.

#### (E) Bảo mật Middleware & CSRF Guard (`apps/server/src/app.ts` & `apps/server/src/routes/student.ts`)
1. **`createQuizWriteGuard` (`apps/server/src/routes/student.ts:570-607`):**
   - **Giữ chặt 100% kiểm tra `Origin` allowlist** cho mọi `POST`, `PATCH`, `PUT`, `DELETE`.
   - Chỉ mở bypass kiểm tra `Content-Type: application/json` và `bodyLimit(4096)` cho đúng 2 pattern:
     ```ts
     const QUIZ_MEDIA_COLLECTION_PATH = /^\/api\/student\/attempts\/[^/]+\/media$/;
     const QUIZ_MEDIA_ITEM_PATH = /^\/api\/student\/attempts\/[^/]+\/media\/[^/]+$/;

     const isRawOrEmptyMediaWrite =
       ((method === "POST" || method === "PUT" || method === "DELETE") &&
         QUIZ_MEDIA_COLLECTION_PATH.test(c.req.path)) ||
       (method === "DELETE" && QUIZ_MEDIA_ITEM_PATH.test(c.req.path));
     ```
   - Mọi request `POST /submit`, `PATCH /answer`, `PATCH /essay`, v.v. vẫn bị ép chặt `application/json` + `bodyLimit`.
2. **Security Response Headers (`apps/server/src/app.ts:753-787`):**
   - **Bắt buộc** bổ sung 2 pattern mới vào danh sách path gắn `Cross-Origin-Resource-Policy: same-site` và `Referrer-Policy: no-referrer` (đăng ký **TRƯỚC** `secureHeaders` để ghi đè hậu-middleware):
     - `"/api/student/attempts/:attemptId/media/:mediaId"`
     - `"/api/grading/:attemptId/media/:mediaId"`

#### (F) Cập nhật `POST /api/student/attempts/:attemptId/submit` (`apps/server/src/routes/student.ts:3467`)
- **Atomic submit predicate (chống race với `DELETE .../media/:mediaId` song song):**
  ```ts
  const hasAnyMediaSql = sql`(${quizAttempt.mediaKey} IS NOT NULL OR EXISTS (SELECT 1 FROM ${quizAttemptMedia} m WHERE m.attempt_id = ${quizAttempt.id} AND m.org_id = ${orgId}))`;
  // Trong db.update(quizAttempt).set({ status: "submitted", submittedAt }).where(and(..., requiresMedia ? hasAnyMediaSql : undefined))
  ```
- **Kích hoạt Speaking Analysis sau khi thắng CAS flip:**
  - Nếu `flipped.length > 0 && header?.skill === "speaking"`: đọc `mediaList = await loadAttemptMediaList(db, orgId, flipped[0])`. Nếu `mediaList.length > 0`, tính `fingerprint = await computeSpeakingMediaFingerprint(mediaList)` rồi gọi `triggerSpeakingAnalysisOnSubmit(deps, { attemptId, orgId, mediaKey: fingerprint })`.
- **Xử lý khi thua CAS flip mà `attempt.status !== "submitted"`:**
  - Đọc `mediaList = await loadAttemptMediaList(db, orgId, { id: attemptId, orgId, mediaKey: attempt.mediaKey, ... })`.
  - Nếu `mediaList.length === 0` → `400 { error: "media required", code: "MEDIA_REQUIRED" }`; ngược lại `409 MEDIA_CONFLICT`.

#### (G) Kiểm toán Toàn Diện R2 Orphan Cleanup (Tất cả 5 đường xóa/thay thế `quiz_attempt`)

Khi xóa `quiz_attempt`, SQLite `ON DELETE CASCADE` sẽ tự xóa các dòng con trong `quiz_attempt_media` — nhưng nếu xóa `quiz_attempt` trực tiếp mà không `DELETE ... RETURNING` trên `quiz_attempt_media` **trước**, toàn bộ `media_key` của file thứ `2..10` sẽ bị mất dấu vết vĩnh viễn trên R2! Do đó **bắt buộc** cập nhật toàn bộ 5 điểm sau:

| # | Vị trí code | Bối cảnh | Cập nhật bắt buộc để không rò rỉ R2 |
| :-: | :--- | :--- | :--- |
| 1 | `apps/server/src/routes/student.ts` | Học viên upload / thay / xóa (`POST`, `PUT`, `DELETE /:mediaId`, `DELETE /media`) | Đã xóa R2 bù trừ khi thua CAS (`newKey`) và xóa `deleted.mediaKey` qua `inBackground` sau khi DB commit. |
| 2 | `apps/server/src/lib/assignments/class-assignment-service.ts#L1776-L1955` | `recallClassAssignment` thu hồi bài tập kèm xóa draft `quiz_attempt` | Chèn `db.delete(quizAttemptMedia).where(and(eq(quizAttemptMedia.orgId, orgId), inArray(quizAttemptMedia.attemptId, attemptIdsSubquery), canRecallGuard)).returning({ mediaKey: quizAttemptMedia.mediaKey })` **TRƯỚC** lệnh `db.delete(quizAttempt)` trong cùng `db.batch`. Gom tất cả `mediaKey` vào `Set` `mediaKeys` để `store.delete`. *(Dùng destructuring mảng `batchResults` rõ ràng thay vì index cứng dễ lệch!)* |
| 3 | `apps/server/src/routes/kernel.ts#L2111-L2282` | `DELETE /api/enrollments/:enrollmentId` (nhánh `active`, xóa draft `quiz_attempt` chưa nộp) | Chèn `db.delete(quizAttemptMedia).where(and(eq(quizAttemptMedia.orgId, ctx.orgId), inArray(quizAttemptMedia.attemptId, removedAttemptIdsSubquery), removedGuardSql)).returning({ mediaKey: quizAttemptMedia.mediaKey })` **TRƯỚC** lệnh `db.delete(quizAttempt)` trong cùng `db.batch`. Gom `deletedAttemptMedia.map(r => r.mediaKey)` vào `keysToClean`. |
| 4 | `apps/server/src/routes/grading.ts#L1420-L1501` | `DELETE /api/grading/demo-sample` | Chèn `db.delete(quizAttemptMedia).where(...).returning({ mediaKey: quizAttemptMedia.mediaKey })` **TRƯỚC** `db.delete(quizAttempt)` (đồng thời trả thêm `mediaKey: quizAttempt.mediaKey` từ `quizAttempt`) và đưa vào `keysToDelete`. |
| 5 | `apps/server/src/lib/speaking-analysis/service.ts` | Server auto-extract thay thế video legacy → audio | Cập nhật `quiz_attempt_media` theo `WHERE id = item.id AND media_key = oldKey` + `buildSyncAttemptMediaMirrorStmt` trong `db.batch` (với `isNull(quizAttempt.gradedAt)`), dọn `newKey` khi thua CAS hoặc `oldKey` khi thắng CAS. |

*(Đã kiểm tra các điểm xóa khác: `study-pack-assign.ts#L181,205` có `NOT EXISTS quiz_attempt`; `class-assignment-service.ts#L2456` là rollback ngay lúc bulk create nên chưa có attempt; `kernel.ts#L829,1880,1919,2037` chỉ xóa enrollment `invited` chưa thể có attempt; `grading.ts#L1475` xóa demo student sau khi đã xóa attempt ở bước trên. Các điểm này an toàn, không phát sinh orphan R2.)*

---

## 5. Speaking Transcript Analysis & AI Grading Đa File

### 5.1. Fingerprint Danh Sách Media (`speaking_transcript_analysis.media_key`)

Hàm pure-TS dùng Web Crypto API (hỗ trợ gốc trên Cloudflare Workers và Node 20+):

```ts
export async function computeSpeakingMediaFingerprint(
	items: ReadonlyArray<{ mediaKey: string }>,
): Promise<string> {
	if (items.length === 0) return "";
	if (items.length === 1) return items[0]?.mediaKey ?? "";
	const raw = items.map((item) => item.mediaKey).join("\n");
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(raw),
	);
	const hex = Array.from(new Uint8Array(digest), (b) =>
		b.toString(16).padStart(2, "0"),
	).join("");
	return `v2:${hex.slice(0, 32)}`;
}
```

- **Bất biến tương thích ngược:** Khi có 1 file, `mediaKey` lưu trong `speaking_transcript_analysis` giống hệt key R2 thô (`items[0].mediaKey`), giữ nguyên 100% tương thích cho row cũ và các test hiện hữu. Khi có `>= 2` file, `v2:<32-hex>` có độ dài cố định `35` ký tự, phản ánh chính xác thứ tự + tập hợp khóa R2 của cả bài nộp để `retriggerSpeakingAnalysis` nhận biết chính xác xem media có thay đổi hay không.

### 5.2. Định Dạng Ghép Transcript & Prompt OpenAI (Zero-PII)

1. **Khi chỉ có 1 file trong bài nộp (`totalFiles === 1`):** Giữ nguyên transcript thô không chèn tiêu đề.
2. **Khi có `>= 2` file (`totalFiles >= 2`):**
   - Với các file có transcript không rỗng, sắp xếp theo `position ASC`, giữ `ordinal = 1..totalFiles` (hoặc `index + 1` theo vị trí trong danh sách nộp):
     ```text
     [File 1]
     Today I would like to talk about a quiet park near my house...

     [File 2]
     In my opinion, green spaces are essential for urban residents...
     ```
   - **Zero-PII:** Tuyệt đối chỉ dùng nhãn ẩn danh `[File ${ordinal}]`; **không bao giờ** đưa `mediaName` gốc của file (có thể chứa tên học viên như `NguyenVanA_part1.m4a`) vào chuỗi gửi lên OpenAI.
   - **Tính `wordCount`:** `countWords(rawSpeechPartsOnly.join(" "))` — không đếm tiêu đề `[File N]` vào số từ của học viên.
   - **Phân bổ ngân sách `SPEAKING_TRANSCRIPT_MAX = 40_000`:** Nếu tổng độ dài ghép vượt `40_000` ký tự, tính phần bù header rồi chia trần ký tự đều cho các file còn lại (trừ các file ngắn hơn mức trung bình trước, phần dư chia tiếp cho file dài) để mọi file đều có đại diện transcript trước khi ghép.
3. **Cập nhật prompt phân tích (`apps/server/src/lib/speaking-analysis/openai-analyzer.ts`):**
   - Bổ sung 1 dòng vào `systemLines` trong `buildSpeakingAnalysisMessages`:
     `- Nếu transcript được chia theo các đoạn đánh dấu [File 1], [File 2]..., hãy phân tích tổng thể toàn bài và KHÔNG trích các nhãn [File N] làm "quote" hay "targetQuote".`

### 5.3. Cấu Trúc Checkpoint `file_results_json` & Pipeline Multi-Pass 22 s

```ts
export interface SpeakingFileTranscriptState {
	mediaId: string;
	position: number;
	ordinal: number; // 1-based theo thứ tự hiển thị
	mediaKey: string;
	name: string;    // chỉ dùng hiển thị UI nội bộ (skippedFiles), KHÔNG gửi OpenAI
	size: number;
	status: "pending" | "transcribed" | "skipped" | "failed";
	transcript?: string;
	skipReason?: SpeakingAnalysisSkippedReason;
	errorCode?: SpeakingAnalysisErrorCode;
}

export interface SpeakingFileAnalysisProgress {
	version: 1;
	passState: "running" | "yielded" | "done";
	passCount: number;
	files: SpeakingFileTranscriptState[];
}
```

**Hằng số ngân sách & bộ nhớ (`apps/server/src/lib/speaking-analysis/service.ts`):**
- `SPEAKING_ANALYSIS_BACKGROUND_BUDGET_MS = 22_000` (giữ nguyên trần `AbortSignal` cho 1 lượt `waitUntil`).
- `SPEAKING_ANALYSIS_SOFT_STT_BUDGET_MS = 18_500` (ngưỡng dừng nhận file mới để kịp lưu `passState = "yielded"` trước 22 s).
- `SPEAKING_ANALYSIS_MAX_STT_PASSES = 6` (tối đa 6 lượt wake-up cho trường hợp cực đoan 10 file chậm liên tiếp).
- `SPEAKING_ANALYSIS_PASS_STALE_MS = 45_000` (timeout một pass bị chết giữa chừng dựa theo `updatedAt`).
- `SPEAKING_ANALYSIS_MULTI_MISSING_ID_STALE_MS = 180_000` (trần tổng cho `aiResponseId === null` khi bài có `>= 2` file; bài 1 file giữ nguyên `90_000 ms`).
- `STT_CONCURRENCY = 2` và `STT_MAX_INFLIGHT_BYTES = 26 * 1024 * 1024` (26 MB).

**Luồng chạy chi tiết trong `runClaimedSpeakingAnalysis` (`mode === "full"`):**
1. Đọc danh sách `mediaItems = await loadAttemptMediaList(db, params.orgId, attemptRow)`. Nếu rỗng → `MEDIA_MISSING`.
2. Khởi tạo `progress` từ `analysisRow.fileResultsJson` (nếu là lượt resume tiếp theo) hoặc dựng mới từ `mediaItems`.
3. **Pre-classify các file `audio/*` vượt `SPEAKING_STT_MAX_BYTES` (`25 MB`):** Đánh dấu ngay `status: "skipped", skipReason: "media_too_large"` mà không gọi `store.get` (0 byte RAM). *(File `video/*` legacy tới `50 MB` vẫn được đưa vào hàng đợi để thử tách audio xuống `<= 25 MB`.)*
4. **Chạy worker pool bounded-memory cho các file `pending`:**
   - Điều kiện lấy thêm 1 file của worker: `Date.now() - passStartMs < SPEAKING_ANALYSIS_SOFT_STT_BUDGET_MS` **VÀ** `(inFlightCount === 0 || (inFlightCount < 2 && inFlightBytes + fileReserveBytes <= STT_MAX_INFLIGHT_BYTES))`.
   - Với mỗi file:
     - Gọi `prepareSpeakingMediaForTranscription(store, item, { signal: fileSignal })`.
       - Nếu có `extractedReplacement` (video legacy): CAS thay thế trên đúng dòng `quiz_attempt_media` (`id = item.id, media_key = oldKey`) + `buildSyncAttemptMediaMirrorStmt` (với điều kiện `isNull(quizAttempt.gradedAt)`), dọn `oldKey` hoặc `newKey`, và cập nhật `item.mediaKey` + `analysisRow.mediaKey` (fingerprint mới).
       - Nếu `prepareSpeakingMediaForTranscription` ném `SpeakingAnalysisError` thuộc `MEDIA_TOO_LARGE` / `AUDIO_TOO_LARGE` / `UNSUPPORTED_MEDIA` / `NO_AUDIO_TRACK` / `AUDIO_EXTRACT_FAILED`: đánh dấu file đó `status: "skipped"` kèm `skipReason` tương ứng (**cô lập lỗi từng file**, không ném thoát cả pipeline nếu còn file khác!).
       - Nếu ném `TIMEOUT` (hết budget 22 s) hoặc `RATE_LIMITED`: dừng nhận file mới, giữ file hiện tại ở `pending` để pass sau chạy lại (hoặc fail nếu hết `MAX_STT_PASSES`).
     - Gọi `analyzer.transcribe(prepared.audio, fileSignal)` (nhả `prepared.audio` ngay sau khi xong để GC thu hồi RAM!). Nếu OpenAI trả `NO_TRANSCRIPT` → đánh dấu `skipped` (`no_transcript`).
     - Ghi ngay checkpoint `file_results_json` + `updatedAt = now` xuống DB (CAS theo `started_at` và `status IN ('processing', 'transcribed')`).
5. **Kết thúc pass STT:**
   - Nếu vẫn còn file `pending`:
     - Nếu `progress.passCount < SPEAKING_ANALYSIS_MAX_STT_PASSES` và chưa bị lỗi hệ thống chặn (`RATE_LIMITED`/disabled): ghi `progress.passState = "yielded"` + `updatedAt = now` và return êm để chờ lần poll tiếp theo đánh thức.
     - Nếu đã hết lượt pass mà chưa có file nào thành công → chuyển `status = "failed", errorCode = TIMEOUT`. (Nếu đã có ít nhất 1 file thành công mà hết 6 lượt vẫn còn file kẹt → đưa các file `pending` còn lại sang `skipped` `failed` để giáo viên vẫn nhận được transcript của các file đã xong thay vì mất trắng!).
   - Khi không còn file `pending`:
     - Thu thập các file `transcribed` → ghép `transcript` theo `position ASC` (không nhãn nếu `progress.files.length === 1`, có `[File N]` nếu `>= 2`), tính `wordCount`.
     - **Nếu 0 file `transcribed`:** chọn `errorCode` đại diện (ưu tiên `MEDIA_TOO_LARGE` nếu tất cả đều `media_too_large`, tiếp theo `AUDIO_TOO_LARGE` / `NO_AUDIO_TRACK` / `AUDIO_EXTRACT_FAILED` / `UNSUPPORTED_MEDIA` / `NO_TRANSCRIPT` / `FAILED`), ghi `status = "failed"`, `fileResultsJson` giữ nguyên.
     - **Nếu `>= 1` file `transcribed`:** ghi `progress.passState = "done"` vào `fileResultsJson`:
       - Nếu `wordCount < SPEAKING_ANALYSIS_MIN_WORDS_FOR_AI` (`15` từ): chuyển thẳng `status = "ready"`, `completedAt = now`.
       - Ngược lại: chuyển `status = "transcribed"` → `loadSpeakingPromptContext` → `analyzer.startAnalysis` (`POST /v1/responses`, `background: true, store: true`) → lưu `aiResponseId`.

**Cơ chế đánh thức pass tiếp theo trong `finalizeSpeakingAnalysis`:**
- Khi `row.status === "processing"` và `row.aiResponseId === null`:
  - Parse `progress` từ `row.fileResultsJson`.
  - Nếu `progress?.passState === "yielded"` và `progress.passCount < SPEAKING_ANALYSIS_MAX_STT_PASSES`:
    - Thử CAS nguyên tử trên `speaking_transcript_analysis` (`WHERE attempt_id = ... AND started_at = ... AND status = 'processing' AND ai_response_id IS NULL AND updated_at = row.updatedAt`) để cập nhật `fileResultsJson` (`passState = "running"`, `passCount = progress.passCount + 1`) và `updatedAt = now`.
    - Nếu thắng CAS → gọi `scheduleSpeakingAnalysisTask(deps, { attemptId, orgId, startedAt: row.startedAt, mode: "full" })` và trả về row `processing` (frontend tiếp tục poll mượt mà mỗi 2.5–3 s).
  - Nếu `progress?.passState === "running"` và `now - row.updatedAt > SPEAKING_ANALYSIS_PASS_STALE_MS (45_000 ms)` (hoặc quá tổng stale limit `90s` cho 1 file / `180s` cho multi-file) → chuyển `status = "failed", errorCode = TIMEOUT`.

**Thay đổi chữ ký trong `service.ts` & `grading.ts`:**
- `resolveSpeakingAnalysisForGrading` và `retriggerSpeakingAnalysis` nhận thêm `mediaItems?: readonly AttemptMediaRow[]` (hoặc tự load qua `loadAttemptMediaList` khi truyền `mediaKey` đơn lẻ từ caller cũ), dùng `computeSpeakingMediaFingerprint(mediaItems)` làm `expectedMediaKey` để kiểm tra điều kiện `canReanalyze` trong `retriggerSpeakingAnalysis`.
- `toSpeakingAnalysisView` đọc `fileResultsJson` để trích xuất `skippedFiles` (nếu mảng khác rỗng) đưa vào payload trả cho UI.

### 5.4. Cập Nhật AI Grading (`apps/server/src/lib/ai-grading/run-grading.ts`)

1. `AttemptForGrading` đổi `mediaKey: string | null` → giữ `mediaKey: string | null` (tương thích) và bổ sung `mediaKeys: string[]`.
2. Trong `loadAttemptForGrading(db, attemptId)`: truy vấn `quiz_attempt_media` (`ORDER BY position ASC, uploaded_at ASC, id ASC`); nếu rỗng mà `base.mediaKey !== null` thì fallback `[base.mediaKey]`.
3. Tại bước Speaking STT (`run-grading.ts#L393-L405`):
   - Khi `deps.getTranscriber?.()` tồn tại và `attempt.mediaKeys.length > 0`:
     - Duyệt tuần tự `attempt.mediaKeys` (bọc `try/catch` per-file để 1 file lỗi không đánh rớt các file còn lại).
     - Nếu `attempt.mediaKeys.length === 1`: giữ nguyên chuỗi transcript thô.
     - Nếu `attempt.mediaKeys.length >= 2`: ghép `[File ${i + 1}]\n${text}` nối bằng `\n\n`.
   - Nếu sau cùng chuỗi ghép rỗng → vẫn fallback `manual_pending` với `AI_GRADING_ERROR_CODES.NO_TRANSCRIPT` (0 Credit), đúng kiến trúc hiện tại.

---

## 6. Kiến Trúc Client Upload Queue (`apps/student`) & Bề Mặt UI (`apps/student`, `apps/web`)

### 6.1. Hàng Đợi Upload Thuần TypeScript (`apps/student/src/lib/speaking-upload-queue.ts`)

Tái sử dụng triết lý của `apps/web/src/lib/material-upload-queue.ts` (không phụ thuộc React để unit test thuần trên Bun/Node), tùy biến chuyên sâu cho **2 tầng concurrency không đồng nhất** (Video Extract = 1, Network Upload = 2):

```ts
export const SPEAKING_VIDEO_EXTRACT_CONCURRENCY = 1;
export const SPEAKING_UPLOAD_CONCURRENCY = 2;

export type SpeakingQueueItemStatus =
	| "queued"
	| "extracting"
	| "uploading"
	| "processing"
	| "error";

export interface SpeakingUploadQueueItem {
	id: string;
	/** File gốc học viên chọn (giữ lại để retry nếu cần; với video chỉ giữ tới khi trích xong hoặc nếu cần hiển thị tên/size). */
	sourceFile: File;
	sourceType: string;
	fingerprint: string; // `${file.name}\0${file.size}\0${file.lastModified}`
	isVideo: boolean;
	status: SpeakingQueueItemStatus;
	/** File audio sẵn sàng upload (audio gốc hoặc File audio đã tách từ video). */
	preparedFile: File | null;
	preparedType: string | null;
	extractedFrom: ExtractedFromMeta | null;
	extractProgress: number | null; // 0..1 hoặc null (indeterminate)
	uploadProgress: number; // 0..1
	errorMessage: string | null;
	retryable: boolean;
	/** Khóa Hủy khi đã chuyển sang `processing` (byte cuối đã rời trình duyệt). */
	controller: AbortController | null;
}
```

**Cơ chế vận hành của `SpeakingUploadQueueManager`:**
1. **Nhận batch file từ `MediaDropzone` (`multiple = true`) hoặc nút `"Thêm file"`:**
   - Gọi `validateQuizMediaBatch(pickedFiles, SPEAKING_AUDIO_MAX_BYTES, { videoMaxBytes: SPEAKING_VIDEO_INPUT_MAX_BYTES, maxFiles: SPEAKING_MEDIA_MAX_FILES, existingCount: persistedMediaItems.length + activeInFlightCount })` (chú ý: item đang ở trạng thái `error` **KHÔNG** chiếm `usedSlots`).
   - Lọc trùng `fingerprint` với các item đang chờ/đang tải trong hàng đợi (báo thông báo nhẹ nếu có file trùng hoặc vượt giới hạn).
   - Các file hợp lệ được tạo thành `SpeakingUploadQueueItem` ở trạng thái `queued` và đưa ngay vào scheduler.
2. **Scheduler 2 tầng độc lập:**
   - **Tầng 1 (Video Extraction Worker, `concurrency = 1`):**
     - Chỉ lấy các item `status === "queued" && isVideo && preparedFile === null` theo thứ tự FIFO.
     - Đổi sang `"extracting"`, gọi `extractAudioFileFromVideo(item.sourceFile, item.sourceType, { signal })`.
     - Thành công: gán `preparedFile = result.file`, `preparedType = result.type`, `extractedFrom = { name: item.sourceFile.name, size: item.sourceFile.size }`, đưa về trạng thái `"queued"` để Tầng 2 nhặt ngay (và giải phóng reference nặng nếu có).
     - Hủy (`aborted`): xóa item khỏi hàng đợi (không hiện lỗi).
     - Lỗi tách: đánh dấu `status = "error"`, `retryable = result.retryable`.
   - **Tầng 2 (Upload Worker, `concurrency = 2`):**
     - Lấy các item `status === "queued" && preparedFile !== null` theo thứ tự FIFO (**file audio không phải chờ video đang tách ở Tầng 1**).
     - Đổi sang `"uploading"`, gọi `uploadQuizMediaItem(attemptId, item.preparedFile, item.preparedType, { signal, onProgress })`.
     - Khi `onProgress(fraction)` đạt `fraction >= 1`: chuyển sang `"processing"` (tắt nút Hủy vì server có thể đang commit DB, giống hành vi `progressState` hiện tại).
     - Thành công: xóa item khỏi hàng đợi cục bộ, gọi `appendQuizDetailMediaItem(queryClient, source, res.item, res.media)`, lưu `localPreviewById` từ `item.preparedFile` để phát lại ngay không tốn mạng.
     - Thất bại:
       - `AbortError`: xóa item khỏi hàng đợi, gọi `refetch` để đối chiếu server.
       - `401`: gọi `abortAll()`, kích hoạt `onAuthError()` đúng 1 lần.
       - `409 ATTEMPT_SUBMITTED`: gọi `abortAll()`, kích hoạt `onAlreadySubmitted()` đúng 1 lần.
       - `409 MEDIA_LIMIT_EXCEEDED`: đánh dấu item `error` (`retryable: false`, message `"Đã đạt giới hạn tối đa 10 file bài nói."`), hủy các item `queued` khác chưa chạy, gọi `refetch`.
       - Lỗi riêng từng file (`413`, `415`, `400`, `0` mất mạng, `5xx`): **cô lập hoàn toàn** — chỉ cập nhật `errorMessage` + `retryable` trên đúng item đó; các file khác trong hàng đợi vẫn tiếp tục tải lên bình thường!
3. **Thao tác người dùng trên từng item lỗi / đang chạy:**
   - **Hủy (`cancelItem(id)`):** Gọi `item.controller?.abort()`; nếu item vẫn đang `queued` thì gỡ trực tiếp khỏi queue ngay lập tức.
   - **Thử lại (`retryItem(id)`):** Nếu `usedSlots >= 10` báo lỗi giới hạn; ngược lại chuyển lại thành `"queued"` — **nếu `preparedFile !== null` (video đã tách thành công trước khi rớt mạng), đi thẳng vào Tầng 2 upload mà không tách video lại!**
   - **Bỏ qua / Xóa thẻ lỗi (`dismissErrorItem(id)`):** Gỡ item lỗi khỏi danh sách UI.

### 6.2. TanStack Query Repo & Quản Lý Bộ Nhớ Preview (`apps/student/src/lib/repos/quiz.ts`)

1. **Query `?mediaV=2`:**
   - `quizDetailPath`: gắn `?mediaV=2`.
   - `fetchAttemptSummary`: `/api/student/attempts/${id}?mediaV=2`.
   - `fetchAttemptDetail`: `/api/student/attempts/${id}/detail?includeRefs=1&mediaV=2`.
2. **API functions mới:**
   - `uploadQuizMediaItem(attemptId, file, type, opts)` → `POST /api/student/attempts/${attemptId}/media` (XHR raw body + `X-File-Name`, parse `quizMediaItemUploadResponseSchema`).
   - `deleteQuizMediaItem(attemptId, mediaId)` → `DELETE /api/student/attempts/${attemptId}/media/${mediaId}` (parse `quizMediaItemDeleteResponseSchema`).
   - `fetchQuizMediaObjectUrl(attemptId, opts?: { mediaId?: string; signal?: AbortSignal })` → gọi `.../media/${mediaId}` khi có `mediaId`, ngược lại `.../media`; giữ nguyên cơ chế tự chữa `403 STUDENT_ORG_MISMATCH` 1 lần và kiểm `QUIZ_MEDIA_TYPES`.
3. **Cache Helpers (bảo toàn `prevUpdatedAt` cho timer đồng hồ):**
   - `appendQuizDetailMediaItem(queryClient, source, item, mirrorMedia)`: thêm `item` vào `attempt.mediaItems` (khử trùng theo `id`, sắp theo `position ASC`), đồng thời cập nhật `attempt.media = mirrorMedia`.
   - `removeQuizDetailMediaItem(queryClient, source, mediaId, nextMirrorMedia)`: loại bỏ `mediaId` khỏi `attempt.mediaItems` và cập nhật `attempt.media = nextMirrorMedia`.
   - `isAttemptAwaitingGrade`: bổ sung kiểm tra `(attempt.mediaItems?.length ?? 0) > 0` bên cạnh `Boolean(attempt.media)`.
4. **Blob URL Memory Hygiene (`speaking-submission-panel.tsx`):**
   - Lưu `localPreviewById: Map<string, { url: string; extractedFrom: ExtractedFromMeta | null }>` trong `useRef` + state.
   - Khi xóa 1 file đã upload (`handleDeleteItem(mediaId)`) hoặc khi unmount component: gọi `URL.revokeObjectURL(entry.url)` ngay lập tức để không rò rỉ bộ nhớ trình duyệt khi thao tác qua lại 10 file.

### 6.3. Bề Mặt UI Học Viên (`apps/student` & `packages/ui`)

1. **`quiz-take-view.tsx` (`apps/student/src/components/quiz/quiz-take-view.tsx`):**
   - Đọc `mediaItems = resolveAttemptMediaItems(attempt)` (`persistedMediaItems.length > 0` thay cho `media !== null`).
   - `onQueueStateChange({ busy, extracting, activeCount })` cập nhật `mediaUploading` và `mediaExtracting`.
   - **Khóa điều hướng & khóa Nộp bài:**
     - `beforeunload` và `useBlocker` chặn rời trang khi `busy === true` (đang tách hoặc đang tải/xử lý bất kỳ file nào).
     - `resolveSubmitDisabledReason` khóa nút `"Nộp bài"` khi `mediaExtracting`, `mediaUploading`, hoặc `mediaItems.length === 0`.
     - Khi `mediaItems.length >= 1` và `!mediaExtracting && !mediaUploading`: **cho phép bấm "Nộp bài"** ngay cả khi có item lỗi độc lập trong queue (hiển thị chú thích nhẹ trong `QuizSubmitGuardDialog` nếu đang có file lỗi: *"Lưu ý: X file tải lỗi chưa được đính kèm sẽ không có trong bài nộp."*).
   - `shouldGuardExit`: `hasInProgressWork` kiểm tra `mediaItems.length > 0 || mediaUploading || mediaExtracting`.
   - Truyền `mediaCount={mediaItems.length}` xuống `QuizSpeakingFooter`.
2. **`QuizSpeakingFooter` (`packages/ui/src/components/quiz/quiz-speaking-footer.tsx`):**
   - Giữ nguyên contract `data-testid="navigator-progress"`.
   - Props: `{ hasMedia: boolean; mediaCount?: number }`.
   - Hiển thị:
     - `count === 0`: `"Chưa tải file bài nói"` (giữ nguyên text cũ để toàn bộ test E2E hiện có không gãy).
     - `count === 1 && mediaCount === undefined`: `"Đã tải file bài nói"`.
     - `mediaCount >= 1`: `"Đã tải ${mediaCount}/${SPEAKING_MEDIA_MAX_FILES} file bài nói"`.
3. **`SpeakingSubmissionPanel` (`apps/student/src/components/quiz/speaking-submission-panel.tsx`):**
   - **Header mục:** Hiển thị badge bộ đếm `${usedSlots}/${SPEAKING_MEDIA_MAX_FILES} file` (cập nhật live).
   - **Danh sách file đã lưu (`persistedMediaItems`):** Render theo `position ASC`, mỗi thẻ có: số thứ tự `#1`, `#2`…, icon Audio/Video, tên file, dung lượng + thời gian tải lên, ghi chú tách video nếu có trong phiên, trình phát `QuizMediaPlayer` (truyền `mediaId={item.id}`, key `${item.id}:${item.uploadedAt}:${item.type}:${item.size}`), và nút `Xoá` (gọi xác nhận qua `QuizDialog` theo đúng item đang chọn).
   - **Danh sách item đang xử lý / lỗi (`queueItems`):** Render ngay dưới danh sách đã lưu với trạng thái từng file (`Đang chờ tách`, `Đang tách âm thanh… (%)`, `Đang chờ tải`, `Đang tải… (%)`, `Đang xử lý…`, `Lỗi` kèm nút `Thử lại` / `Bỏ`).
   - **Vùng chọn nhiều file (`MediaDropzone`):**
     - Luôn hiển thị với `multiple={true}` khi `usedSlots < 10` (chuyển sang bố cục gọn khi đã có ≥ 1 file: *"Kéo thả hoặc chọn thêm file (tối đa 10 file, mỗi file ≤ 50 MB audio / 200 MB video)"*).
     - Khi `usedSlots >= 10`: ẩn dropzone (hoặc khóa) và hiển thị thông báo trạng thái đã đạt tối đa 10/10 file; xóa bớt file sẽ mở lại vùng chọn ngay.
   - **Window drag/drop guard:** cho phép kéo thả thêm file từ bất kỳ đâu vào dropzone khi `usedSlots < 10`; nếu `usedSlots >= 10` nhắc học viên xóa bớt file trước khi thêm mới.
4. **Màn Kết Quả (`apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx`):**
   - Lấy `const mediaItems = resolveAttemptMediaItems(summary);`.
   - Khi `mediaItems.length > 0`, hiển thị tiêu đề `"Bài nói của bạn (${mediaItems.length} file)"` (hoặc `"Bài nói của bạn"` khi 1 file), render danh sách từng thẻ Attachment + `QuizMediaPlayer` với `mediaId={item.id}` và `key={item.id}`.

### 6.4. Bề Mặt UI Giáo Viên (`apps/web`)

1. **`apps/web/src/lib/repos/grading.ts`:**
   - `fetchSubmission`: gửi `/${encodeURIComponent(attemptId)}?v=2&includeRefs=1&mediaV=2`.
   - `fetchSubmissionMediaObjectUrl(attemptId, opts?: { mediaId?: string; signal?: AbortSignal; baseUrl?: string })` (giữ tương thích signature cũ nếu cần bằng helper hoặc overload nhận `(attemptId, signalOrOpts, baseUrl)` để không gãy caller/test cũ).
2. **`SubmissionMediaPlayer` (`apps/web/src/components/grading/submission-media-player.tsx`):**
   - Thêm prop tùy chọn `mediaId?: string` (truyền xuống `fetchSubmissionMediaObjectUrl`).
   - **Chống phát chồng (`pauseOtherMediaElements`):** Thêm `onPlay={(e) => pauseOtherMediaElements(e.currentTarget)}` lên cả `<audio>` và `<video>` (hiện `QuizMediaPlayer` đã có nhưng `SubmissionMediaPlayer` chưa có — bắt buộc bổ sung để giáo viên chuyển nghe giữa 10 file không bị chồng tiếng!).
3. **`SubmissionView` (`apps/web/src/components/grading/submission-view.tsx`):**
   - Đọc `const mediaItems = resolveAttemptMediaItems(sub);`.
   - **Khi `mediaItems.length === 1`:** Giữ nguyên layout sticky audio bar hiện tại (và truyền `mediaId={mediaItems[0].id}`), bảo toàn 100% logic auto-converted video và focus management.
   - **Khi `mediaItems.length >= 2`:** Hiển thị header tóm tắt `"Bài nói gồm ${mediaItems.length} file"` + tổng dung lượng; render danh sách từng thẻ có nhãn thứ tự `File ${index + 1}/${mediaItems.length}`, tên file, dung lượng, và `<SubmissionMediaPlayer key={...} media={item} mediaId={item.id} attemptId={sub.attemptId} />` (bỏ sticky toàn khung để không che danh sách 10 file trên màn hình laptop).
4. **`apps/web/src/routes/_auth/grading/$attemptId.tsx`:**
   - Cập nhật điều kiện kích hoạt `speakingTranscript`: `data.skill === "speaking" && resolveAttemptMediaItems(data).length > 0`.
5. **`SpeakingTranscriptPanel` (`apps/web/src/components/grading/speaking-transcript-panel.tsx`):**
   - Đọc `analysis?.skippedFiles ?? []`. Nếu `skippedFiles.length > 0` (kể cả khi `status === "ready"` hoặc `"transcribed"`), hiển thị banner cảnh báo tông `warn` ngay trên đầu transcript:
     - Ví dụ: *"Có ${skippedFiles.length} file không thể tạo transcript tự động — vui lòng nghe trực tiếp ở trình phát phía trên:"* kèm danh sách tên file + dung lượng + lý do tiếng Việt (`Vượt quá 25 MB giới hạn STT tự động`, `Video không có âm thanh`, `Không đọc được âm thanh từ video`, `Không nhận diện được lời nói`, v.v.).

---

## 7. Manifest File Tạo Mới & Chỉnh Sửa (Đợt 2 — Implementation)

| Tầng | File | Trạng thái | Thay đổi chính |
| :--- | :--- | :--- | :--- |
| **DB** | `packages/db/src/schema/quiz-attempt-media.ts` | **Tạo mới** | Định nghĩa bảng `quiz_attempt_media` + 3 index + 2 CHECK constraint. |
| **DB** | `packages/db/src/schema/index.ts` | Sửa | Export `* from "./quiz-attempt-media"`. |
| **DB** | `packages/db/src/schema/quiz-attempt.ts` | Sửa | Cập nhật comment mô tả `media_*` là mirror của file đầu tiên trong `quiz_attempt_media`. |
| **DB** | `packages/db/src/schema/speaking-transcript-analysis.ts` | Sửa | Thêm cột `fileResultsJson: text("file_results_json")`. |
| **DB** | `packages/db/src/migrations/0138_quiz_attempt_media.sql` | **Tạo mới** | DDL bảng `quiz_attempt_media`, indexes, `ALTER TABLE speaking_transcript_analysis`, và SQL backfill idempotent. |
| **DB** | `packages/db/src/migrations/meta/_journal.json` | Sửa | Đăng ký entry `idx: 138` (`0138_quiz_attempt_media`). |
| **API** | `packages/api/src/contracts.ts` | Sửa | Thêm `SPEAKING_MEDIA_MAX_FILES = 10`, `SPEAKING_STT_MAX_BYTES = 25 MB`, `STUDENT_MEDIA_ERROR_CODES`, `quizAttemptMediaItemSchema`, `speakingAnalysisSkippedFileSchema`, response schemas, `.optional()` `mediaItems` trên 4 DTO; nâng `SPEAKING_AUDIO_MAX_BYTES` → `50 MB` và `SPEAKING_TRANSCRIPT_MAX` → `40_000`. |
| **API** | `packages/api/src/lib/quiz-media.ts` | Sửa | Thêm `validateQuizMediaFile`, `validateQuizMediaBatch`, `resolveAttemptMediaItems`; giữ nguyên `validateQuizMediaFiles` single-file. |
| **UI** | `packages/ui/src/components/quiz/media-dropzone.tsx` | Sửa | Hỗ trợ opt-in `multiple`, `onFiles`, `promptLabel`, `buttonLabel`. |
| **UI** | `packages/ui/src/components/quiz/quiz-speaking-footer.tsx` | Sửa | Thêm `mediaCount?: number` hiển thị `"Đã tải X/10 file bài nói"` (giữ `data-testid="navigator-progress"`). |
| **Server** | `apps/server/src/lib/attempt-media.ts` | **Tạo mới** | `loadAttemptMediaList`, `loadAttemptMediaBatch`, `buildPromoteLegacyMediaStmt`, `buildSyncAttemptMediaMirrorStmt`, `toQuizAttemptMediaItem`, `computeSpeakingMediaFingerprint`. |
| **Server** | `apps/server/src/lib/media-response.ts` | Sửa | Bổ sung `toQuizAttemptMediaItem` hoặc dùng chung helper serialize item không lộ `mediaKey`. |
| **Server** | `apps/server/src/app.ts` | Sửa | Đăng ký CORP `same-site` + `Referrer-Policy: no-referrer` cho `/api/student/attempts/:attemptId/media/:mediaId` và `/api/grading/:attemptId/media/:mediaId` trước `secureHeaders`. |
| **Server** | `apps/server/src/routes/student.ts` | Sửa | Cập nhật `createQuizWriteGuard`; thêm `POST .../media`, `DELETE .../media/:mediaId`, `GET .../media/:mediaId` (hỗ trợ `Range/206`); cập nhật `PUT/DELETE/GET .../media` legacy, `POST /submit`, và `?mediaV=2` trên GET quiz/summary/detail. |
| **Server** | `apps/server/src/routes/student-practice.ts` | Sửa | Trả `mediaItems` (theo quy tắc opt-in `?mediaV=2` / `> 1` file) trong `GET /practice/:testId/quiz`. |
| **Server** | `apps/server/src/routes/grading.ts` | Sửa | Thêm `GET /:attemptId/media/:mediaId` (hỗ trợ `Range/206`); cập nhật `GET /:attemptId` (`?mediaV=2`, `mediaItems`), `GET /:attemptId/media`, `suggest-comment`, và `DELETE /demo-sample` cleanup `quiz_attempt_media`. |
| **Server** | `apps/server/src/lib/assignments/class-assignment-service.ts` | Sửa | Cập nhật `recallClassAssignment` xóa `quiz_attempt_media` trả về `mediaKey` trước khi xóa `quiz_attempt` để dọn đủ R2. |
| **Server** | `apps/server/src/routes/kernel.ts` | Sửa | Cập nhật `DELETE /enrollments/:enrollmentId` (nhánh `active`) xóa `quiz_attempt_media` trả về `mediaKey` trước khi xóa `quiz_attempt` để dọn đủ R2. |
| **Server** | `apps/server/src/lib/speaking-analysis/media.ts` | Sửa | Tách `SPEAKING_ANALYSIS_AUDIO_MAX_BYTES = SPEAKING_STT_MAX_BYTES` (`25 MB`). |
| **Server** | `apps/server/src/lib/speaking-analysis/openai-analyzer.ts` | Sửa | Bổ sung chỉ dẫn prompt tránh trích nhãn `[File N]` làm quote lỗi. |
| **Server** | `apps/server/src/lib/speaking-analysis/service.ts` | Sửa | Pipeline STT đa file (semaphore `2` luồng / `26 MB` RAM, skip `> 25 MB` không fail toàn bài, checkpoint `file_results_json` & multi-pass resume, Zero-PII `[File N]`, CAS update theo `quiz_attempt_media.id`, xuất `skippedFiles`). |
| **Server** | `apps/server/src/lib/ai-grading/run-grading.ts` | Sửa | Đọc `mediaKeys[]` từ `quiz_attempt_media` và chạy transcriber cho tất cả các file Speaking. |
| **Student** | `apps/student/src/lib/speaking-upload-queue.ts` | **Tạo mới** | Pure-TS upload queue 2 tầng (Video extract `concurrency = 1`, XHR upload `concurrency = 2`), cô lập lỗi, retry không tách lại, abort/halt toàn cục. |
| **Student** | `apps/student/src/lib/speaking-video-audio-extractor.ts` | Sửa | Cập nhật copy giới hạn từ `25 MB` → `50 MB`. |
| **Student** | `apps/student/src/lib/repos/quiz.ts` | Sửa | Thêm `?mediaV=2`, `uploadQuizMediaItem`, `deleteQuizMediaItem`, `appendQuizDetailMediaItem`, `removeQuizDetailMediaItem`, mở rộng `fetchQuizMediaObjectUrl` & `isAttemptAwaitingGrade`. |
| **Student** | `apps/student/src/components/quiz/speaking-upload-state.ts` | Sửa | Cập nhật copy `50 MB`, thêm map lỗi `MEDIA_LIMIT_EXCEEDED`, giữ thuần logic lỗi upload/reject. |
| **Student** | `apps/student/src/components/quiz/quiz-media-player.tsx` | Sửa | Thêm prop `mediaId?: string` để phát từng file riêng lẻ. |
| **Student** | `apps/student/src/components/quiz/speaking-submission-panel.tsx` | Sửa | Chuyển sang UI đa file (`1..10`), danh sách file đã lưu + item đang tách/tải/lỗi, bộ đếm `X/10`, dropzone `multiple`, revoke preview per-id. |
| **Student** | `apps/student/src/components/quiz/quiz-take-view.tsx` | Sửa | Tích hợp trạng thái queue (`hasInFlight`, `hasExtracting`), `resolveAttemptMediaItems`, footer `mediaCount`, thông báo file lỗi khi xác nhận nộp bài. |
| **Student** | `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx` | Sửa | Render danh sách nhiều file Speaking + `QuizMediaPlayer` theo `mediaId` trên trang Summary. |
| **Web** | `apps/web/src/lib/repos/grading.ts` | Sửa | Thêm `mediaV=2` ở `fetchSubmission`; mở rộng `fetchSubmissionMediaObjectUrl` hỗ trợ `mediaId`. |
| **Web** | `apps/web/src/components/grading/submission-media-player.tsx` | Sửa | Thêm `mediaId?: string` + `pauseOtherMediaElements` khi `onPlay`. |
| **Web** | `apps/web/src/components/grading/submission-view.tsx` | Sửa | Render 1 file (giữ sticky bar) vs `>= 2` file (danh sách đánh số `File i/N` + player độc lập). |
| **Web** | `apps/web/src/components/grading/speaking-transcript-panel.tsx` | Sửa | Thêm banner cảnh báo `skippedFiles` (> 25 MB / lỗi tách / không có tiếng) + cập nhật text copy giới hạn STT. |
| **Web** | `apps/web/src/routes/_auth/grading/$attemptId.tsx` | Sửa | Cập nhật check `resolveAttemptMediaItems(data).length > 0`. |

---

## 8. Chiến Lược Kiểm Thử & Danh Sách Test

### 8.1. Ma Trận Kiểm Thử 6 Tầng

1. **DB Migration Test (`apps/server/src/quiz-attempt-media-migration.test.ts` — tạo mới):**
   - Áp `0000..0137`, seed `quiz_attempt` (Speaking 1 file đầy đủ metadata, Speaking legacy thiếu `media_size`/`media_name`/`media_uploaded_at`, Writing/Reading `media_key = NULL`), áp `0138`.
   - Kiểm chứng: bảng `quiz_attempt_media` + 3 index + cột `speaking_transcript_analysis.file_results_json` tồn tại; backfill chính xác `id = 'qam_' || id` & `position = 1`; idempotent khi chạy lại lệnh backfill; `CHECK (position >= 1)` và `CHECK (media_size >= 0)` hoạt động đúng; `ON DELETE CASCADE` khi xóa `quiz_attempt`; `/readyz` trả `200 {"ok":true}`.
2. **Packages API & UI Unit Tests:**
   - `packages/api/src/lib/quiz-media.test.ts`: test `validateQuizMediaFile`, `validateQuizMediaBatch` (lô hợp lệ, lô trộn file lỗi + hợp lệ không làm hụt slot, vượt trần `maxFiles = 10` trả `limitExceeded = true`, `existingCount = 8` + chọn 5 file → 2 accepted + 3 rejected `"limit"`, giữ nguyên `validateQuizMediaFiles` single-file cho Vocab), `resolveAttemptMediaItems`.
   - `packages/api/src/lib/speaking-analysis.test.ts` & `packages/api/src/lib/media-audio-extract.test.ts`: kiểm chứng `SPEAKING_AUDIO_MAX_BYTES = 50 MB`, `SPEAKING_STT_MAX_BYTES = 25 MB`, `SPEAKING_MEDIA_MAX_FILES = 10`, giữ `QUIZ_MEDIA_MAX_BYTES = 50 MB`.
3. **Server Integration & Unit Tests:**
   - `apps/server/src/routes/student-quiz-media.test.ts`:
     - `POST /attempts/:id/media` upload 1..10 file thành công (`201`), nhận audio `30 MB` và `50 MB` (`<= 50 MB`), từ chối `50 MB + 1` (`413`), từ chối `video/*` trực tiếp (`415`), từ chối magic byte giả (`415`), từ chối sai Origin CSRF (`403`), bảo vệ bypass writeGuard không mở lọt endpoint JSON khác.
     - File thứ 11 trả `409 MEDIA_LIMIT_EXCEEDED` và **xóa bù object R2** (`store.deletedKeys`).
     - **Race condition trên D1:** bắn 3 request `POST` song song khi đã có 9 file → đúng 1 request thắng (`201`, tổng DB = 10), 2 request thua (`409 MEDIA_LIMIT_EXCEEDED`), và **cả 2 object R2 dư đều bị xóa bù**.
     - `DELETE /attempts/:id/media/:mediaId`: xóa file #1 → mirror `quiz_attempt.media_*` tự trỏ sang file #2; xóa file cuối → mirror về `NULL`; xóa sau khi submit → `409 ATTEMPT_SUBMITTED`; double-delete → `200` idempotent; R2 object bị xóa sau commit.
     - `GET /attempts/:id/media/:mediaId`: stream `200` và `206 Partial Content` (`Range`), chặn IDOR chéo student/org (`404`), kiểm header `Cross-Origin-Resource-Policy: same-site`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `CSP: default-src 'none'; sandbox`.
     - `POST /submit` race với `DELETE` file cuối cùng; deploy-skew `?mediaV=2` vs không truyền `?mediaV=2` (1 file ẩn `mediaItems`, `>= 2` file hiện `mediaItems`); legacy `PUT /DELETE /GET /media` vẫn pass 100%.
   - `apps/server/src/lib/speaking-analysis/service.test.ts` & `apps/server/src/routes/grading-speaking-analysis.test.ts`:
     - Ghép transcript đa file (`[File 1]`, `[File 2]`, không gửi `mediaName` gốc lên OpenAI, `wordCount` không đếm header).
     - Bài hỗn hợp (`3 MB` + `35 MB` + `4 MB`): file `35 MB` không gọi `store.get` / không nạp RAM, bị đưa vào `skippedFiles`, 2 file còn lại vẫn STT + phân tích AI thành công!
     - Toàn bộ file > `25 MB` → `status = "failed"`, `errorCode = SPEAKING_ANALYSIS_MEDIA_TOO_LARGE` (non-retryable).
     - Multi-pass checkpoint: giả lập hết soft budget sau file #3 (`passState = "yielded"`) → `finalizeSpeakingAnalysis` tự đánh thức pass #2 xử lý tiếp file #4..#6 mà không mất transcript đã lưu.
     - `GET /api/grading/:attemptId/media/:mediaId` (`200`/`206`, IDOR chéo org `404`, CORP `same-site`).
     - `retriggerSpeakingAnalysis` nhận diện thay đổi media qua fingerprint `v2:<sha256>`.
   - `apps/server/src/lib/ai-grading/run-grading.test.ts`: transcriber đọc đủ toàn bộ `mediaKeys[]` theo thứ tự `position ASC`.
   - `apps/server/src/enrollment-removal.test.ts`: xóa học viên khỏi lớp khi có draft Speaking 3 file → xóa sạch toàn bộ 3 object R2 (không chỉ file đầu).
   - `apps/server/src/routes/class-assignment-recall.test.ts`: thu hồi bài tập khi học viên có draft Speaking 3 file → xóa sạch toàn bộ 3 object R2.
4. **Student Unit Tests:**
   - `apps/student/test/speaking-upload-queue.test.ts` (**tạo mới**): chọn 10 file 1 lượt; chọn 12 file (10 nhận + 2 báo vượt giới hạn); trộn file lỗi + hợp lệ không chiếm slot; khử trùng `fingerprint`; xác nhận `SPEAKING_VIDEO_EXTRACT_CONCURRENCY = 1` (video #2 không bắt đầu trước khi video #1 xong); `SPEAKING_UPLOAD_CONCURRENCY = 2`; audio chạy ngay trong lúc video đang tách; cô lập lỗi 1 file + retry upload không tách lại video; hủy 1 file đang tách/đang upload; halt toàn bộ queue khi `401` / `409 ATTEMPT_SUBMITTED`.
   - Cập nhật `apps/student/test/speaking-upload-state.test.ts`, `apps/student/test/speaking-submission-panel.test.tsx`, `apps/student/test/speaking-video-audio-extractor.test.ts`.
5. **Web Unit Tests:**
   - `apps/web/src/components/grading/submission-view.test.tsx`: render danh sách 3 file bài nói kèm từng `SubmissionMediaPlayer(mediaId)`, kiểm chứng `pauseOtherMediaElements`, tương thích ngược 1 file.
   - `apps/web/src/components/grading/speaking-transcript-panel.test.tsx`: render banner cảnh báo `skippedFiles` cho file `> 25 MB`.
6. **Playwright E2E Tests (`apps/e2e/specs/`):**
   - Cập nhật `apps/e2e/specs/student-quiz-take-review.spec.ts` & bổ sung spec multi-upload (`apps/e2e/specs/student-speaking-multi-upload.spec.ts` hoặc mở rộng `teacher-speaking-transcript.spec.ts`):
     1. Học viên chọn 3 file (2 audio + 1 video) trong 1 lượt → video tự tách audio tuần tự → 3 file tải lên → `F5` reload còn nguyên 3 file đúng thứ tự → xóa 1 file → còn 2 file → nộp bài → màn Summary phát lại được cả 2 file.
     2. Học viên chọn 12 file cùng lúc → chỉ chấp nhận tối đa 10 file và hiện thông báo giới hạn rõ ràng; file audio `> 50 MB` bị chặn ngay ở client.
     3. Giáo viên mở `/grading/$attemptId` → thấy đủ 2 file, phát độc lập từng file (không chồng tiếng), xem transcript ghép `[File 1]` / `[File 2]`, và kịch bản có 1 file `> 25 MB` vẫn xem được transcript của file `<= 25 MB` kèm banner cảnh báo file bị bỏ qua.

### 8.2. Các Test Hiện Hữu Cần Cập Nhật Kỳ Vọng (Do Đổi Trần `25 MB → 50 MB` & Multi-File)

- `apps/student/test/speaking-upload-state.test.ts`: cập nhật assertion copy `"25 MB"` → `"50 MB"` và xử lý thông báo nhiều file / giới hạn 10 file.
- `apps/student/test/speaking-submission-panel.test.tsx`: cập nhật assertion hint/footer (`"25 MB"` → `"50 MB"`, `"Đã tải file bài nói"` vs `"Đã tải X/10 file bài nói"` khi truyền `mediaCount`).
- `apps/student/test/speaking-video-audio-extractor.test.ts`: cập nhật assertion `25 MB` → `50 MB`.
- `apps/server/src/routes/student-quiz-media.test.ts`: giữ bộ test legacy `PUT /media` nhưng cập nhật test quá dung lượng lên `SPEAKING_AUDIO_MAX_BYTES + 1` (`50 MB + 1`), đồng thời giữ các test `SPEAKING_ANALYSIS_AUDIO_MAX_BYTES` (`25 MB`) trong `service.test.ts` & `grading-speaking-analysis.test.ts` trỏ đúng vào `SPEAKING_STT_MAX_BYTES`.

### 8.3. Lệnh Kiểm Chứng Chuẩn Bắt Buộc Sau Triển Khai

```bash
pnpm --filter @teacher-os/api test
pnpm --filter @teacher-os/server test
pnpm --filter @teacher-os/student test
pnpm --filter @teacher-os/web test
pnpm check-types
pnpm check
pnpm --filter @teacher-os/e2e test -- --grep "speaking"
```

---

## 9. Rủi Ro Kỹ Thuật & Biện Pháp Giảm Thiểu (Risk Register)

| Rủi ro | Mức độ | Biện pháp giảm thiểu đã khóa trong thiết kế |
| :--- | :---: | :--- |
| **1. Race condition vượt 10 file trên D1** khi client tải song song / mở nhiều tab | Cao | Conditional `INSERT ... SELECT ... WHERE COUNT < 10` trong `db.batch` + xóa bù R2 ngay khi 0 row trả về (ADR-004). |
| **2. OOM tab trình duyệt di động** khi học viên chọn nhiều video 100–200 MB cùng lúc | Cao | Tuần tự hóa bước tách video (`SPEAKING_VIDEO_EXTRACT_CONCURRENCY = 1`), nhả reference video thô ngay sau tách, upload giới hạn `concurrency = 2` (ADR-002, Mục 6.1). |
| **3. OOM Cloudflare Workers / lỗi OpenAI 413** với file audio `25–50 MB` | Cao | Tách `SPEAKING_STT_MAX_BYTES = 25 MB`; pre-skip file `> 25 MB` không gọi `store.get`; semaphore tổng RAM STT `<= 26 MB` (ADR-002, ADR-005, ADR-006). |
| **4. Hết ngân sách `waitUntil` `22 s`** khi STT 10 file | Trung bình | Checkpoint từng file vào `file_results_json`; yield mềm ở `18.5 s` và tự resume đa lượt qua `finalizeSpeakingAnalysis` khi poll (ADR-006). |
| **5. Vỡ Zod `.strict()` trong cửa sổ rolling deploy** | Cao | Hybrid opt-in `?mediaV=2`, không thêm key `mediaItems` với payload `0..1` file khi chưa opt-in, giữ nguyên route legacy (ADR-003). |
| **6. Rò rỉ object R2 mồ côi** khi xóa `quiz_attempt` qua cascade (`recall`, `remove enrollment`, `demo-sample`) | Cao | `DELETE FROM quiz_attempt_media ... RETURNING media_key` **TRƯỚC** `DELETE FROM quiz_attempt` trong cùng `db.batch` (Mục 4.G). |
| **7. Lộ PII tên file gốc lên OpenAI** | Trung bình | Transcript ghép chỉ dùng nhãn ẩn danh `[File 1]`, `[File 2]`; `speakingAudioFilename` chỉ gửi `speaking.<ext>` (Mục 5.2). |
| **8. Thiếu header `CORP: same-site` trên endpoint stream `/:mediaId` mới** | Cao | Đăng ký explicit cả `/api/student/attempts/:attemptId/media/:mediaId` và `/api/grading/:attemptId/media/:mediaId` trước `secureHeaders` trong `apps/server/src/app.ts` (Mục 4.E). |
