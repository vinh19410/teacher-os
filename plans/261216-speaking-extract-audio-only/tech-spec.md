# Technical Specification — Tách riêng Audio từ Video Speaking (Client + Server Streaming & Auto-Recovery)

- **Worktree:** `/data/projects/teacher-os-fix-speaking-audio-only`
- **Nhánh:** `fix/speaking-extract-audio-only` (base `origin/develop` @ `ab1efd30`)
- **Ngày lập:** `2026-12-16`
- **Sự cố kích hoạt:** Bài nộp `/teacher/grading/3506f428-dc55-4f42-b271-afe73ac2f06b?from=grading` báo lỗi `SPEAKING_ANALYSIS_MEDIA_TOO_LARGE` (> 25 MB) khi tạo transcript tự động vì học viên nộp file video.
- **Mục tiêu:** Chỉ tách và lưu phần audio (loại bỏ track hình ảnh) cho cả **bài nộp mới của học viên** lẫn **các bài video đã nộp sẵn trên R2/DB**, với **0 DB schema migration**, bảo đảm an toàn RAM/CPU trên Cloudflare Workers (~128 MB RAM, ngân sách `waitUntil` `22_000 ms`, không có `ffmpeg` binary).

---

## 1. Tóm tắt Quyết định Kiến trúc (ADR)

### ADR-001: Kiến trúc 2 lớp không cần DB migration (`0 schema migration`)
- **Bối cảnh:** Bảng `quiz_attempt` (`packages/db/src/schema/quiz-attempt.ts`) đã lưu đầy đủ `media_key`, `media_name`, `media_type`, `media_size`, `media_uploaded_at`. Bảng `speaking_transcript_analysis` (`packages/db/src/schema/speaking-transcript-analysis.ts`) đã có `media_key`, `status`, `error_code` (`text`), `started_at`. Trên wire API, `speakingTranscriptAnalysisViewSchema.errorCode` (`packages/api/src/contracts.ts#L4091`) là `z.string().nullable()`.
- **Quyết định:** Thiết kế kiến trúc 2 lớp hoàn toàn trên tầng ứng dụng, không thay đổi schema DB:
  1. **Lớp 1 (`packages/api/src/lib/media-audio-extract.ts`):** Pure-TypeScript streaming container demuxer chạy đồng nhất trên cả **Browser** (`File.slice`) lẫn **Cloudflare Workers / Node** (`MediaStore` qua `head` + range `get` + streaming `ReadableStream`), 0 dependency ngoài.
  2. **Lớp 2A (`apps/student` + `packages/ui`):** Tách audio ngay trên trình duyệt trước khi gọi `PUT /api/student/attempts/:attemptId/media` (không còn tải video thô lên R2 từ SPA mới), có fallback Web Audio → WAV 16 kHz mono cho container/codec lạ.
  3. **Lớp 2B (`apps/server` + `apps/web`):** Với các bài video đã nộp sẵn trên R2/DB (hoặc từ SPA cũ đang cache), tách audio streaming trên Workers → thay thế atomic object trên R2 & metadata `quiz_attempt` qua CAS → gửi byte audio sang OpenAI STT → auto-recovery 1 lần không lặp vô hạn cho các bản ghi `failed` cũ (`SPEAKING_ANALYSIS_MEDIA_TOO_LARGE` / `SPEAKING_ANALYSIS_UNSUPPORTED_MEDIA`).
- **Hệ quả:** Triển khai được ngay không cần rollout DB migration; dữ liệu bài cũ tự phục hồi lười khi giáo viên mở trang chấm.

### ADR-002: Pure-TS Container Demuxer (không dùng `ffmpeg` binary hay `ffmpeg.wasm`)
- **Bối cảnh:** Cloudflare Workers không có binary `ffmpeg`; `ffmpeg.wasm` có kích thước lõi WASM lớn (~30 MB) và tiêu thụ heap tuyến tính theo video, dễ vượt trần ~128 MB RAM của isolate và ngân sách `22_000 ms` `waitUntil`.
- **Quyết định:** Không giải mã/mã hóa lại (transcode) mà **demux container ở mức nhị phân thuần TypeScript**, trích nguyên bản track audio (`AAC`, `Opus`, `Vorbis`, `MP3`, `ALAC`, hoặc đóng gói `PCM → WAV`) và loại bỏ track video.
- **Hệ quả:**
  - Lossless 100% chất lượng âm thanh gửi OpenAI STT (`gpt-4o-transcribe`).
  - Tốc độ thực thi tức thời (~50–200 ms trên client, ~0.5–1.5 s trên Workers cho video ≤ 50 MB).
  - Giảm dung lượng tệp từ hàng chục MB video xuống vài trăm KB – vài MB audio.

### ADR-003: Chiến lược đọc thích ứng cho `RandomAccessMediaSource` (giới hạn subrequest & RAM Workers)
- **Bối cảnh:** Video chuẩn có các mẫu (sample) audio và video đan xen (interleaved) trong `mdat`, tạo thành hàng trăm đến hàng nghìn `chunk` nhỏ cách nhau bởi frame hình ảnh. Trên Browser (`File.slice`), mỗi lần đọc slice cục bộ gần như miễn phí; nhưng trên Cloudflare Workers, mỗi lần `store.get(key, range)` là 1 subrequest R2 (Workers Free có trần 50 subrequest/request).
- **Quyết định:** Định nghĩa cờ `cheapRangeReads?: boolean` trên `RandomAccessMediaSource`:
  - **Browser (`createBlobMediaSource`, `cheapRangeReads: true`):** Coalesce các chunk có khoảng cách ≤ `64 KB` và đọc trực tiếp bằng `blob.slice(offset, offset + length)`. Video `200 MB` chứa `3 MB` audio chỉ đọc ~`3–5 MB` từ đĩa, không nạp video vào RAM.
  - **Server R2 (`createMediaStoreSource`, `cheapRangeReads: false`):** Dùng `head` + `get(key, range)` để quét top-level boxes và đọc `moov` (thường 3–6 subrequest). Với payload `mdat`: coalesce theo `GAP_MERGE_BYTES = 128 KB` (tối đa `2 MB` mỗi range); nếu số dải sau coalesce `<= 12` và tổng byte đọc `<= totalAudioBytes * 2 + 1 MB` thì dùng `readRange`; nếu nhiều hơn (interleaved dày), mở **đúng 1 stream tuần tự duy nhất** `openStream(minOffset)` → đọc theo chunk mạng, bỏ qua ngay byte video ở tầng stream và chỉ copy byte audio vào buffer đích.
- **Hệ quả:** Tổng subrequest R2 luôn ở mức ~5–15 (an toàn dưới trần 50); peak RAM Workers chỉ xấp xỉ `moov` (~200 KB) + `audioBytes` (~1–5 MB) + 1 stream chunk (~64 KB) ≪ 128 MB.

### ADR-004: Mã lỗi mới sau bước tách (`AUDIO_EXTRACT_FAILED`, `AUDIO_TOO_LARGE`) bảo đảm bất biến không lặp vô hạn
- **Bối cảnh:** Auto-recovery trong `resolveSpeakingAnalysisForGrading` cần tự kích hoạt lại cho các bài video cũ đang kẹt `SPEAKING_ANALYSIS_MEDIA_TOO_LARGE` hoặc `SPEAKING_ANALYSIS_UNSUPPORTED_MEDIA` (như bài `3506f428-dc55-4f42-b271-afe73ac2f06b`). Nếu quá trình tách trên một video bị hỏng hoặc quá lớn lại ghi ngược về 2 mã lỗi cũ đó, mỗi lần giáo viên reload trang chấm sẽ kích hoạt vòng lặp vô hạn.
- **Quyết định:** Bổ sung 2 mã lỗi non-retryable mới trong `SPEAKING_ANALYSIS_ERROR_CODES`:
  - `AUDIO_EXTRACT_FAILED = "SPEAKING_ANALYSIS_AUDIO_EXTRACT_FAILED"`
  - `AUDIO_TOO_LARGE = "SPEAKING_ANALYSIS_AUDIO_TOO_LARGE"`
  Mọi lỗi ở bước xử lý video trên server (kể cả raw video > `50 MB`, container không hỗ trợ/hỏng, không có track tiếng, hoặc track audio sau tách > `25 MB`) đều chuyển sang một trong hai mã lỗi mới này — **tuyệt đối không** trả lại `MEDIA_TOO_LARGE` hay `UNSUPPORTED_MEDIA` cho nguồn `video/*`.
- **Hệ quả:** Auto-recovery chỉ chạy **tối đa đúng 1 lần** cho mỗi bài video lỗi sẵn (strict monotonicity).

### ADR-005: Bảo toàn `media_uploaded_at` & giữ tương thích ngược `PUT /api/student/attempts/:attemptId/media`
- **Quyết định:**
  1. Khi server thay thế video → audio trên `quiz_attempt`, cập nhật `media_key`, `media_name`, `media_type`, `media_size` theo CAS `WHERE media_key = oldKey` và **giữ nguyên `media_uploaded_at`** (mốc thời gian học viên tải bài lên) cùng toàn bộ các cột khác (`grade_*`, `submitted_at`, `status`, ...).
  2. Cập nhật React `key` của `SubmissionMediaPlayer` (trang chấm giáo viên) và `QuizMediaPlayer` (trang xem lại học viên) từ `media.uploadedAt` thành `` `${media.uploadedAt}:${media.type}:${media.size}` `` để khi polling nhận về `media.type` đổi từ `video/*` sang `audio/*`, player tự remount sang `<audio>` sticky bar ngay lập tức mà không cần reload trang.
  3. Giữ nguyên allowlist `QUIZ_MEDIA_TYPES` và route `PUT /api/student/attempts/:attemptId/media` trên server để các client SPA cũ đang cache vẫn upload bình thường (server tự tách khi phân tích) và bộ test `apps/server/src/routes/student-quiz-media.test.ts` giữ nguyên hành vi.

---

## 2. Danh sách File Tạo Mới / Chỉnh Sửa & Hợp đồng API

### 2.1. Manifest File Tạo Mới & Chỉnh Sửa

| File | Trạng thái | Vai trò & Thay đổi chính |
| :--- | :--- | :--- |
| `packages/api/src/lib/media-audio-extract.ts` | **Tạo mới** | Pure-TS streaming container audio extractor (ISO BMFF/QT, fMP4, WebM/EBML), `RandomAccessMediaSource`, `createBlobMediaSource`, `createBytesMediaSource`. |
| `packages/api/src/lib/media-audio-extract.test.ts` | **Tạo mới** | Unit tests nhị phân cho mọi container, variant codec, round-trip magic/header, virtual 48 MB RAM/subrequest bounds, fuzz/DoS/abort. |
| `apps/student/src/lib/speaking-video-audio-extractor.ts` | **Tạo mới** | Extractor client 2 tầng (Pure-TS `File.slice` demux + fallback Web Audio → 16 kHz mono WAV cho video `<= 100 MB`). |
| `apps/student/test/speaking-video-audio-extractor.test.ts` | **Tạo mới** | Unit tests cho tầng client extractor, fallback WAV, giới hạn dung lượng, thông báo lỗi, `AbortSignal`. |
| `packages/api/src/contracts.ts` | Sửa | Thêm hằng số trần tách audio/video và 2 mã lỗi `AUDIO_EXTRACT_FAILED`, `AUDIO_TOO_LARGE` (non-retryable). |
| `packages/api/src/lib/quiz-media.ts` | Sửa | Thêm `replaceMediaFileExtension`; mở rộng `validateQuizMediaFiles(..., options?: { videoMaxBytes?: number })`. |
| `packages/api/src/lib/quiz-media.test.ts` | Sửa | Bổ sung unit tests cho `replaceMediaFileExtension` và `validateQuizMediaFiles` với `videoMaxBytes`. |
| `packages/api/src/lib/speaking-analysis.test.ts` | Sửa | Kiểm chứng `isSpeakingAnalysisRetryableError` trả `false` cho 2 mã lỗi mới. |
| `packages/ui/src/components/quiz/media-dropzone.tsx` | Sửa | Thêm prop tùy chọn `videoMaxBytes?: number` cho `MediaDropzone` và tham số tùy chọn cho `handlePickedFiles`. |
| `apps/student/src/lib/speaking-audio-merger.ts` | Sửa | Export tái sử dụng các hàm decode/mix/resample Web Audio (`decodeMediaBlobToMono16kWav` hoặc các helper thành phần), giữ nguyên `mergeSpeakingAudioSegments` & `encodePcm16Wav`. |
| `apps/student/src/components/quiz/speaking-upload-state.ts` | Sửa | Thêm trạng thái `extracting` vào `SpeakingUploadState`; mở rộng `rejectMessage` phân biệt ngưỡng video (`200 MB`) vs audio (`50 MB`). |
| `apps/student/src/components/quiz/speaking-submission-panel.tsx` | Sửa | Tách audio trước khi `uploadQuizMedia` khi học viên chọn `video/*`, khóa `busy`/`beforeunload` ở bước `extracting`, cho phép Hủy, retry upload sau tách không tách lại, cập nhật `QuizMediaPlayer` key & `hint`. |
| `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx` | Sửa | Cập nhật `key` của `QuizMediaPlayer` sang `` `${media.uploadedAt}:${media.type}:${media.size}` ``. |
| `apps/student/test/speaking-upload-state.test.ts` | Sửa | Bổ sung test `rejectMessage` cho `videoMaxBytes`. |
| `apps/student/test/speaking-submission-panel.test.tsx` | Sửa | Bổ sung test UI trạng thái `extracting`, nút `Hủy`, và kiểm tra luồng tách → upload. |
| `apps/server/src/lib/speaking-analysis/media.ts` | Sửa | Đồng bộ `SPEAKING_ANALYSIS_AUDIO_MAX_BYTES`; thêm `createMediaStoreSource`, `prepareSpeakingMediaForTranscription` hỗ trợ streaming tách audio từ video trên R2. |
| `apps/server/src/lib/speaking-analysis/service.ts` | Sửa | Tích hợp R2 atomic put + `quiz_attempt` CAS replacement + background `oldKey` cleanup trong `runClaimedSpeakingAnalysis`; thêm auto-recovery 1 lần trong `resolveSpeakingAnalysisForGrading`. |
| `apps/server/src/routes/grading.ts` | Sửa | Truyền `mediaType: loaded.row.mediaType` vào `resolveSpeakingAnalysisForGrading`. |
| `apps/server/src/lib/test-media-fixtures.ts` | Sửa | Bổ sung builder container MP4/MOV/fMP4/WebM tối thiểu có track audio thật để test server integration. |
| `apps/server/src/lib/speaking-analysis/service.test.ts` | Sửa | Cập nhật kỳ vọng `.mov`, bổ sung tests R2/DB CAS replacement, CAS race cleanup, và auto-recovery không lặp vô hạn. |
| `apps/server/src/routes/grading-speaking-analysis.test.ts` | Sửa | Cập nhật kỳ vọng `.mov`, bổ sung integration tests API `GET /api/grading/:attemptId` auto-recovery cho video cũ và chuyển `sub.media` sang `audio/*`. |
| `apps/web/src/components/grading/submission-view.tsx` | Sửa | Đổi `key` của `SubmissionMediaPlayer` thành `` `${sub.media.uploadedAt}:${sub.media.type}:${sub.media.size}` ``. |
| `apps/web/src/components/grading/submission-media-player.tsx` | Sửa | Cập nhật JSDoc mô tả key mới của component. |
| `apps/web/src/components/grading/speaking-transcript-panel.tsx` | Sửa | Thêm thông điệp tiếng Việt (`tone: "warn"`, non-retryable) trong `errorCopyFor` cho `AUDIO_EXTRACT_FAILED` và `AUDIO_TOO_LARGE`. |
| `apps/web/src/components/grading/submission-view.test.tsx` | Sửa | Kiểm chứng `SubmissionView` đổi wrapper sticky bar và remount `SubmissionMediaPlayer` khi `sub.media` chuyển `video/*` → `audio/*` cùng `uploadedAt`. |
| `apps/web/src/components/grading/speaking-transcript-panel.test.tsx` | Sửa | Kiểm chứng render non-retryable `warn` banner cho 2 mã lỗi mới. |
| `apps/e2e/specs/teacher-speaking-transcript.spec.ts` | Sửa | Bổ sung 2 kịch bản E2E: client video extraction trước upload & server auto-recovery video cũ trên trang chấm. |

> **Lưu ý không sửa:** `packages/db/src/schema/*`, `packages/db/src/migrations/*`, `apps/server/src/routes/student.ts` (giữ nguyên route `PUT /attempts/:attemptId/media` và toàn bộ `apps/server/src/routes/student-quiz-media.test.ts`).

### 2.2. Constants & Error Codes mới (`packages/api/src/contracts.ts`)

Bổ sung ngay cạnh cụm `QUIZ_MEDIA_MAX_BYTES` (`L3602`) và `SPEAKING_ANALYSIS_ERROR_CODES` (`L3964`):

```ts
/** Trần file audio sau khi tách khỏi video — khớp giới hạn OpenAI Audio Transcriptions (25 MB). */
export const SPEAKING_AUDIO_EXTRACT_MAX_BYTES = 25 * 1024 * 1024;

/** Trần file video đầu vào trên trình duyệt học viên (200 MB — chỉ đọc track audio qua File.slice). */
export const SPEAKING_VIDEO_INPUT_MAX_BYTES = 200 * 1024 * 1024;

/** Trần file video cho nhánh fallback Web Audio decodeAudioData trên trình duyệt (100 MB). */
export const SPEAKING_VIDEO_WEBAUDIO_FALLBACK_MAX_BYTES = 100 * 1024 * 1024;

export const SPEAKING_ANALYSIS_ERROR_CODES = {
	DISABLED: "SPEAKING_ANALYSIS_DISABLED",
	MEDIA_MISSING: "SPEAKING_ANALYSIS_MEDIA_MISSING",
	MEDIA_TOO_LARGE: "SPEAKING_ANALYSIS_MEDIA_TOO_LARGE",
	UNSUPPORTED_MEDIA: "SPEAKING_ANALYSIS_UNSUPPORTED_MEDIA",
	AUDIO_EXTRACT_FAILED: "SPEAKING_ANALYSIS_AUDIO_EXTRACT_FAILED",
	AUDIO_TOO_LARGE: "SPEAKING_ANALYSIS_AUDIO_TOO_LARGE",
	NO_TRANSCRIPT: "SPEAKING_ANALYSIS_NO_TRANSCRIPT",
	TIMEOUT: "SPEAKING_ANALYSIS_TIMEOUT",
	FAILED: "SPEAKING_ANALYSIS_FAILED",
	RATE_LIMITED: "SPEAKING_ANALYSIS_RATE_LIMITED",
	LOCKED: "SPEAKING_ANALYSIS_LOCKED",
} as const;
```

- **Quy tắc Retry:** `AUDIO_EXTRACT_FAILED` và `AUDIO_TOO_LARGE` **KHÔNG** được thêm vào `SPEAKING_ANALYSIS_RETRYABLE_ERROR_CODES` (`L3978-L3984`). Cả hai đều là mã lỗi cuối (terminal, non-retryable).

### 2.3. Helpers mới & mở rộng trong `packages/api/src/lib/quiz-media.ts`

```ts
const AUDIO_EXTENSION_BY_MIME: Readonly<Record<string, string>> = {
	"audio/mp4": "m4a",
	"audio/x-m4a": "m4a",
	"audio/webm": "webm",
	"audio/wav": "wav",
	"audio/x-wav": "wav",
	"audio/wave": "wav",
	"audio/mpeg": "mp3",
	"audio/aac": "aac",
	"audio/ogg": "ogg",
};

/**
 * Đổi phần mở rộng tên file gốc sang đuôi audio tương ứng (`m4a`/`webm`/`wav`/`mp3`),
 * bảo đảm luôn vượt qua `sanitizeMediaFileName` & `quizMediaExtensionMatches`,
 * đồng thời cắt ngắn an toàn không gãy UTF-16 surrogate pair ở ngưỡng `QUIZ_MEDIA_NAME_MAX` (200).
 */
export function replaceMediaFileExtension(
	originalName: string | null | undefined,
	targetAudioMime: string,
	fallbackBaseName = "speaking",
): string;

export interface ValidateQuizMediaOptions {
	/** Trần dung lượng riêng cho `video/*`; bỏ trống thì dùng `maxBytes`. */
	videoMaxBytes?: number;
}

export function validateQuizMediaFiles(
	files: ArrayLike<File>,
	maxBytes: number,
	options?: ValidateQuizMediaOptions,
):
	| { ok: true; file: File; type: string }
	| { ok: false; reason: "none" | "multiple" }
	| { ok: false; reason: "type" | "size" | "empty" | "name"; file: File };
```

**Thuật toán `replaceMediaFileExtension`:**
1. Chuẩn hóa `mime = normalizeMediaType(targetAudioMime)`, tra `ext = AUDIO_EXTENSION_BY_MIME[mime] ?? "m4a"`.
2. Gọi `sanitizeMediaFileName(originalName ?? "")`; nếu `null`, dùng `base = fallbackBaseName`.
3. Nếu không `null`, cắt phần đuôi sau dấu `.` cuối cùng khi `dot > 0` (`stem = clean.slice(0, dot)`), ngược lại giữ `stem = clean`; bỏ các dấu `.` / khoảng trắng thừa ở cuối `stem`. Nếu `stem === ""` thì dùng `fallbackBaseName`.
4. Giới hạn `maxStemLen = QUIZ_MEDIA_NAME_MAX - 1 - ext.length`. Nếu `stem.length > maxStemLen`: cắt `stem = stem.slice(0, maxStemLen)`, nếu ký tự cuối có mã UTF-16 nằm trong khoảng high surrogate (`0xD800..0xDBFF`) thì lùi thêm 1 ký tự để không tạo surrogate mồ côi. Sau đó `.trim()`; nếu rỗng thì gán `fallbackBaseName`.
5. Trả về `` `${stem}.${ext}` ``. Bảo đảm kết quả luôn có `length <= 200` và `quizMediaExtensionMatches(result, targetAudioMime) === true`.

**Thuật toán `validateQuizMediaFiles`:**
- Giữ nguyên thứ tự kiểm tra hiện có (`none` → `multiple` → `name` → `type` → `empty` → `size`).
- Ở bước kiểm `size`:
  ```ts
  const effectiveMax =
  	options?.videoMaxBytes !== undefined && isVideoMediaType(type)
  		? options.videoMaxBytes
  		: maxBytes;
  if (file.size > effectiveMax) return { ok: false, reason: "size", file };
  ```
- Khi không truyền `options`, hành vi giống 100% phiên bản cũ.

---

## 3. Lớp 1 — Shared Pure-TS Streaming Container Audio Extractor (`packages/api/src/lib/media-audio-extract.ts`)

### 3.1. Hợp đồng Public Types & Factories

```ts
export type ExtractedAudioMime =
	| "audio/mp4"
	| "audio/webm"
	| "audio/wav"
	| "audio/mpeg";

export type AudioExtractFailureCode =
	| "no_audio_track"
	| "audio_too_large"
	| "unsupported_container"
	| "corrupt_container"
	| "aborted";

export type AudioExtractContainerKind =
	| "mp4"
	| "quicktime"
	| "fmp4"
	| "webm";

export interface RandomAccessMediaSource {
	/** Tổng kích thước file (byte) biết trước. */
	readonly size: number;
	/**
	 * `true` nếu `readRange` gần như miễn phí (Browser `File.slice` hoặc `Uint8Array`);
	 * `false`/undefined nếu mỗi `readRange` tốn 1 network subrequest (Cloudflare R2).
	 */
	readonly cheapRangeReads?: boolean;
	/** Đọc chính xác `[offset, offset + length)` (clamp không vượt EOF). */
	readRange(
		offset: number,
		length: number,
		signal?: AbortSignal,
	): Promise<Uint8Array>;
	/** Mở stream đọc tuần tự từ `offset` (mặc định `0`) đến EOF. */
	openStream(
		offset?: number,
		signal?: AbortSignal,
	): Promise<ReadableStream<Uint8Array>>;
}

export interface ExtractAudioOptions {
	mimeHint?: string | null;
	/** Mặc định `SPEAKING_AUDIO_EXTRACT_MAX_BYTES` (25 MB). */
	maxOutputBytes?: number;
	/** Trần dung lượng metadata (`moov` / `moof` / `Tracks`), mặc định 8 MB. */
	maxMetadataBytes?: number;
	signal?: AbortSignal;
}

export type AudioExtractResult =
	| {
			ok: true;
			bytes: Uint8Array;
			mime: ExtractedAudioMime;
			extension: "m4a" | "webm" | "wav" | "mp3";
			sourceContainer: AudioExtractContainerKind;
			audioCodec: string;
	  }
	| {
			ok: false;
			code: AudioExtractFailureCode;
			reason: string;
	  };

export function createBlobMediaSource(blob: Blob): RandomAccessMediaSource;
export function createBytesMediaSource(bytes: Uint8Array): RandomAccessMediaSource;
export function extractAudioFromVideoSource(
	source: RandomAccessMediaSource,
	options?: ExtractAudioOptions,
): Promise<AudioExtractResult>;
```

- `createBlobMediaSource(blob)`:
  - `size: blob.size`, `cheapRangeReads: true`.
  - `readRange(offset, length, signal)`: kiểm `signal?.throwIfAborted()`, đọc `new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer())`.
  - `openStream(offset = 0)`: trả `blob.slice(offset).stream()`.
- `createBytesMediaSource(bytes)`: `size: bytes.byteLength`, `cheapRangeReads: true`, dùng `bytes.subarray(...)` để test zero-copy.

### 3.2. Nhận diện Container & Tự kiểm chứng Đầu ra

1. Kiểm tra `signal?.aborted` và `source.size`: nếu `size < 16` → `corrupt_container`.
2. Đọc `head = await source.readRange(0, Math.min(64, source.size), signal)`.
3. Phân nhánh container bằng magic bytes (không tin `mimeHint` khi kiểm an toàn):
   - **EBML / WebM / Matroska:** `head[0..3] === 0x1a 0x45 0xdf 0xa3` → nhánh **Thuật toán C (WebM)**.
   - **ISO BMFF / QuickTime:**
     - Nếu `head[4..7] === "ftyp"`: đọc major brand; nếu thuộc nhóm ảnh cấm (`heic`, `heix`, `hevc`, `hevx`, `mif1`, `msf1`, `avif`, `avis`, `jp2 `) → `unsupported_container`; ngược lại vào **Thuật toán A/B (ISO BMFF)**.
     - Nếu không có `ftyp`, kiểm top-level legacy QuickTime atom đầu tiên tại offset `0` thuộc tập `wide | moov | mdat | free | skip | pnot | junk` với size hợp lệ → vào **Thuật toán A (QuickTime)**.
   - Còn lại → `unsupported_container`.
4. **Cổng tự kiểm chứng (Self-Verification Gate)** trước mọi kết quả `{ ok: true }`:
   - `bytes.byteLength > 0 && bytes.byteLength <= maxOutputBytes` (nếu vượt → trả `audio_too_large`).
   - `matchesQuizMediaMagic(mime, bytes.subarray(0, QUIZ_MEDIA_MAGIC_PEEK_BYTES), bytes.byteLength) === true` (nếu sai → `corrupt_container`, không bao giờ xuất file hỏng ra R2 hay client).

### 3.3. Thuật toán A — ISO BMFF / QuickTime chuẩn (`video/mp4`, `video/quicktime`)

#### Bước A1: Quét Top-Level Boxes (hỗ trợ `moov` đầu/cuối, `largesize`, legacy `wide+mdat`)
- Duyệt từ `cursor = 0` trong khi `cursor + 8 <= source.size` và số box `<= MAX_TOP_LEVEL_BOXES (4096)`:
  - Đọc `header = await source.readRange(cursor, Math.min(16, source.size - cursor), signal)`.
  - `rawSize = uint32BE(header, 0)`, `type = fourCC(header, 4)`.
  - Giải mã kích thước thực `boxSize` và `headerSize`:
    - `rawSize === 0`: `boxSize = source.size - cursor`, `headerSize = 8`.
    - `rawSize === 1`: bắt buộc `header.byteLength >= 16`; `boxSize = readUint64Safe(header, 8)` (kiểm `<= Number.MAX_SAFE_INTEGER`, `>= 16`); `headerSize = 16`.
    - `rawSize >= 8`: `boxSize = rawSize`, `headerSize = 8`.
    - `rawSize < 8` (và `!== 0, 1`): lỗi `corrupt_container`.
  - Kiểm tràn biên `cursor + boxSize <= source.size` (clamp nhẹ chỉ cho box `mdat` cuối cùng nếu bị cắt nhẹ ở EOF thì coi là `corrupt_container` trừ khi là `mdat` known-size hợp lệ) và ép `nextCursor = cursor + boxSize > cursor`.
  - Ghi nhận vị trí `{ type, offset: cursor, headerSize, size: boxSize }`:
    - Bỏ qua nhanh box lớn không cần đọc payload (`mdat`, `free`, `skip`, `wide`, `junk`, `pnot`).
    - Nếu gặp `moov`: kiểm `boxSize <= maxMetadataBytes (8 MB)` (vượt → `corrupt_container`), đọc toàn bộ payload `moov` bằng **1 lần `readRange(cursor + headerSize, boxSize - headerSize)`**.
    - Nếu gặp `moof` ở top-level (hoặc `mvex` bên trong `moov`): đánh dấu chuyển sang **Thuật toán B (Fragmented MP4)**.
- Nếu quét hết không tìm thấy `moov` → `corrupt_container`.

#### Bước A2: Chọn Audio Track & Chuẩn hóa `stsd` (v0 / v1 / v2 / `wave` / PCM / MP3 / Opus / ALAC)
- Duyệt đệ quy hộp con trong `moov` (độ sâu tối đa `MAX_BOX_DEPTH = 16`). Với mỗi `trak`:
  - Đọc `tkhd`: xác định `trackId`, `enabled = (flags & 0x01) !== 0`, `duration`.
  - Đọc `mdia`: `mdhd` (`timescale`, `duration`), `hdlr` (`handler_type === "soun"` — chỉ xét track âm thanh; lưu ý ở QuickTime cổ `hdlr` chứa `component_type` `"mhlr"` và `component_sub_type` `"soun"` ở offset `8..11` đều có `"soun"` tại offset `8` của FullBox payload = `version/flags (4B) + component_type (4B) + handler_type (4B)`, tức byte `8..11` của FullBox payload, tương đương `boxPayload[8..11]`).
  - Đọc `mdia → minf → stbl`: lấy `stsd`, `stts`, `stsc`, `stsz` hoặc `stz2`, `stco` hoặc `co64`, và tùy chọn `sgpd`/`sbgp` (hỗ trợ `roll` audio priming nếu có). Đọc thêm `edts/elst` nếu có và tham chiếu `media_time >= 0`.
- **Ưu tiên chọn 1 track âm thanh tốt nhất** nếu video có nhiều track tiếng:
  1. Track có `enabled === true` và `totalSamples > 0` (hoặc non-zero duration trong fMP4).
  2. Thứ tự ưu tiên codec: `mp4a` (AAC) > `Opus` > `alac` > `.mp3`/`mp3 ` > PCM (`sowt`/`twos`/`lpcm`/`raw `/`in24`/`in32`/`fl32`).
- Nếu không có `trak` nào có `hdlr === "soun"` → trả `no_audio_track`.
- Nếu có `soun` nhưng codec không nằm trong các nhóm hỗ trợ dưới đây → trả `unsupported_container`.

##### Bảng chuẩn hóa Sound SampleEntry trong `stsd`:

| Cấu trúc gốc trong `stsd` | Byte layout đầu vào | Chuẩn hóa đầu ra |
| :--- | :--- | :--- |
| **SampleEntry v0** (`version = 0`, offset `16..17` = `0x0000`) | Base `36` byte: `[size(4)][format(4)][reserved(6)][dataRefIdx(2)][version=0(2)][rev(2)][vendor(4)][channels(2)@24][sampleSize(2)@26][compressionId(2)][pktSize(2)][sampleRate16.16(4)@32]`, child boxes bắt đầu tại `offset = 36`. | Giữ nguyên `36` byte base (ép `dataRefIdx = 1`, `version = 0`, `rev = 0`, `vendor = 0`) + các child box hợp lệ. |
| **QuickTime Sound v1** (`version = 1`, offset `16..17` = `0x0001`) | Base `52` byte: 36 byte v0 + `16` byte QT v1 (`samplesPerPacket(4)@36`, `bytesPerPacket(4)@40`, `bytesPerFrame(4)@44`, `bytesPerSample(4)@48`). Child boxes (`wave`/`esds`/`alac`) bắt đầu tại `offset = 52`. | Nếu là `mp4a`/`alac`: rút gọn về **SampleEntry v0 (36 byte)** (lấy `channels`, `sampleSize`, `sampleRate` từ bytes `24..35`) + trích `esds` (nếu nằm trong `wave` thì bóc vỏ `wave` ra ngoài). Nếu là PCM (`sowt`/`twos`/`raw `): giữ metadata `channels`, `bytesPerFrame`, `sampleRate` để đóng gói WAV. |
| **QuickTime Sound v2** (`version = 2`, offset `16..17` = `0x0002`) | Base `72` byte (hoặc `sizeOfStructOnly` tại `@32..35`): `version=2(2)@16`, `always3(2)@18`, `always16(2)@20`, `alwaysMinus2(2)@22`, `always0(2)@24`, `always65536(4)@26`, `sizeOfStructOnly(4)@32`, float64 `audioSampleRate(8)@40`, u32 `numAudioChannels(4)@48`, `always7F000000(4)@52`, u32 `constBitsPerChannel(4)@56`, u32 `formatSpecificFlags(4)@60`, u32 `constBytesPerAudioPacket(4)@64`, u32 `constLPCMFramesPerAudioPacket(4)@68`. Child boxes từ `Math.max(72, sizeOfStructOnly)`. | Nếu `mp4a`: dựng lại **SampleEntry v0 (36 byte)** với `channels = min(numAudioChannels, 65535)`, `sampleSize = constBitsPerChannel || 16`, `sampleRate16.16 = Math.round(audioSampleRate) << 16`, cộng box `esds` (bóc từ child hoặc `wave`). Nếu `lpcm`: giải mã theo `formatSpecificFlags` (bit `0` float, bit `1` big-endian, bit `2` signed) → đóng gói WAV PCM 16-bit/24-bit/32-bit LE. |

##### Quy tắc bóc `esds` & xử lý từng Audio Codec:
1. **`mp4a` (AAC hoặc MP3-in-MP4):**
   - Tìm child box `esds` trực tiếp trong `mp4a`; nếu không thấy, tìm box `wave` rồi duyệt child boxes của `wave` để lấy `esds` (`mp4a → wave → esds`). Thiếu `esds` → `unsupported_container`.
   - Parse ES_Descriptor (`0x03`) → DecoderConfigDescriptor (`0x04`) để đọc `objectTypeIndication`:
     - Nếu `objectTypeIndication` là `0x69` (MPEG-2 audio) hoặc `0x6B` (MPEG-1 MP3): đánh dấu mode `raw_mp3` → sẽ nối các sample thành `audio/mpeg` (`.mp3`).
     - Nếu `objectTypeIndication` là `0x40` (MPEG-4 AAC), `0x66`, `0x67`, `0x68`: chuẩn hóa `esds` thành chuẩn ISO 14496-1 (`SLConfigDescriptor` `predefined = 2`) và đặt trực tiếp làm con của v0 `mp4a` SampleEntry → xuất `audio/mp4` (`.m4a`).
2. **`.mp3` / `mp3 ` / `ms\x00\x55`:**
   - Gộp liên tiếp payload của các sample thành `Uint8Array` → tự kiểm `matchesQuizMediaMagic("audio/mpeg", ...)` → xuất `audio/mpeg` (`.mp3`).
3. **`Opus` (với child box `dOps`) & `alac` (với child box `alac` trực tiếp hoặc trong `wave`):**
   - Chuẩn hóa SampleEntry v0 + child box đặc thù (`dOps` hoặc `alac` đã đảm bảo đủ 36-byte FullBox/cookie header) → xuất `audio/mp4` (`.m4a`).
4. **Uncompressed QuickTime PCM (`sowt`, `twos`, `lpcm`, `raw `, `in24`, `in32`, `fl32`):**
   - **Lưu ý đặc thù `stsz` của QuickTime PCM:** Nhiều file `.mov` ghi `stsz.sampleSize === 1` (hoặc `0` với 1 byte/entry) khi mỗi chunk thực tế chứa `samplesInChunk * bytesPerFrame` byte. Do đó byte size của mỗi PCM sample được tính theo:
     - `bytesPerSampleFrame = stsz.sampleSize > 1 ? stsz.sampleSize : (v1BytesPerFrame > 0 ? v1BytesPerFrame : channels * Math.ceil(bitsPerSample / 8))`.
     - Trong `stsc`, số sample trong mỗi chunk nhân với `bytesPerSampleFrame` cho ra kích thước chunk thực tế tính bằng byte (khi `stsz.sampleSize === 0` thì cộng dồn từng entry `entrySize === 1 ? bytesPerSampleFrame : entrySize`).
   - Sau khi đọc payload PCM từ `mdat`:
     - `sowt`: little-endian signed PCM (giữ nguyên cho 16/24/32-bit).
     - `twos`: big-endian signed PCM → hoán đổi byte mỗi sample frame (16-bit: 2B swap; 24-bit: 3B reverse; 32-bit: 4B reverse) sang little-endian.
     - `raw `: 8-bit unsigned PCM (giữ nguyên bit depth `8` trong WAV `fmt `).
     - `lpcm`: dựa vào `formatSpecificFlags` của v2 (`isFloat = (flags & 1) !== 0`, `isBigEndian = (flags & 2) !== 0`, `isSigned = (flags & 4) !== 0`): nếu `isBigEndian` thì đảo byte theo `bitsPerSample`; nếu `isFloat` thì viết `fmt ` audioFormat = `3` (IEEE float) hoặc chuyển về PCM16 nếu `bitsPerSample === 32` để OpenAI STT đọc ổn định nhất (`audioFormat = 1`, 16-bit LE).
     - Kiểm trước tổng kích thước `44 + totalOutputPcmBytes <= maxOutputBytes` rồi đóng gói chuẩn RIFF `WAVE` (`fmt ` 16 byte + `data` chunk) → xuất `audio/wav` (`.wav`).

#### Bước A3: Remapping `stbl` (`stco`/`co64`, `stsc`, `stsz`/`stz2`) & Fail-Fast trước khi đọc `mdat`
1. Đọc danh sách `chunkOffsets[]` từ `stco` (u32) hoặc `co64` (u64 safe integer). Kiểm `chunkCount <= 500_000`.
2. Đọc kích thước từng sample từ `stsz` (hoặc `stz2` 4/8/16-bit packed sample sizes). Kiểm `sampleCount <= 2_000_000`. Nếu `sampleCount === 0` → `no_audio_track`.
3. Bung `stsc` (`first_chunk`, `samples_per_chunk`, `sample_description_index`) kết hợp với `sampleSizes[]` để tính danh sách `chunkSpans[]`:
   ```ts
   interface AudioChunkSpan {
   	chunkIndex: number;
   	sourceOffset: number;
   	byteLength: number;
   	outputOffset: number;
   	samplesInChunk: number;
   }
   ```
   - Kiểm tra mỗi span: `span.byteLength >= 0`, `span.sourceOffset >= 0`, `span.sourceOffset + span.byteLength <= source.size` (vi phạm → `corrupt_container`).
   - Sắp xếp một bản phụ theo `sourceOffset` tăng dần để đọc tuần tự mà vẫn giữ đúng thứ tự `chunkIndex` khi ghi vào `outputOffset`.
4. **Kiểm tra fail-fast trước khi chạm 1 byte nào của `mdat`:**
   - Nếu `totalAudioBytes === 0` → `no_audio_track`.
   - Ước lượng `containerOverheadBytes` (`ftyp` 28B + `moov` đã build + 8B `mdat` header, hoặc 44B cho WAV, 0B cho MP3).
   - Nếu `totalAudioBytes + containerOverheadBytes > maxOutputBytes` → trả ngay `{ ok: false, code: "audio_too_large" }` mà **không đọc bất kỳ byte `mdat` nào**.

#### Bước A4: Đọc `mdat` thích ứng (Browser vs Workers R2)
- Gom nhóm các `AudioChunkSpan` liền kề bằng hàm `coalesceReadRanges(spans, gapThreshold, maxBatchBytes)`:
  - Nếu `source.cheapRangeReads === true` (Browser): dùng `gapThreshold = 64 * 1024`, `maxBatchBytes = 2 * 1024 * 1024`, đọc thẳng từng batch qua `source.readRange(batch.offset, batch.length, signal)` và copy từng lát cắt audio vào `audioPayload` (`Uint8Array(totalAudioBytes)`).
  - Nếu `source.cheapRangeReads !== true` (Workers R2):
    - Thử coalesce với `gapThreshold = 128 * 1024`, `maxBatchBytes = 2 * 1024 * 1024`.
    - Nếu `batches.length <= 12` và `sum(batch.length) <= totalAudioBytes * 2 + 1024 * 1024`: đọc từng batch qua `source.readRange` (tối đa 12 subrequest R2).
    - Ngược lại (audio & video đan xen dày đặc): mở **1 stream duy nhất** `stream = await source.openStream(minSourceOffset, signal)` và duyệt tới `maxSourceEnd`. Trên mỗi chunk từ `reader.read()`: dùng con trỏ tịnh tiến `spanIdx` để copy các phần giao với `AudioChunkSpan` vào `audioPayload[span.outputOffset + ...]` và **vứt bỏ ngay mọi byte video**. Đạt `maxSourceEnd` thì gọi `await reader.cancel()` để đóng stream sớm.

#### Bước A5: Đóng gói Faststart `.m4a` (`ftyp` + `moov` + `mdat`)
- Xây dựng các box chuẩn ISO BMFF 14496-12:
  - `ftyp`: `28` byte (`major_brand = "M4A "`, `minor_version = 512`, `compatible_brands = ["M4A ", "isom", "iso2", "mp42"]`).
  - `moov`:
    - `mvhd` (v0, giữ `timescale` & `duration` của `mvhd` gốc, đặt `nextTrackId = 2`).
    - 1 `trak` duy nhất:
      - `tkhd`: v0, `flags = 0x000003` (enabled + in_movie), `trackId = 1`, `duration` khớp `mvhd` hoặc tính lại từ `stts`, `volume = 0x0100`, `matrix = identity`, `width = 0`, `height = 0`.
      - `edts/elst`: giữ lại nếu hợp lệ ở track gốc (nhiều video MP4 dùng `elst` cắt `media_time` priming AAC).
      - `mdia`: `mdhd` (giữ `timescale`, `duration`, `language`), `hdlr` (`handler_type = "soun"`, name `"SoundHandler"`), `minf`:
        - `smhd` (8 byte zeroes)
        - `dinf` → `dref` (`url ` self-contained flag `0x000001`)
        - `stbl`:
          - `stsd`: 1 entry duy nhất đã chuẩn hóa về ISO BMFF v0 (`mp4a`/`Opus`/`alac`).
          - `stts`: giữ nguyên `stts` của audio track gốc.
          - `stsc`: chuẩn hóa `sample_description_index = 1` cho mọi entry (`stsd` mới chỉ có 1 entry).
          - `stsz`: chuẩn hóa từ `stsz` hoặc `stz2` gốc.
          - `stco`: bảng 32-bit chunk offset (số phần tử = `chunkSpans.length`; kiểm `mdatDataStart + totalAudioBytes <= 0xFFFFFFFF` — chắc chắn đúng vì trần đầu ra là `25 MB`).
          - Giữ lại `sgpd`/`sbgp` nếu audio track gốc có AAC encoder delay roll groups.
  - Tính `mdatDataStart = ftyp.byteLength + moov.byteLength + 8`, vá từng phần tử `stco[i] = mdatDataStart + chunkSpans[i].outputOffset` trực tiếp trên buffer `moov`.
  - Ghép `[ftyp, moov, mdatHeader(8B, size = 8 + totalAudioBytes), audioPayload]` thành 1 `Uint8Array` liên tục.

---

### 3.4. Thuật toán B — Fragmented MP4 (`mvex` + `moof`/`mdat` pairs)

1. **Kích hoạt:** Khi `moov` có child box `mvex` (tồn tại `trex` cho `audioTrackId`) hoặc top-level có `moof` sau `moov` và `stsz.sampleCount === 0`.
2. **Đọc `mvex/trex`:** Lưu `defaultSampleDescriptionIndex`, `defaultSampleDuration`, `defaultSampleSize`, `defaultSampleFlags` cho `audioTrackId`.
3. **Single-pass `StreamBoxReader` (`openStream(moovEndOffset)`):**
   - Bộ đọc streaming chỉ giữ buffer tối đa cho box header (`<= 16 B`) hoặc box metadata (`moof <= maxMetadataBytes`).
   - Khi gặp box `moof`: đọc toàn bộ `moof` (offset bắt đầu `moofOffset = currentFileOffset`). Duyệt từng `traf`:
     - Đọc `tfhd` (`track_id`, `flags`, `base_data_offset` nếu có bit `0x000001`, `default_sample_duration` bit `0x000008`, `default_sample_size` bit `0x000010`, `default_sample_flags` bit `0x000020`, `default-base-is-moof` bit `0x020000`).
     - Chỉ xử lý `traf` có `track_id === audioTrackId`; các `traf` video bỏ qua ngay.
     - Duyệt các `trun` trong `traf`:
       - Tính `runBaseOffset`:
         - Nếu `trun` có `data-offset-present` (`0x000001`): `anchor + int32(data_offset)` trong đó `anchor` là `base_data_offset` (nếu có) hoặc `moofOffset` (nếu `default-base-is-moof` hoặc nối tiếp từ `traf` trước).
       - Thu thập mảng `(sampleOffset, sampleSize, sampleDuration)` cho mọi sample của audio track trong `moof` này, kiểm tra tổng kích thước dự kiến `+ sampleSize <= maxOutputBytes` (fail-fast `audio_too_large` trước khi đọc `mdat` theo sau).
   - Khi gặp `mdat` đi sau `moof`: duyệt `mdat` qua stream chunk (không giữ byte video trong RAM), copy từng lát giao với danh sách audio sample spans vào mảng chunks audio, vứt bỏ toàn bộ byte video.
4. **Tái dựng đầu ra không phân mảnh (non-fragmented faststart `.m4a`):**
   - Sau EOF (nếu thu được `> 0` sample và `<= maxOutputBytes`), dùng danh sách `(sampleSize, sampleDuration)` gom được để build `stts` (run-length encode các duration liên tiếp), `stsc` (1 chunk liên tục chứa toàn bộ `N` samples, `samples_per_chunk = N, sdi = 1`), `stsz` (bảng từng sample size), `stco` (1 offset trỏ tới `mdatDataStart`), đóng gói `ftyp + moov + mdat` faststart chuẩn (hoặc `.mp3`/`.wav` nếu track là MP3/PCM).
   - **Lợi ích:** File `.m4a` faststart phẳng giúp OpenAI STT lẫn trình phát `<audio>` trên Safari/iOS phát ổn định hơn fMP4.

---

### 3.5. Thuật toán C — WebM / Matroska (`video/webm`)

#### 3.5.1. Bộ giải mã & mã hóa EBML VINT
- `readEbmlElementId(buf, pos)`: đọc `1..4` byte VINT (đếm số bit `0` đứng đầu ở byte đầu để biết độ dài `len`, **giữ nguyên** marker bit trong giá trị ID, ví dụ `0x1A45DFA3`, `0x18538067`, `0x1F43B675`, `0xA3`).
- `readEbmlDataSize(buf, pos)`: đọc `1..8` byte VINT (bỏ marker bit `1 << (7 * len - ...)` để tính kích thước payload; nếu toàn bộ `7 * len` bit dữ liệu đều bằng `1` → đánh dấu `unknownSize: true`).
- `encodeEbmlSize(size)`: mã hóa known-size tối giản bằng `1..8` byte VINT sao cho không bao giờ tạo ra chuỗi bit toàn `1` (ví dụ `127` dùng 2 byte `0x40 0x7F` thay vì `0xFF`).

#### 3.5.2. Element IDs cốt lõi

| Element | ID (Hex) | Vai trò khi lọc Audio-Only |
| :--- | :--- | :--- |
| `EBML` | `0x1A45DFA3` | Đọc kiểm `DocType` (`0x4282`: `"webm"` hoặc `"matroska"`), ghi lại header chuẩn `DocType = "webm"`. |
| `Segment` | `0x18538067` | Hỗ trợ cả known-size và unknown-size (`0x01FFFFFFFFFFFFFF`). Bọc lại known-size khi xuất. |
| `SeekHead` | `0x114D9B74` | Bỏ qua trong output (hoặc đọc vị trí `Tracks` nếu cần khi `Tracks` nằm cuối file). |
| `Info` | `0x1549A966` | Giữ nguyên (`TimecodeScale`, `Duration`, `MuxingApp`, `WritingApp`), giới hạn `<= maxMetadataBytes`. |
| `Tracks` | `0x1654AE6B` | Duyệt các `TrackEntry (0xAE)`: giữ đúng **1** `TrackEntry` có `TrackType (0x83) === 2` và `CodecID (0x86)` thuộc `A_OPUS` hoặc `A_VORBIS` (giữ nguyên `TrackNumber (0xD7)` gốc!). Bỏ toàn bộ `TrackEntry` video (`TrackType === 1`) / phụ đề. |
| `Cluster` | `0x1F43B675` | Hỗ trợ unknown-size (kết thúc khi gặp level-1 ID tiếp theo: `Cluster`, `Cues`, `Info`, `Tracks`, `Tags`, `SeekHead`, `Attachments`, `Chapters` hoặc EOF). Chỉ giữ `Timestamp (0xE7)` và các block của `audioTrackNumber`. Bỏ qua `Cluster` không chứa audio block nào. |
| `SimpleBlock` | `0xA3` | Peek `1..4` byte đầu payload của `SimpleBlock` để đọc VINT `trackNumber` (không cần buffer payload nếu là video!). Khớp `audioTrackNumber` → copy nguyên `SimpleBlock` vào buffer `Cluster`; khác → stream-skip 0 allocation. |
| `BlockGroup` | `0xA0` | Streaming child elements trong `BlockGroup`: kiểm tra child `Block (0xA1)` trước (hoặc đệm có trần `<= maxOutputBytes` riêng cho `BlockGroup` tối đa 1 MB); nếu `trackNumber !== audioTrackNumber` (frame video rất lớn) → xả bỏ ngay khi đọc xong byte track number của `Block`, không giữ các byte còn lại của `BlockGroup` vào buffer output. Khớp `audioTrackNumber` → giữ nguyên `Block`, `BlockDuration (0x9B)`, `DiscardPadding (0x75A2)` (nếu có). |
| `Cues` / `Void` / `CRC32` | `0x1C53BB6B` / `0xEC` / `0xBF` | Bỏ qua khi streaming để tiết kiệm dung lượng và không phải tính lại byte offset. |

#### 3.5.3. Streaming Single-Pass & Known-Size Output
1. Mở duy nhất `await source.openStream(0, signal)`.
2. Xác thực `EBML` header + `Segment`.
3. Nếu chưa gặp `Tracks` mà gặp `Cluster` trước (một số file đặt `Tracks` sau `Cluster` và có `SeekHead` ở đầu): nếu `SeekHead` ghi rõ offset `Tracks`, dùng `source.readRange` đọc `Tracks` trước khi tiếp tục stream các `Cluster` (tối đa +1 subrequest); nếu không có `SeekHead` và không thấy `Tracks` trước `Cluster` đầu tiên → `unsupported_container`.
4. Kiểm tra trong lúc tích lũy từng block audio: `totalBufferedBytes <= maxOutputBytes`; vượt ngưỡng → hủy reader (`reader.cancel()`) và trả ngay `{ ok: false, code: "audio_too_large" }`.
5. Không tìm thấy `TrackType === 2` → `no_audio_track`. Track audio có `CodecID` khác `A_OPUS`/`A_VORBIS` (ví dụ `A_AAC`, `A_FLAC` trong `.webm`) → `unsupported_container` (client sẽ rơi xuống fallback Web Audio).
6. Khi kết thúc `Segment`: nếu `audioBlockCount === 0` → `no_audio_track`; đóng gói lại `EBML(webm) + Segment(knownSize) { Info + Tracks(audioOnly) + Clusters(knownSize) }` → kiểm magic `matchesQuizMediaMagic("audio/webm", ...)` → trả `{ ok: true, mime: "audio/webm", extension: "webm" }`.

---

### 3.6. Ngân sách RAM, Subrequests & Guardrails chống DoS / Corrupt Input

| Ràng buộc an toàn | Giá trị cố định | Ý nghĩa & Hành động khi vượt ngưỡng |
| :--- | :--- | :--- |
| `MAX_TOP_LEVEL_BOXES` | `4_096` | Chặn file tạo hàng trăm nghìn box rỗng gây treo CPU → `corrupt_container`. |
| `MAX_BOX_DEPTH` | `16` | Chặn đệ quy `moov`/`trak`/`mdia` lồng sâu vô hạn → `corrupt_container`. |
| `maxMetadataBytes` | `8 * 1024 * 1024` (8 MB) | Chặn đọc `moov`, `moof`, `Tracks`, `Info` quá lớn vào RAM → `corrupt_container`. |
| `MAX_AUDIO_SAMPLES` | `2_000_000` | Chặn `stsz.sampleCount = 0xFFFFFFFF` gây OOM khi cấp phát bảng offset → `corrupt_container`. |
| `MAX_CHUNKS` | `500_000` | Chặn `stco`/`co64` giả mạo số chunk khổng lồ → `corrupt_container`. |
| `MAX_EBML_ELEMENTS` | `1_000_000` | Chặn vòng lặp vô hạn trong file WebM/EBML hỏng → `corrupt_container`. |
| `STRICT_CURSOR_ADVANCE` | `nextCursor > cursor` | Bắt buộc tiến độ dương ở mọi box/element; box size `0` giữa file hoặc overflow 64-bit → `corrupt_container`. |
| `maxOutputBytes` | `25 * 1024 * 1024` (25 MB) | Fail-fast ở cả lúc cộng `stsz` lẫn lúc stream fMP4/WebM → `audio_too_large`. |
| `AbortSignal` | Kiểm ở mọi read/loop | Khi hủy (timeout 22s trên Workers hoặc bấm Hủy trên Browser), gọi `reader.cancel().catch(() => {})` ngay → `aborted`. |

**Ước lượng tài nguyên thực tế cho video `50 MB` (`3 MB` audio) trên Cloudflare Workers:**
- **R2 subrequests:** `1` (`head`) + `1–4` (`scan boxes`) + `1` (`moov`) + `1` (`openStream` hoặc `<= 12` ranges) = **~4–17 subrequests** (an toàn tuyệt đối dưới trần 50 subrequest).
- **Peak RAM:** `moov` (~200 KB) + `audioPayload` (~3 MB) + output assembly (~3 MB, hoặc chỉ `ftyp+moov` + chunk nếu kiểm soát tốt) + stream buffer (~64 KB) ≈ **~7–10 MB** (≪ trần ~128 MB RAM của isolate).

---

## 4. Lớp 2A — Student Client Audio Extraction (`apps/student` & `packages/ui`)

### 4.1. Tái sử dụng Web Audio Helpers (`apps/student/src/lib/speaking-audio-merger.ts`)
- Export thêm các hàm hiện đang là module-private trong `speaking-audio-merger.ts` (`L64-L188`), hoặc gom thành 1 hàm public:
  ```ts
  export async function decodeAudioBlobToMono16kWav(
  	blob: Blob,
  	options?: { signal?: AbortSignal },
  ): Promise<{ blob: Blob; durationSec: number }>;
  ```
- Hàm thực hiện đúng quy trình đã có trong `mergeSpeakingAudioSegments`:
  - Kiểm `signal?.throwIfAborted()`.
  - `resolveAudioContextConstructor()` → đọc `readBlobAsArrayBuffer(blob)` → `decodeAudioBuffer(ctx, arrayBuffer)` → `mixAudioBufferToMono` → `resampleMono(..., 16_000)` → `encodePcm16Wav(..., 16_000)`.
  - Đóng `ctx.close().catch(() => {})` trong `finally`.
- Giữ nguyên hoàn toàn chữ ký và hành vi của `mergeSpeakingAudioSegments` & `encodePcm16Wav` để không ảnh hưởng Placement Test (`placement-speaking-step.tsx` và `apps/student/test/placement-test.test.tsx`).

### 4.2. Client Extractor 2 tầng (`apps/student/src/lib/speaking-video-audio-extractor.ts`)

```ts
export interface ClientExtractedAudioFile {
	ok: true;
	file: File;
	type: ExtractedAudioMime;
	method: "demux" | "webaudio";
}

export interface ClientVideoAudioExtractFailure {
	ok: false;
	code: "no_audio_track" | "audio_too_large" | "unsupported" | "aborted";
	message: string;
}

export type ClientVideoAudioExtractResult =
	| ClientExtractedAudioFile
	| ClientVideoAudioExtractFailure;

export async function extractAudioFileFromVideo(
	videoFile: File,
	videoMime: string,
	options?: { signal?: AbortSignal },
): Promise<ClientVideoAudioExtractResult>;
```

**Luồng xử lý 2 tầng chi tiết:**
1. **Bước 1 — Pure-TS Streaming Demux (ưu tiên, đọc theo `File.slice`):**
   - Gọi `extractAudioFromVideoSource(createBlobMediaSource(videoFile), { mimeHint: videoMime, maxOutputBytes: SPEAKING_AUDIO_EXTRACT_MAX_BYTES, signal: options?.signal })`.
   - Nếu `res.ok === true`:
     - Đặt tên mới `const nextName = replaceMediaFileExtension(videoFile.name, res.mime)`.
     - Tạo `new File([res.bytes], nextName, { type: res.mime, lastModified: videoFile.lastModified })`.
     - Trả `{ ok: true, file, type: res.mime, method: "demux" }`.
   - Nếu `res.code === "aborted"`: trả ngay `{ ok: false, code: "aborted", message: "" }`.
   - Nếu `res.code === "no_audio_track"`: trả ngay `{ ok: false, code: "no_audio_track", message: "Video này không có âm thanh. Hãy chọn video có tiếng hoặc file ghi âm." }` (**KHÔNG** fallback Web Audio).
2. **Bước 2 — Fallback Web Audio `decodeAudioData` (chỉ khi `res.code` là `"unsupported_container"` / `"corrupt_container"` / `"audio_too_large"`):**
   - Kiểm tra ngưỡng an toàn RAM trình duyệt: nếu `videoFile.size > SPEAKING_VIDEO_WEBAUDIO_FALLBACK_MAX_BYTES` (`100 MB`):
     - Nếu `res.code === "audio_too_large"` → trả `audio_too_large` (`"Phần âm thanh trong video vượt quá 25 MB. Hãy cắt ngắn bớt rồi thử lại."`).
     - Ngược lại → trả `unsupported` (`"Không tách được âm thanh từ video này (hỗ trợ tốt nhất MP4/MOV/WEBM có tiếng AAC/Opus/MP3). Hãy đổi sang file audio hoặc quay ngắn dưới 100 MB."`).
   - Nếu `videoFile.size <= 100 MB`: gọi `decodeAudioBlobToMono16kWav(videoFile, { signal })`:
     - Kiểm `0 < wavBlob.size <= SPEAKING_AUDIO_EXTRACT_MAX_BYTES` (`25 MB`): nếu vượt → trả `audio_too_large`.
     - Kiểm 64 byte đầu qua `matchesQuizMediaMagic("audio/wav", head, wavBlob.size)`.
     - Đặt tên mới `replaceMediaFileExtension(videoFile.name, "audio/wav")` → tạo `File` `audio/wav` → trả `{ ok: true, file, type: "audio/wav", method: "webaudio" }`.
   - Nếu Web Audio throw:
     - Nếu `signal?.aborted` hoặc `AbortError` → trả `{ ok: false, code: "aborted", message: "" }`.
     - Nếu trước đó demux fail vì `audio_too_large` → trả `audio_too_large`; ngược lại trả `unsupported`.
3. **Bất biến:** Tuyệt đối không bao giờ fallback gửi thẳng `videoFile` thô lên `uploadQuizMedia`.

### 4.3. Cập nhật Dropzone, State Machine & SpeakingSubmissionPanel

1. **`packages/ui/src/components/quiz/media-dropzone.tsx`:**
   - Thêm prop tùy chọn `videoMaxBytes?: number` trên `MediaDropzone` và tham số thứ 5 tùy chọn `options?: { videoMaxBytes?: number }` trên `handlePickedFiles` (truyền thẳng vào `validateQuizMediaFiles(files, maxBytes, options)`).
   - Các caller khác (như `apps/web/src/components/vocab/vocab-word-row.tsx` chỉ upload audio từ vựng) không truyền `videoMaxBytes` → không bị ảnh hưởng.
2. **`apps/student/src/components/quiz/speaking-upload-state.ts`:**
   - Mở rộng `SpeakingUploadState`:
     ```ts
     export type SpeakingUploadState =
     	| { kind: "idle" }
     	| { kind: "extracting"; file: File; type: string }
     	| { kind: "uploading"; file: File; type: string; progress: number }
     	| { kind: "processing"; file: File; type: string }
     	| {
     			kind: "error";
     			file: File;
     			type: string;
     			message: string;
     			/** false = thử lại cùng file chắc chắn lỗi (413/415/400/lỗi tách audio). */
     			retryable: boolean;
     	  };
     ```
   - Mở rộng `rejectMessage(reason, file, options?: { videoMaxBytes?: number })`:
     - Khi `reason === "size"`:
       ```ts
       const resolvedType = file ? resolveQuizMediaType(file.name, file.type) : null;
       const isVideo = resolvedType !== null && isVideoMediaType(resolvedType);
       const effectiveLimit =
       	isVideo && options?.videoMaxBytes ? options.videoMaxBytes : QUIZ_MEDIA_MAX_BYTES;
       return isVideo
       	? `Video ${formatMediaSize(file?.size ?? 0)} vượt quá ${formatMediaSize(effectiveLimit)}. Hãy cắt ngắn hoặc nén video rồi thử lại.`
       	: `File ${formatMediaSize(file?.size ?? 0)} vượt quá 50 MB. Hãy cắt ngắn hoặc quay lại ở 720p.`;
       ```
3. **`apps/student/src/components/quiz/speaking-submission-panel.tsx`:**
   - `const busy = state.kind === "extracting" || state.kind === "uploading" || state.kind === "processing";`
     - Bảo đảm `onUploadingChange(busy)` khóa nút **Nộp bài** và `beforeunload` bảo vệ cả trong lúc đang tách audio từ video lớn.
   - Render nhánh `state.kind === "extracting"`:
     - Dùng `<Attachment state="uploading" ...>` với `<MusicIcon>` / `<VideoIcon>`, tên file gốc, mô tả `${formatMediaSize(state.file.size)} · Đang tách âm thanh từ video…`, thanh progress indeterminate hoặc 10%, và nút **Hủy** (`onCancel`) kích hoạt `controllerRef.current?.abort()`.
   - Tách logic xử lý file chọn/thả thành `handlePickedFile(file: File, type: string)`:
     - Nếu `!isVideoMediaType(type)`: gọi thẳng `startUpload(file, type)`.
     - Nếu `isVideoMediaType(type)`:
       1. Khởi tạo `const controller = new AbortController(); controllerRef.current = controller;`.
       2. `setNotice(null); setState({ kind: "extracting", file, type });`.
       3. Gọi `extractAudioFileFromVideo(file, type, { signal: controller.signal })`.
       4. Nếu `controller.signal.aborted` hoặc `result.code === "aborted"`: reset `{ kind: "idle" }`.
       5. Nếu `!result.ok`: đặt `{ kind: "error", file, type, message: result.message, retryable: false }`.
       6. Nếu `result.ok`: gọi `startUpload(result.file, result.type, controller)` — tái sử dụng cùng `AbortController` để nếu học viên bấm Hủy giữa quá trình chuyển tiếp cũng abort chuẩn xác. Nếu lúc upload sau đó bị rớt mạng (`retryable: true`), `state.file` giữ chính `result.file` (audio đã tách) nên bấm **Thử lại** chỉ upload lại audio, **không tốn công tách lại**.
   - Cấu hình limit & UI copy:
     - Truyền `videoMaxBytes={SPEAKING_VIDEO_INPUT_MAX_BYTES}` cho cả `<MediaDropzone>` (`L234`) và `handlePickedFiles` trong `replaceInputRef` (`L526`).
     - Cập nhật `hint` dropzone (`L240`): `"Audio tối đa 50 MB hoặc video tối đa 200 MB (hệ thống tự tách lấy âm thanh)"`.
   - Cập nhật key `<QuizMediaPlayer>` (`L224`) và ở `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx` (`L227`) thành:
     ```tsx
     key={`${media.uploadedAt}:${media.type}:${media.size}`}
     ```
4. **Tương thích ngược `PUT /api/student/attempts/:attemptId/media`:**
   - Giữ nguyên allowlist `QUIZ_MEDIA_TYPES` (gồm cả `video/*`) ở `apps/server/src/routes/student.ts` để các tab học viên mở lâu / SPA cũ đang cache vẫn upload bình thường (không bị `415`), sau đó server tự động tách sang audio ở Lớp 2B.

---

## 5. Lớp 2B — Server-Side Video→Audio Extraction, Atomic R2/DB CAS & Auto-Recovery

### 5.1. Streaming Media Loader trên Server (`apps/server/src/lib/speaking-analysis/media.ts`)

1. **Đồng bộ hằng số & phân loại MIME:**
   ```ts
   import {
   	QUIZ_MEDIA_MAX_BYTES,
   	SPEAKING_ANALYSIS_ERROR_CODES,
   	SPEAKING_AUDIO_EXTRACT_MAX_BYTES,
   } from "@teacher-os/api/contracts";
   import {
   	extractAudioFromVideoSource,
   	type ExtractedAudioMime,
   	type RandomAccessMediaSource,
   } from "@teacher-os/api/lib/media-audio-extract";
   import {
   	isVideoMediaType,
   	normalizeMediaType,
   } from "@teacher-os/api/lib/quiz-media";

   export const SPEAKING_ANALYSIS_AUDIO_MAX_BYTES = SPEAKING_AUDIO_EXTRACT_MAX_BYTES; // 25 MB

   const EXTRACTABLE_SPEAKING_VIDEO_MIMES = new Set([
   	"video/mp4",
   	"video/quicktime",
   	"video/webm",
   ]);

   export function isExtractableSpeakingVideoMime(rawMime: string): boolean {
   	return EXTRACTABLE_SPEAKING_VIDEO_MIMES.has(normalizeMediaType(rawMime));
   }

   export function isTranscribableSpeakingMime(rawMime: string): boolean {
   	const mime = normalizeMediaType(rawMime);
   	return (
   		mime.startsWith("audio/") || mime === "video/webm" || mime === "video/mp4"
   	);
   }
   ```
2. **Adapter `createMediaStoreSource` (`RandomAccessMediaSource` cho R2 / Fs / Test Map):**
   - Kiểm tra metadata kích thước bằng `store.head?.(key)` (nếu thiếu `head` như một số mock tối giản, lấy `size` từ lần `store.get(key, { offset: 0, length: 1 })` rồi hủy body).
   - `readRange(offset, length, signal)`:
     - Gọi `store.get(key, { offset, length })`.
     - Nếu adapter hỗ trợ `range` thực sự (`obj.range` có mặt, như `createR2MediaStore` & `createFsMediaStore`): đọc toàn bộ `obj.body` (nhớ clamp đúng `Math.min(length, size - offset)`).
     - Nếu minimal mock `MediaStore` trong unit test cũ bỏ qua tham số `range` và trả toàn file (`obj.range === undefined`): stream qua `obj.body.getReader()`, bỏ qua `offset` byte đầu và chỉ giữ `length` byte rồi gọi `await reader.cancel()` — tránh vỡ tương thích test và không giữ byte thừa.
   - `openStream(offset = 0, signal)`:
     - Gọi `store.get(key, offset > 0 ? { offset, length: Math.max(1, size - offset) } : undefined)`.
     - Nếu `offset > 0` và `obj.range === undefined` (store không cắt offset): bọc `TransformStream` đếm skip `offset` byte đầu trước khi đẩy downstream.
3. **Hàm hợp nhất `prepareSpeakingMediaForTranscription`:**
   ```ts
   export interface PreparedSpeakingMedia {
   	audio: SpeakingAnalysisAudio;
   	/** Có giá trị khi file gốc là `video/*` và đã tách được audio cần thay thế lên R2/DB. */
   	extractedReplacement?: {
   		bytes: Uint8Array;
   		mime: ExtractedAudioMime;
   		extension: "m4a" | "webm" | "wav" | "mp3";
   	};
   }

   export async function prepareSpeakingMediaForTranscription(
   	store: MediaStore | undefined,
   	attempt: {
   		mediaKey: string | null;
   		mediaType: string | null;
   		mediaSize: number | null;
   	},
   	options?: { signal?: AbortSignal },
   ): Promise<PreparedSpeakingMedia>;
   ```
   - Vẫn export `loadSpeakingMediaForTranscription` gọi `prepareSpeakingMediaForTranscription(...).then((r) => r.audio)` để giữ tương thích cho bất kỳ caller/test nào dùng trực tiếp.
   - **Logic kiểm tra & trích xuất theo 2 nhánh rõ ràng:**
     - **Kiểm `store` & `mediaKey`:** thiếu → ném `SpeakingAnalysisError(MEDIA_MISSING)`.
     - **Kiểm tra MIME trước khi chạm R2 (fail-fast):**
       - Nếu `attempt.mediaType` có giá trị và `!isVideoMediaType(attempt.mediaType)` và `!isTranscribableSpeakingMime(attempt.mediaType)`: ném `UNSUPPORTED_MEDIA`.
       - Nếu `attempt.mediaType` có giá trị và `isVideoMediaType(attempt.mediaType)`:
         - Nếu `!isExtractableSpeakingVideoMime(attempt.mediaType)` → ném `AUDIO_EXTRACT_FAILED`.
         - **KHÔNG** chặn ở 25 MB hay `.mov` (`video/quicktime`); chỉ chặn khi `attempt.mediaSize !== null && attempt.mediaSize > QUIZ_MEDIA_MAX_BYTES` (`50 MB`) → ném `AUDIO_TOO_LARGE` (để bảo vệ thời gian streaming trong `waitUntil` `22s`).
       - Nếu là `audio/*` và `attempt.mediaSize !== null && attempt.mediaSize > SPEAKING_ANALYSIS_AUDIO_MAX_BYTES` (`25 MB`) → ném `MEDIA_TOO_LARGE`.
     - **Thăm dò R2 (`head` hoặc `get` khi `mediaType` null):**
       - Khi `attempt.mediaType` null/rỗng, đọc `head = await store.head?.(attempt.mediaKey)` (hoặc `store.get` probe 64B đầu nếu không có `head`) để xác định `effectiveMime` & `actualSize`.
       - Nếu `isVideoMediaType(effectiveMime)`:
         - Nếu `!isExtractableSpeakingVideoMime(effectiveMime)` → ném `AUDIO_EXTRACT_FAILED`.
         - Nếu `actualSize > QUIZ_MEDIA_MAX_BYTES` (`50 MB`) → ném `AUDIO_TOO_LARGE`.
         - Thực thi `extractAudioFromVideoSource(source, { mimeHint: effectiveMime, maxOutputBytes: SPEAKING_ANALYSIS_AUDIO_MAX_BYTES, signal: options?.signal })`.
         - Ánh xạ lỗi extractor:
           - `audio_too_large` → `SpeakingAnalysisError(AUDIO_TOO_LARGE, res.reason)`
           - `aborted` → `SpeakingAnalysisError(TIMEOUT, res.reason)`
           - `no_audio_track` / `unsupported_container` / `corrupt_container` → `SpeakingAnalysisError(AUDIO_EXTRACT_FAILED, res.reason)`
         - Thành công → trả `{ audio: { bytes: res.bytes, mime: res.mime, filename: speakingAudioFilename(res.mime) }, extractedReplacement: { bytes: res.bytes, mime: res.mime, extension: res.extension } }`.
       - Nếu là `audio/*` (không phải video): thực hiện đúng luồng đọc 3 tầng hiện tại (25 MB → `MEDIA_TOO_LARGE`, 0 byte → `NO_TRANSCRIPT`).

### 5.2. Thay thế Atomic R2 & DB CAS trong `runClaimedSpeakingAnalysis` (`apps/server/src/lib/speaking-analysis/service.ts`)

1. Bổ sung `mediaName: quizAttempt.mediaName` vào câu `SELECT` trên `quizAttempt` (`L459-L465`).
2. Ở nhánh `params.mode === "full"`:
   - Gọi `const prepared = await prepareSpeakingMediaForTranscription(deps.getMediaStore?.(), attemptRow, { signal: budget });`.
   - Nếu `prepared.extractedReplacement` tồn tại (`attemptRow.mediaKey !== null`):
     1. Khởi tạo:
        ```ts
        const oldKey = attemptRow.mediaKey;
        const newKey = `quiz-media/${params.orgId}/${params.attemptId}/${crypto.randomUUID()}`;
        const nextName = replaceMediaFileExtension(
        	attemptRow.mediaName,
        	prepared.extractedReplacement.mime,
        );
        const replacementBytes = prepared.extractedReplacement.bytes;
        const store = deps.getMediaStore?.();
        ```
     2. Ghi file audio mới vào R2:
        ```ts
        await store.put(newKey, uint8ArrayToReadableStream(replacementBytes), {
        	contentType: prepared.extractedReplacement.mime,
        	size: replacementBytes.byteLength,
        });
        ```
        - Nếu `store.put` ném lỗi: best-effort `deps.runInBackground?.(store.delete(newKey).catch(() => {}))` và ném lỗi để `catch` ghi `failed` (nhưng `oldKey` trên R2 và DB hoàn toàn nguyên vẹn).
     3. **CAS update bảng `quiz_attempt`** (chỉ cập nhật 4 cột media, **KHÔNG** đụng `mediaUploadedAt`, `gradeScores`, `submittedAt`, `status`...):
        ```ts
        const updatedAttempt = await db
        	.update(quizAttempt)
        	.set({
        		mediaKey: newKey,
        		mediaName: nextName,
        		mediaType: prepared.extractedReplacement.mime,
        		mediaSize: replacementBytes.byteLength,
        	})
        	.where(
        		and(
        			eq(quizAttempt.id, params.attemptId),
        			eq(quizAttempt.orgId, params.orgId),
        			eq(quizAttempt.mediaKey, oldKey),
        		),
        	)
        	.returning({ id: quizAttempt.id });
        ```
     4. **Xử lý kết quả CAS:**
        - **Nếu CAS thắng (`updatedAttempt.length > 0`):**
          - Đồng bộ `speaking_transcript_analysis.mediaKey = newKey` (fenced bởi `casWhere`) để về sau `retriggerSpeakingAnalysis` đánh giá đúng `canReanalyze = existing.mediaKey === attempt.mediaKey`.
          - Lên lịch xóa object video cũ `oldKey` trong nền (`deps.runInBackground?.(store.delete(oldKey).catch(() => {}))` — chỉ chạy **sau khi** DB đã trỏ sang `newKey`, không bao giờ xảy ra cửa sổ 404 khi giáo viên nghe bài).
        - **Nếu CAS thua (`updatedAttempt.length === 0`):**
          - Lập tức xóa bù `newKey` qua `deps.runInBackground?.(store.delete(newKey).catch(() => {}))` (0 rác R2, không đụng `oldKey`).
          - Đọc lại `quizAttempt.mediaKey`; nếu khác null thì cập nhật `speaking_transcript_analysis.mediaKey` theo key đang thắng (fenced `casWhere`), nếu null thì return sạch.
          - Nếu key mới không khớp `newKey`, return sạch nhường cho worker đang thắng CAS (hoặc tiếp tục nếu muốn, nhưng return sạch tránh chạy STT 2 lần song song).
   - **Gọi STT trực tiếp trên RAM:** `const rawText = await analyzer.transcribe(prepared.audio, budget);` — **không đọc lại R2**.
   - **Lưu ý độ bền khi STT lỗi sau khi thay thế:** Vì R2 + DB đã chuyển sang `audio/*` nhẹ (`newKey`) trước khi gọi `analyzer.transcribe`, nếu OpenAI STT bị `TIMEOUT` / `RATE_LIMITED` / `FAILED` ở lần chạy đó, lần bấm **"Thử lại"** kế tiếp đọc thẳng file audio mới trên R2 (`<= 25 MB`) mà không phải tách lại từ video.

### 5.3. Auto-Recovery không lặp vô hạn (`resolveSpeakingAnalysisForGrading` & `apps/server/src/routes/grading.ts`)

1. **`apps/server/src/routes/grading.ts` (`L1654-L1658`):** truyền thêm `mediaType: loaded.row.mediaType` vào `attempt` của `resolveSpeakingAnalysisForGrading`.
2. **`apps/server/src/lib/speaking-analysis/service.ts`:**
   ```ts
   const LEGACY_VIDEO_AUTO_RECOVERY_ERROR_CODES: readonly string[] = [
   	SPEAKING_ANALYSIS_ERROR_CODES.MEDIA_TOO_LARGE,
   	SPEAKING_ANALYSIS_ERROR_CODES.UNSUPPORTED_MEDIA,
   ];

   export async function resolveSpeakingAnalysisForGrading(
   	deps: SpeakingAnalysisServiceDeps,
   	attempt: {
   		id: string;
   		mediaKey: string | null;
   		mediaType?: string | null;
   		gradedAt: Date | null;
   	},
   	orgId: string,
   	options?: { autoTrigger?: boolean },
   ): Promise<SpeakingTranscriptAnalysisView | null>
   ```
   - Khi đã có `existing`:
     1. Nếu `existing.status === "processing" || existing.status === "transcribed"` → chạy `finalizeSpeakingAnalysis(...)` như hiện tại.
     2. **Nhánh Auto-Recovery:** Kiểm tra đồng thời đủ 6 điều kiện:
        - `existing.status === "failed"`
        - `existing.errorCode !== null && LEGACY_VIDEO_AUTO_RECOVERY_ERROR_CODES.includes(existing.errorCode)`
        - `attempt.mediaType !== undefined && attempt.mediaType !== null && isVideoMediaType(attempt.mediaType)`
        - `attempt.gradedAt === null`
        - `options?.autoTrigger !== false`
        - `Boolean(deps.getSpeakingTranscriptAnalyzer?.())`
     3. Nếu thỏa mãn cả 6 điều kiện: thực hiện **CAS reset nguyên tử**:
        ```ts
        const now = getNow(deps);
        const [recovered] = await db
        	.update(speakingTranscriptAnalysis)
        	.set({
        		mediaKey: attempt.mediaKey,
        		status: "processing",
        		transcript: "",
        		wordCount: 0,
        		grammarIssuesJson: null,
        		ideaSuggestionsJson: null,
        		aiResponseId: null,
        		errorCode: null,
        		startedAt: now,
        		completedAt: null,
        		updatedAt: now,
        	})
        	.where(
        		and(
        			eq(speakingTranscriptAnalysis.attemptId, attempt.id),
        			eq(speakingTranscriptAnalysis.orgId, orgId),
        			eq(speakingTranscriptAnalysis.status, "failed"),
        			inArray(
        				speakingTranscriptAnalysis.errorCode,
        				LEGACY_VIDEO_AUTO_RECOVERY_ERROR_CODES,
        			),
        		),
        	)
        	.returning();

        if (recovered) {
        	scheduleSpeakingAnalysisTask(deps, {
        		attemptId: attempt.id,
        		orgId,
        		startedAt: now,
        		mode: "full",
        	});
        	return toSpeakingAnalysisView(recovered);
        }
        // Thua race khi 2 tab giáo viên mở đồng thời → đọc lại row mới nhất và finalize.
        const raced = await selectAnalysisRow(db, attempt.id, orgId);
        if (!raced) return null;
        return toSpeakingAnalysisView(
        	await finalizeSpeakingAnalysis(deps, attempt.id, orgId, raced),
        );
        ```
   - **Chứng minh bất biến không lặp vô hạn (Termination Proof):**
     - **Trường hợp 1 (Thành công):** `quiz_attempt.media_type` chuyển sang `audio/*` và `speaking_transcript_analysis.status` chuyển sang `transcribed` → `ready`. Không còn `failed`.
     - **Trường hợp 2 (Video hỏng / không có tiếng / codec ngoài hỗ trợ / > 50 MB / audio sau tách > 25 MB):** `runClaimedSpeakingAnalysis` ghi `status = "failed"` với `errorCode = AUDIO_EXTRACT_FAILED` hoặc `AUDIO_TOO_LARGE`. Cả 2 mã lỗi này đều **không thuộc** `LEGACY_VIDEO_AUTO_RECOVERY_ERROR_CODES`. Khi giáo viên reload trang chấm, điều kiện (2) cho kết quả `false` → không bao giờ tự chạy lại.
     - **Trường hợp 3 (Lỗi mạng / STT timeout / rate limit sau bước tách):** `errorCode` trở thành `TIMEOUT` / `RATE_LIMITED` / `FAILED` / `MEDIA_MISSING` — cũng **không thuộc** `LEGACY_VIDEO_AUTO_RECOVERY_ERROR_CODES` → không tự lặp vô hạn (giáo viên chủ động bấm nút "Thử lại" vì các mã này retryable).
     - **Trường hợp 4 (Audio thuần `.mp3` > 25 MB):** `isVideoMediaType("audio/mpeg") === false` → điều kiện (3) `false`, giữ nguyên `MEDIA_TOO_LARGE`, không chạy lại.

### 5.4. Cập nhật Grading UI (`apps/web`)

1. **`apps/web/src/components/grading/submission-view.tsx` (`L359-L363`):**
   - Wrapper `div` phía ngoài (`L353-L357`) vốn đã dùng `isVideoMediaType(sub.media.type)` để chọn style inline box vs sticky audio bar.
   - Đổi `key` của `SubmissionMediaPlayer` tại `L360` thành:
     ```tsx
     <SubmissionMediaPlayer
     	key={`${sub.media.uploadedAt}:${sub.media.type}:${sub.media.size}`}
     	media={sub.media}
     	attemptId={sub.attemptId}
     />
     ```
   - Khi polling `GET /api/grading/:attemptId` nhận về `sub.media` đã chuyển từ `video/mp4` (`32 MB`) sang `audio/mp4` (`2.4 MB`), `key` thay đổi làm `SubmissionMediaPlayer` remount sạch: nút đổi từ `"Xem bài nói"` sang `"Nghe bài nói"`, URL blob video cũ (nếu có) được revoke sạch, và trình phát gắn lên sticky audio bar.
2. **`apps/web/src/components/grading/speaking-transcript-panel.tsx` (`L130-L189`):**
   - Thêm 2 case vào `errorCopyFor(code)`:
     ```ts
     case SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_EXTRACT_FAILED:
     	return {
     		tone: "warn",
     		message:
     			"Không tách được phần âm thanh từ video này để tạo transcript tự động. Vui lòng xem hoặc tải video phía trên để chấm.",
     	};
     case SPEAKING_ANALYSIS_ERROR_CODES.AUDIO_TOO_LARGE:
     	return {
     		tone: "warn",
     		message:
     			"Phần âm thanh tách từ video vượt quá giới hạn 25 MB để tạo transcript tự động. Vui lòng nghe trực tiếp bài nói phía trên để chấm.",
     	};
     ```

---

## 6. Sơ đồ Trạng thái & Luồng Tuần tự

### 6.1. Sơ đồ Trạng thái `speaking_transcript_analysis` & Auto-Recovery

```mermaid
stateDiagram-v2
    [*] --> processing : "Submit hoặc GET grading (chưa có row)"
    [*] --> legacy_failed : "Bài cũ bị lỗi trước deploy"

    state "failed (MEDIA_TOO_LARGE / UNSUPPORTED_MEDIA)" as legacy_failed
    state "failed (AUDIO_EXTRACT_FAILED / AUDIO_TOO_LARGE)" as terminal_video_fail
    state "failed (TIMEOUT / FAILED / RATE_LIMITED / NO_TRANSCRIPT)" as retryable_fail

    legacy_failed --> processing : "GET grading: isVideo && gradedAt==null && CAS reset 1 lần"

    processing --> transcribed : "Extract OK (nếu video) + CAS R2/DB + STT >= 15 từ"
    processing --> ready : "STT < 15 từ (bỏ qua LLM)"
    processing --> terminal_video_fail : "Video > 50MB / không tiếng / lỗi tách / audio > 25MB"
    processing --> retryable_fail : "STT timeout / 429 / lỗi mạng (R2 đã giữ audio nhẹ)"

    transcribed --> ready : "Poll OpenAI Responses xong + Merge teacher edits"
    transcribed --> retryable_fail : "LLM lỗi hoặc timeout (giữ nguyên transcript)"

    retryable_fail --> processing : "Giáo viên bấm Thử lại (mode full)"
    retryable_fail --> transcribed : "Giáo viên bấm Thử phân tích lại (mode reanalyze)"
```

### 6.2. Luồng Tuần tự Server Auto-Recovery & R2/DB CAS (bài `3506f428-...`)

```mermaid
sequenceDiagram
    actor GV as "Giáo viên (apps/web)"
    participant API as "GET /api/grading/:id"
    participant DB as "D1 (quiz_attempt + analysis)"
    participant R2 as "Cloudflare R2 (MEDIA)"
    participant STT as "OpenAI STT + Responses"

    GV->>API: "Mở /teacher/grading/3506f428-..."
    API->>DB: "SELECT attempt (mediaType=video/mp4) + analysis (failed: MEDIA_TOO_LARGE)"
    API->>DB: "CAS UPDATE speaking_transcript_analysis -> status='processing' WHERE status='failed' AND error_code IN (...)"
    DB-->>API: "1 row recovered"
    API-->>GV: "200 OK (media: video/mp4, speakingAnalysis: processing)"
    Note over API: "Trong waitUntil (22s budget)"

    API->>R2: "head(oldKey) -> size 34 MB; range get(moov) -> tính audio chunk spans"
    alt "R2 range <= 12 batches"
        API->>R2: "range get(audio chunks)"
    else "Interleaved dày (> 12 batches)"
        API->>R2: "1 stream openStream(minOffset) -> lọc bỏ byte video"
    end
    Note over API: "Đóng gói faststart .m4a (2.8 MB) & kiểm matchesQuizMediaMagic"

    API->>R2: "put(newKey, audioBytes 2.8 MB, audio/mp4)"
    API->>DB: "CAS UPDATE quiz_attempt SET media_key=newKey, media_name=.m4a, media_type=audio/mp4, media_size=2.8MB WHERE media_key=oldKey"
    alt "CAS thắng"
        API->>DB: "UPDATE speaking_transcript_analysis SET media_key=newKey"
        API--)R2: "waitUntil delete(oldKey) best-effort"
        API->>STT: "transcribe(audioBytes 2.8 MB)"
        STT-->>API: "transcript + startAnalysis(background=true)"
        API->>DB: "UPDATE status='transcribed', ai_response_id"
    else "CAS thua (worker khác đã thay)"
        API--)R2: "waitUntil delete(newKey)"
    end

    GV->>API: "Poll định kỳ 3s"
    API->>STT: "poll(ai_response_id)"
    STT-->>API: "completed (grammarIssues + ideaSuggestions)"
    API->>DB: "UPDATE status='ready'"
    API-->>GV: "200 OK (media: audio/mp4 2.8 MB, analysis: ready)"
    Note over GV: "SubmissionMediaPlayer remount thành sticky audio bar + hiện transcript"
```

### 6.3. Luồng Student Client Extraction trước khi Upload (`apps/student`)

```mermaid
flowchart TD
    Pick["Học viên chọn hoặc thả file"] --> Validate{"validateQuizMediaFiles (audio <= 50MB, video <= 200MB)"}
    Validate -- "Lỗi" --> Reject["Hiện rejectMessage (phân biệt audio 50MB vs video 200MB)"]
    Validate -- "Audio hợp lệ" --> Upload["uploadQuizMedia PUT /attempts/:id/media"]
    Validate -- "Video hợp lệ" --> StateExt["Chuyển state='extracting' (khóa Nộp + beforeunload, cho phép Hủy)"]
    StateExt --> Demux{"Pure-TS Demux (createBlobMediaSource, max 25MB)"}
    Demux -- "OK (.m4a/.webm/.wav/.mp3)" --> Rename["replaceMediaFileExtension + kiểm <= 25MB"] --> Upload
    Demux -- "no_audio_track hoặc aborted" --> StopErr["Dừng: báo không có tiếng hoặc hủy sạch"]
    Demux -- "unsupported / corrupt / > 25MB" --> CheckSize{"video.size <= 100MB?"}
    CheckSize -- "Không (> 100MB)" --> FailSize["Lỗi non-retryable (tuyệt đối không gửi raw video)"]
    CheckSize -- "Có (<= 100MB)" --> WebAudio{"AudioContext.decodeAudioData -> mono 16kHz WAV"}
    WebAudio -- "OK & <= 25MB" --> RenameWav["Đổi tên .wav"] --> Upload
    WebAudio -- "Lỗi hoặc > 25MB" --> FailSize
    Upload -- "200 OK" --> Done["Cập nhật cache quizDetail + QuizMediaPlayer key mới"]
```

---

## 7. Rủi ro, Edge Cases & Cạm bẫy Triển khai (Pitfalls)

1. **QuickTime PCM (`sowt` / `twos` / `lpcm`) có `stsz.sampleSize === 1`:** Trong các file `.mov` ghi từ macOS/iOS, `stsz` thường đặt `sampleSize = 1` dù âm thanh là 16-bit stereo (`4 byte/frame`). Nếu lấy nhầm `1` byte/sample sẽ đọc thiếu 4 lần và hỏng audio. Phải nhân theo `bytesPerFrame` từ `stsd` v1/v2 khi `sampleSize <= 1`.
2. **QuickTime `mp4a` giấu `esds` trong box `wave`:** Trình xuất `.mov` của Apple thường đặt `mp4a` v1 (`52` byte header) chứa box con `wave` rồi mới tới `esds` (và đôi khi thêm `frma`, `enda`). Parser phải hỗ trợ cả `mp4a → esds` lẫn `mp4a → wave → esds`, sau đó chuẩn hóa thành v0 (`36` byte) + `esds` trực tiếp để Safari/Chrome và OpenAI STT đều đọc chuẩn `audio/mp4`.
3. **Sample description index trong `stsc` (`sample_description_index > 1`):** Nếu track âm thanh gốc khai báo nhiều entry trong `stsd` hoặc dùng index khác `1`, khi đóng gói `stsd` đầu ra chỉ còn `1` entry duy nhất nên bắt buộc ép `sample_description_index = 1` ở mọi record của `stsc`.
4. **File iPhone hiện đại dùng `co64` & `mdat` `largesize` (`rawSize === 1`):** Dù tổng file dưới `4 GB` (50–200 MB), iOS/macOS vẫn thường xuyên ghi `co64` (64-bit chunk offsets) và 64-bit `mdat` box. Parser bắt buộc hỗ trợ đọc `largesize` và `co64`, kiểm `<= Number.MAX_SAFE_INTEGER`.
5. **WebM MediaRecorder `Segment` & `Cluster` unknown-size (`0x01FFFFFFFFFFFFFF`):** Trình duyệt ghi WebM không biết trước tổng dung lượng nên đặt size bằng mã unknown VINT; ngoài ra có thể sinh cluster đầu/cuối chỉ chứa video keyframe. Stream parser phải tự kết thúc `Cluster` khi thấy level-1 ID kế tiếp, bỏ qua cluster rỗng, và luôn tính lại known-size khi đóng gói `audio/webm`.
6. **Tên file `mediaName` sát ngưỡng `200` ký tự có ký tự UTF-16 surrogate pair:** Khi đổi từ `.qt` (3 ký tự) sang `.webm` (5 ký tự), chiều dài tăng 2 ký tự; nếu `slice` mù ở ký tự `195` có thể cắt đôi emoji (tạo unpaired surrogate gây lỗi encode header `Content-Disposition` / JSON). `replaceMediaFileExtension` phải kiểm tra code unit `0xD800..0xDBFF` ở cuối lát cắt.
7. **Mock `MediaStore` trong unit tests cũ chưa implement `head()` hoặc `range`:** Một số test trong `service.test.ts` và `grading-speaking-analysis.test.ts` tạo `MediaStore` tối giản chỉ có `put`, `get(key)` (bỏ qua tham số `range`), `delete`. `createMediaStoreSource` phải fallback an toàn khi `store.head` undefined hoặc `stored.range` undefined, đồng thời nâng cấp memory store trong test mới để phủ cả nhánh `range` thật của R2/Fs.
8. **Các test cũ đang assert `.mov` trả `UNSUPPORTED_MEDIA` & hint cũ `"Audio hoặc video · tối đa 50 MB"`:** Cần cập nhật các test assertion đó trong `service.test.ts`, `grading-speaking-analysis.test.ts`, `speaking-submission-panel.test.tsx`, `speaking-upload-state.test.ts` sang kỳ vọng mới (tách `.mov` thành `.m4a`/`.wav` thay vì từ chối).
9. **Giới hạn 22s `waitUntil` trên Workers:** Mặc dù trích xuất thuần TS chỉ mất ~0.5–1.5 s, với video 50 MB interleaved cực xấu qua mạng chậm có thể mất vài giây trước khi gọi OpenAI STT. Cần truyền `AbortSignal` (`budget`) xuyên suốt mọi `readRange`/`openStream` và thực hiện R2 `delete(oldKey)` bằng `deps.runInBackground` độc lập để không chặn tiến trình lưu `transcribed`.

---

## 8. Kế hoạch Kiểm thử Chi tiết (Verification & Test Plan)

> **Lưu ý hạ tầng CI/Test:** Môi trường có thể không cài sẵn binary `ffmpeg` (đã xác nhận trong worktree). Toàn bộ unit/integration test cho container extractor sẽ dùng các builder nhị phân thuần TypeScript dựng cấu trúc ISO BMFF / QuickTime / fMP4 / WebM chuẩn thật (có round-trip parse kiểm chứng lại và qua `matchesQuizMediaMagic`).

### 8.1. Unit Tests — Shared Pure-TS Extractor (`packages/api/src/lib/media-audio-extract.test.ts`)
- **ISO BMFF & QuickTime chuẩn:**
  - MP4 `moov` ở đầu (faststart) và `moov` ở cuối file, trộn lẫn video chunks (`avc1`) và audio chunks (`mp4a` v0).
  - MP4 dùng 64-bit `largesize` (`mdat`/`moov`) và `co64` offsets, `stz2` packed sample sizes, `stsc` với `sample_description_index = 2`.
  - QuickTime `.mov` (`ftyp: qt  `) và legacy QuickTime (`wide` + `mdat` không `ftyp`), `mp4a` v1 (`52B`) có `esds` lồng trong `wave`, và `mp4a` v2 (`72B`).
  - MP3-in-MP4 (`.mp3`, `mp3 `, và `mp4a` với `objectTypeIndication = 0x6B`) → xuất `audio/mpeg` giữ nguyên MPEG frames.
  - QuickTime PCM (`sowt`, `twos` đảo byte BE→LE, `lpcm` v2) với `stsz.sampleSize = 1` → xuất `audio/wav` chuẩn RIFF/WAVE header.
  - `Opus` (`dOps`) và `alac` trong MP4/MOV → xuất `audio/mp4` có `dOps`/`alac` box nguyên vẹn.
- **Fragmented MP4 (`mvex` + `moof`/`mdat`):**
  - Nhiều cặp `moof/mdat` xen kẽ video `traf` và audio `traf` (`base-data-offset`, `default-base-is-moof`, `trun` sample flags/sizes/durations) → xuất 1 file `.m4a` faststart phẳng chuẩn (`stts`/`stsc`/`stsz`/`stco`).
- **WebM / Matroska (`video/webm`):**
  - WebM known-size và WebM unknown-size (`Segment` & `Cluster` `0x01FFFFFFFFFFFFFF`), trộn `SimpleBlock` + `BlockGroup` (`BlockDuration`, `DiscardPadding`), có cluster chỉ chứa video ở đầu/cuối → xuất `audio/webm` known-size, bỏ hoàn toàn cluster/block video, giữ nguyên `TrackNumber` và frame Opus.
- **Self-Verification & Round-Trip:**
  - Mọi test case thành công đều xác thực `matchesQuizMediaMagic(res.mime, res.bytes.subarray(0, 64), res.bytes.byteLength) === true` và parse ngược output xác nhận chỉ còn đúng 1 audio track với từng byte payload trùng khớp 100% track gốc.
- **Kiểm chứng RAM, Bounds & Subrequest (Virtual 48 MB Source):**
  - Tạo `RandomAccessMediaSource` ảo dung lượng `48 MB` (gồm `46 MB` video ảo và `512 KB` audio thật xen kẽ nhiều chunk, `moov` nằm cuối file, bộ đếm byte đọc + số lệnh `readRange`/`openStream`):
    - Chế độ Workers (`cheapRangeReads: false`): tổng số lệnh `readRange` + `openStream` `<= 15`, không nạp mảng `48 MB` video vào RAM, kết quả byte audio khớp 100%.
    - Chế độ Browser (`cheapRangeReads: true`): tổng số byte đọc qua `readRange` `< 1 MB` (bỏ qua toàn bộ `46 MB` video).
  - Kiểm fail-fast `audio_too_large`: MP4 `40 MB` có `stsz` báo `26 MB` audio → dừng ở bước `moov` với **0 byte `mdat` được đọc**.
- **Fuzz, Corrupt & DoS Protection:**
  - File cắt cụt giữa `moov`/`mdat`/`Cluster`; box `size = 0` lặp vô hạn; `largesize` tràn safe int; `stsz.sampleCount = 0xFFFFFFFF`; `moov > 8 MB`; chunk offset vượt EOF; thiếu `esds`; video-only (`no_audio_track`); PNG/HTML giả mạo MP4 (`unsupported_container`); hủy giữa stream qua `AbortSignal` (`aborted`).

### 8.2. Unit Tests — Contracts & Helpers (`packages/api/src/lib/quiz-media.test.ts`, `speaking-analysis.test.ts`)
- `replaceMediaFileExtension`: giữ tên hợp lệ cho `.mp4`, `.MOV` (hoa), `my.video.clip.qt`, tên `200` ký tự kết thúc bằng emoji surrogate pair (không tạo malformed UTF-16), tên null/control chars → fallback `"speaking.m4a"`.
- `validateQuizMediaFiles`: truyền `videoMaxBytes: 200 MB` thì video `80 MB` qua, audio `60 MB` vẫn bị chặn ở `50 MB`, video `201 MB` bị chặn; không truyền `options` giữ nguyên hành vi cũ.
- `isSpeakingAnalysisRetryableError`: trả `false` cho `AUDIO_EXTRACT_FAILED` và `AUDIO_TOO_LARGE`.

### 8.3. Client Extractor & Component Tests (`apps/student/test/` & `apps/web/src/components/grading/`)
- `apps/student/test/speaking-video-audio-extractor.test.ts`:
  - Video MP4/MOV/WEBM hợp lệ → tách bằng `demux`, đổi tên `.m4a`/`.webm`, `type` là `audio/mp4`/`audio/webm`.
  - Demux thất bại vì codec/container lạ và video `<= 100 MB` → fallback Web Audio `decodeAudioData` → mix mono 16 kHz → `audio/wav`.
  - Demux thất bại vì `no_audio_track` → **không** chạy fallback Web Audio, trả lỗi thiếu âm thanh.
  - Video `> 100 MB` dùng codec không hỗ trợ hoặc audio sau tách `> 25 MB` → trả lỗi non-retryable, không trả raw video.
  - Abort qua `AbortSignal` giữa chừng → trả `aborted`.
- `apps/student/test/speaking-upload-state.test.ts` & `speaking-submission-panel.test.tsx`:
  - `rejectMessage("size", videoFile, { videoMaxBytes: SPEAKING_VIDEO_INPUT_MAX_BYTES })` hiển thị ngưỡng `200 MB`.
  - Render trạng thái `extracting` kèm tên file, thông điệp `"Đang tách âm thanh từ video…"`, và nút `Hủy`.
  - Mock `extractAudioFileFromVideo` trên `SpeakingSubmissionPanel`: chọn `clip.mp4` → `uploadQuizMedia` được gọi với `File` `clip.m4a` (`audio/mp4`), tuyệt đối không gọi với `video/mp4`; nếu upload lỗi mạng, bấm `Thử lại` upload lại `clip.m4a` (chỉ gọi extractor 1 lần).
- `apps/web/src/components/grading/speaking-transcript-panel.test.tsx`:
  - `AUDIO_EXTRACT_FAILED` và `AUDIO_TOO_LARGE` render banner `warn`, `data-retryable="false"`, không có nút Retry, không gắn `role="alert"`.
- `apps/web/src/components/grading/submission-view.test.tsx`:
  - Re-render `SubmissionView` khi `sub.media` chuyển từ `video/mp4` (`30 MB`) sang `audio/mp4` (`2 MB`) với cùng `uploadedAt`: wrapper chuyển sang class `lg:sticky`, và component player con remount mới do `key` thay đổi (verified qua mount counter trên mock `SubmissionMediaPlayer`).

### 8.4. Server Integration Tests (`service.test.ts` & `grading-speaking-analysis.test.ts`)
- **Video Extraction + R2/DB CAS:**
  - MP4 `> 25 MB` (dùng virtual/sparse fixture `26 MB` có `64 KB` audio thực), MOV (`video/quicktime`), fMP4 và WebM trên `MediaStore` → tự tách sang audio (`audio/mp4` / `audio/webm`), `store.put(newKey)` thành công, `quiz_attempt` cập nhật `mediaKey = newKey`, `mediaName` đổi đuôi, `mediaType` đổi sang `audio/*`, `mediaSize` khớp byte audio, `mediaUploadedAt` **không thay đổi**, `speaking_transcript_analysis.mediaKey = newKey`, `store.delete(oldKey)` được gọi, và `analyzer.transcribe` nhận thẳng buffer audio đã tách (0 lần `store.get(newKey)`).
  - Giả lập CAS `quiz_attempt` thất bại (do concurrent upload/replace ở tab khác) → `newKey` bị xóa bù, `oldKey` giữ nguyên, không tạo object mồ côi.
- **Auto-Recovery không lặp vô hạn:**
  - Bài `failed` với `SPEAKING_ANALYSIS_MEDIA_TOO_LARGE` + `video/mp4` → `GET /api/grading/:attemptId` CAS reset sang `processing` → `ready` và `sub.media.type === "audio/mp4"`.
  - Bài `failed` với `SPEAKING_ANALYSIS_UNSUPPORTED_MEDIA` + `video/quicktime` → `GET` tự phục hồi → `ready`.
  - 2 request `GET` song song vào cùng 1 bài legacy video → chỉ chạy đúng 1 background task (`transcribe` gọi 1 lần).
  - Video không có tiếng / hỏng / audio sau tách `> 25 MB` / raw video `> 50 MB` → kết thúc ở `AUDIO_EXTRACT_FAILED` hoặc `AUDIO_TOO_LARGE`; gọi `GET` lần 2 và lần 3 giữ nguyên trạng thái `failed`, **không** reset hay schedule lại.
  - Bài audio thuần `.mp3` `> 25 MB` (`MEDIA_TOO_LARGE`), bài đã chốt điểm (`gradedAt !== null`), `autoAnalyze=0`, hoặc thiếu `OPENAI_API_KEY` → **không** auto-recover.
- **Backwards compatibility:** Chạy nguyên vẹn `apps/server/src/routes/student-quiz-media.test.ts` xác nhận upload route không hồi quy.

### 8.5. E2E Test Plan (`apps/e2e/specs/teacher-speaking-transcript.spec.ts`)
1. **Kịch bản E2E 1 — Student client extraction trước upload:**
   - Học viên chọn file `.mp4` (fixture video+audio thật) trong `SpeakingSubmissionPanel`.
   - Intercept/kiểm tra request `PUT /api/student/attempts/:attemptId/media`: header `Content-Type` phải là `audio/mp4` và `X-File-Name` kết thúc bằng `.m4a` (dung lượng nhỏ hơn video gốc).
   - Nộp bài → giáo viên mở trang chấm `/grading/:attemptId` → thấy trình phát audio sticky bar (`<audio>`) và transcript `ready`.
2. **Kịch bản E2E 2 — Server Auto-Recovery bài video lỗi sẵn:**
   - Seed trực tiếp bài nộp Speaking có file `.mp4`/`.mov` trong `FsMediaStore` và row `speaking_transcript_analysis` ở trạng thái `failed` với `error_code = 'SPEAKING_ANALYSIS_MEDIA_TOO_LARGE'`.
   - Giáo viên mở `/grading/:attemptId` → trang chấm tự động chuyển trạng thái từ `processing` → `ready`, tự poll đổi trình phát từ nút `"Xem bài nói"` sang `"Nghe bài nói"` (`<audio>` sticky bar), và hiển thị transcript cùng highlight ngữ pháp/ý tưởng đầy đủ.

### 8.6. Lệnh xác minh cuối (Verification Commands)
```bash
pnpm --filter @teacher-os/api test && pnpm --filter @teacher-os/api check-types
pnpm --filter server test && pnpm --filter server check-types
pnpm --filter student test && pnpm --filter student check-types
pnpm --filter web test && pnpm --filter web check-types
pnpm --filter e2e exec playwright test specs/teacher-speaking-transcript.spec.ts specs/media-upload-magic-bytes.spec.ts
```

---

## 9. Rollout & Kiểm chứng Thực tế (Production Verification)

1. **Thứ tự triển khai:** Không cần DB migration (`0 schema migration`). Triển khai đồng bộ `apps/server`, `apps/student`, `apps/web` (hoặc deploy `apps/server` + `apps/web` trước rồi `apps/student`, vì server tương thích hoàn toàn cả input video lẫn input audio đã tách).
2. **Kiểm chứng ngay sau deploy:**
   - Mở trực tiếp `/teacher/grading/3506f428-dc55-4f42-b271-afe73ac2f06b?from=grading` trên trình duyệt giáo viên.
   - Xác nhận hệ thống tự động kích hoạt recovery 1 lần: chuyển từ `failed (SPEAKING_ANALYSIS_MEDIA_TOO_LARGE)` → `processing` → `transcribed` → `ready`.
   - Xác nhận payload `sub.media` của attempt trên cập nhật tên sang `.m4a`/`.webm`, dung lượng giảm từ > 25 MB xuống còn vài MB, `uploadedAt` giữ nguyên, giao diện chuyển sang sticky `<audio>` player, và object video cũ trên R2 được xóa gọn.
   - Kiểm tra thêm 1 lượt nộp thử bài Speaking bằng file video `.mp4`/`.mov` từ cổng học viên: xác nhận Network tab gửi `Content-Type: audio/*` nhẹ ngay từ client trước khi chạm server.
