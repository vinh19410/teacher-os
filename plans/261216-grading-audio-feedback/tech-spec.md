# Technical Specification — Ghi âm Nhận xét Song song Văn bản khi Chấm bài Speaking & Writing

- **Worktree:** `/data/projects/teacher-os-feat-grading-audio-feedback`
- **Nhánh:** `feat/grading-audio-feedback` (nền `origin/develop` @ `ab1efd30`)
- **Ngày lập:** 2026-12-16
- **System Architect:** Khoa (System Architect)
- **Tài liệu đồng bộ:**
  - `plans/261216-grading-audio-feedback/po-spec.md` (`AC-01`..`AC-27`, `EC-01`..`EC-20`, `BR-AUDIO-01`)
  - `plans/261216-grading-audio-feedback/ux-spec.md` (bố cục 4 bề mặt, máy trạng thái 9 trạng thái, microcopy, tokens Light/Dark, WCAG AA & bảng `data-testid`)
- **Phạm vi v1:**
  - Áp dụng cho **mọi lượt chấm Writing & Speaking đã nộp** (`status === "submitted"`) tại `/grading/$attemptId` (`apps/web`): bài giao lớp (`mode = "assignment"`), bài tự luyện (`mode = "practice"`, kể cả đề nhiều phần `promptParts`), và bài kết hợp **Hybrid Writing** (`writingPart !== null`), trên cả 2 thang điểm **IELTS (`ielts`, Band 0–9)** và **Giao tiếp (`communication_100`, 0–100)**.
  - Cổng học viên (`apps/student`): phủ đủ **3 bề mặt** hiển thị nhận xét giáo viên — `AttemptGradeCard` (Speaking, Writing thường & Writing split-screen `scrollable`), `AttemptGradeCard` ở trang chi tiết Hybrid Writing (`$attemptId.detail.tsx`), và `WritingReview` mở inline trong `/history` (`HistoryList`).
  - **Ngoài phạm vi v1:** Placement Test (`/leads`, `/students/$studentId`), bài tự chấm (`kind: "auto"`), upload file audio có sẵn từ máy, STT/transcript cho giọng nhận xét của giáo viên, nhiều clip trên một bài, cắt ghép sóng âm, và tạo panel xem lại Speaking mới trong `HistoryList`.

---

## Tóm tắt Quyết định Kiến trúc (ADR)

### ADR-001: Tách bảng staging `grading_feedback_audio_draft` khỏi `ai_grading_draft` và tách rạch ròi với cột công bố trên `quiz_attempt`
- **Bối cảnh:** Bảng `ai_grading_draft` (`packages/db/src/schema/ai-grading-draft.ts`) gắn chặt với máy trạng thái chấm AI (`ai_processing → ai_drafted → teacher_reviewing → published`), Ví Credit, và cơ chế khóa lạc quan `version` cho `useGradingAutoSave` (`409 E-selfomy-alignment-011`). Ngoài ra, nhiều bài chấm tay thuần, bài cũ hoặc môi trường tắt `AI_ENABLED` không có dòng `ai_grading_draft` (`aiDraft = null`).
- **Quyết định:**
  1. Thêm **5 cột công bố nullable** `feedback_audio_*` vào bảng `quiz_attempt` (`packages/db/src/schema/quiz-attempt.ts`) — đây là **nguồn sự thật duy nhất** mà cổng học viên được phép đọc.
  2. Tạo **bảng staging riêng** `grading_feedback_audio_draft` (`packages/db/src/schema/grading-feedback-audio-draft.ts`, PK `attempt_id`, 1:1 với `quiz_attempt`, có `version` CAS độc lập và cột `action` `'replace' | 'delete'`).
- **Hệ quả:**
  - **Cô lập cấu trúc tuyệt đối (`BR-AUDIO-01`):** `apps/server/src/routes/student.ts` tuyệt đối không import hay query `grading_feedback_audio_draft`; bản ghi nháp và bản ghi chờ cập nhật sau công bố bất khả xâm phạm về mặt cấu trúc đối với cổng học viên.
  - **Không bao giờ gây `409 E-selfomy-alignment-011` giả (`AC-12`):** Upload/xoá audio nháp chỉ tác động `grading_feedback_audio_draft`, **không sửa** `ai_grading_draft.version` hay `status`, nên giáo viên hoặc TA có thể ghi âm xen kẽ kéo slider / gõ `#grade-feedback` auto-save hoặc dùng `AiCommentSuggester` / `SpeakingTranscriptPanel` mà không làm mất dữ liệu hay đụng `ai_processing`.
  - Hoạt động đồng nhất cả khi `aiDraft === null` lẫn khi bài có `ai_grading_draft`.

### ADR-002: Mô hình Hybrid Staging/Commit cho Pre-Publish (`grade === null`) vs Post-Publish (`grade !== null`)
- **Bối cảnh:**
  - Khi bài **chưa công bố (`grade === null`)**: `AC-09` yêu cầu dừng ghi xong là phải tự động lưu nháp lên server để tải lại trang hoặc đồng nghiệp (`canReviewGrade`, kể cả TA) mở lại vẫn thấy ngay, trong khi học viên chưa thấy gì (`AC-10`).
  - Khi bài **đã công bố (`grade !== null`)**: `AC-17`, `AC-18`, `AC-19` và `ux-spec.md` yêu cầu mọi thao tác thêm mới, ghi lại (`Audio v2`), hoặc đánh dấu xoá (`pending_delete`) phải giữ nguyên kết quả đang công bố (`Audio v1`) cho học viên, và **nếu giáo viên Huỷ modal hoặc tải lại trang (`F5`) mà chưa bấm `"Cập nhật điểm"`**, kết quả công bố cũ phải còn nguyên vẹn và lần reload sau hiển thị đúng `Audio v1` đang công bố (không làm giáo viên nhầm giữa bản chưa gửi và bản học viên đang thấy).
- **Quyết định:**
  - **Pre-publish (`isPublished === false`):** Client gọi `PUT /api/grading/:attemptId/feedback-audio` ngay sau khi dừng ghi hợp lệ (`>= 1s`, `<= 15 MB`). Server lưu R2 + upsert `grading_feedback_audio_draft (action = 'replace')`. Khi giáo viên bấm **"Gửi điểm"** (`POST /api/grading/:attemptId/grade`), `db.batch` **promote nguyên tử** metadata sang `quiz_attempt.feedback_audio_*` và xoá dòng staging.
  - **Post-publish (`isPublished === true`):** Khớp đúng cách điểm và text trong `GradeForm` vận hành sau khi đã publish (không auto-save lên server):
    - Khi giáo viên ghi `Audio v2` hoặc bấm `Xoá` (`pending_delete`) trên bài đã publish, thay đổi được giữ ở **state cục bộ của phiên trình duyệt** (`postPublishAudioChange`), kiểm tra cục bộ (`>= 1s`, `<= 15 MB`, đọc magic bytes) và phát preview qua `URL.createObjectURL(blob)` — **chưa gọi `PUT`/`DELETE` lên server** → bấm Huỷ / `F5` / rời trang **không sinh rác R2** và reload hiển thị chính xác `Audio v1`.
    - Chỉ khi giáo viên xác nhận **"Xác nhận cập nhật"** trong `PublishGradeConfirmModal`:
      - Nhánh thêm/thay `Audio v2`: client chạy tuần tự 2 bước — (1) `PUT /api/grading/:attemptId/feedback-audio` (yêu cầu `canPublishGrade`) ghi `Audio v2` vào `grading_feedback_audio_draft` (học viên vẫn chỉ nghe `Audio v1`), (2) `POST /api/grading/:attemptId/grade` với `feedbackAudioAction: "commit_draft"` & `feedbackAudioVersion` commit nguyên tử sang `quiz_attempt` và xoá `Audio v1` trên R2 sau commit. Nếu bước 2 lỗi (`409` hoặc mất mạng), client giữ lại `stagedVersion` để retry không cần upload lại, đồng thời gửi `DELETE ?scope=draft` best-effort nếu giáo viên đóng/huỷ sau khi lỗi; phía server có thêm lazy sweep dọn dòng staging post-publish quá hạn (`> 24h`).
      - Nhánh xoá (`pending_delete`): 1 request `POST /api/grading/:attemptId/grade` với `feedbackAudioAction: "delete"` đặt 5 cột `quiz_attempt.feedback_audio_* = NULL` và xoá `Audio v1` trên R2 sau commit.
      - Nhánh chỉ sửa điểm/text: `POST /api/grading/:attemptId/grade` với `feedbackAudioAction: "keep"` giữ nguyên `Audio v1`.
    - Vẫn hỗ trợ đầy đủ `DELETE /api/grading/:attemptId/feedback-audio` (`?scope=draft|effective`) trên API server (đặt `action = 'delete'` hoặc dọn staging) phục vụ mọi kiểm thử tích hợp API độc lập.

### ADR-003: Tái sử dụng R2 Bucket `MEDIA` (`deps.getMediaStore`), Magic Bytes Streaming & HTTP `206 Range`
- **Bối cảnh:** Dự án đã có hạ tầng `MediaStore` (`apps/server/src/lib/media-store.ts`), adapter R2 (`apps/server/src/lib/r2-media-store.ts` với `FixedLengthStream` + `enforceDeclaredSize`), adapter đĩa E2E (`apps/e2e/src/fs-media-store.ts`), `peekStream`, `matchesLibraryAudioMagic`, `parseByteRange`, và `mediaObjectResponse`.
- **Quyết định:**
  - Dùng lại `deps.getMediaStore?.()` (bucket `MEDIA`, không thêm binding R2 mới trong `alchemy.run.ts`) với tiền tố tách biệt: `grading-feedback-audio/${orgId}/${attemptId}/${crypto.randomUUID()}.${ext}`.
  - Upload raw binary qua `PUT` (không dùng `multipart/form-data`, kế thừa kiểm CSRF `Origin` trong `apps/server/src/routes/kernel.ts` mà không bị guard `Content-Type: application/json` vốn chỉ áp cho `POST` tại `kernel.ts:320`), chặn trần **`15 MB` (`15_728_640` bytes)**, kiểm `peekStream(64)` + `matchesLibraryAudioMagic`, và kiểm byte thực qua `enforceDeclaredSize`.
  - Stream phát lại qua helper mới `servePrivateAudioObject` dùng `parseByteRange` + `mediaObjectResponse`, hỗ trợ `Accept-Ranges: bytes`, `206 Partial Content`, `416 Range Not Satisfiable`, `Cache-Control: private, no-store`, `Content-Security-Policy: default-src 'none'; sandbox`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Opener-Policy: same-origin`, và đăng ký `Cross-Origin-Resource-Policy: same-site` + `Referrer-Policy: no-referrer` trong `apps/server/src/app.ts`.

### ADR-004: Codec Ghi âm Tương thích Chéo & Cơ chế Tải `Blob` On-Demand Kết hợp `Range/206`
- **Bối cảnh:** `AC-24` yêu cầu ghi âm và phát lại mượt trên Chrome, Edge, Firefox, Safari macOS và iOS Safari; `ux-spec.md` (Mục 1.3 mục 6, Mục 2.1, Mục 3.2) thống nhất mô hình tải `Blob` on-demand khi bấm nghe (**`Nghe nhận xét`** / **`Nghe lại nhận xét`** / **`Nghe thử`**) tương đồng với `QuizMediaPlayer` và `SubmissionMediaPlayer`, không tự tải audio khi mới mở trang/modal.
- **Quyết định:**
  - **Ghi âm (`MediaRecorder`):** Thứ tự ưu tiên MIME `["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/ogg"]` (`audio/mp4` chạy được trên Chrome/Edge 126+ lẫn Safari macOS/iOS; Firefox/Chromium headless tự fallback sang `audio/webm` / `audio/ogg`). Sau khi dừng ghi, client đọc 64 byte đầu của `Blob` qua `resolveFeedbackAudioUploadMeta` (tái sử dụng `detectSpeakingAudioMimeFromBytes` trong `packages/api/src/placement-test-contracts.ts`) để chuẩn hóa MIME thực (trị lỗi WebKit/iOS gắn `video/mp4` hoặc chuỗi rỗng `""`).
  - **Phát lại phía Client (`apps/web` & `apps/student`):**
    - Khi vừa ghi âm trong phiên ở `GradeForm`/`PublishGradeConfirmModal` (đã có `localUrl`), `<audio controls preload="metadata" src={localUrl}>` hiển thị ngay.
    - Khi tải lại từ server (ở `FeedbackAudioRecorder`, `PublishGradeConfirmModal` nút **`Nghe thử`**, và `FeedbackAudioPlayer` phía học viên nút **`Nghe nhận xét`**): bấm 1 chạm mới gọi `fetch` kèm cookie (+ header `x-student-org-id` & tự chữa `403 STUDENT_ORG_MISMATCH` 1 lần như `fetchQuizMediaObjectUrl`), kiểm `Content-Type` thuộc `LIBRARY_AUDIO_MIME`, tạo `URL.createObjectURL(blob)` gắn vào `<audio controls>`, gọi `void audioRef.current?.play().catch(() => {})` (nuốt êm lỗi autoplay nếu iOS Safari chặn play sau async), và gắn `download={feedbackAudioDownloadFilename(audio.type)}` cho link fallback `playback_error`. Caller gắn `key={audio.uploadedAt}` và component tự `AbortController.abort()` + `URL.revokeObjectURL()` khi đổi bài hoặc unmount.
  - **Phía Server:** Endpoint `GET` hỗ trợ đầy đủ cả toàn bộ file (`200`) lẫn HTTP `Range` (`206 Partial Content`) và `createStudentGuard` nhận cả header `x-student-org-id` lẫn query `?org=`, đảm bảo hoạt động cả qua Blob fetch lẫn direct streaming URL nếu cần mở rộng.
  - **Chống phát chồng (`AC-08`, `AC-23`):** Helper `pauseOtherMediaElements` tạm dừng mọi `<audio>`/`<video>` khác trên trang khi bắt đầu ghi âm (GV) hoặc bấm phát ở `FeedbackAudioPlayer` / `QuizMediaPlayer` (HV).

### ADR-005: Tương thích ngược Wire Contract `.strict()` (Zero Rolling-Deploy Breakage)
- **Bối cảnh:** Các schema Zod trong `packages/api/src/contracts.ts` dùng `.strict()`. Khi deploy lệch nhịp ngắn giữa Worker server và SPA client (`lmsWorker`), việc chèn key mới lạ vào mọi payload sẽ làm bundle cũ văng lỗi `Unrecognized key`.
- **Quyết định:**
  - Mọi trường mới trên wire (`QuizAttemptGrade.feedbackAudio`, `TeacherSubmission.feedbackAudioDraft`, `QuizGradeInput.feedbackAudioAction`, `QuizGradeInput.feedbackAudioVersion`) đều khai báo `.optional()`.
  - Server **chỉ serialize key** `feedbackAudio` trong `toQuizAttemptGrade` khi `feedbackAudioKey !== null` và **chỉ serialize key** `feedbackAudioDraft` trong `TeacherSubmission` khi bài chưa publish và có dòng staging — đảm bảo **100% bài cũ hoặc bài không có audio giữ nguyên cấu trúc JSON cũ**.

---

## 1. Database Schema & Migration `0136`

### 1.1. Mở rộng bảng `quiz_attempt` (`packages/db/src/schema/quiz-attempt.ts`)

Thêm 5 cột nullable ngay sau cột `gradeFeedback` / `gradedAt` để lưu metadata bản ghi âm nhận xét **đã công bố chính thức** cho học viên:

```ts
// Trong packages/db/src/schema/quiz-attempt.ts (bổ sung vào quizAttempt)
feedbackAudioKey: text("feedback_audio_key"),
feedbackAudioType: text("feedback_audio_type"),
feedbackAudioSize: integer("feedback_audio_size"),
feedbackAudioDurationSec: integer("feedback_audio_duration_sec"),
feedbackAudioUploadedAt: integer("feedback_audio_uploaded_at", {
	mode: "timestamp_ms",
}),
```

- **Quy ước dữ liệu:**
  - `feedbackAudioKey`: R2 object key dạng `grading-feedback-audio/<orgId>/<attemptId>/<uuid>.<ext>`, `null` = bài chưa công bố hoặc không có audio nhận xét.
  - `feedbackAudioType`: MIME audio đã chuẩn hoá thuộc `LIBRARY_AUDIO_MIME` (vd `audio/mp4`, `audio/webm`, `audio/ogg`, `audio/mpeg`, `audio/wav`, `audio/aac`).
  - `feedbackAudioSize`: kích thước byte thực tế (`1..15728640`).
  - `feedbackAudioDurationSec`: thời lượng làm tròn giây (`1..300`), nullable để tương thích nếu header `X-Audio-Duration` vắng mặt trên một client đặc biệt.
  - `feedbackAudioUploadedAt`: mốc thời gian tải file lên (`timestamp_ms`), đồng thời làm cache-buster (`key={audio.uploadedAt}`) trên UI.
  - Cập nhật comment đầu file `quiz-attempt.ts` giải thích rõ `feedback_audio_*` là dữ liệu **đã công bố** cho học viên; mọi bản ghi nháp/chờ cập nhật nằm riêng ở bảng `grading_feedback_audio_draft`.

### 1.2. Bảng mới `grading_feedback_audio_draft` (`packages/db/src/schema/grading-feedback-audio-draft.ts`)

Tạo file `packages/db/src/schema/grading-feedback-audio-draft.ts` và export theo thứ tự alphabet trong `packages/db/src/schema/index.ts` (giữa `exam-import-job` và `invoice`):

```ts
import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	sqliteTable,
	text,
} from "drizzle-orm/sqlite-core";
import { organization } from "./organization";
import { quizAttempt } from "./quiz-attempt";

export type GradingFeedbackAudioDraftAction = "replace" | "delete";

/**
 * Bản ghi âm nhận xét đang ở vùng staging/nháp cho một `quiz_attempt`.
 * Tách khỏi `quiz_attempt` để bảo đảm cô lập cấu trúc với cổng học viên
 * (BR-AUDIO-01) và tách khỏi `ai_grading_draft` để thao tác upload/xoá audio
 * không làm tăng `ai_grading_draft.version` (tránh xung đột giả E-011 với
 * `useGradingAutoSave` và hoạt động ngay cả khi `aiDraft = null`).
 *
 * - `action = 'replace'`: chứa bản ghi âm nháp (trước publish) hoặc bản ghi mới
 *   đang chờ "Cập nhật điểm" (sau publish).
 * - `action = 'delete'`: đánh dấu gỡ bản ghi âm đã công bố khi bấm "Cập nhật điểm".
 */
export const gradingFeedbackAudioDraft = sqliteTable(
	"grading_feedback_audio_draft",
	{
		attemptId: text("attempt_id")
			.primaryKey()
			.references(() => quizAttempt.id, { onDelete: "cascade" }),
		orgId: text("org_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		action: text("action")
			.$type<GradingFeedbackAudioDraftAction>()
			.notNull(),
		audioKey: text("audio_key"),
		audioType: text("audio_type"),
		audioSize: integer("audio_size"),
		durationSec: integer("duration_sec"),
		uploadedAt: integer("uploaded_at", { mode: "timestamp_ms" }),
		version: integer("version").notNull().default(1),
		updatedAt: integer("updated_at", { mode: "timestamp_ms" })
			.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
			.notNull(),
		updatedBy: text("updated_by").notNull(),
	},
	(table) => [
		index("grading_feedback_audio_draft_org_idx").on(table.orgId),
		check(
			"grading_feedback_audio_draft_action_ck",
			sql`(${table.action} = 'replace' AND ${table.audioKey} IS NOT NULL AND ${table.audioType} IS NOT NULL AND ${table.audioSize} IS NOT NULL AND ${table.uploadedAt} IS NOT NULL) OR (${table.action} = 'delete' AND ${table.audioKey} IS NULL AND ${table.audioType} IS NULL AND ${table.audioSize} IS NULL AND ${table.durationSec} IS NULL AND ${table.uploadedAt} IS NULL)`,
		),
	],
);
```

### 1.3. Migration SQL `0136` (`packages/db/src/migrations/0136_grading_feedback_audio.sql`)

```sql
ALTER TABLE `quiz_attempt` ADD `feedback_audio_key` text;--> statement-breakpoint
ALTER TABLE `quiz_attempt` ADD `feedback_audio_type` text;--> statement-breakpoint
ALTER TABLE `quiz_attempt` ADD `feedback_audio_size` integer;--> statement-breakpoint
ALTER TABLE `quiz_attempt` ADD `feedback_audio_duration_sec` integer;--> statement-breakpoint
ALTER TABLE `quiz_attempt` ADD `feedback_audio_uploaded_at` integer;--> statement-breakpoint
CREATE TABLE `grading_feedback_audio_draft` (
	`attempt_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`action` text NOT NULL,
	`audio_key` text,
	`audio_type` text,
	`audio_size` integer,
	`duration_sec` integer,
	`uploaded_at` integer,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_by` text NOT NULL,
	FOREIGN KEY (`attempt_id`) REFERENCES `quiz_attempt`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT `grading_feedback_audio_draft_action_ck` CHECK((`action` = 'replace' AND `audio_key` IS NOT NULL AND `audio_type` IS NOT NULL AND `audio_size` IS NOT NULL AND `uploaded_at` IS NOT NULL) OR (`action` = 'delete' AND `audio_key` IS NULL AND `audio_type` IS NULL AND `audio_size` IS NULL AND `duration_sec` IS NULL AND `uploaded_at` IS NULL))
);--> statement-breakpoint
CREATE INDEX `grading_feedback_audio_draft_org_idx` ON `grading_feedback_audio_draft` (`org_id`);
```

Đồng thời cập nhật qua `drizzle-kit generate` (hoặc đồng bộ chuẩn):
- `packages/db/src/migrations/meta/_journal.json`: thêm entry `"idx": 136`, `"version": "6"`, `"tag": "0136_grading_feedback_audio"`, `"breakpoints": true`.
- `packages/db/src/migrations/meta/0136_snapshot.json`: snapshot khớp 100% schema mới (cần cho `drizzle-kit` các PR kế tiếp).

### 1.4. Backward Compatibility & Readiness Probe (`/readyz`)

- **Dữ liệu cũ trên D1:** 5 `ALTER TABLE quiz_attempt ADD ...` đều là cột nullable không có `NOT NULL` hay biểu thức default phức tạp → SQLite/D1 thực thi O(1) chỉ đổi schema metadata. Toàn bộ attempt cũ tự động có 5 cột `feedback_audio_* = NULL`.
- **Tác động lên `/readyz` (`apps/server/src/routes/readiness.ts`):**
  - `REQUIRED_OBJECTS` tự động suy diễn thêm 2 object từ Drizzle schema (`grading_feedback_audio_draft` và index `grading_feedback_audio_draft_org_idx`).
  - `REQUIRED_COLUMN_TOTAL` tự động cộng thêm `5` cột của `quiz_attempt` + `11` cột của `grading_feedback_audio_draft` = `+16` cột.
  - Nếu Worker mới chạy trên D1 chưa áp `0136`, `/readyz` lập tức trả `503 {"ok":false}` thay vì gây lỗi runtime `no such column: feedback_audio_key`.
  - Tham số bind của `PROBE_QUERY` vẫn giữ nguyên là **1 tham số JSON** qua `json_each(?)` (< giới hạn 100 bound parameters của Cloudflare D1).

### 1.5. Kế hoạch Migration Test (`apps/server/src/grading-feedback-audio-migration.test.ts`)

Theo mẫu `apps/server/src/quiz-attempt-grade-scale-migration.test.ts`:
1. Áp tuần tự `0000`..`0135` trên `:memory:` libsql client.
2. Seed `organization`, `student`, `class`, `assignment_prompt`, `class_assignment`, `quiz_attempt` (gồm 1 bài đã chấm từ trước và 1 bài mới nộp) + `ai_grading_draft`.
3. Áp `0136_grading_feedback_audio.sql` và kiểm chứng:
   - Row cũ trong `quiz_attempt` giữ nguyên điểm/nhận xét cũ và có đủ 5 cột `feedback_audio_* === null`.
   - Insert hợp lệ vào `grading_feedback_audio_draft` với `action = 'replace'` (đủ metadata) và `action = 'delete'` (5 cột audio = `NULL`) thành công.
   - Ràng buộc `CHECK` từ chối: `action = 'replace'` thiếu `audio_key`/`audio_type`/`audio_size`/`uploaded_at`; `action = 'delete'` còn giữ `audio_key`; `action = 'unknown'`.
   - Xoá `quiz_attempt` kích hoạt `ON DELETE CASCADE` xoá sạch dòng tương ứng trong `grading_feedback_audio_draft`.
   - `PROBE_QUERY` trên `/readyz` khớp 100% `200 {"ok":true}` sau khi chạy `0136` (và kiểm thử trong `readiness.test.ts` rớt xuống `503` khi thiếu cột hoặc index mới).

---

## 2. Luồng Draft vs Published, Atomic Commit (`db.batch`) & Dọn rác R2

### 2.1. Sơ đồ Luồng Trạng thái End-to-End

```mermaid
flowchart TD
    A["Mở /grading/:attemptId"] --> B{"Bài đã publish?<br/>(grade !== null)"}

    B -->|"Chưa (grade === null)"| C["Ghi âm xong (>= 1s, <= 15 MB)"]
    C --> D["PUT /api/grading/:id/feedback-audio<br/>(canReviewGrade: GV & TA)"]
    D --> E["Lưu R2 K_draft +<br/>grading_feedback_audio_draft (v1)<br/>[Học viên thấy 404 - BR-AUDIO-01]"]
    E -->|"Ghi lại"| D2["PUT mới -> R2 K_draft2,<br/>CAS version v1 -> v2, xoá K_draft"]
    E -->|"Xoá nháp"| F["DELETE /feedback-audio<br/>xoá row staging + R2 K_draft"]
    E -->|"GV bấm Gửi điểm"| G["POST /api/grading/:id/grade<br/>(canPublishGrade)"]
    G --> H["db.batch nguyên tử:<br/>promote K_draft -> quiz_attempt<br/>+ DELETE grading_feedback_audio_draft"]

    B -->|"Đã publish (có K_v1 hoặc null)"| I{"Thao tác của GV (canPublishGrade)"}
    I -->|"Ghi âm mới / Ghi lại (Audio v2)"| J["Giữ Blob cục bộ client (preview URL)<br/>Server vẫn giữ K_v1 cho học viên"]
    J -->|"Huỷ modal / Reload F5"| K["Huỷ Blob cục bộ, revoke URL<br/>HV & GV đều thấy K_v1, 0 rác R2"]
    J -->|"Xác nhận Cập nhật điểm"| L["Bước 1: PUT /feedback-audio -> K_v2 (staging)<br/>(HV vẫn nghe K_v1)"]
    L --> M["Bước 2: POST /grade (commit_draft)<br/>db.batch cập nhật K_v2 + xoá staging<br/>-> background xoá K_v1 khỏi R2"]
    I -->|"Xoá (pending_delete)"| N["Đánh dấu pending_delete cục bộ<br/>(HV vẫn nghe K_v1)"]
    N -->|"Hoàn tác / Reload F5"| K
    N -->|"Xác nhận Cập nhật điểm"| O["POST /grade (feedbackAudioAction='delete')<br/>db.batch xoá cột feedback_audio_*<br/>-> background xoá K_v1 khỏi R2"]
```

### 2.2. Bảo toàn Atomic Commit (`db.batch`) & Chống "Deadly Race" D1/R2

Cloudflare D1 không có multi-statement SQL transaction mở qua nhiều lượt gọi mạng; mọi commit phải chạy trong **1 lời gọi `db.batch([...])`** có điều kiện CAS + `(SELECT changes() = 1)` tương tự chuẩn ở `apps/server/src/routes/grading.ts:1989-2042`.

#### Phân tích "Deadly Race" cần chặn
Giả sử Tab 1 của Giáo viên gửi `POST /api/grading/:attemptId/grade` (đọc `staging.version = 1`, `audioKey = K1`), cùng lúc Tab 2 (hoặc Trợ giảng) gọi `PUT /api/grading/:attemptId/feedback-audio` ghi `K2` (`version = 2`) và lên lịch xoá `K1` khỏi R2:
- **Nếu không kiểm version/key trong CAS:** Tab 1 có thể ghi `K1` vào `quiz_attempt.feedback_audio_key` đúng lúc Tab 2 vừa xoá `K1` trên R2 → **học viên nhận link chết 404 (mất dữ liệu)!**
- **Cách chặn triệt để:**
  1. Trong `PUT` / `DELETE /api/grading/:attemptId/feedback-audio`, nếu đang ở chế độ pre-publish (`loaded.row.gradedAt === null`), điều kiện `WHERE` phải chứa guard `publishedGuardSql` kiểm tra `quiz_attempt.graded_at IS NULL`:
     - Nếu GV vừa publish ở Tab 1 xong thì TA ở Tab 2 gọi `PUT`/`DELETE` sẽ trượt `publishedGuardSql` → `discardNew()` xoá ngay `K2` trên R2 và trả `409 FEEDBACK_AUDIO_LOCKED_PUBLISHED` (hoặc `GRADE_PUBLISH_FORBIDDEN` cho TA).
  2. Trong `POST /api/grading/:attemptId/grade`:
     - `quiz_attempt` và `ai_grading_draft` đọc lại tươi trong handler (`stagingRow`, `draft`, `loaded.row.feedbackAudioKey`).
     - Khi `feedbackAudioAction === "commit_draft"`: kiểm tra `stagingRow && stagingRow.action === "replace"`; nếu client truyền `feedbackAudioVersion` thì yêu cầu `stagingRow.version === body.data.feedbackAudioVersion` (lệch → trả `409 FEEDBACK_AUDIO_CONFLICT` ngay, **không chạm điểm**). Trong câu `UPDATE` đầu tiên của batch, kèm thêm predicate CAS đảm bảo `stagingRow.version` và `quizAttempt.feedbackAudioKey` (giá trị `oldPublishedKey`) không bị luồng khác thay đổi giữa lúc đọc và lúc ghi!
     - Khi `feedbackAudioAction === "keep"` hoặc `"delete"`: kèm predicate `oldPublishedAudioMatchSql` (`feedback_audio_key IS NULL` hoặc `= oldPublishedKey`), và nếu phát hiện có `stagingRow` phát sinh ngoài ý muốn trên pre-publish (`gradedAt === null`) thì yêu cầu không cho bỏ sót im lặng (nếu `feedbackAudioAction === undefined`, mặc định tương thích ngược là tự nhận `"commit_draft"` khi có `stagingRow.action === "replace"`, `"delete"` khi `stagingRow.action === "delete"`, và `"keep"` khi không có `stagingRow`).

#### Bẫy nghiêm trọng của `changes()` trên SQLite/D1 ở nhánh `draft === null`
Trong `grading.ts:2023-2042`, khi attempt không có dòng `ai_grading_draft` (`draft === null`), statement thứ 2 là `UPDATE ai_grading_draft ... WHERE ... AND (SELECT changes() = 1)` trả về **0 dòng bị ảnh hưởng**, làm `changes()` của SQLite sau statement đó trở về **`0`**.
Do đó, trong `db.batch([...])`, statement **`DELETE FROM grading_feedback_audio_draft WHERE ... AND (SELECT changes() = 1)` BẮT BUỘC phải đặt ngay SAU `UPDATE quiz_attempt` và TRƯỚC `UPDATE ai_grading_draft`**, và **chỉ thêm vào mảng batch khi thực sự có `stagingRow` cần dọn**:

- **Nhánh 1 — Đã có dòng `ai_grading_draft` (`draft !== null`):**
  1. `Stmt 1:` `UPDATE ai_grading_draft SET status = 'published', ... WHERE attempt_id = ? AND org_id = ? AND version = ? AND <stagingGuardSql> AND <publishedAudioGuardSql> RETURNING attempt_id`
     *(Trong đó `<stagingGuardSql>` dùng `EXISTS (SELECT 1 FROM grading_feedback_audio_draft WHERE attempt_id = ? AND version = ?)` nếu cần khớp `stagingRow`, hoặc `NOT EXISTS (...)` nếu kỳ vọng không có staging mới chen ngang.)*
  2. `Stmt 2:` `UPDATE quiz_attempt SET ...publishInput, ...audioUpdateFields WHERE attemptWhere AND (SELECT changes() = 1) RETURNING id`
  3. `Stmt 3 (chỉ chèn khi stagingRow !== null):` `DELETE FROM grading_feedback_audio_draft WHERE attempt_id = ? AND org_id = ? AND version = ? AND (SELECT changes() = 1) RETURNING attempt_id`

- **Nhánh 2 — Chưa có dòng `ai_grading_draft` (`draft === null`):**
  1. `Stmt 1:` `UPDATE quiz_attempt SET ...publishInput, ...audioUpdateFields WHERE attemptWhere AND <publishedAudioGuardSql> AND <stagingGuardSql> AND NOT EXISTS (SELECT 1 FROM ai_grading_draft WHERE attempt_id = ? AND version != 1) RETURNING id`
  2. `Stmt 2 (chỉ chèn khi stagingRow !== null):` `DELETE FROM grading_feedback_audio_draft WHERE attempt_id = ? AND org_id = ? AND version = ? AND (SELECT changes() = 1) RETURNING attempt_id`
  3. `Stmt 3:` `UPDATE ai_grading_draft SET status = 'published', ... WHERE attempt_id = ? AND org_id = ? AND (SELECT changes() = 1)` *(bắt race nếu runner AI vừa chèn v1 ngay sát lúc publish; lưu ý nếu Stmt 2 chạy ở trên với 1 dòng deleted thì `changes()` vẫn là `1` cho Stmt 3; nếu `stagingRow === null` thì Stmt 3 chạy ngay sau Stmt 1 cũng đọc `changes() = 1`!).*

### 2.3. Kiểm kê Đầy đủ 9 Điểm Dọn R2 (Zero-Orphan Cleanup Matrix)

Mọi phép xoá R2 đều thực thi **sau khi DB commit thành công** (hoặc khi upload bị huỷ/thất bại), chạy non-blocking via `runInBackground` (trên Workers dùng `ctx.waitUntil`, trong test chạy async/await an toàn):

| # | Điểm phát sinh | Nguồn code hiện hữu | Key R2 cần xoá & Điều kiện an toàn |
| :-: | :--- | :--- | :--- |
| 1 | Upload thất bại / lỗi stream / `MediaSizeMismatchError` / thua CAS DB | `PUT /api/grading/:attemptId/feedback-audio` (mới) | Xoá ngay `newKey` (`discardNew()`); **tuyệt đối không** xoá `oldStagingKey` hay `publishedKey`. |
| 2 | Ghi lại bản mới đè bản staging cũ (`PUT` thắng CAS) | `PUT /api/grading/:attemptId/feedback-audio` (mới) | Xoá `oldStagingKey` (nếu `oldStagingKey !== null && oldStagingKey !== newKey`). Không chạm `quiz_attempt.feedback_audio_key`. |
| 3 | Xoá bản staging (`DELETE` thắng CAS) | `DELETE /api/grading/:attemptId/feedback-audio` (mới) | Xoá `oldStagingKey` (nếu `oldStagingKey !== null`). Không chạm `quiz_attempt.feedback_audio_key`. |
| 4 | Chốt/Cập nhật điểm (`POST /grade` thắng CAS) | `apps/server/src/routes/grading.ts:1924-2095` | • Với `commit_draft` hoặc `delete`: xoá `oldPublishedKey` nếu khác `null` và khác `newPublishedKey`.<br>• Nếu có `stagingRow` bị bỏ qua (vd `delete` hoặc `keep` trong khi có staging `replace` mồ côi): xoá thêm `stagingRow.audioKey` nếu khác `null` và khác `newPublishedKey`. |
| 5 | Reset bài mẫu dùng thử (`POST /api/grading/demo-sample`) | `apps/server/src/routes/grading.ts:1072-1221` | Đọc trước `quizAttempt.feedbackAudioKey` và `gradingFeedbackAudioDraft.audioKey` của `ids.attemptId`; reset 5 cột `feedbackAudio* = null` trong `onConflictDoUpdate` + thêm `db.delete(gradingFeedbackAudioDraft)` vào `db.batch`; sau batch xoá tập key thu thập được khỏi `MediaStore`. |
| 6 | Xoá bài mẫu dùng thử (`DELETE /api/grading/demo-sample`) | `apps/server/src/routes/grading.ts:1223-1284` | Đưa `db.delete(gradingFeedbackAudioDraft).where(...).returning({ audioKey })` (trước `delete(quizAttempt)`) và mở rộng `delete(quizAttempt).returning({ feedbackAudioKey })` trong `db.batch`; sau batch xoá toàn bộ key khỏi `MediaStore`. |
| 7 | Gỡ học viên khỏi lớp (`enrollment removal`) | `apps/server/src/routes/kernel.ts:2155-2235` | Hiện chỉ delete `quizAttempt` `in_progress` returning `{ mediaKey }` (thực tế `in_progress` chưa chấm nhưng phòng thủ vẫn mở rộng `returning` thêm `feedbackAudioKey` và quét `gradingFeedbackAudioDraft` của các attempt bị xoá để xoá luôn khỏi `MediaStore`). *(Lưu ý: `quizAttempt` `submitted` được giữ lại khi gỡ enrollment — khớp thiết kế hiện hành).* |
| 8 | Thu hồi bài giao chưa có học viên nộp (`recallClassAssignment`) | `apps/server/src/lib/assignments/class-assignment-service.ts:1758-1892` | Trước/cùng lệnh xoá `quizAttempt`, thêm `db.delete(gradingFeedbackAudioDraft).where(...).returning({ audioKey })` (nếu còn sót) và mở rộng `quizAttempt.returning({ id, studentId, mediaKey, feedbackAudioKey })`; gom unique cả `mediaKey`, `feedbackAudioKey`, `draftAudioKey` đưa vào `store.delete(...)` via `runInBackground`. |
| 9 | Lazy sweep bản staging post-publish bị kẹt (> 24 giờ) | `GET /api/grading` (`apps/server/src/routes/grading.ts:1049`) | Nếu trình duyệt giáo viên crash đúng giữa bước 1 (`PUT`) và bước 2 (`POST /grade`) khi sửa bài đã publish: trong `GET /api/grading`, chạy nền (`runInBackground`, `LIMIT 20`, không chặn response) dọn các dòng `grading_feedback_audio_draft` thuộc `orgId` có `updated_at < now - 24h` mà `quiz_attempt.graded_at IS NOT NULL`, sau khi xoá DB thành công (`returning({ audioKey })`) thì gọi `store.delete(audioKey)`. |

---

## 3. R2 `MediaStore`, Chuẩn hóa Định dạng, Magic Bytes & Bảo mật Streaming

### 3.1. Hằng số & Quy tắc Chuẩn hóa MIME (`packages/api/src/lib/feedback-audio.ts`)

Tách helper thuần TypeScript dùng chung cho cả `apps/server`, `apps/web`, và `apps/student`:

- **Giới hạn đã chốt (`po-spec.md` Mục 1.3):**
  - `GRADING_FEEDBACK_AUDIO_MAX_BYTES = 15 * 1024 * 1024` (`15_728_640` bytes)
  - `GRADING_FEEDBACK_AUDIO_MIN_DURATION_SEC = 1`
  - `GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC = 300` (5 phút)
  - `GRADING_FEEDBACK_AUDIO_WARN_REMAINING_SEC = 30` (nhắc nhẹ từ `04:30`)
- **Key R2:** `grading-feedback-audio/${orgId}/${attemptId}/${crypto.randomUUID()}.${ext}`
- **Allowlist Canonical MIME & Extension (thuộc `LIBRARY_AUDIO_MIME` trong `packages/api/src/library-contracts.ts` để tái dùng 100% `matchesLibraryAudioMagic`):**

| Canonical MIME | Đuôi file | Các MIME alias trình duyệt được chuẩn hoá | Chữ ký Magic Bytes kiểm tại server (`matchesLibraryAudioMagic`) |
| :--- | :--- | :--- | :--- |
| `audio/mp4` | `m4a` | `audio/x-m4a`, `audio/m4a`, `audio/mp4a-latm` *(client tách thêm `video/mp4` từ Safari/WebKit khi byte thật là ISO BMFF audio)* | ISO BMFF `ftyp` box, loại brand ảnh (`heic`, `avif`, `jp2 `) và loại `qt  ` |
| `audio/webm` | `webm` | *(client tách thêm `video/webm` từ Chrome/Electron khi `MediaRecorder` ghi audio-only trả về `video/webm`)* | EBML `1A 45 DF A3` + DocType `webm` hoặc `matroska` |
| `audio/ogg` | `ogg` | `audio/opus`, `audio/x-opus+ogg`, `audio/x-vorbis+ogg`, `audio/x-speex+ogg`, `application/ogg` | `OggS`, BOS flag `0x02`, page seq `0` |
| `audio/mpeg` | `mp3` | `audio/mp3`, `audio/x-mp3`, `audio/x-mpeg`, `audio/mpeg3`, `audio/x-mpeg-3` | `ID3` (v2.2–v2.4) hoặc MPEG Layer 3 sync |
| `audio/wav` | `wav` | `audio/x-wav`, `audio/wave`, `audio/vnd.wave` | `RIFF....WAVE` hoặc `RF64....WAVE` |
| `audio/aac` | `aac` | `audio/x-aac`, `audio/aacp`, `audio/adts`, `audio/vnd.dlna.adts`, `audio/x-hx-aac-adts` | ADTS sync (`FF Fx`), `ID3`, hoặc ISO BMFF |

- **Lưu ý bảo mật quan trọng về `video/*`:**
  - Trên **client** (`resolveFeedbackAudioUploadMeta(blobType, headBytes)`): tái sử dụng `detectSpeakingAudioMimeFromBytes(headBytes)` từ `packages/api/src/placement-test-contracts.ts:3012`. Nếu `MediaRecorder` của Safari iOS trả `blob.type = "video/mp4"` hoặc `""`, hoặc Chrome trả `"video/webm"`, client đọc 64 byte đầu của `Blob` để xác định đúng `audio/mp4` / `audio/webm` trước khi gửi `Content-Type` lên server.
  - Trên **server**: `normalizeFeedbackAudioMime(rawHeader)` **từ chối tuyệt đối** `video/mp4`, `video/webm`, `text/html`, `image/svg+xml`, `application/octet-stream`, chuỗi rỗng bằng `415 UNSUPPORTED_AUDIO_TYPE`. Server chỉ chấp nhận 6 canonical MIME (và các alias `audio/*` / `application/ogg` trong bảng trên) rồi kiểm tiếp `matchesLibraryAudioMagic(canonicalMime, peeked.head, size)`.

### 3.2. Thứ tự Kiểm tra Server-side cho `PUT /api/grading/:attemptId/feedback-audio`

Kế thừa chuẩn "kiểm rẻ trước, DB sau, stream magic bytes, R2, CAS cuối" từ `apps/server/src/routes/student.ts:3099-3255` và `student-placement-test.ts:968-1026`:

1. **Auth:** Kiểm `const ctx = c.get("kernelCtx")`; thiếu → `401`.
2. **Storage:** Kiểm `const store = deps.getMediaStore?.()`; thiếu → `503 { error: "media storage unavailable", code: "MEDIA_STORAGE_UNAVAILABLE" }`.
3. **Header rẻ trước (không chạm DB/R2 nếu header lỗi):**
   - `Content-Length`: phải khớp `/^\d+$/`. Thiếu/NaN → `411 { error: "length required" }`. Bằng `0` → `400 { error: "empty audio" }`. Lớn hơn `GRADING_FEEDBACK_AUDIO_MAX_BYTES` (`15_728_640`) → `413 { error: "audio too large", code: "AUDIO_TOO_LARGE" }`.
   - `Content-Type`: chuẩn hóa qua `normalizeFeedbackAudioMime(c.req.header("Content-Type") ?? "")`. `null` → hủy đọc stream + `415 { error: "unsupported audio type", code: "UNSUPPORTED_AUDIO_TYPE" }`.
   - `X-Audio-Duration` *(optional header)*: nếu có mặt, phải là số nguyên chuỗi `^\d+$`. Nếu `< 1` → `400 AUDIO_TOO_SHORT`; nếu `> 300` → `400 AUDIO_TOO_LONG`; nếu sai cú pháp → `400 INVALID_AUDIO_DURATION`.
4. **DB Ownership & Attempt Gate:** Gọi `loadGradableAttempt(db, attemptId, ctx.orgId)` → kiểm `orgId`, `status === "submitted"`, kỹ năng `writing` hoặc `speaking` (`404` / `409 NOT_SUBMITTED` / `400 SKILL_NOT_GRADABLE`).
5. **RBAC theo trạng thái công bố:**
   - `isPublished = loaded.row.gradedAt !== null && loaded.row.gradeScores !== null`.
   - Nếu `!isPublished`: yêu cầu `canReviewGrade(ctx.role)` → sai trả `403 { error: "grade review forbidden", code: "GRADE_REVIEW_FORBIDDEN" }`.
   - Nếu `isPublished`: yêu cầu `canPublishGrade(ctx.role)` → sai trả `403 { error: "grade publish forbidden", code: "GRADE_PUBLISH_FORBIDDEN" }` *(chặn cứng TA sửa audio sau khi đã công bố theo `AC-11`)*.
6. **Stream Magic Bytes (64 bytes, không buffer toàn bộ file vào RAM):**
   - `const body = c.req.raw.body; if (!body) return 400;`
   - `const peeked = await peekStream(body, Math.min(QUIZ_MEDIA_MAGIC_PEEK_BYTES, size + 1));`
   - Kiểm `(peeked.ended && peeked.readBytes !== size) || peeked.readBytes > size` → `await peeked.abort("size mismatch"); return 400 SIZE_MISMATCH`.
   - Kiểm `!matchesLibraryAudioMagic(contentType, peeked.head, size)` → `await peeked.abort("unsupported audio type"); return 415 UNSUPPORTED_AUDIO_TYPE`.
7. **Ghi R2 (`MediaStore.put`):**
   - `newKey = grading-feedback-audio/${ctx.orgId}/${loaded.row.id}/${crypto.randomUUID()}.${ext}`
   - `await store.put(newKey, peeked.stream, { contentType, size })` (R2 dùng `FixedLengthStream` + `enforceDeclaredSize`). Nếu bắt `MediaSizeMismatchError` → `discardNew()` + `400 SIZE_MISMATCH`.
8. **Upsert CAS vào `grading_feedback_audio_draft`:**
   - Pre-read `oldStaging` (nếu có) trước khi put (hoặc đọc ngay trước step 6 để không quên `oldStagingKey`).
   - Thực hiện upsert/update kèm điều kiện bảo vệ trạng thái publish để tránh race giữa TA và GV:
     - Khi `!isPublished`: đòi hỏi `EXISTS (SELECT 1 FROM quiz_attempt qa WHERE qa.id = ? AND qa.org_id = ? AND qa.status = 'submitted' AND qa.graded_at IS NULL)` và nếu `oldStaging` có mặt thì khớp `version = oldStaging.version` (hoặc `NOT EXISTS` nếu trước đó chưa có).
     - Khi `isPublished`: đòi hỏi `EXISTS (SELECT 1 FROM quiz_attempt qa WHERE qa.id = ? AND qa.org_id = ? AND qa.status = 'submitted' AND qa.graded_at IS NOT NULL)` và CAS theo `oldStaging.version` nếu có.
   - Nếu CAS trả `0` dòng: `discardNew()` xoá `newKey` khỏi R2, đọc lại attempt/draft để trả `409 FEEDBACK_AUDIO_LOCKED_PUBLISHED` (nếu `!isPublished` nhưng GV vừa publish xong) hoặc `409 FEEDBACK_AUDIO_CONFLICT` (nếu 2 tab upload cùng lúc).
   - Nếu CAS thắng và `oldStaging?.audioKey`: `inBackground("delete replaced grading feedback audio draft", () => store.delete(oldStaging.audioKey))`.

### 3.3. Middleware, CORS, Security Headers & HTTP `206 Range` Streaming

1. **Middleware CORP + Referrer (`apps/server/src/app.ts:408-440`):**
   Đăng ký cả 2 path vào mảng path trước `secureHeaders` (để chạy `await next()` rồi ghi đè `crossOriginResourcePolicy: "cross-origin"` của `secureHeaders`):
   - `"/api/grading/:attemptId/feedback-audio"`
   - `"/api/student/attempts/:attemptId/feedback-audio"`
   → Bảo đảm response luôn có:
   - `Cross-Origin-Resource-Policy: same-site` (chặn trang web ngoài nhúng `<audio>` kèm cookie `SameSite=None`).
   - `Referrer-Policy: no-referrer` (chặn rò rỉ `?org=` / `attemptId`).
2. **CORS Headers (`apps/server/src/app.ts:482-492`):**
   - Thêm `"X-Audio-Duration"` vào danh sách `allowHeaders`.
   - `allowMethods` đã có `"GET"`, `"POST"`, `"PUT"`, `"DELETE"`, `"OPTIONS"`.
   - `allowHeaders` đã có `"Content-Type"`, `"Range"`, `"x-student-org-id"`; `exposeHeaders` đã có `"Accept-Ranges"`, `"Content-Range"`, `"Content-Length"`, `"ETag"`.
3. **CSRF & Body Limit trên `/api/grading/*` (`apps/server/src/routes/kernel.ts:314-331`):**
   - Middleware toàn cục của `kernelRoutes` đã kiểm `Origin` cho mọi `POST`, `PUT`, `PATCH`, `DELETE`.
   - Guard `Content-Type: application/json` tại `kernel.ts:320` **chỉ áp lên `POST`**, nên `PUT /api/grading/:attemptId/feedback-audio` (raw binary audio) và `DELETE /api/grading/:attemptId/feedback-audio` đi qua tự nhiên mà không cần ngoại lệ bypass hay chỉnh middleware JSON; đồng thời `kernelRoutes` không đặt `bodyLimit` 4KB toàn cục lên `PUT`, nên giới hạn `15 MB` được route handler kiểm trực tiếp trên `Content-Length` + `enforceDeclaredSize`.
4. **Helper `servePrivateAudioObject` (`apps/server/src/lib/feedback-audio-response.ts`):**
   Tách logic streaming hỗ trợ `Range` (tham chiếu `apps/server/src/lib/placement-submission-service.ts:511-576`) dùng chung cho cả endpoint giáo viên và endpoint học viên:
   - Đọc `Range` header (`bytes=start-end` đơn; bỏ qua nếu có dấu phẩy `,` để tránh multi-range amplification).
   - Gọi `parseByteRange(rangeHeader, total)` (`apps/server/src/lib/byte-range.ts`):
     - Nếu không hợp lệ → trả `416 Range Not Satisfiable` kèm `Content-Range: bytes */${total}`, `Accept-Ranges: bytes`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`.
   - Gọi `store.get(key, requestedRange ? { offset: requestedRange.start, length: requestedRange.end - requestedRange.start + 1 } : undefined)`.
   - Nếu `requestedRange && object.range` (bảo vệ fallback 200 nếu mock `MediaStore` trong unit test trả toàn bộ stream không có `object.range`):
     - Trả `206 Partial Content`, `Content-Type` đã chuẩn hoá (allowlist `audio/*`, mặc định fallback `application/octet-stream`), `Content-Range: bytes ${requestedRange.start}-${requestedRange.end}/${total}`, `Content-Length: ${object.range.length}`, `Accept-Ranges: bytes`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Opener-Policy: same-origin`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cache-Control: private, no-store`, `Vary`.
   - Nếu không có `Range` (hoặc `object.range` vắng mặt):
     - Gọi `mediaObjectResponse(object, { mediaType, mediaName }, { acceptRanges: true, cacheControl: "private, no-store", vary })` (tự động set `Content-Disposition: inline`, `nosniff`, `COOP: same-origin`, `CSP: default-src 'none'; sandbox`, `Accept-Ranges: bytes`).

---

## 4. Shared Contracts & API Endpoints

### 4.1. Shared Contracts (`packages/api/src/contracts.ts`)

Định nghĩa tại `packages/api/src/contracts.ts` (đều dùng `.strict()`):

```ts
export const GRADING_FEEDBACK_AUDIO_MAX_BYTES = 15 * 1024 * 1024;
export const GRADING_FEEDBACK_AUDIO_MIN_DURATION_SEC = 1;
export const GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC = 300;

export const GRADING_FEEDBACK_AUDIO_ERROR_CODES = {
	MEDIA_STORAGE_UNAVAILABLE: "MEDIA_STORAGE_UNAVAILABLE",
	AUDIO_TOO_LARGE: "AUDIO_TOO_LARGE",
	AUDIO_TOO_SHORT: "AUDIO_TOO_SHORT",
	AUDIO_TOO_LONG: "AUDIO_TOO_LONG",
	INVALID_AUDIO_DURATION: "INVALID_AUDIO_DURATION",
	UNSUPPORTED_AUDIO_TYPE: "UNSUPPORTED_AUDIO_TYPE",
	SIZE_MISMATCH: "SIZE_MISMATCH",
	FEEDBACK_AUDIO_CONFLICT: "FEEDBACK_AUDIO_CONFLICT",
	FEEDBACK_AUDIO_LOCKED_PUBLISHED: "FEEDBACK_AUDIO_LOCKED_PUBLISHED",
	FEEDBACK_AUDIO_DRAFT_NOT_FOUND: "FEEDBACK_AUDIO_DRAFT_NOT_FOUND",
} as const;

export const gradingFeedbackAudioSchema = z
	.object({
		type: z.string(),
		size: z.number().int().min(0),
		durationSec: z
			.number()
			.int()
			.min(0)
			.max(GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC)
			.nullable(),
		/** ISO datetime lần tải bản ghi lên server. */
		uploadedAt: z.string(),
	})
	.strict();
export type GradingFeedbackAudio = z.infer<typeof gradingFeedbackAudioSchema>;

export const gradingFeedbackAudioDraftViewSchema = z
	.object({
		action: z.enum(["replace", "delete"]),
		audio: gradingFeedbackAudioSchema.nullable(),
		version: z.number().int().min(1),
		updatedAt: z.string(),
	})
	.strict();
export type GradingFeedbackAudioDraftView = z.infer<
	typeof gradingFeedbackAudioDraftViewSchema
>;

export const gradingFeedbackAudioUploadResponseSchema = z
	.object({
		draft: gradingFeedbackAudioDraftViewSchema,
	})
	.strict();

export const gradingFeedbackAudioDeleteResponseSchema = z
	.object({
		draft: gradingFeedbackAudioDraftViewSchema.nullable(),
	})
	.strict();
```

> **Ghi chú ánh xạ tên trường với `ux-spec.md`:** `ux-spec.md` Mục 3.2 dùng tên minh hoạ `QuizAttemptGradeAudio (durationSec, mimeType, uploadedAt, name?)`. Khi triển khai, kiểu dữ liệu thật dùng `GradingFeedbackAudio` (`type` thay cho `mimeType` để đồng nhất với `quizAttemptMediaSchema`, thêm `size`, và **không** tạo cột `name` thừa trên DB — tên file tải về `nhan-xet-giao-vien.<ext>` được suy diễn thuần từ `audio.type` qua `feedbackAudioDownloadFilename(audio.type)` trong `packages/api/src/lib/feedback-audio.ts`).

**Mở rộng các schema hiện có (backward-compatible 100%):**
1. `quizAttemptGradeSchema` (`contracts.ts:3756`):
   - Thêm `feedbackAudio: gradingFeedbackAudioSchema.optional()`.
   - Server chỉ gắn key `feedbackAudio` khi `feedbackAudioKey !== null` → mọi bài cũ không audio và bundle client cũ (`.strict()`) không bị ảnh hưởng.
2. `quizGradeInputSchema` (`contracts.ts:3744`):
   - Thêm:
     ```ts
     feedbackAudioAction: z.enum(["keep", "commit_draft", "delete"]).optional(),
     feedbackAudioVersion: z.number().int().min(1).nullable().optional(),
     ```
3. `teacherSubmissionSchema` (`contracts.ts:4181`):
   - Thêm `feedbackAudioDraft: gradingFeedbackAudioDraftViewSchema.optional()`.
   - Server chỉ gắn key `feedbackAudioDraft` khi `!isPublished` và tồn tại dòng staging `grading_feedback_audio_draft` hợp lệ (hoặc ở luồng `GET` khi có staging chưa commit).

**Cập nhật `toQuizAttemptGrade` (`apps/server/src/lib/quiz-grade.ts:15-33`):**
- Mở rộng tham số nhận optional `feedbackAudioKey?: string | null`, `feedbackAudioType?: string | null`, `feedbackAudioSize?: number | null`, `feedbackAudioDurationSec?: number | null`, `feedbackAudioUploadedAt?: Date | null`.
- Chỉ khi `row.feedbackAudioKey` là chuỗi khác rỗng thì mới gắn `feedbackAudio: { type: row.feedbackAudioType ?? "", size: row.feedbackAudioSize ?? 0, durationSec: row.feedbackAudioDurationSec ?? null, uploadedAt: row.feedbackAudioUploadedAt ? row.feedbackAudioUploadedAt.toISOString() : "" }`.
- Nhờ các field là optional trong tham số hàm, các nơi chỉ cần band tổng như `loadGradingQueue` (`grading.ts`), `snapshot.ts`, `student-history.ts` **không phải sửa hay select thêm cột**, đồng thời `GET /api/grading/:attemptId`, `GET /api/student/attempts/:attemptId`, và `GET /api/student/attempts/:attemptId/detail` nhận `feedbackAudio` tự động!

### 4.2. Đặc tả chi tiết 7 Endpoints API

#### 1. `GET /api/grading/:attemptId` (`apps/server/src/routes/grading.ts`)
- Mở rộng `loadGradableAttempt` select thêm 5 cột `feedbackAudioKey/Type/Size/DurationSec/UploadedAt` của `quizAttempt`.
- Trong `Promise.all` của route handler, load thêm dòng `gradingFeedbackAudioDraft` theo `(attemptId, ctx.orgId)`.
- Mapping `TeacherSubmission`:
  - `grade`: gọi `toQuizAttemptGrade(loaded.row)` — tự có `feedbackAudio` nếu bài đã publish có audio.
  - `feedbackAudioDraft`: **chỉ gắn key khi `loaded.row.gradedAt === null && audioDraftRow !== undefined`** (ở trạng thái đã publish, reload trang luôn thấy đúng bản `grade.feedbackAudio` đang công bố với học viên theo `AC-19`; nếu có dòng staging post-publish kẹt do crash bước 2 trước đó, vẫn giữ nguyên trên DB chờ overwrite/sweep mà không gây nhầm lẫn trên UI).

#### 2. `PUT /api/grading/:attemptId/feedback-audio`
- **Auth & RBAC:**
  - Chưa publish (`gradedAt === null`): `canReviewGrade(ctx.role)` (GV & TA).
  - Đã publish (`gradedAt !== null`): `canPublishGrade(ctx.role)` (chỉ GV; TA nhận `403 GRADE_PUBLISH_FORBIDDEN`).
- **Headers vào:** `Content-Type` (MIME audio hợp lệ), `Content-Length` (`1..15728640`), optional `X-Audio-Duration` (`1..300`), `Origin` (CORS/CSRF allowlist).
- **Body:** Raw binary stream.
- **Response `200 OK`:** `gradingFeedbackAudioUploadResponseSchema` (`{ draft }`).
- **Error codes:** `401`, `403`, `404`, `400` (`empty audio` / `AUDIO_TOO_SHORT` / `AUDIO_TOO_LONG` / `INVALID_AUDIO_DURATION` / `SIZE_MISMATCH` / `SKILL_NOT_GRADABLE`), `409` (`NOT_SUBMITTED` / `FEEDBACK_AUDIO_CONFLICT` / `FEEDBACK_AUDIO_LOCKED_PUBLISHED`), `411`, `413` (`AUDIO_TOO_LARGE`), `415` (`UNSUPPORTED_AUDIO_TYPE`), `503` (`MEDIA_STORAGE_UNAVAILABLE`).

#### 3. `DELETE /api/grading/:attemptId/feedback-audio`
- **Query param:** `?scope=effective|draft` (mặc định `effective`).
- **Auth & RBAC:**
  - Chưa publish (`gradedAt === null`): `canReviewGrade(ctx.role)`.
  - Đã publish (`gradedAt !== null`): `canPublishGrade(ctx.role)` (`403` cho TA).
- **Hành vi:**
  - Nếu `!isPublished` HOẶC `scope === "draft"` HOẶC `(isPublished && loaded.row.feedbackAudioKey === null)`:
    - Xoá dòng `grading_feedback_audio_draft` (kèm guard `publishedGuardSql` theo `isPublished`), nếu có `deletedRow.audioKey` thì xoá R2 via `runInBackground`, trả `200 { draft: null }`. (Idempotent: nếu không có dòng staging thì vẫn trả `200 { draft: null }`).
  - Nếu `isPublished && scope === "effective" && loaded.row.feedbackAudioKey !== null`:
    - Upsert dòng `grading_feedback_audio_draft` sang `action = "delete"` với 5 cột audio `NULL` (tăng `version`), xoá `oldStagingKey` cũ trên R2 nếu trước đó có `action = "replace"`, trả `200 { draft: { action: "delete", audio: null, version, updatedAt } }` *(giữ nguyên `quiz_attempt.feedback_audio_*` cho tới khi `POST /grade`)*.

#### 4. `GET /api/grading/:attemptId/feedback-audio`
- **Query param:** `?source=effective|draft|published` (mặc định `effective`).
- **Auth:** Mọi staff thuộc `ctx.orgId` (GV & TA đều nghe được khi rà bài; IDOR chặn chéo `orgId` trả `404`).
- **Resolution logic:**
  - `source = "draft"`: chỉ đọc từ `grading_feedback_audio_draft` (`action = "replace"`).
  - `source = "published"`: chỉ đọc từ `quiz_attempt.feedback_audio_*`.
  - `source = "effective"` (mặc định): nếu chưa publish → đọc `draft`; nếu đã publish → nếu có `draft` (`action = "delete"` → `404`; `action = "replace"` → đọc `draft`), ngược lại đọc `quiz_attempt.feedback_audio_*`.
- **Response:** `servePrivateAudioObject` hỗ trợ HTTP `Range` (`200` / `206` / `416`) với `vary: "Cookie"`.

#### 5. `POST /api/grading/:attemptId/grade`
- **RBAC:** `canPublishGrade(ctx.role)` (`403 GRADE_PUBLISH_FORBIDDEN` cho TA).
- **Body (`quizGradeInputSchema`):** `{ scores, feedback, version?, feedbackAudioAction?, feedbackAudioVersion? }`.
- **Resolve hành động audio (khi `feedbackAudioAction` không gửi → tương thích client cũ):**
  - Nếu có `stagingRow` và `stagingRow.action === "replace"` → mặc định `"commit_draft"`.
  - Nếu có `stagingRow` và `stagingRow.action === "delete"` → mặc định `"delete"`.
  - Nếu không có `stagingRow` → mặc định `"keep"`.
- **Validation xung đột audio trước `db.batch`:**
  - `commit_draft`: nếu không có `stagingRow` hoặc `stagingRow.action !== "replace"`, hoặc `body.data.feedbackAudioVersion` được gửi nhưng khác `stagingRow.version` → trả `409 { error: "feedback audio conflict", code: "FEEDBACK_AUDIO_CONFLICT" }`.
  - `delete` khi `stagingRow?.action === "delete"` và client gửi `feedbackAudioVersion !== undefined && feedbackAudioVersion !== stagingRow.version` → trả `409 FEEDBACK_AUDIO_CONFLICT`.
- **Atomic `db.batch`:** Theo đúng thứ tự CAS và `changes()` ở Mục 2.2 (cập nhật cả 5 cột `feedbackAudio*` trên `quizAttempt` khi `commit_draft`/`delete`, giữ nguyên khi `keep`, và xoá dòng `grading_feedback_audio_draft` nếu có).
- **Response & Hậu xử lý:**
  - Trả `200 OK` kiểu `QuizAttemptGrade` (chứa `feedbackAudio` mới nhất nếu có, hoặc không chứa key `feedbackAudio` nếu đã xoá / không có).
  - Xoá `oldPublishedKey` (và `staleStagingKey` nếu có) khỏi `MediaStore` qua `runInBackground`.
  - Emit notification `gradeReturnedEvent` như hiện tại.

#### 6. `GET /api/student/attempts/:attemptId` & `GET /api/student/attempts/:attemptId/detail` (`apps/server/src/routes/student.ts`)
- Không thêm bất kỳ query nào vào `grading_feedback_audio_draft` (**cô lập cấu trúc `BR-AUDIO-01`**).
- `loadAttemptForReview` đã `select()` đủ cột của `quizAttempt`. Khi truyền `attempt` vào `toQuizAttemptGrade(attempt)`:
  - Nếu bài chưa chốt (`gradedAt === null` hoặc `gradeScores === null`) → `teacherGrade` là `null` → không có `grade` và không có audio.
  - Nếu bài thuộc lớp Giao tiếp nhưng chấm legacy IELTS (`loaded.classType === "communication" && attempt.gradeScale !== "communication_100"`) → `teacherGrade` giữ `null` (khớp logic ẩn Band legacy ở `student.ts:3963-3967` & `po-spec.md` Mục 3.3).
  - Nếu bài đã chốt hợp lệ và có `feedbackAudioKey !== null` → `summary.grade.feedbackAudio` và `detail.grade.feedbackAudio` tự động mang metadata `{ type, size, durationSec, uploadedAt }`.
- `GET /api/student/history*` không cần thay đổi gì; khi người dùng mở `"Xem nhận xét"` ở `/history`, `WritingReview` gọi `GET /api/student/attempts/:attemptId` và nhận đủ `grade.feedbackAudio`.

#### 7. `GET /api/student/attempts/:attemptId/feedback-audio` (`apps/server/src/routes/student.ts`)
- **Guard:** `requireStudent` (`createStudentGuard(deps)` — hỗ trợ cả header `x-student-org-id` và query `?org=` trên `GET`/`HEAD`, xử lý `401`, `EMAIL_UNVERIFIED`, `STUDENT_ORG_MISMATCH`).
- **Kiểm tra IDOR + Visibility + Published Gate (1 query tối giản giống `loadAttemptForReview`):**
  1. `quizAttempt` phải khớp `id = attemptId`, `orgId = orgId`, `studentId = s.id`, `status = "submitted"`.
  2. Nếu `mode !== "practice"`: inner join `classAssignment` (khớp `orgId` và `accessibleAssignmentFilter(getNow())` — chặn bài hẹn giờ chưa tới `availableAt`, đồng thời vẫn cho xem lại bài đã nộp khi học viên đã bị gỡ enrollment giống `GET /attempts/:id` và `/media`) và left join `classTable` lấy `classType`.
  3. **Published Gate & Legacy Communication Guard:**
     - `gradedAt !== null && gradeScores !== null && Object.keys(gradeScores).length > 0`
     - `!(classType === "communication" && gradeScale !== "communication_100")`
     - `feedbackAudioKey !== null`
  4. Nếu **bất kỳ điều kiện nào** ở 1–3 không đạt → trả **`404 { error: "feedback audio not found" }`** (fail-closed, không lộ sự tồn tại bài nháp hay bài của học viên khác).
- **Storage & Streaming:**
  - Nếu `!deps.getMediaStore?.()` → `503 { error: "media storage unavailable" }`.
  - Gọi `servePrivateAudioObject` đọc `attempt.feedbackAudioKey` (chỉ đọc cột đã publish trên `quiz_attempt`!) với `Range`/`206`/`416`, `mediaName: feedback-audio.${ext}`, `vary: "Cookie, x-student-org-id"`.
  - Nếu object trên R2 biến mất → trả `404 { error: "feedback audio not found" }`.

### 4.3. Ma trận Phân quyền (RBAC) & Chống IDOR

| Endpoint | `owner` / `admin` / `teacher` / `class_teacher` | `ta` (Trợ giảng) | `student` chính chủ | `student` khác / Staff org khác | Chưa đăng nhập |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET /api/grading/:id/feedback-audio` | `200`/`206` (cả nháp & công bố) | `200`/`206` (chỉ đọc) | `403 STUDENT_ON_TEACHER_APP` | `404` (staff org khác) / `403` | `401` |
| `PUT /api/grading/:id/feedback-audio` (`grade === null`) | `200` (lưu nháp staging) | `200` (lưu nháp staging) | `403` | `404` (staff org khác) / `403` | `401` |
| `PUT /api/grading/:id/feedback-audio` (`grade !== null`) | `200` (staged chờ cập nhật) | **`403 GRADE_PUBLISH_FORBIDDEN`** | `403` | `404` / `403` | `401` |
| `DELETE /api/grading/:id/feedback-audio` (`grade === null`) | `200` (xoá nháp) | `200` (xoá nháp) | `403` | `404` / `403` | `401` |
| `DELETE /api/grading/:id/feedback-audio` (`grade !== null`) | `200` | **`403 GRADE_PUBLISH_FORBIDDEN`** | `403` | `404` / `403` | `401` |
| `POST /api/grading/:id/grade` | `200` (promote/commit/delete) | **`403 GRADE_PUBLISH_FORBIDDEN`** | `403` | `404` / `403` | `401` |
| `GET /api/student/attempts/:id/feedback-audio` (`grade === null`) | `403` (qua student guard) | `403` | **`404`** (`BR-AUDIO-01`) | `404` | `401` |
| `GET /api/student/attempts/:id/feedback-audio` (`grade !== null` + có audio) | `403` (qua student guard) | `403` | **`200`/`206`** (chỉ đọc `quiz_attempt`) | **`404`** (chống IDOR) | `401` |

---

## 5. Tích hợp Frontend (Đồng bộ `po-spec.md` & `ux-spec.md`)

### 5.1. Shared Client/Server Helpers (`packages/api/src/lib/feedback-audio.ts`)

Cung cấp các hàm thuần dùng chung cho `apps/web`, `apps/student`, `apps/server`:
- `FEEDBACK_AUDIO_RECORDER_MIME_CANDIDATES`:
  ```ts
  export const FEEDBACK_AUDIO_RECORDER_MIME_CANDIDATES = [
  	"audio/mp4;codecs=mp4a.40.2",
  	"audio/mp4",
  	"audio/webm;codecs=opus",
  	"audio/webm",
  	"audio/ogg;codecs=opus",
  	"audio/ogg",
  ] as const;
  ```
- `pickSupportedFeedbackAudioMime(MediaRecorderImpl?: typeof MediaRecorder): string`: chọn codec đầu tiên có `isTypeSupported(mime) === true`.
- `normalizeFeedbackAudioMime(rawMime: string): string | null`: chuẩn hoá sang 6 canonical MIME thuộc `LIBRARY_AUDIO_MIME` (`audio/mp4`, `audio/webm`, `audio/ogg`, `audio/mpeg`, `audio/wav`, `audio/aac`).
- `resolveFeedbackAudioUploadMeta(blobType: string, headBytes?: Uint8Array | null): { contentType: string; filename: string }`: gọi `detectSpeakingAudioMimeFromBytes(headBytes)` trước, fallback qua alias map (có xử lý `video/mp4` → `audio/mp4` và `video/webm` → `audio/webm` trên trình duyệt), đảm bảo luôn khớp `matchesLibraryAudioMagic` phía server.
- `extensionForFeedbackAudioMime(mime: string): string` & `feedbackAudioDownloadFilename(mime: string): string` (ví dụ `"nhan-xet-giao-vien.m4a"`).
- `formatAudioDuration(totalSeconds: number): string`: format `mm:ss` (`00:00`..`05:00`) để render với `tabular-nums`.
- `pauseOtherMediaElements(except?: HTMLMediaElement | null)`: duyệt `document.querySelectorAll("audio, video")` và gọi `.pause()` cho mọi phần tử đang chạy khác `except` (`AC-08`, `AC-23`).

### 5.2. Cổng Giáo viên (`apps/web`)

#### a) API Client (`apps/web/src/lib/repos/grading.ts`)
- `uploadGradingFeedbackAudio(attemptId, input: { blob: Blob; contentType: string; durationSec: number }, opts?: { signal?: AbortSignal; baseUrl?: string }): Promise<GradingFeedbackAudioDraftView>` — gửi `PUT /api/grading/${encodeURIComponent(attemptId)}/feedback-audio` kèm `credentials: "include"`, headers `Content-Type: input.contentType` và `X-Audio-Duration: String(input.durationSec)`, parse qua `gradingFeedbackAudioUploadResponseSchema`. Hỗ trợ `AbortController.signal` cho nút **`Huỷ tải lên`** (`audio-feedback-upload-cancel-btn`).
- `deleteGradingFeedbackAudio(attemptId, opts?: { scope?: "effective" | "draft"; baseUrl?: string }): Promise<GradingFeedbackAudioDraftView | null>` — gửi `DELETE /api/grading/${encodeURIComponent(attemptId)}/feedback-audio?scope=...`, parse qua `gradingFeedbackAudioDeleteResponseSchema`.
- `fetchGradingFeedbackAudioObjectUrl(attemptId, opts?: { source?: "effective" | "draft" | "published"; signal?: AbortSignal; baseUrl?: string }): Promise<string>` — fetch `GET /api/grading/${encodeURIComponent(attemptId)}/feedback-audio?source=...`, kiểm `Content-Type` thuộc `LIBRARY_AUDIO_MIME`, trả về `URL.createObjectURL(new Blob([await res.blob()], { type }))`.

#### b) Component `FeedbackAudioRecorder` (`apps/web/src/components/grading/feedback-audio-recorder.tsx`)
Cài đặt đầy đủ 9 trạng thái/ngữ cảnh, WCAG AA, Light/Dark tokens và `data-testid` của `ux-spec.md` (Mục 1.3 & 5.6):
- **Trạng thái máy:** `idle`, `requesting_mic`, `recording`, `uploading`, `upload_error`, `ready`, `pending_delete`, `error` (`permission_denied | not_found | mic_interrupted | too_short | file_too_large | delete_failed`), `unsupported` (kiểm tra `navigator.mediaDevices?.getUserMedia` + `window.MediaRecorder`, kèm gợi ý khi `isLikelyInAppBrowser(navigator.userAgent)`).
- **Vòng đời ghi âm an toàn:**
  - Chỉ xin quyền `{ audio: true, video: false }` (không bật camera).
  - Gọi `pauseOtherMediaElements()` trước khi bắt đầu thu âm để tránh lọt tiếng từ `SubmissionMediaPlayer` (`AC-08`).
  - Dùng `sessionTokenRef` chống race khi người dùng bấm `Huỷ` hoặc unmount trong lúc `getUserMedia` đang treo (stream về muộn lập tức bị `track.stop()`).
  - Luôn gắn listener `track.addEventListener("ended", ...)` để báo lỗi `mic_interrupted` nếu tai nghe/mic ngắt giữa chừng.
  - Đếm thời gian thực bằng `Date.now() - startedAt` (tránh trôi timer khi tab bị throttle): từ `>= 270s` (`04:30`) hiện `audio-feedback-limit-warning` + đẩy live region 1 lần; chạm `300s` (`05:00`) tự động gọi `recorder.stop()` và giữ trọn đoạn `05:00` để upload (`AC-03`).
  - Dừng khi `< 1s` hoặc `blob.size === 0` → báo `too_short`, giữ nguyên bản cũ (`AC-04`).
  - Blob `> GRADING_FEEDBACK_AUDIO_MAX_BYTES` (`15 MB`) → chặn trước ở client, báo `file_too_large`, giữ bản cũ (`AC-04`).
  - Đọc 64 byte đầu (`await blob.slice(0, 64).arrayBuffer()`) truyền vào `resolveFeedbackAudioUploadMeta` trước khi gọi `onUpload`.
  - Khi `upload_error`: giữ nguyên `localBlob` và `localUrl` trong state để giáo viên nghe lại, bấm **`Thử tải lại`** (`audio-feedback-retry-upload-btn`), **`Ghi lại`**, hoặc **`Huỷ bản ghi này`** (`audio-feedback-discard-btn`) trả về bản trước đó (`EC-04`).
  - Khi `uploading`: có nút **`Huỷ tải lên`** (`audio-feedback-upload-cancel-btn`) gọi `abortController.abort()`.
  - Khi `ready`: nếu có `localUrl` vừa ghi → render `<audio data-testid="audio-feedback-player" controls preload="metadata" src={localUrl}>` ngay; nếu mở lại trang từ server (chưa có `localUrl`) → render nút 1 chạm **`Nghe lại nhận xét`** (`audio-feedback-play-btn`), bấm vào tải blob qua `fetchGradingFeedbackAudioObjectUrl` → hiện `<audio>` và `void audioRef.current?.play().catch(() => {})`.
  - Xác nhận xoá inline `role="alertdialog"` (`audio-feedback-delete-confirm`), hỗ trợ `Escape` đóng và trả focus về nút `Xoá` (`AC-07`).
  - Khi `isPublished && !canPublish` (TA xem bài đã chốt): ẩn toàn bộ nút ghi/ghi lại/xoá, hiển thị chế độ chỉ đọc (`ux-spec.md` Mục 1.3 mục 9).
  - Cleanup bắt buộc khi unmount hoặc `resetKey` (`attemptId`) đổi: dừng `MediaRecorder`, `track.stop()` mọi track, `clearInterval`, `abort()` fetch/upload, `URL.revokeObjectURL(...)` mọi `localUrl` và `fetchedUrl`.

#### c) Cập nhật `GradeForm` (`apps/web/src/components/grading/grade-form.tsx`)
1. **Bảo toàn test hiện hữu:** Giữ nguyên 100% `<Field label="Nhận xét cho học viên"><Textarea id="grade-feedback" ... /></Field>` + bộ đếm + `AiCommentSuggester` (theo `ux-spec.md` Mục 0.3).
2. **Đặt `FeedbackAudioRecorder`** ngay bên dưới `AiCommentSuggester` trong nhóm `"Nhận xét cho học viên"`, kèm chỉ báo `audio-feedback-both-hint` (*"Học viên sẽ xem được cả nhận xét văn bản và bản ghi âm."*) khi `hasText && hasAudio`.
3. **Tương tác `useGradingAutoSave` (`AC-12`):**
   - `hasAnyInput` tính thêm `hasAudioFeedback` (bật nút **`Lưu nháp`** khi chỉ có audio nháp).
   - `draft-status-banner` hiển thị *"Bản nháp đã lưu (gồm nhận xét ghi âm) — tạm chưa gửi điểm cho học viên."* khi có audio nháp (`ux-spec.md` Mục 1.4 mục 4).
   - `QuizGradeInput` trong `autoSaveHook` vẫn chỉ serialize `{ scores, feedback }` — **tuyệt đối không** lưu binary audio vào `localStorage`; khi bấm **`Khôi phục`** trên `GradingDraftRecoveryBanner`, chỉ khôi phục `scores`/`feedback` và giữ nguyên audio nháp trên server.
4. **Guardrail (`AC-14`, `EC-06`, `EC-20`):**
   - Khi `recorderState` là `requesting_mic | recording | uploading | upload_error`:
     - Khoá `save-draft` và `publish-grade` (`disabled` + `aria-describedby="audio-feedback-action-guard"`).
     - Chặn sự kiện `onSubmit` (kể cả khi nhấn `Enter`) nếu đang `requesting_mic` hoặc `recording` và trả focus về nút **`Dừng & lưu`**.
     - Hiện banner `audio-feedback-action-guard` ngay phía trên hàng nút hành động.
   - Kích hoạt `beforeunload` + TanStack Router `useBlocker` khi recorder đang `requesting_mic | recording | uploading | upload_error` hoặc `isPublished && hasPendingPostPublishAudioChange` (`ux-spec.md` Mục 1.4 mục 6).

#### d) Cập nhật `PublishGradeConfirmModal` (`apps/web/src/components/grading/publish-grade-confirm-modal.tsx`)
- Thêm prop optional `feedbackAudio?: { mode: "none" | "added" | "kept" | "replaced" | "removed"; durationSec: number | null; type?: string; uploadedAt?: string; localUrl?: string | null }`.
- Thêm prop optional `onFetchAudioUrl?: (signal: AbortSignal) => Promise<string>` (cho nút **`Nghe thử`** tải on-demand khi chưa có `localUrl`).
- Hiển thị đủ **4 tổ hợp** theo đúng `ux-spec.md` Mục 2.1:
  - **(c) Cả 2 (`hasAudio && hasText`):** Badge `Ghi âm + Văn bản`, **Khối 1** `confirm-publish-audio-feedback` (kèm `confirm-publish-audio-duration` + `<audio>` nếu có `localUrl` hoặc nút **`Nghe thử`**) ở trên → **Khối 2** `confirm-publish-text-feedback` ở dưới.
  - **(b) Chỉ ghi âm (`hasAudio && !hasText`):** Chỉ hiện Khối 1 (`confirm-publish-audio-feedback`), **CẤM** hiện *"Chưa có nhận xét tổng cho học viên."*
  - **(a) Chỉ text (`!hasAudio && hasText`):** Giữ nguyên khối text; nếu `mode === "removed"` thêm `confirm-publish-audio-removed-note` (*"Đã gỡ nhận xét ghi âm trước đó khỏi kết quả học viên."*).
  - **(d) Trống cả 2:** Nếu `mode === "removed"` → hiện `confirm-publish-audio-removed-note`; ngược lại giữ nguyên nguyên văn `"Chưa có nhận xét tổng cho học viên."` (giữ pass unit test cũ).
- Khi modal đóng: **không** revoke `localUrl` mượn từ `GradeForm`; chỉ revoke URL do chính modal tự fetch qua `onFetchAudioUrl`.

#### e) Điều phối tại Route `apps/web/src/routes/_auth/grading/$attemptId.tsx`
- Quản lý state cục bộ `postPublishAudioChange`:
  ```ts
  type PostPublishAudioChange =
  	| null
  	| {
  			kind: "replace";
  			blob: Blob;
  			localUrl: string;
  			contentType: string;
  			durationSec: number;
  			size: number;
  			/** Đặt sau khi bước 1 PUT thành công nếu bước 2 POST /grade bị lỗi để retry không cần upload lại. */
  			stagedDraft?: GradingFeedbackAudioDraftView;
  	  }
  	| { kind: "delete" };
  ```
- Thêm `useEffect` reset & revoke `localUrl` mỗi khi `attemptId` đổi (`EC-19`).
- **Bất biến `formKey` (`grading/$attemptId.tsx:681-686`):** Không gắn `feedbackAudioDraft` vào `formKey` → upload/xoá audio nháp cập nhật cache `gradingQueryKey(attemptId)` mà **không bao giờ remount `GradeForm`** (`AC-12`).
- **Luồng `onConfirm` của `PublishGradeConfirmModal`:**
  - Nếu `!isPublished` (`data.grade === null`): gửi `saveGrade(attemptId, { ...input, version, feedbackAudioAction: data.feedbackAudioDraft ? "commit_draft" : "keep", feedbackAudioVersion: data.feedbackAudioDraft?.version ?? null })`.
  - Nếu `isPublished` (`data.grade !== null`):
    - `postPublishAudioChange === null`: gửi `feedbackAudioAction: "keep"`.
    - `postPublishAudioChange.kind === "delete"`: gửi `feedbackAudioAction: "delete"`.
    - `postPublishAudioChange.kind === "replace"`:
      1. Nếu chưa có `stagedDraft`, gọi `uploadGradingFeedbackAudio(attemptId, ...)` lưu `stagedDraft` vào ref/state.
      2. Gọi `saveGrade(attemptId, { ...input, version, feedbackAudioAction: "commit_draft", feedbackAudioVersion: stagedDraft.version })`.
      3. Thành công (`onSuccess`): dọn `feedbackAudioDraft: undefined` trong cache, reset `postPublishAudioChange` và revoke `localUrl`, cập nhật `grade` mới vào cache `gradingQueryKey(attemptId)`.
      4. Nếu người dùng bấm Huỷ modal sau khi bước 1 đã xong mà bước 2 lỗi (`stagedDraft` tồn tại): giữ trong state hoặc nếu chọn Hoàn tác/Huỷ thì gọi best-effort `deleteGradingFeedbackAudio(attemptId, { scope: "draft" })` để không để sót staging.

### 5.3. Cổng Học viên (`apps/student`) — Đủ 3 Bề mặt Hiển thị

#### a) Repo Helper (`apps/student/src/lib/repos/quiz.ts`)
- Bổ sung `fetchStudentFeedbackAudioObjectUrl(attemptId: string, signal?: AbortSignal): Promise<string>`:
  - Tái sử dụng y hệt pattern an toàn đa-org của `fetchQuizMediaObjectUrl` (`quiz.ts:501-560`): gửi header `x-student-org-id`, tự chữa 1 lần nếu gặp `403 STUDENT_ORG_MISMATCH` (xoá org stale, invalidate `["student", "orgs"]`, retry không gửi `x-student-org-id`), `401` → `reauth()`, `403 TEACHER_ON_STUDENT_PORTAL` → `redirectToLoginForWrongRole()`.
  - Kiểm `Content-Type` response thuộc `LIBRARY_AUDIO_MIME` (không bao giờ dựng `blob:` cho HTML/SVG), trả về `URL.createObjectURL(new Blob([await res.blob()], { type }))`.

#### b) Component dùng chung `FeedbackAudioPlayer` (`apps/student/src/components/quiz/feedback-audio-player.tsx`)
Cài đặt theo `ux-spec.md` Mục 3.2 & 5.6:
- **Props:** `{ attemptId: string; audio: GradingFeedbackAudio; compact?: boolean; onPlayStart?: () => void }`. Caller gắn `key={audio.uploadedAt}`.
- **5 trạng thái (`data-state`):**
  1. `idle`: khung `@container`, icon `<Volume2 />` + **"Nhận xét ghi âm"** + **"Thời lượng {mm}:{ss}"** (`student-audio-feedback-duration`) + nút chính **`Nghe nhận xét`** (`student-audio-feedback-play-btn`).
  2. `loading`: spinner **"Đang tải bản ghi…"** trên nút `disabled`.
  3. `ready`: header gọn + `<audio ref={audioRef} src={fetchedUrl} controls preload="metadata" aria-label="Nhận xét ghi âm của giáo viên" data-testid="student-audio-feedback-audio" className="h-11 w-full min-w-0 sm:h-10" onPlay={() => { pauseOtherMediaElements(audioRef.current); onPlayStart?.(); }} onError={() => setPlaybackError(true)} />`; sau khi tải xong tự gọi `void audioRef.current?.play().catch(() => {})`.
  4. `load_error`: hộp `role="alert"` *"Không tải được bản ghi âm nhận xét. Vui lòng thử lại."* + nút **`Thử tải lại`** (`student-audio-feedback-retry-btn`); **không** làm lỗi trang kết quả (`AC-26`).
  5. `playback_error`: giữ `<audio>` hoặc cảnh báo *"Trình duyệt không phát được định dạng này."* + link **`Tải bản ghi về`** (`student-audio-feedback-download-link`, `href={fetchedUrl}`, `download={feedbackAudioDownloadFilename(audio.type)}`).
- Cleanup bắt buộc: `AbortController.abort()` + `URL.revokeObjectURL(fetchedUrl)` khi unmount hoặc đổi `attemptId`/`uploadedAt`.

#### c) Bề mặt 1 & 2: `AttemptGradeCard` (`apps/student/src/components/quiz/attempt-grade-card.tsx`) & 4 điểm gọi
1. Thêm prop optional `attemptId?: string` (giữ tương thích 100% với unit test cũ không truyền `attemptId`).
2. Thêm prop optional `onAudioPlayStart?: () => void` (truyền từ màn Speaking để phối hợp dừng `QuizMediaPlayer` nếu cần; `FeedbackAudioPlayer` tự gọi `pauseOtherMediaElements` khi `onPlay` cho mọi màn hình).
3. Cập nhật cả **4 vị trí gọi `AttemptGradeCard`** để truyền `attemptId`:
   - `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx` (dòng ~235): Speaking (`scrollable={false}`).
   - `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx` (dòng ~369): Writing split-screen (`scrollable={true}`).
   - `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx` (dòng ~386): Writing không split (`scrollable={false}`).
   - `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx` (dòng ~554): Hybrid Writing (`scrollable={false}`).
4. Cập nhật `QuizMediaPlayer` (`apps/student/src/components/quiz/quiz-media-player.tsx:102-120`): bổ sung `onPlay={(e) => pauseOtherMediaElements(e.currentTarget)}` trên `<audio>` và `<video>` để không phát đè với `FeedbackAudioPlayer` (`AC-23`, `EC-16`).
5. **Logic render 4 tổ hợp trong `AttemptGradeCard`** (áp dụng chung cho cả nhánh `scrollable={true}` có `min-w-0` + `pb-6` và `scrollable={false}`):
   - `const audio = attemptId ? (grade.feedbackAudio ?? null) : null;`
   - `const hasAudio = audio !== null;`
   - `const hasText = grade.feedback.trim() !== "";`
   - Nếu `!hasAudio && !hasText` **(tổ hợp d)** → return `null` (ẩn toàn bộ heading `"Nhận xét"`).
   - Nếu `hasAudio || hasText`: render `<h3 className="mt-4 font-medium text-foreground text-sm">Nhận xét</h3>` rồi bên trong `<div className="mt-2 flex flex-col gap-3">`:
     1. Nếu `hasAudio` → `<FeedbackAudioPlayer key={audio.uploadedAt} attemptId={attemptId} audio={audio} compact={scrollable} onPlayStart={onAudioPlayStart} />` (luôn ở TRÊN).
     2. Nếu `hasText` → nếu `hasAudio` kèm `<span data-testid="student-text-feedback-label" className="font-medium text-muted-foreground text-xs">Nhận xét văn bản</span>`, rồi `<p className="whitespace-pre-wrap break-words text-[15px] italic leading-[1.7]" data-testid="grade-feedback">{grade.feedback}</p>` (luôn ở DƯỚI).

#### d) Bề mặt 3: `WritingReview` (`apps/student/src/components/history/writing-review.tsx`)
- Đã có sẵn `attemptId` prop và đọc `summaryQuery = useAttemptSummary(attemptId)` (`summary.grade?.feedbackAudio`).
- Cột phải thêm `min-w-0` (`min-w-0 self-start rounded-lg border p-5`) để `<audio>` không làm tràn bảng `HistoryList` trên màn nhỏ (`ux-spec.md` Mục 3.3.C).
- Bên dưới bảng điểm 4 tiêu chí khi `grade !== null`:
  - `const audio = grade.feedbackAudio ?? null;`
  - `const hasAudio = audio !== null;`
  - `const hasText = grade.feedback.trim().length > 0;`
  - **(b) Chỉ ghi âm:** chỉ render `<FeedbackAudioPlayer key={audio.uploadedAt} attemptId={attemptId} audio={audio} compact />` — **tuyệt đối không** render `<p>` với dấu ngoặc kép rỗng `“”`.
  - **(c) Cả ghi âm và text:** render `FeedbackAudioPlayer` (`compact`) ở trên → nhãn phụ `student-text-feedback-label` (*"Nhận xét văn bản"*) → `<p className="whitespace-pre-wrap break-words border-l-2 pl-3 text-muted-foreground text-sm italic" data-testid="grade-feedback">“{grade.feedback}”</p>` ở dưới.
  - **(a) Chỉ text:** giữ nguyên `<p className="mt-4 whitespace-pre-wrap break-words border-l-2 pl-3 text-muted-foreground text-sm italic" data-testid="grade-feedback">“{grade.feedback}”</p>`.
  - **(d) Không có cả 2:** không render khối nhận xét.

---

## 6. Kế hoạch Kiểm thử Toàn diện

### 6.1. Unit & Contract Tests (`packages/api`)
- **`packages/api/src/lib/feedback-audio.test.ts` (mới):**
  - `normalizeFeedbackAudioMime`: chuẩn hoá đủ alias (`audio/mp3`, `audio/x-m4a`, `audio/opus`, `audio/vnd.wave`, `audio/adts`, kèm `;codecs=...`), từ chối `video/mp4`, `video/webm`, `text/html`, `image/svg+xml`, `""`.
  - `resolveFeedbackAudioUploadMeta`: ưu tiên magic bytes hơn MIME trình duyệt (test Safari iOS trả `video/mp4` hoặc `""` với đầu file `ftypM4A ` → ra `audio/mp4`; WebM EBML với `video/webm` → `audio/webm`; OGG; MP3; WAV).
  - `pickSupportedFeedbackAudioMime` & `formatAudioDuration` (`0` → `00:00`, `65` → `01:05`, `300` → `05:00`).
- **`packages/api/src/contracts.test.ts` (bổ sung):**
  - `quizAttemptGradeSchema.strict()` chấp nhận cả object cũ không có `feedbackAudio` lẫn object có `feedbackAudio`.
  - `gradingFeedbackAudioSchema` chặn `durationSec > 300`, số âm, key lạ.
  - `quizGradeInputSchema` chấp nhận payload cũ không có `feedbackAudioAction` và payload có `feedbackAudioAction` / `feedbackAudioVersion`.
  - `teacherSubmissionSchema` chấp nhận cả có và không có `feedbackAudioDraft`.

### 6.2. Migration, Readiness & Media Security Tests (`apps/server`)
- **`apps/server/src/grading-feedback-audio-migration.test.ts` (mới):** Theo đặc tả tại Mục 1.5 (backfill NULL dữ liệu cũ, CHECK constraint trên `grading_feedback_audio_draft`, `ON DELETE CASCADE`).
- **`apps/server/src/readiness.test.ts` (cập nhật):** Xác minh `PROBE_QUERY` chứa `"grading_feedback_audio_draft"` và `"grading_feedback_audio_draft_org_idx"`, vẫn ≤ 100 params, và trả `503` khi drop bảng/index/cột mới.
- **`apps/server/src/lib/media-response.test.ts` (cập nhật) & `apps/server/src/lib/feedback-audio-response.test.ts` (mới):**
  - Kiểm `buildApp` gắn `Cross-Origin-Resource-Policy: same-site` và `Referrer-Policy: no-referrer` trên cả `/api/grading/att-1/feedback-audio` lẫn `/api/student/attempts/att-1/feedback-audio`.
  - Kiểm `servePrivateAudioObject`: `200` full, `Range: bytes=0-9` → `206` kèm `Content-Range` + `Accept-Ranges: bytes`, `Range: bytes=5000-` quá biên → `416`, `Range` lỗi cú pháp hoặc multi-range → fallback an toàn, fallback `200` khi `MediaStore` không trả `object.range`, CSP `default-src 'none'; sandbox`, `nosniff`, `Cache-Control: private, no-store`.

### 6.3. Server Integration Tests (`apps/server/src/routes/grading-feedback-audio.test.ts` + bổ sung cleanup tests)
- **Độ phủ kỹ năng & nguồn bài:** Writing (`assignment` & `practice`), Speaking (`assignment` & `practice`), Hybrid Writing (`writingPart !== null`), cả `ielts` & `communication_100`.
- **Cô lập nháp (`BR-AUDIO-01`):** Khi `grade === null` và đã upload `feedback-audio` nháp → `GET /api/student/attempts/:id` (không chứa `grade`), `GET /api/student/attempts/:id/detail` (không chứa `grade`), `GET /api/student/attempts/:id/feedback-audio` trả **`404`**.
- **Ma trận RBAC & IDOR:**
  - `teacher` / `class_teacher` / `owner` / `admin` vs `ta`: `ta` `PUT`/`DELETE` thành công khi `grade === null`, bị **`403 GRADE_PUBLISH_FORBIDDEN`** ở `PUT`/`DELETE`/`POST /grade` khi `grade !== null`, vẫn `GET` nghe được cả trước và sau publish.
  - `student`: bị chặn ở mọi route `/api/grading/*`; học viên khác hoặc cùng học viên nhưng sai `orgId` hoặc bài hẹn giờ `availableAt` ở tương lai hoặc bài lớp Giao tiếp chấm legacy IELTS nhận `404` ở `GET /api/student/attempts/:id/feedback-audio`; hỗ trợ cả header `x-student-org-id` lẫn `?org=` cho `GET`.
- **Validation & Chống giả mạo:** `411` thiếu `Content-Length`, `400` rỗng / duration `0` / `301` / lệch byte thực, `413` vượt `15 MB`, `415` `text/html` / `image/svg+xml` / `video/mp4` / magic bytes HTML giả `audio/mp4` / `qt  ` / HEIC, `403` sai `Origin`.
- **Concurrency, Auto-save & Zero-Orphan R2:**
  - Xen kẽ `PUT /feedback-audio` + `PATCH /draft` + `POST /grade` → **không** làm tăng `ai_grading_draft.version`, **không** gây `409 E-011`.
  - Race `PUT` vs `PUT` và `TA PUT` vs `GV POST /grade` → `newKey` thua CAS bị xoá khỏi R2, `quiz_attempt` không trỏ vào key bị xoá.
  - Post-publish: `PUT` bản v2 giữ nguyên `K_v1` cho học viên → `POST /grade (commit_draft)` chuyển sang `K_v2` và xoá `K_v1` khỏi R2; `POST /grade (delete)` xoá cột và xoá `K_v1` khỏi R2; lazy sweep 24h dọn staging kẹt trong `GET /api/grading`.
  - `POST /api/grading/demo-sample` & `DELETE /api/grading/demo-sample` xoá sạch key audio nhận xét trên R2.
  - Cập nhật `apps/server/src/routes/class-assignment-recall.test.ts` và `apps/server/src/enrollment-removal.test.ts` xác minh `feedbackAudioKey` & staging key bị xoá khỏi `MediaStore`.

### 6.4. Frontend Component Tests (`apps/web` & `apps/student`)
- **`apps/web/src/components/grading/feedback-audio-recorder.test.tsx` (mới):** Đủ 9 trạng thái (`idle`, `requesting_mic`, `recording`, `uploading` + nút Huỷ tải lên, `upload_error` + nghe lại + Thử tải lại + Huỷ bản ghi, `ready` `localUrl` vs nút `Nghe lại nhận xét`, `pending_delete` + Hoàn tác, `error` đủ 8 mã, `unsupported` + WebView, `readOnly` cho `ta`), auto-stop `300s` & cảnh báo `270s`, `< 1s` reject, `track.stop()` + `URL.revokeObjectURL()` khi unmount, kiểm đủ `data-testid`.
- **`apps/web/src/components/grading/grade-form.test.tsx` (cập nhật):** Tổ hợp (a)/(b)/(c)/(d), `audio-feedback-both-hint`, `hasAnyInput` bật `Lưu nháp` khi chỉ có audio nháp, guardrail khoá nút + chặn `Enter` khi đang ghi/upload, tương thích `AiCommentSuggester` & `appendFeedbackRef`, giữ nguyên query `getByLabelText("Nhận xét cho học viên")`.
- **`apps/web/src/components/grading/publish-grade-confirm-modal.test.tsx` (cập nhật):** Đủ 4 tổ hợp, tổ hợp (b) không hiện *"Chưa có nhận xét tổng cho học viên."*, tổ hợp (c) hiện cả `confirm-publish-audio-feedback` lẫn `confirm-publish-text-feedback`, chế độ `isUpdate` (thay thế / gỡ audio), giữ nguyên câu trống tổ hợp (d).
- **`apps/student/src/components/quiz/feedback-audio-player.test.tsx` (mới):** 5 trạng thái (`idle` → `loading` → `ready` | `load_error` | `playback_error`), `fetchStudentFeedbackAudioObjectUrl` & `ORG_MISMATCH` self-heal, `pauseOtherMediaElements`, `URL.revokeObjectURL()` khi unmount/đổi key, link tải về với đúng tên file theo MIME.
- **`apps/student/src/components/quiz/attempt-grade-card.test.tsx` (cập nhật):** Test backward-compatible khi không truyền `attemptId`, đủ 4 tổ hợp ở cả `scrollable={false}` và `scrollable={true}`, audio trên + `student-text-feedback-label` + `grade-feedback` dưới ở tổ hợp (c).
- **`apps/student/src/components/history/writing-review.test.tsx` (cập nhật):** Đủ 4 tổ hợp; tổ hợp (b) chỉ có audio không hiện dấu ngoặc kép trống `“”`; tổ hợp (c) hiện cả `FeedbackAudioPlayer` lẫn trích dẫn text.

### 6.5. Focused Playwright E2E Spec (`apps/e2e/specs/grading-audio-feedback.spec.ts`)
- Tái sử dụng helper `installSyntheticMediaRecorder` (`AudioContext` oscillator → `MediaStreamDestination` → `MediaRecorder` thật) theo mẫu `apps/e2e/specs/profile-placement-test.spec.ts:201-315` để tạo luồng audio thật hợp lệ qua kiểm tra magic bytes của server & `createFsMediaStore` (có kiểm chứng lại trên Chromium headless Linux).
- Bao phủ 5 kịch bản cốt lõi trong `po-spec.md`:
  1. **Tổ hợp (c) — Cả ghi âm + text (Speaking, Writing split-screen & Hybrid Writing):** GV ghi âm + nhập text (kết hợp chèn comment) → F5 kiểm tra bản nháp còn nguyên → kiểm tra phía HV chưa thấy điểm/audio (`BR-AUDIO-01`) → bấm Gửi điểm, xác nhận Modal hiện cả 2 → HV mở `/learn/quizzes/attempt/$attemptId`, `/detail` (Hybrid) và `/history` (`WritingReview`) nghe & đọc được **cả 2**.
  2. **Tổ hợp (b) Chỉ ghi âm & Tương thích bài cũ (a)/(d):** Modal không báo thiếu nhận xét; HV chỉ thấy trình phát audio (không có `“”`); bài cũ không audio không lỗi.
  3. **Post-publish Staging/Commit/Cancel:** Bài đã chốt → GV ghi lại `Audio v2` nhưng bấm Huỷ Modal / F5 → HV vẫn nghe `Audio v1` → GV ghi lại & bấm `"Cập nhật điểm"` → HV nghe `Audio v2` → GV bấm Xoá + `"Cập nhật điểm"` → HV không còn thấy audio.
  4. **RBAC Trợ giảng (`ta`):** TA ghi âm/xoá nháp khi chưa chốt thành công (bị khoá nút Gửi điểm); sau khi GV chốt, TA mở lại thấy giao diện chỉ đọc và gọi API ghi bị `403`.
  5. **Edge case & Responsive 3 viewport:** Từ chối mic vẫn chấm tay được; kiểm tra Light/Dark & không tràn ngang ở `1440×900`, `768×1024`, `375×812`.

### 6.6. Lệnh xác minh trước khi merge
- `pnpm exec biome check .`
- `pnpm check-types`
- `pnpm test`
- Chạy spec E2E lẻ `grading-audio-feedback.spec.ts` trên local (kèm POT & screenshot 3 viewport; không chạy full E2E suite ở local).

---

## 7. Thứ tự Triển khai & Danh sách File Tác động

### Thứ tự triển khai đề xuất
1. **Bước 1 — DB & Migration (`0136`):** Sửa `quiz-attempt.ts`, tạo `grading-feedback-audio-draft.ts`, export ở `schema/index.ts`, sinh `0136_grading_feedback_audio.sql` + meta snapshot, viết `grading-feedback-audio-migration.test.ts` & cập nhật `readiness.test.ts`.
2. **Bước 2 — Shared Contracts & Helpers (`packages/api`):** Tạo `lib/feedback-audio.ts` + test, cập nhật `contracts.ts` + test.
3. **Bước 3 — Server Helpers, Routes & Cleanup (`apps/server`):** Tạo `lib/feedback-audio-response.ts`, cập nhật `lib/quiz-grade.ts`, `app.ts` (CORP/CORS), `routes/grading.ts` (GET/PUT/DELETE/POST grade + demo-sample + lazy sweep), `routes/student.ts` (`GET /attempts/:id/feedback-audio` + `toQuizAttemptGrade`), `routes/kernel.ts` & `class-assignment-service.ts` cleanup, viết `grading-feedback-audio.test.ts`.
4. **Bước 4 — Teacher UI (`apps/web`):** Cập nhật `lib/repos/grading.ts`, tạo `feedback-audio-recorder.tsx`, cập nhật `grade-form.tsx`, `publish-grade-confirm-modal.tsx`, `routes/_auth/grading/$attemptId.tsx` + unit tests.
5. **Bước 5 — Student UI 3 Bề mặt (`apps/student`):** Cập nhật `lib/repos/quiz.ts`, tạo `feedback-audio-player.tsx`, cập nhật `quiz-media-player.tsx`, `attempt-grade-card.tsx`, `$attemptId.tsx` (3 chỗ), `$attemptId.detail.tsx` (1 chỗ), `writing-review.tsx` + unit tests.
6. **Bước 6 — E2E & Verification:** Tạo `apps/e2e/specs/grading-audio-feedback.spec.ts`, chạy đầy đủ gates (`biome`, `check-types`, `pnpm test`, spec E2E lẻ + kiểm tra 3 viewport & Light/Dark).

### Bảng Danh sách File Tác động

| Tầng | Hành động | Đường dẫn file |
| :--- | :--- | :--- |
| DB | Tạo mới | `packages/db/src/schema/grading-feedback-audio-draft.ts` |
| DB | Sửa | `packages/db/src/schema/quiz-attempt.ts`, `packages/db/src/schema/index.ts` |
| DB | Tạo mới / Cập nhật | `packages/db/src/migrations/0136_grading_feedback_audio.sql`, `meta/_journal.json`, `meta/0136_snapshot.json` |
| Shared API | Tạo mới | `packages/api/src/lib/feedback-audio.ts`, `packages/api/src/lib/feedback-audio.test.ts` |
| Shared API | Sửa | `packages/api/src/contracts.ts`, `packages/api/src/contracts.test.ts` |
| Server | Tạo mới | `apps/server/src/lib/feedback-audio-response.ts`, `apps/server/src/lib/feedback-audio-response.test.ts`, `apps/server/src/grading-feedback-audio-migration.test.ts`, `apps/server/src/routes/grading-feedback-audio.test.ts` |
| Server | Sửa | `apps/server/src/app.ts`, `apps/server/src/lib/quiz-grade.ts`, `apps/server/src/routes/grading.ts`, `apps/server/src/routes/student.ts`, `apps/server/src/routes/kernel.ts`, `apps/server/src/lib/assignments/class-assignment-service.ts`, `apps/server/src/readiness.test.ts`, `apps/server/src/lib/media-response.test.ts`, `apps/server/src/routes/class-assignment-recall.test.ts`, `apps/server/src/enrollment-removal.test.ts` |
| Web (GV) | Tạo mới | `apps/web/src/components/grading/feedback-audio-recorder.tsx`, `apps/web/src/components/grading/feedback-audio-recorder.test.tsx` |
| Web (GV) | Sửa | `apps/web/src/lib/repos/grading.ts`, `apps/web/src/components/grading/grade-form.tsx`, `apps/web/src/components/grading/publish-grade-confirm-modal.tsx`, `apps/web/src/routes/_auth/grading/$attemptId.tsx`, `grade-form.test.tsx`, `publish-grade-confirm-modal.test.tsx` |
| Student (HV) | Tạo mới | `apps/student/src/components/quiz/feedback-audio-player.tsx`, `apps/student/src/components/quiz/feedback-audio-player.test.tsx` |
| Student (HV) | Sửa | `apps/student/src/lib/repos/quiz.ts`, `apps/student/src/components/quiz/quiz-media-player.tsx`, `apps/student/src/components/quiz/attempt-grade-card.tsx`, `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx`, `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx`, `apps/student/src/components/history/writing-review.tsx`, `attempt-grade-card.test.tsx`, `writing-review.test.tsx` |
| E2E | Tạo mới | `apps/e2e/specs/grading-audio-feedback.spec.ts` |

### Lưu ý kỹ thuật quan trọng cho Dev & QA (Pitfalls to Avoid)
1. **Không làm gãy test cũ bởi nhãn & chuỗi cố định:** Giữ nguyên `<Field label="Nhận xét cho học viên"><Textarea id="grade-feedback" ... /></Field>` và chuỗi `"Chưa có nhận xét tổng cho học viên."` khi trống cả 2 (`ux-spec.md` Mục 0.3).
2. **Thứ tự `changes()` trong `db.batch` khi `draft === null`:** Đặt `DELETE FROM grading_feedback_audio_draft WHERE ... AND (SELECT changes() = 1)` **trước** statement catch-up `UPDATE ai_grading_draft`.
3. **Không làm lộ `grading_feedback_audio_draft` sang `student.ts`:** Giữ tuyệt đối nguyên tắc cô lập cấu trúc; kiểm tra bằng grep và integration test `BR-AUDIO-01`.
4. **Không gắn `feedbackAudioDraft` vào `formKey`:** Giữ `formKey` ổn định để upload/xoá audio không reset điểm hay chữ giáo viên đang nhập dở trong `GradeForm`.
5. **Chỉ revoke URL mình tự tạo:** `PublishGradeConfirmModal` không được gọi `URL.revokeObjectURL` lên `localUrl` mượn từ `GradeForm`.
6. **Không sửa code bằng tay vào `0136_snapshot.json` sai lệch Drizzle:** Nên chạy `pnpm --filter @teacher-os/db drizzle-kit generate` sau khi sửa schema rồi kiểm tra nội dung SQL sinh ra khớp với mục 1.3.
