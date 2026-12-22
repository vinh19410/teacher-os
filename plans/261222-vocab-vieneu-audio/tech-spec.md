---
title: "Tech Spec: Đổi giọng đọc từ vựng sang VieNeu Cloud TTS (michael) & vá fallback Albert phía client"
date: "2026-12-22"
status: draft
branch: "feat/vocab-vieneu-audio"
base_commit: "69b0ed7d"
scope: "Phương án 1 (0 DB migration)"
owner: "System Architect"
---

# Tech Spec: Đổi giọng đọc từ vựng sang VieNeu Cloud TTS (`michael`) & Vá fallback `Albert`

> Tài liệu thiết kế kỹ thuật (Đợt 1) cho nhánh `feat/vocab-vieneu-audio` (base `origin/develop` @ `69b0ed7d`).
> Đợt 1 chỉ tạo đặc tả này — **0 sửa đổi** file code/test/config, **0 DB migration**, **0 gọi API VieNeu trả phí**.
> Dữ liệu ví dụ trong tài liệu chỉ dùng placeholder (`teacher@example.com`, `owner@example.com`, `https://example.invalid`, tên học viên mẫu); không chứa PII hay secret thật.

---

## 1. Tổng quan & Quyết định kiến trúc (ADR)

### 1.1 Phạm vi chốt (Phương án 1 — 0 DB migration)

- **Nhà cung cấp TTS:** VieNeu Cloud TTS (đã xác minh sống `HTTP 200` ngày 22/12/2026):
  - Endpoint: `POST https://api.vieneu.io/api/v1/audio/speech`
  - Headers: `Authorization: Bearer <VIENEU_API_KEY>`, `Content-Type: application/json`
  - Body: `{ model: "vieneu-v4", voice: "michael", input: <spokenText>, response_format: "mp3" }`
  - Output: MP3 `48 kHz`, `128 kbps`, mono (`audio/mpeg`), `~14–21 KB/từ`
  - Chi phí & giới hạn đã xác minh: `60` token/từ ngắn (`X-Tokens-Charged`), rate limit `500` req/phút (`X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`), telemetry an toàn `X-Tokens-Remaining`, `X-Vieneu-Job-Id`, `X-Request-Id`.
- **Phạm vi dữ liệu:**
  1. `84` bộ từ giáo viên tự tạo (`vocab_deck.source_library_deck_id IS NULL`) / `2.067` từ hiện có. Trần chi phí: `2.067 × 60 = 124.020` token (nằm gọn trong số dư hiện tại `~367.185` token; thực tế thấp hơn nhờ dedup cùng org).
  2. Tự sinh audio nền cho từ mới tạo / import từ cả Web (`POST /words/upsert`, `POST /decks/import-csv`, `POST /decks/:deckId/words/import`) lẫn MCP (`import_vocab_decks`, `append_vocab_words`, `upsert_vocab_word`).
  3. Nút tạo / tạo lại giọng đọc từng từ và tạo hàng loạt cho các từ thiếu audio trên UI giáo viên (`VocabWordRow`, `VocabDeckEditorDialog`).
  4. Tích hợp chọn lọc bản vá client fallback giọng đọc từ `/data/projects/teacher-os-fix-vocab-audio` (chặn giọng novelty `Albert`, điều phối phát độc quyền chống chồng âm toàn app, hardening magic bytes audio cho proxy).
- **0 DB migration:** Tái sử dụng hoàn toàn bảng `vocab_word` (`audio_key`, `audio_url`), bucket R2 `MEDIA`, route đọc ảnh/audio hiện có, và cơ chế ref-count GC `deleteUnreferencedVocabMediaKeys`.

### 1.2 ADR-01 — Quy ước đặt tên object key R2 để nhận diện nguồn giọng đọc

- **Bối cảnh:** Schema `vocab_word` không có cột `audio_provider` / `audio_voice`, và yêu cầu Phương án 1 chốt **0 DB migration**. Tuy nhiên hệ thống cần phân biệt audio do VieNeu `michael` sinh ra với audio do giáo viên tự upload thủ công hoặc `audio_url` thư viện để phục vụ: (a) reuse cùng org, (b) backfill `--force` idempotent khi resume, và (c) tự sinh lại nền khi giáo viên sửa chính tả `word`.
- **Quyết định:**
  - Audio do VieNeu sinh dùng format key:
    ```text
    vocab/{orgId}/{wordId}/vieneu-{voiceSlug}-{uuid}.mp3
    ```
    Với giọng mặc định `michael`: `vocab/{orgId}/{wordId}/vieneu-michael-{uuid}.mp3`.
  - Audio giáo viên tự upload thủ công giữ nguyên format cũ: `vocab/{orgId}/{wordId}/{uuid}` (không có tiền tố `vieneu-`).
- **Tương thích ngược:**
  - Khớp regex hiện có tại `apps/e2e/specs/vocab-srs.spec.ts:352`: `^vocab/${orgId}/${firstWordId}/`.
  - Hoạt động nguyên vẹn với `store.get(row.audioKey)`, `mediaObjectResponse`, và `deleteUnreferencedVocabMediaKeys`.
- **Hệ quả:**
  - (1) Nhận diện nguồn giọng đọc tức thì qua key string, không cần đổi schema D1.
  - (2) Reuse cùng org chỉ quét các key khớp `vocab/{orgId}/%/vieneu-{voiceSlug}-%`, không copy nhầm file upload thủ công cũ.
  - (3) Backfill `--force` tự bỏ qua từ đã mang `vieneu-{voiceSlug}-*`, đảm bảo resume sau soft-stop 429/quota không đốt token lặp lại.
  - (4) Khi giáo viên sửa `word`, chỉ từ đang giữ `vieneu-*` mới tự sinh lại nền; audio upload thủ công và `audioUrl` thư viện được bảo toàn tuyệt đối.
- **Helper chuẩn hóa (export tại `packages/api/src/lib/vieneu-vocab-audio.ts`):**
  - `normalizeVieneuVoiceSlug(voice?: string | null): string` — lowercase, thay chuỗi ký tự ngoài `[a-z0-9]` bằng `-`, gộp `-`, trim `-`, fallback `"michael"`.
  - `buildVieneuVocabAudioKey(params: { orgId: string; wordId: string; voiceSlug: string; uuid?: string }): string` — trả `vocab/${orgId}/${wordId}/vieneu-${slug}-${uuid ?? crypto.randomUUID()}.mp3`.
  - `isVieneuAudioKey(key: string | null | undefined, voiceSlug?: string): boolean` — kiểm regex `/^vocab\/[^/]+\/[^/]+\/vieneu-(?<slug>[a-z0-9-]+)-[0-9a-f-]{8,}\.mp3$/i`; nếu truyền `voiceSlug` thì so khớp chính xác `slug === normalizeVieneuVoiceSlug(voiceSlug)`.

### 1.3 ADR-02 — Giới hạn tự sinh nền trong ngân sách `waitUntil` & chính sách không fallback on-demand

- **Quyết định:**
  - Luồng tạo/import từ mới chạy auto-audio bất đồng bộ qua `deps.runInBackground` (`waitUntil`), giới hạn cứng **20 từ duy nhất / batch**, **concurrency 2**, **wall budget 22 giây** (nằm an toàn trong trần ~30s của Workers `waitUntil`). Phần vượt ngưỡng để lại `audio_key = NULL` cho giáo viên bấm nút bulk trên UI hoặc chạy backfill CLI.
  - **Không** gọi VieNeu TTS trong bất kỳ student `GET` route nào (`/api/student/vocab/audio/:wordId`, `/api/student/dictionary/audio/:wordId`).
- **Lý do:** Tránh tốn token ngoài ý muốn khi học viên spam reload/retry, tránh độ trễ lạnh khi học, và chặn hoàn toàn bề mặt khuếch đại chi phí từ phía học viên.

### 1.4 Ranh giới bất biến (Invariants)

1. **Zero on-demand TTS trên student read paths:** `GET /api/student/vocab/audio/:wordId` và `GET /api/student/dictionary/audio/:wordId` chỉ đọc R2 `MEDIA` hoặc proxy allowlisted `audioUrl`.
2. **Cô lập tuyệt đối theo `org_id`:** Không bao giờ reuse `audioKey` hoặc lộ tồn tại `wordId` chéo tổ chức.
3. **Bảo vệ audio thủ công của giáo viên:** Auto-audio nền chỉ ghi với CAS `audio_key IS NULL AND audio_url IS NULL` (trừ trường hợp sửa `word` của từ đang mang `isVieneuAudioKey(oldKey)`).
4. **Không rò rỉ secret / PII:** Không log `VIENEU_API_KEY`, `CLOUDFLARE_API_TOKEN`, email, hoặc UUID thô khi bật `--public-logs`.
5. **Tương thích `workerd`:** Mọi lệnh gọi `fetch` trong `packages/api` đều phải tránh `TypeError: Illegal invocation` do mất receiver `this === globalThis`.

---

## 2. Shared API Lib & Contracts (`packages/api`)

### 2.1 Cập nhật `packages/api/src/contracts.ts`

1. Bổ sung 7 mã lỗi vào `VOCAB_ERROR_CODES` (đặt ngay sau nhóm `IMAGE_*`):

```ts
AUDIO_GEN_DISABLED: "VOCAB_AUDIO_GEN_DISABLED",
AUDIO_GEN_RATE_LIMITED: "VOCAB_AUDIO_GEN_RATE_LIMITED",
AUDIO_GEN_QUOTA_EXCEEDED: "VOCAB_AUDIO_GEN_QUOTA_EXCEEDED",
AUDIO_GEN_INVALID_INPUT: "VOCAB_AUDIO_GEN_INVALID_INPUT",
AUDIO_GEN_FAILED: "VOCAB_AUDIO_GEN_FAILED",
AUDIO_GEN_TIMEOUT: "VOCAB_AUDIO_GEN_TIMEOUT",
AUDIO_ALREADY_EXISTS: "VOCAB_AUDIO_ALREADY_EXISTS",
```

2. Bổ sung schema request & interface response cho endpoint generate audio (mirror `vocabWordImageGenerateSchema` / `VocabWordImageGenerateResponse`):

```ts
export const vocabWordAudioGenerateSchema = z
	.object({
		force: z.boolean().optional().default(false),
	})
	.strict();
export type VocabWordAudioGenerateInput = z.infer<
	typeof vocabWordAudioGenerateSchema
>;

export interface VocabWordAudioGenerateResponse {
	id: string;
	audioKey: string;
	reused?: boolean;
}
```

> Lưu ý release train: `vocabTeacherWordSchema` không đổi cấu trúc (vẫn giữ `audioKey`, `audioUrl`), nên không phá tương thích wire giữa `apps/server`, `apps/web`, `apps/student`.

### 2.2 Tạo mới `packages/api/src/lib/vieneu-vocab-audio.ts`

Mirror phong cách và kỷ luật bảo mật của `packages/api/src/lib/glm-vocab-image.ts`.

#### Constants mặc định

```ts
export const VIENEU_TTS_DEFAULT_BASE_URL = "https://api.vieneu.io/api/v1";
export const VIENEU_TTS_DEFAULT_MODEL = "vieneu-v4";
export const VIENEU_TTS_DEFAULT_VOICE = "michael";
export const VIENEU_TTS_RESPONSE_FORMAT = "mp3";
export const VIENEU_TTS_TIMEOUT_MS = 20_000;
export const VIENEU_AUDIO_MAX_BYTES = 5 * 1024 * 1024; // 5 MB (khớp LIBRARY_AUDIO_MAX_BYTES)
export const VIENEU_SPEECH_MAX_CHARS = 240;
```

#### Types & Error class

```ts
export interface VocabAudioSpeechInput {
	word: string;
	lang?: string | null;
}

export interface VieneuVocabAudioOptions {
	apiKey: string;
	baseUrl?: string;
	model?: string;
	voice?: string;
	timeoutMs?: number;
	maxBytes?: number;
	fetchImpl?: typeof fetch;
	signal?: AbortSignal;
}

export interface VieneuVocabAudioTelemetry {
	tokensCharged?: number;
	tokensRemaining?: number;
	rateLimitLimit?: number;
	rateLimitRemaining?: number;
	rateLimitResetSec?: number;
	jobId?: string;
	requestId?: string;
}

export interface VieneuVocabAudioResult {
	bytes: Uint8Array;
	contentType: "audio/mpeg";
	spokenText: string;
	telemetry: VieneuVocabAudioTelemetry;
}

export class VieneuVocabAudioError extends Error {
	readonly code: VocabErrorCode;
	readonly status?: number;
	readonly retryAfterMs?: number;
	readonly telemetry?: VieneuVocabAudioTelemetry;

	constructor(
		code: VocabErrorCode,
		message: string,
		status?: number,
		retryAfterMs?: number,
		telemetry?: VieneuVocabAudioTelemetry,
	) {
		super(message);
		this.name = "VieneuVocabAudioError";
		this.code = code;
		this.status = status;
		this.retryAfterMs = retryAfterMs;
		this.telemetry = telemetry;
	}
}
```

- Mọi thông báo lỗi của `VieneuVocabAudioError` bắt buộc chạy qua `redactKey(text, apiKey)` (thay chuỗi `apiKey` nếu vô tình xuất hiện bằng `"[REDACTED]"`) và cắt `<= 240` ký tự.
- Không gắn header `Authorization` hay `apiKey` vào log/telemetry object.

#### Quy tắc bắt buộc tránh `workerd` `TypeError: Illegal invocation`

Tuyệt đối **KHÔNG** gọi `opts.fetchImpl(...)` qua property của object (xem bài học sự cố `plans/261210-1311-fix-glm-image-illegal-invocation/plan.md`). Bắt buộc bind thành biến cục bộ trước khi gọi:

```ts
const doFetch: typeof fetch =
	options.fetchImpl && options.fetchImpl !== globalThis.fetch
		? options.fetchImpl
		: (input, init) => globalThis.fetch(input, init);
```

- Khi dùng `globalThis.fetch` (mặc định hoặc truyền tường minh `options.fetchImpl === globalThis.fetch`): arrow wrapper gọi trực tiếp `globalThis.fetch(input, init)` giữ nguyên receiver `this === globalThis`.
- Khi caller truyền custom `fetchImpl`: gọi bare `doFetch(url, init)` nên `this === undefined`, không rò rỉ `options.apiKey` qua `this`.
- **Yêu cầu unit test:** Cả `packages/api/src/lib/vieneu-vocab-audio.test.ts` lẫn `apps/server/src/lib/vocab/audio-generator.test.ts` bắt buộc dùng regular `async function strictWorkersFetch(this: unknown, ...)` kiểm `if (this !== globalThis) throw new TypeError("Illegal invocation...")` (không dùng arrow function vì arrow function bỏ qua kiểm receiver), phủ cả nhánh omitted `fetchImpl`, explicit `globalThis.fetch`, và custom `fetchImpl`.

#### Hàm dùng chung `sanitizeVocabSpeechText(raw: string): string`

Single Source of Truth cho: (1) trường `input` gửi VieNeu API, (2) khóa dedup cùng org (server + backfill CLI), và (3) văn bản truyền vào Web Speech fallback phía client.

Quy trình chuẩn hóa deterministic theo đúng 9 bước:

1. **Chuẩn hóa Unicode & dấu:** `raw.normalize("NFC")`; thay ký tự điều khiển/zero-width `[\p{Cc}\p{Cf}]/gu` bằng `" "`; chuyển nháy cong `‘’` → `'`, `“”` → `"`, gạch ngang dài `–—` → `" - "`.
2. **Bỏ nhãn chú thích trong ngoặc đơn/vuông:** Gỡ cặp `(...)` hoặc `[...]` ở bất kỳ vị trí nào nếu nội dung bên trong (sau trim, lowercase) khớp nhãn từ loại/vùng/sắc thái:
   - `n.`, `n`, `v.`, `v`, `adj.`, `adj`, `adv.`, `adv`, `prep.`, `prep`, `conj.`, `conj`, `pron.`, `det.`, `num.`, `phr.`, `phr. v.`, `phr v`, `idiom`, `collocation`
   - `us`, `uk`, `bre`, `ame`, `formal`, `informal`, `slang`, `spoken`, `written`, `countable`, `uncountable`, `plural`, `singular`, `c`, `u`, `t`, `i`.
3. **Xử lý công thức ghép dấu `+`:**
   - Nếu hậu tố sau `+` là `sb` / `sth` / `sb/sth` / `sth/sb` (có hoặc không có dấu ngoặc/chấm): đổi thành `" somebody"` / `" something"` / `" somebody or something"`.
   - Nếu hậu tố sau `+` là placeholder cấu trúc thuần túy (vd `+ (city / country)`, `+ V-ing`, `+ V_ing`, `+ V0`, `+ V1`, `+ V2`, `+ V3`, `+ V-ed`, `+ to V`, `+ to-V`, `+ N`, `+ NP`, `+ N/NP/V-ing`, `+ adj`, `+ adv`, `+ clause`, `+ O`, `+ ...`, hoặc cụm trong ngoặc có dấu `/` mang tính placeholder sau `+`): cắt bỏ cả dấu `+` lẫn cụm placeholder đó.
4. **Mở rộng viết tắt học thuật (case-insensitive, word boundary):**
   - `\bsb\.?(?=\s|$|[.,;!?/)\]])` → `"somebody"`
   - `\bsth\.?(?=\s|$|[.,;!?/)\]])` → `"something"`
5. **Mở ngoặc nội dung đọc được:** Với các ngoặc còn lại chứa chữ/số thật (vd `"pick (sb) up"` đã thành `"pick (somebody) up"`), bỏ dấu `(`, `)`, `[`, `]` và giữ nội dung bên trong.
6. **Xử lý `/` và dấu ba chấm / chỗ trống:**
   - `somebody\s*/\s*something` hoặc `something\s*/\s*somebody` → `"somebody or something"`.
   - Dấu `/` còn lại (vd `"affect / effect"`, `"colour / color"`) → `", "` (tạo nhịp nghỉ rõ giữa hai từ).
   - `…`, `\.{2,}`, `_{2,}` → `", "`.
7. **Dọn ký tự rác & khoảng trắng:**
   - Thay các ký hiệu không đọc (`+`, `*`, `~`, `•`, `→`, `⇄`, `=`, `<`, `>`, `"`, `|`, `` ` ``, `^`, `\`) bằng `" "`.
   - Gộp dấu phẩy lặp `(,\s*){2,}` → `", "`.
   - Xóa dấu câu/gạch nối treo ở đầu hoặc cuối (`^[\s,.;:!?/-]+|[\s,;:!?/-]+$`, giữ dấu `?`/`!` không cần thiết ở đầu từ vựng).
   - Gộp khoảng trắng liên tiếp về 1 dấu cách và `.trim()`.
8. **Fallback an toàn:** Nếu bước 7 trả `""` nhưng `raw` ban đầu có ít nhất 1 ký tự chữ/số (`[\p{L}\p{N}]/u`), chạy làm sạch nhẹ: thay mọi ký tự ngoài `[\p{L}\p{N}'\- ,]` bằng `" "`, gộp khoảng trắng, trim. Nếu `raw` không chứa `[\p{L}\p{N}]/u` thì trả `""`.
9. **Cắt trần độ dài:** Cắt tối đa `VIENEU_SPEECH_MAX_CHARS` (`240`) mà không làm gãy cặp UTF-16 surrogate (nếu `charCodeAt(end - 1)` nằm trong `0xd800..0xdbff` thì lùi `end` đi 1), ưu tiên cắt tại ranh giới khoảng trắng gần nhất nếu có.

**Bảng test-case chuẩn tối thiểu (bắt buộc đưa vào `vieneu-vocab-audio.test.ts`):**

| Đầu vào (`raw`) | Đầu ra kỳ vọng (`sanitizeVocabSpeechText(raw)`) |
| --- | --- |
| `"be from + (city / country)"` | `"be from"` |
| `"affect / effect"` | `"affect, effect"` |
| `"look forward to + V-ing"` | `"look forward to"` |
| `"make friends with sb"` | `"make friends with somebody"` |
| `"take care of sb/sth"` | `"take care of somebody or something"` |
| `"pick (sb) up"` | `"pick somebody up"` |
| `"not only … but also"` | `"not only, but also"` |
| `"too ___ to + V0"` | `"too, to"` |
| `"sustainable (adj.)"` | `"sustainable"` |
| `"colour / color (UK/US)"` | `"colour, color"` (gỡ cả nhãn `UK/US` theo slash label) |
| `"  resilient  "` | `"resilient"` |
| `"??? --- ..."` | `""` |
| `"talk to + sb"` | `"talk to somebody"` |
| `"go to + (school / work)"` | `"go to"` |

#### Helper dedup key

```ts
export function buildVocabAudioDedupKey(orgId: string, rawWord: string): string {
	const spoken = sanitizeVocabSpeechText(rawWord);
	if (!spoken) return "";
	return JSON.stringify([orgId.trim(), spoken.toLocaleLowerCase("en")]);
}
```

#### Telemetry headers trích xuất an toàn

Hàm nội bộ `extractVieneuTelemetry(headers: Headers): VieneuVocabAudioTelemetry`:
- Parse số nguyên không âm an toàn (`Number.isFinite && >= 0`) từ:
  - `X-Tokens-Charged` → `tokensCharged`
  - `X-Tokens-Remaining` → `tokensRemaining`
  - `X-RateLimit-Limit` → `rateLimitLimit`
  - `X-RateLimit-Remaining` → `rateLimitRemaining`
  - `X-RateLimit-Reset` → `rateLimitResetSec`
- Chuỗi sạch (`<= 128` ký tự, bỏ ký tự điều khiển) từ:
  - `X-Vieneu-Job-Id` → `jobId`
  - `X-Request-Id` → `requestId`

#### Validate MP3 & giới hạn dung lượng

1. Kiểm `Content-Type`: tách MIME base (lowercase, bỏ `;params`). Từ chối ngay (không retry) nếu là MIME nguy hiểm/sai loại: `text/html`, `application/xhtml+xml`, `application/json`, `image/svg+xml`, `text/javascript`, `application/javascript`, `text/plain`. Chấp nhận `audio/mpeg`, `audio/mp3`, `application/octet-stream`, hoặc rỗng (vì vẫn bắt buộc qua kiểm tra magic bytes).
2. Kiểm `Content-Length`: nếu có và `> maxBytes` (`5 MB`), hủy body (`res.body?.cancel()`) và ném `VieneuVocabAudioError(AUDIO_GEN_FAILED, ...)`.
3. Đọc stream theo từng chunk bằng `reader.read()` kèm kiểm `timeout.didTimeout()`, `callerSignal?.aborted`, và cộng dồn `total > maxBytes` (mirror `downloadGeneratedImageAttempt` trong `glm-vocab-image.ts`).
4. Từ chối nếu `bytes.byteLength === 0`.
5. Validate magic bytes bằng `matchesLibraryAudioMagic("audio/mpeg", head, bytes.byteLength)` tái dùng trực tiếp từ `packages/api/src/lib/media-magic.ts` (phủ cả `ID3v2` hợp lệ lẫn `MPEG Layer 3` frame sync `0xFF 0xE*` đúng layer/bitrate/sample-rate). Không tự viết lại parser MP3 yếu hơn.
6. Luôn trả `contentType: "audio/mpeg"`.

#### Bảng ánh xạ lỗi HTTP & Abort

| Tình huống | `VieneuVocabAudioError.code` | HTTP route trả về | Ghi chú xử lý |
| --- | --- | --- | --- |
| `apiKey` rỗng / chỉ whitespace | `VOCAB_AUDIO_GEN_DISABLED` | `503` | Fail-closed trước khi gọi mạng |
| `sanitizeVocabSpeechText(word) === ""` | `VOCAB_AUDIO_GEN_INVALID_INPUT` | `422` | Không gọi VieNeu, tiết kiệm token |
| VieNeu HTTP `401` / `403` | `VOCAB_AUDIO_GEN_FAILED` | `502` | Thông điệp chung, không lộ chi tiết auth/key |
| VieNeu HTTP `402` hoặc `429` kèm `tokensRemaining === 0` hoặc body khớp `/insufficient\|quota\|balance\|credit\|out of tokens/i` | `VOCAB_AUDIO_GEN_QUOTA_EXCEEDED` | `429` | Trigger dừng mềm ở auto-audio và backfill CLI |
| VieNeu HTTP `429` (rate limit thường) | `VOCAB_AUDIO_GEN_RATE_LIMITED` | `429` | Tính `retryAfterMs` từ `Retry-After` (ưu tiên) hoặc `X-RateLimit-Reset` (hỗ trợ cả delta giây lẫn Unix epoch giây), kẹp `0..120_000 ms`; route set header `Retry-After` |
| VieNeu HTTP `400` / `422` | `VOCAB_AUDIO_GEN_INVALID_INPUT` | `422` | Input không hợp lệ phía VieNeu |
| VieNeu HTTP `5xx` / lỗi mạng / payload rỗng / sai MIME / sai magic bytes / vượt `5 MB` | `VOCAB_AUDIO_GEN_FAILED` | `502` | Redact key trước khi gắn message |
| Timeout (`timeoutMs` mặc định `20_000 ms`) | `VOCAB_AUDIO_GEN_TIMEOUT` | `504` | Liên kết `linkTimeoutSignal(timeoutMs, callerSignal)` |
| `callerSignal` abort trước/trong request | Rethrow `signal.reason` | — | Caller (UI/bulk stop) xử lý như hủy chủ động |

#### Yêu cầu kiểm thử `packages/api/src/lib/vieneu-vocab-audio.test.ts`

- Toàn bộ 14 case `sanitizeVocabSpeechText`.
- `normalizeVieneuVoiceSlug`, `buildVieneuVocabAudioKey`, `isVieneuAudioKey`, `buildVocabAudioDedupKey`.
- Strict `workerd` receiver test (`this !== globalThis` throws `Illegal invocation`) cho cả omitted `fetchImpl`, explicit `globalThis.fetch`, và custom `fetchImpl` (kiểm `this === undefined` không lộ `apiKey`).
- Request payload exact match (`model`, `voice`, `input` đã sanitize, `response_format: "mp3"`), header `Authorization: Bearer ...`.
- Magic bytes: nhận ID3v2 và MPEG Layer 3 sync; từ chối HTML/JSON/PNG/buffer rỗng/quá 5 MB.
- Error mapping: `401/403`, `402`, `429` rate limit (`Retry-After` + `X-RateLimit-Reset` delta/epoch), `429` quota (`X-Tokens-Remaining: 0` + body text), `400/422`, `500/503`, timeout, caller abort, redaction `apiKey`.

---

## 3. Server (`apps/server`)

### 3.1 Generator & Fake Generator (`apps/server/src/lib/vocab/`)

1. **`apps/server/src/lib/vocab/audio-generator.ts`** (mirror `image-generator.ts`):
   ```ts
   export interface GeneratedVocabAudio {
   	bytes: Uint8Array;
   	contentType: "audio/mpeg";
   	spokenText: string;
   	voiceSlug: string;
   	telemetry: VieneuVocabAudioTelemetry;
   }

   export interface VocabAudioGenerator {
   	readonly voiceSlug: string;
   	generate(
   		input: VocabAudioSpeechInput,
   		signal?: AbortSignal,
   	): Promise<GeneratedVocabAudio>;
   }

   export interface VieneuVocabAudioEnv {
   	VIENEU_API_KEY?: string;
   	VIENEU_API_BASE_URL?: string;
   	VIENEU_TTS_MODEL?: string;
   	VIENEU_TTS_VOICE?: string;
   }
   ```
   - `resolveVieneuVoiceSlug(env: Pick<VieneuVocabAudioEnv, "VIENEU_TTS_VOICE">): string` — gọi `normalizeVieneuVoiceSlug(env.VIENEU_TTS_VOICE)` (mặc định `"michael"`).
   - `createVieneuVocabAudioGenerator(env: VieneuVocabAudioEnv): VocabAudioGenerator | undefined`:
     - Khi `VIENEU_API_KEY` rỗng hoặc chỉ khoảng trắng → trả `undefined` (fail-closed → route trả `503 VOCAB_AUDIO_GEN_DISABLED`, auto-audio bỏ qua êm).
     - Gọi `generateVieneuVocabAudio(input, { apiKey, baseUrl, model, voice, signal })`.

2. **`apps/server/src/lib/vocab/fake-audio-generator.ts`** (mirror `fake-image-generator.ts`):
   - `buildDeterministicTestMp3(seedText: string, variant = 0): Uint8Array`:
     - Header **ID3v2.3** hợp lệ (10 byte: `49 44 33 03 00 00 00 00 00 0A` + frame `TIT2` rỗng 10 byte chứa byte deterministic từ `seedText` & `variant` để bytes thay đổi khi regenerate, vượt qua `matchesId3v2` trong `media-magic.ts`), nối liền **10 frame MPEG-1 Layer 3 128kbps 44.1kHz** (`0xFF 0xFB 0x90 0x00`, 417 bytes/frame, tổng ~4.190 bytes) để Chromium audio decoder đạt `readyState >= 1` (`HAVE_METADATA`) giống stub offline trong `apps/e2e/src/boot.ts`.
   - Markers lỗi deterministic trong `input.word.toLowerCase()`:
     - `__vieneu_fail__` → `VieneuVocabAudioError(VOCAB_ERROR_CODES.AUDIO_GEN_FAILED, "fake vieneu failure", 502)`
     - `__vieneu_rate_limit__` → `VieneuVocabAudioError(VOCAB_ERROR_CODES.AUDIO_GEN_RATE_LIMITED, "fake rate limited", 429, 5_000)`
     - `__vieneu_quota__` → `VieneuVocabAudioError(VOCAB_ERROR_CODES.AUDIO_GEN_QUOTA_EXCEEDED, "fake quota exceeded", 429)`
     - `__vieneu_timeout__` → `VieneuVocabAudioError(VOCAB_ERROR_CODES.AUDIO_GEN_TIMEOUT, "fake timeout")`
   - `createFakeVocabAudioGenerator(opts?: { voice?: string }): VocabAudioGenerator & { calls: VocabAudioSpeechInput[] }` — kiểm tra `sanitizeVocabSpeechText(input.word)` rỗng thì ném `AUDIO_GEN_INVALID_INPUT`, trả `telemetry` giả lập (`tokensCharged: 60`, `tokensRemaining: 300_000`, `jobId: "fake-job"`, `requestId: "fake-req"`).

3. **DI Wiring:**
   - `apps/server/src/app.ts`: thêm `getVocabAudioGenerator?(): VocabAudioGenerator | undefined;` vào `AppDeps`.
   - `apps/server/src/routes/kernel.ts`: thêm `getVocabAudioGenerator?(): VocabAudioGenerator | undefined;` vào `KernelDeps` (truyền qua `vocabTeacherRoutes(deps)`).
   - `apps/server/src/routes/vocab-teacher.ts`: nhận `getVocabAudioGenerator?(): VocabAudioGenerator | undefined;` trong `deps`.
   - `apps/server/src/routes/mcp.ts`: thêm `getMediaStore?()` và `getVocabAudioGenerator?()` vào deps của `mcpRoutes`, chuyển tiếp vào `buildTeacherMcpServer`.
   - `apps/server/src/lib/mcp/helpers.ts`: thêm `getMediaStore?()` và `getVocabAudioGenerator?()` vào `TeacherMcpDeps`.
   - `apps/server/src/lib/mcp/server.ts`: không cần sửa chữ ký gọi vì đã truyền nguyên `deps` vào `registerVocabMcpSurface(server, principal, deps, urls)`.
   - `apps/server/src/index.ts`: memoize `let vocabAudioGenerator: VocabAudioGenerator | null | undefined;` và truyền `getVocabAudioGenerator` vào `buildApp(...)` theo đúng pattern `vocabImageGenerator`.
   - `apps/e2e/src/boot.ts` *(thuộc phạm vi Đợt 2B)*: inject `getVocabAudioGenerator: () => fakeVocabAudioGenerator` (không gọi API thật).

### 3.2 Xác minh `deleteUnreferencedVocabMediaKeys` & Chiến lược tái sử dụng `audioKey` cùng org

- **Đã xác minh trực tiếp mã nguồn `apps/server/src/lib/vocab/vocab-media.ts`:**
  - Hàm `deleteUnreferencedVocabMediaKeys(db, store, { audioKeys, imageKeys })` gọi `deleteUnreferencedColumnKeys` tách biệt cho cột `vocabWord.audioKey` và `vocabWord.imageKey`.
  - Cơ chế ref-count:
    1. Lọc danh sách `uniqueKeys` khác rỗng.
    2. Truy vấn `SELECT DISTINCT audio_key FROM vocab_word WHERE audio_key IN (...)` theo từng chunk `<= 50` (`MAX_MEDIA_REF_CHUNK`, an toàn dưới ngưỡng bind parameter D1).
    3. Chỉ gọi `store.delete(key)` (concurrency tối đa 10, `Promise.allSettled`) cho các key **không còn xuất hiện** trong tập `referenced`.
  - Đã xác minh toàn bộ các điểm xoá/ghi đè hiện có đều đi qua `deleteUnreferencedVocabMediaKeys` **sau khi** DB commit:
    - `POST /decks/delete` (`vocab-teacher.ts`)
    - `POST /decks/delete-bulk` (`vocab-service.ts` — `deleteVocabDecks`)
    - `POST /words/remove` (`vocab-teacher.ts`)
    - `PUT /words/:wordId/audio` (`vocab-teacher.ts`)
    - `DELETE /words/:wordId/audio` (`vocab-teacher.ts`)
  - Đồng thời `POST /decks/clone` hiện đã chia sẻ trực tiếp `audioKey` giữa bộ từ nguồn và bản sao, chứng minh mô hình ref-count này đang vận hành ổn định trong production.
- **Chính sách tái sử dụng `audioKey` cùng org (an toàn, không xoá nhầm):**
  1. **Chỉ reuse trong cùng `orgId`** (`INNER JOIN vocab_deck d ON d.id = w.deck_id WHERE d.org_id = ?`).
  2. **Chỉ reuse key do VieNeu cùng `voiceSlug` sinh** (`w.audio_key LIKE 'vocab/' || orgId || '/%/vieneu-' || voiceSlug || '-%'`), loại bỏ audio thủ công giáo viên upload và audio giọng khác.
  3. **Khớp chính xác văn bản đã sanitize:** `sanitizeVocabSpeechText(candidate.word).toLocaleLowerCase("en") === spokenLower`.
  4. **Kiểm tồn tại object trên R2 (chặn TOCTOU khi một luồng khác vừa GC):** Trước khi reuse `candidateKey`, nếu `store.head` tồn tại thì gọi `await store.head(candidateKey)`; trả `null` thì bỏ qua candidate và fallback sinh mới từ VieNeu. *(Chú ý: không gọi `store.delete(reusedKey)` khi CAS fail — chỉ `discardNew()` nếu request hiện tại tự `store.put` object mới.)*
  5. **Khi nào reuse vs sinh mới:**
     - `POST .../audio/generate` với `{ force: false }`: được phép reuse cùng org.
     - `POST .../audio/generate` với `{ force: true }`: **bỏ qua reuse, luôn gọi VieNeu sinh mới** (để giáo viên chủ động lấy bản đọc mới nếu chưa ưng).
     - Auto-audio nền (`fill-missing` / `replace-vieneu`) và backfill CLI: **được phép reuse cùng org** (tiết kiệm token đáng kể).

> **Lưu ý vận hành race nhỏ:** Giữa bước `SELECT DISTINCT` của `deleteUnreferencedVocabMediaKeys` (từ request A vừa xoá dòng cuối cùng trỏ `K`) và bước `UPDATE` gắn `K` (từ request B reuse `K`), vẫn tồn tại cửa sổ nhỏ microsecond trong SQLite/D1 không lock cross-table. Để triệt tiêu rủi ro với chi phí thấp: truy vấn reuse chỉ chọn `candidate` từ các dòng **đang còn tồn tại**, kiểm `store.head(candidateKey)`, và với `deleteUnreferencedVocabMediaKeys` luôn giữ nguyên pattern chạy *sau* DB commit. Trong thực tế đơn lẻ của giáo viên, xác suất va chạm gần 0; nếu xảy ra hiếm hoi thì giáo viên chỉ cần bấm "Tạo lại giọng đọc" (`force: true`).

### 3.3 Endpoint `POST /api/kernel/vocab/words/:wordId/audio/generate`

Đặt trong `apps/server/src/routes/vocab-teacher.ts` (mirror `POST /words/:wordId/image/generate`, tự động thừa hưởng guard `kernelCtx`, Origin CSRF, và teacher role).

**Luồng xử lý 12 bước:**

1. Kiểm tra `ctx = c.get("kernelCtx")`; thiếu → `401`.
2. Đọc & parse body JSON (body rỗng coi là `{}`) bằng `vocabWordAudioGenerateSchema`; sai JSON/schema → `400`.
3. Kiểm `store = deps.getMediaStore?.()`; thiếu → `503 { error: "media storage unavailable" }`.
4. Kiểm `generator = deps.getVocabAudioGenerator?.()`; thiếu → `503 { error: "audio generation unavailable", code: VOCAB_ERROR_CODES.AUDIO_GEN_DISABLED }`.
5. Truy vấn từ vựng scoped theo `ctx.orgId`:
   ```sql
   SELECT w.id, w.word, w.audio_key, w.audio_url, d.lang
     FROM vocab_word w
     INNER JOIN vocab_deck d ON d.id = w.deck_id
    WHERE w.id = :wordId AND d.org_id = :orgId
    LIMIT 1
   ```
   Không thấy → `404 { error: "word not found", code: VOCAB_ERROR_CODES.WORD_NOT_FOUND }`.
6. Kiểm xung đột khi `!parsedBody.data.force`: nếu `audioKey` hoặc `audioUrl` khác rỗng sau trim → `409 { error: "audio already exists", code: VOCAB_ERROR_CODES.AUDIO_ALREADY_EXISTS }`.
7. Chạy `spokenText = sanitizeVocabSpeechText(wordRow.word)`. Nếu rỗng → `422 { error: "word has no speakable text", code: VOCAB_ERROR_CODES.AUDIO_GEN_INVALID_INPUT }`.
8. **Nhánh reuse (chỉ khi `!force`):** gọi helper `findReusableOrgVieneuAudioKey(db, store, { orgId: ctx.orgId, voiceSlug: generator.voiceSlug, spokenText, excludeWordId: wordId })`. Nếu tìm thấy `reusedKey` còn tồn tại trên R2 → nhảy thẳng sang bước 11 với `targetKey = reusedKey`, `uploadedNew = false`, `reused = true`.
9. Gọi `generator.generate({ word: wordRow.word, lang: wordRow.lang }, c.req.raw.signal)`. Bắt lỗi:
   - Log an toàn (chỉ `wordId`, `code`, `status`, `jobId`, `requestId`, `message` đã redact — **không log API key hay raw word PII nếu không cần**).
   - Map `VieneuVocabAudioError`:
     - `AUDIO_GEN_RATE_LIMITED` / `AUDIO_GEN_QUOTA_EXCEEDED` → `429` (nếu có `retryAfterMs`, gắn header `Retry-After: String(Math.ceil(retryAfterMs / 1000))`)
     - `AUDIO_GEN_INVALID_INPUT` → `422`
     - `AUDIO_GEN_TIMEOUT` → `504`
     - `AUDIO_GEN_DISABLED` → `503`
     - Còn lại → `502`
10. Defense-in-depth sau khi nhận bytes: kiểm `bytes.byteLength > 0 && bytes.byteLength <= VIENEU_AUDIO_MAX_BYTES && matchesLibraryAudioMagic("audio/mpeg", bytes.subarray(0, 64), bytes.byteLength)`. Sai → `502 AUDIO_GEN_FAILED`. Upload lên R2 bằng `store.put(newKey, stream, { contentType: "audio/mpeg", size: bytes.byteLength })` với `newKey = buildVieneuVocabAudioKey({ orgId: ctx.orgId, wordId, voiceSlug: generator.voiceSlug })`, đặt `targetKey = newKey`, `uploadedNew = true`.
11. **CAS update DB:**
    ```ts
    db.update(vocabWord)
    	.set({ audioKey: targetKey, audioUrl: null, updatedAt: new Date() })
    	.where(
    		and(
    			eq(vocabWord.id, wordId),
    			oldKey === null ? isNull(vocabWord.audioKey) : eq(vocabWord.audioKey, oldKey),
    			oldUrl === null ? isNull(vocabWord.audioUrl) : eq(vocabWord.audioUrl, oldUrl),
    		),
    	)
    	.returning({ id: vocabWord.id });
    ```
    - Nếu lỗi DB hoặc `updated.length === 0`:
      - Chỉ gọi `store.delete(targetKey).catch(() => undefined)` khi **`uploadedNew === true`**.
      - Đọc lại từ: không còn tồn tại → `404 WORD_NOT_FOUND`; còn tồn tại → `409 AUDIO_ALREADY_EXISTS`.
12. Nếu `oldKey && oldKey !== targetKey`: gọi `deleteUnreferencedVocabMediaKeys(db, store, { audioKeys: [oldKey] })`. Trả `200 { id: wordId, audioKey: targetKey, ...(reused ? { reused: true } : {}) } satisfies VocabWordAudioGenerateResponse`.

#### Cải thiện race trên `PUT /words/:wordId/audio` (manual upload)

Trong luồng giáo viên tự tải file audio thủ công (`PUT /words/:wordId/audio` ở `apps/server/src/routes/vocab-teacher.ts`):
- Nếu `oldKey === null` và lệnh CAS trả `0` dòng vì tác vụ auto-audio nền vừa kịp ghi `reread.audioKey` thỏa `isVieneuAudioKey(reread.audioKey)`, cho phép thử CAS lại **đúng 1 lần** theo `eq(vocabWord.audioKey, reread.audioKey)` rồi gọi `deleteUnreferencedVocabMediaKeys` cho `reread.audioKey`.
- Kết quả: upload thủ công của giáo viên luôn thắng auto-audio nền (không gặp `409` giả), trong khi upload đồng thời từ 2 tab thủ công vẫn giữ nguyên bảo vệ `409`.

### 3.4 Tự sinh audio nền (`apps/server/src/lib/vocab/auto-audio.ts`)

#### Cấu trúc helper

```ts
export const AUTO_AUDIO_MAX_WORDS_PER_BATCH = 20;
export const AUTO_AUDIO_CONCURRENCY = 2;
export const AUTO_AUDIO_WALL_BUDGET_MS = 22_000;
export const AUTO_AUDIO_MIN_REMAINING_MS = 3_000;
export const AUTO_AUDIO_PER_WORD_TIMEOUT_MS = 12_000;

export type VocabAutoAudioTask =
	| {
			mode: "fill-missing";
			wordId: string;
			word: string;
			lang?: string | null;
	  }
	| {
			mode: "replace-vieneu";
			wordId: string;
			word: string;
			expectedOldAudioKey: string;
			lang?: string | null;
	  };

export interface VocabAutoAudioDeps {
	getMediaStore?(): MediaStore | undefined;
	getVocabAudioGenerator?(): VocabAudioGenerator | undefined;
	runInBackground?: (promise: Promise<unknown>) => void;
}
```

- Helper `isEnglishDeckLang(lang?: string | null): boolean`: trả `true` khi `!lang?.trim()` hoặc `normalized === "en"` hoặc `normalized.startsWith("en-")`. Các deck ngôn ngữ khác (vi/ja/ko/zh/fr/de/es) được bỏ qua êm.
- Helper `dispatchVocabAutoAudio(db, orgId, tasks, deps)`:
  - Nếu thiếu `deps.runInBackground`, thiếu `store`, hoặc thiếu `generator` → thoát ngay (không chạy sync để tránh chậm request và **không bật `runInBackground` toàn cục trong `apps/e2e/src/boot.ts`** vì `emitNotifications` trong E2E phụ thuộc chế độ sync để ghi mail log).
  - Bọc `runBatch(...).catch((err) => console.error("[vocab-auto-audio] failed", redactSafe(err)))` rồi gọi `deps.runInBackground(promise)` theo đúng chuẩn `apps/server/src/routes/grading.ts` (`inBackground`).
- Thuật toán `runVocabAutoAudioBatch`:
  1. Lọc `tasks` có `isEnglishDeckLang(task.lang)` và `sanitizeVocabSpeechText(task.word) !== ""`.
  2. Nhóm theo `dedupKey = buildVocabAudioDedupKey(orgId, task.word)` → giữ **tối đa `AUTO_AUDIO_MAX_WORDS_PER_BATCH` (20) nhóm từ duy nhất** (các từ trùng text trong cùng batch tự động dùng chung 1 `audioKey` mà chỉ tính 1 slot/1 lần gọi VieNeu). Phần vượt ngưỡng giữ nguyên `audio_key = NULL` để giáo viên bấm nút bulk trên UI hoặc chạy backfill CLI.
  3. Chạy pool tối đa `AUTO_AUDIO_CONCURRENCY = 2` worker:
     - Trước mỗi nhóm từ: kiểm `remaining = deadlineMs - Date.now()`. Nếu `remaining < AUTO_AUDIO_MIN_REMAINING_MS` hoặc `stopped === true` → dừng mềm batch.
     - Thử reuse trong cùng org (`findReusableOrgVieneuAudioKey` có `store.head`); nếu miss thì gọi `generator.generate` với `AbortSignal.timeout(Math.min(AUTO_AUDIO_PER_WORD_TIMEOUT_MS, remaining))` + validate MP3 magic bytes + `store.put`.
     - Áp dụng CAS riêng cho từng task trong nhóm:
       - `fill-missing`: `WHERE id = :wordId AND (audio_key IS NULL OR trim(audio_key) = '') AND (audio_url IS NULL OR trim(audio_url) = '')`.
       - `replace-vieneu`: `WHERE id = :wordId AND audio_key = :expectedOldAudioKey AND word = :word` (đảm bảo nếu giáo viên sửa tiếp lần 2 trong lúc chờ thì không ghi đè sai audio). Thành công thì gọi `deleteUnreferencedVocabMediaKeys` cho `expectedOldAudioKey`.
     - Nếu `uploadedNew === true` mà không task nào trong nhóm CAS thành công → gọi `store.delete(newKey).catch(() => undefined)`.
  4. **Circuit breaker:** Dừng mềm toàn bộ batch (`stopped = true`) ngay khi gặp:
     - `AUDIO_GEN_QUOTA_EXCEEDED`
     - `AUDIO_GEN_DISABLED`
     - `2` lỗi `AUDIO_GEN_RATE_LIMITED` liên tiếp.
  5. Log tóm tắt an toàn cuối batch: `[vocab-auto-audio] done` kèm `{ attempted, generated, reused, skipped, failed, stoppedReason }` (không in UUID/word/API key).

#### Điểm gắn hook (phủ đủ 6/6 luồng tạo/import/cập nhật từ)

Truyền tham số tùy chọn `autoAudio?: VocabAutoAudioDeps` vào 4 hàm trong `apps/server/src/lib/vocab/vocab-service.ts` (mirror `deleteVocabDecks`):

| # | Kênh | Endpoint / Tool | Hàm `vocab-service.ts` | Hành vi auto-audio |
| --- | --- | --- | --- | --- |
| 1 | HTTP | `POST /api/kernel/vocab/words/upsert` | `upsertVocabWordReplace` | Tạo mới → `fill-missing`; cập nhật → theo bảng 4 trường hợp dưới |
| 2 | HTTP | `POST /api/kernel/vocab/decks/import-csv` | `importVocabDecks` | `fill-missing` cho tối đa 20 từ duy nhất đầu tiên |
| 3 | HTTP | `POST /api/kernel/vocab/decks/:deckId/words/import` | `appendVocabWords` | `fill-missing` cho tối đa 20 từ duy nhất đầu tiên |
| 4 | MCP | `import_vocab_decks` | `importVocabDecks` | `fill-missing` cho tối đa 20 từ duy nhất đầu tiên |
| 5 | MCP | `append_vocab_words` | `appendVocabWords` | `fill-missing` cho tối đa 20 từ duy nhất đầu tiên |
| 6 | MCP | `upsert_vocab_word` | `upsertBankVocabWord` | Tạo mới → `fill-missing`; cập nhật → theo bảng 4 trường hợp dưới |

> **Chú ý test hiện có:** Cập nhật `mediaNotice` trong `apps/server/src/lib/mcp/vocab-tools.ts` và `apps/server/src/lib/mcp/vocab-catalog.ts` để phản ánh rằng audio sẽ tự sinh nền cho tối đa 20 từ tiếng Anh mỗi lượt (khi server cấu hình VieNeu), **nhưng bắt buộc giữ nguyên chuỗi `"/teacher/vocab"`** để pass assertion tại `apps/server/src/routes/mcp-vocab.test.ts:452`.

#### Quy tắc 4 trường hợp khi giáo viên SỬA text `word` của từ đã có

| # | Điều kiện sau khi update | Hành vi auto-audio nền |
| --- | --- | --- |
| 1 | `sanitizeVocabSpeechText(newWord) === sanitizeVocabSpeechText(oldWord)` | Giữ nguyên audio hiện có; nếu cả `audioKey` và `audioUrl` đều rỗng → dispatch `fill-missing`. |
| 2 | Đổi text đọc được & chưa có audio (`audioKey` và `audioUrl` đều rỗng) | Dispatch `fill-missing` (CAS `audio_key IS NULL AND audio_url IS NULL`). |
| 3 | Đổi text đọc được & đang có audio do VieNeu tự sinh (`isVieneuAudioKey(existing.audioKey)`) | Dispatch `replace-vieneu` với `expectedOldAudioKey = existing.audioKey` (CAS theo `audio_key` + `word`, sau đó GC key cũ). |
| 4 | Đổi text đọc được & đang có audio thủ công giáo viên upload (không có tiền tố `vieneu-`) **hoặc** `audioUrl` thư viện | **KHÔNG tự ghi đè.** Giữ nguyên để giáo viên chủ động bấm "Tạo lại giọng đọc" hoặc upload lại nếu muốn (bảo toàn 100% test `mcp-vocab.test.ts`). |

---

## 4. Backfill CLI & GitHub Workflow (`packages/db` & `.github/workflows`)

### 4.1 Thư viện `packages/db/src/seed/backfill-vocab-audio.ts`

Mirror cấu trúc `packages/db/src/seed/backfill-vocab-images.ts`; tái dùng `createD1VocabPromoteRunner`, `createLibsqlVocabPromoteRunner`, `resolveMediaR2BucketName`, `resolveTargetTeacherOrgId`, `resolveVocabD1Database`, `headR2Object`, `putR2ObjectBytes`, `redactSensitive`, `sqlQuoteString`, và import trực tiếp `sanitizeVocabSpeechText`, `buildVocabAudioDedupKey`, `buildVieneuVocabAudioKey`, `isVieneuAudioKey`, `normalizeVieneuVoiceSlug`, `generateVieneuVocabAudio`, `VieneuVocabAudioError` từ `@teacher-os/api/lib/vieneu-vocab-audio`.

- **Chọn mục tiêu (`findCustomVocabWordsForAudioBackfill`):**
  - Mặc định lọc `d.source_library_deck_id IS NULL` (`--include-cloned` mặc định `false`).
  - Lọc ngôn ngữ tiếng Anh: `(d.lang IS NULL OR TRIM(d.lang) = '' OR LOWER(TRIM(d.lang)) = 'en' OR LOWER(TRIM(d.lang)) LIKE 'en-%')`.
  - Hỗ trợ lọc `--org-id`, `--teacher-emails`, `--group-names`, `--deck-titles`, `--limit`.
  - Chế độ mặc định (`force = false`): chỉ chọn từ thiếu cả `audio_key` lẫn `audio_url`.
  - Chế độ `--force` (`force = true`): chọn cả từ đang có `audio_key`/`audio_url` cũ (vd từ thư viện hoặc upload cũ cần đồng bộ giọng `michael`), **nhưng luôn bỏ qua** những dòng đã thỏa `isVieneuAudioKey(audio_key, targetVoiceSlug)` để **resume idempotent** sau dừng mềm 429/quota mà không đốt token lần hai.
- **Dedup & Preload cùng org:**
  - Preload toàn bộ `vocab_word` trong các `org_id` mục tiêu đang có `audio_key` khớp `isVieneuAudioKey(key, voiceSlug)` → lập map `dedupKey → audioKey`.
  - Verify `headR2Object` **1 lần duy nhất mỗi unique key** trước khi reuse (nếu object thiếu trên R2 thì bỏ qua để sinh mới).
  - Dùng `inFlightByDedupKey` khi `concurrency > 1` để hai dòng giống nhau không gọi VieNeu song song.
- **Audit Report (`buildBackfillVocabAudioAuditReport`):**
  - Thống kê: `totalOrgs`, `totalDecks`, `totalTargets` (tách `missingCount` vs `overwriteLegacyCount`), `uniqueSpokenWords`, `estimatedMaxTokens = uniqueSpokenWords * 60`, `unpronounceableCount` (những từ có `sanitizeVocabSpeechText(word) === ""`).
  - Khi `--public-logs`: mask mọi `orgId` / `deckId` / `wordId` dạng `xxxx…yyyy` (`maskPublicId`), không in email/tên học viên/PII.
- **Preimage JSON & Rollback SQL:**
  - Trước khi ghi bất kỳ dòng nào: ghi `<backupDir>/vocab-audio-<stage>-<stamp>.preimage.json` gồm `{ stage, voiceSlug, capturedAt, words: [{ id, orgId, deckId, word, previousAudioKey, previousAudioUrl }] }`.
  - Trong khối `finally`: ghi `<backupDir>/vocab-audio-<stage>-<stamp>.rollback.sql` khôi phục đúng `previousAudioKey` & `previousAudioUrl` có điều kiện an toàn:
    ```sql
    UPDATE vocab_word
       SET audio_key = <prevKeyOrNull>,
           audio_url = <prevUrlOrNull>
     WHERE id = <wordId>
       AND audio_key = <newAudioKey>;
    ```
  - **Tuyệt đối không xóa object R2 cũ** trong lúc chạy backfill để rollback SQL luôn khôi phục nguyên vẹn 100%.
- **Pacing, Retry & Soft-stop:**
  - Mặc định `--concurrency 2`, `--delay-ms 250` (~4–6 req/s, dưới 50% hạn mức `500` req/phút của VieNeu; `2.067` từ ước tính xong trong ~6–8 phút).
  - Adaptive throttle: nếu `telemetry.rateLimitRemaining <= 5`, tự tạm nghỉ tới `Math.min(60_000, Math.max(delayMs, resetWaitMs))`.
  - Retry tối đa 3 lần với backoff `[3_000, 10_000, 25_000]` ms (tôn trọng `error.retryAfterMs` nếu lớn hơn, trần `60_000` ms) cho `AUDIO_GEN_TIMEOUT`, `AUDIO_GEN_RATE_LIMITED`, và `AUDIO_GEN_FAILED` có HTTP `>= 500`.
  - **Dừng mềm (`stopRequested = true`, exit code `2`):** kích hoạt ngay khi gặp `AUDIO_GEN_QUOTA_EXCEEDED`, `401`/`403`, hoặc `3` lần `AUDIO_GEN_RATE_LIMITED` liên tiếp sau khi đã retry hết; các worker dừng nhận việc mới, đợi task đang bay kết thúc, ghi đầy đủ `rollback.sql` trong `finally`, và bảo toàn 100% các từ đã cập nhật thành công.
  - Telemetry log mỗi 25 từ hoặc cuối run: chỉ in `completed/total`, `generated`, `reused`, `skipped`, `failed`, `tokensRemaining` (nếu có).
  - **CAS update mỗi từ:**
    - Chế độ thường (`!force`): `WHERE id = ? AND (audio_key IS NULL OR TRIM(audio_key) = '') AND (audio_url IS NULL OR TRIM(audio_url) = '')`.
    - Chế độ `--force`: `WHERE id = ? AND audio_key IS ? AND audio_url IS ?` (so khớp đúng preimage vừa đọc để không ghi đè thay đổi đồng thời từ giáo viên).

### 4.2 CLI `packages/db/scripts/backfill-vocab-audio.ts`

Hỗ trợ các cờ:
- `--mode <audit|dry-run|apply>` (mặc định `audit`)
- `--stage <staging|prod>` (mặc định `staging`)
- `--d1` hoặc `--file <sqlite-path>` (bắt buộc chọn đúng 1)
- `--org-id <id>`, `--teacher-emails <csv>`, `--group-names <list>`, `--deck-titles <list>`
- `--include-cloned` (mặc định `false`)
- `--force` (mặc định `false` — ghi đè cả từ đã có audio cũ, bỏ qua từ đã mang `vieneu-{voiceSlug}-*`)
- `--limit <n>`, `--concurrency <1..5>` (mặc định `2`), `--delay-ms <ms>` (mặc định `250`), `--no-reuse`
- `--r2-bucket <name>`, `--backup-dir <dir>`
- `--allow-prod`, `--confirm-prod prod` (bắt buộc khi `--d1 --stage prod --mode apply`)
- `--public-logs` (ẩn ID/UUID thô trên repo công khai).

### 4.3 GitHub Workflow `.github/workflows/backfill-vocab-audio.yml`

Mirror `.github/workflows/backfill-vocab-images.yml`:
- Chỉ trigger `workflow_dispatch` (không `push`/`pull_request`).
- `permissions: contents: read` ở top-level; không `actions/upload-artifact`.
- `concurrency.group: deploy-${{ inputs.stage == 'staging' && 'staging' || 'production' }}`, `cancel-in-progress: false`.
- `environment: ${{ inputs.stage == 'staging' && 'staging' || 'production' }}`.
- Inputs: `stage` (`staging`/`prod`, default `staging`), `mode` (`audit`/`dry-run`/`apply`, default `audit`), `group_names`, `deck_titles`, `limit` (default `"50"`), `concurrency` (default `"2"`), `delay_ms` (default `"250"`), `force` (`boolean`, default `false`), `include_cloned` (`boolean`, default `false`), `confirm_prod` (`""`).
- Validate gate: nếu `stage=prod && mode=apply` bắt buộc `confirm_prod == "prod"`; nếu `mode=apply` bắt buộc `VIENEU_API_KEY` khác rỗng; `concurrency` ∈ `1..5`; `delay_ms` là số nguyên `>= 0`.
- Luôn truyền `--public-logs`.
- Chỉ tham chiếu đúng **3 secrets**: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `VIENEU_API_KEY` (+ optional vars `VIENEU_API_BASE_URL`, `VIENEU_TTS_MODEL`, `VIENEU_TTS_VOICE`).

### 4.4 Cập nhật `scripts/ci-workflow.test.mjs`

Thêm 1 test block mới (mirror test `"backfill-vocab-images.yml triggers only on manual workflow_dispatch, enforces prod confirmation gate, and shares deploy concurrency"`):
- Cấm `push`, `pull_request`, `actions/upload-artifact`.
- Bắt buộc `workflow_dispatch`, `permissions: contents: read`, `concurrency` khớp `deploy-staging`/`deploy-production`, `cancel-in-progress: false`, `environment`, `--public-logs`, `--allow-prod --confirm-prod "$CONFIRM_PROD"`.
- Bắt buộc danh sách secret đúng chính xác `["secrets.CLOUDFLARE_ACCOUNT_ID", "secrets.CLOUDFLARE_API_TOKEN", "secrets.VIENEU_API_KEY"]`.

---

## 5. Infra, Secrets & Deploy

| File | Thay đổi |
| --- | --- |
| `packages/infra/alchemy.run.ts` | Thêm vào `server.env`: `VIENEU_API_KEY: Config.String("VIENEU_API_KEY").pipe(Config.withDefault(""))`, `VIENEU_API_BASE_URL: Config.String("VIENEU_API_BASE_URL").pipe(Config.withDefault("https://api.vieneu.io/api/v1"))`, `VIENEU_TTS_MODEL: Config.String("VIENEU_TTS_MODEL").pipe(Config.withDefault("vieneu-v4"))`, `VIENEU_TTS_VOICE: Config.String("VIENEU_TTS_VOICE").pipe(Config.withDefault("michael"))`. *(Kiểu `CloudflareEnv` trong `packages/env/env.d.ts` tự infer qua `ServerEnv`, không cần sửa tay.)* |
| `packages/infra/.env.example` | Thêm block comment `#VIENEU_API_KEY=`, `#VIENEU_API_BASE_URL=`, `#VIENEU_TTS_MODEL=`, `#VIENEU_TTS_VOICE=`. |
| `.github/workflows/deploy-staging.yml` | Truyền `VIENEU_API_KEY: ${{ secrets.VIENEU_API_KEY }}` và 3 vars (`VIENEU_API_BASE_URL`, `VIENEU_TTS_MODEL`, `VIENEU_TTS_VOICE`) vào step `Deploy to Cloudflare (stage staging)`. |
| `.github/workflows/deploy.yml` | Truyền tương tự 1 secret + 3 vars vào step `Deploy to Cloudflare (stage prod)`. |
| `ci.yml`, `quality.yml`, `e2e.yml`, `e2e-smoke.yml` | **Không chạm** — tiếp tục giữ **0 secret** theo contract `scripts/ci-workflow.test.mjs`. |
| `AGENTS.md` | Thêm mục vận hành "Tạo giọng đọc AI (VieNeu Cloud TTS) cho từ vựng tự tạo" (mirror mục `#1171`). |

**Checklist thiết lập môi trường (sau khi merge, do operator thực hiện):**
1. Thêm secret `VIENEU_API_KEY` vào GitHub Environment `staging` và `production` (không commit key vào repo).
2. Tùy chọn thêm vars `VIENEU_API_BASE_URL`, `VIENEU_TTS_MODEL`, `VIENEU_TTS_VOICE` (bỏ trống sẽ dùng mặc định `https://api.vieneu.io/api/v1`, `vieneu-v4`, `michael`).
3. Quy trình chạy backfill an toàn:
   - Chạy `backfill-vocab-audio.yml` với `stage=staging`, `mode=audit` → kiểm tra số từ & `estimatedMaxTokens`.
   - Chạy `stage=staging`, `mode=dry-run` → `mode=apply --limit 20` → nghe thử chất lượng trên staging.
   - Chạy `stage=prod`, `mode=audit` → xác nhận lại số dư token VieNeu đủ phủ `estimatedMaxTokens`.
   - Chạy `stage=prod`, `mode=apply`, `force=true` (nếu muốn đồng bộ cả audio cũ trong bộ tự tạo), `confirm_prod=prod`, theo dõi log telemetry.

---

## 6. Chọn lọc tích hợp bản vá Client Fallback `Albert` (`/data/projects/teacher-os-fix-vocab-audio`)

Đã soát diff thực tế của toàn bộ **29 file** (`23` file sửa + `6` file mới) trong `/data/projects/teacher-os-fix-vocab-audio` (branch `fix/vocab-audio-desktop-clarity` tại `97cfd68a`, sau `origin/develop` `32` commit). Có **7 file đã drift trên `origin/develop`**: `apps/server/src/app.ts`, `apps/server/src/lib/media-response.test.ts`, `apps/server/src/routes/student-dictionary.test.ts`, `apps/server/src/routes/student-dictionary.ts`, `apps/server/src/routes/vocab-teacher.ts`, `packages/ui/src/components/quiz/quick-dictionary-popover.tsx`, `packages/ui/src/components/quiz/quick-dictionary.test.tsx`.

### 6.1 Danh sách LẤY VÀO PR này — 17 file (12 sửa + 5 mới)

| # | File | Trạng thái ở fix worktree | Drift so với `origin/develop` | Đợt | Ghi chú tích hợp |
| --- | --- | --- | --- | --- | --- |
| 1 | `apps/server/src/lib/vocab/vocab-media.ts` | Sửa | Không | 2A | **Chỉ trích chọn** `normalizeLibraryAudioMime` + `detectAllowedLibraryAudioMime` áp vào `proxyAllowedLibraryMedia` (lưu ý: siết nhánh MPEG sync theo `matchesLibraryAudioMagic` trong `packages/api/src/lib/media-magic.ts` để chặt hơn byte check 2-byte). **KHÔNG** lấy `serveStoredVocabAudio`, Range 206, hay retry hop. |
| 2 | `apps/server/src/lib/vocab/vocab-media.test.ts` | Mới | — | 2A | **Chỉ trích chọn** test magic bytes audio & hardening `proxyAllowedLibraryMedia` (bỏ test Range 206 / `serveStoredVocabAudio`). |
| 3 | `packages/ui/src/lib/speech-voice.ts` | Mới | — | 2B | Lấy nguyên vẹn (`isNoveltyOrLowQualityVoice` chặn `Albert` và 30+ giọng novelty/eSpeak/MBROLA, `selectBestSpeechVoice`, `warmSpeechVoices`). |
| 4 | `packages/ui/src/lib/speech-voice.test.ts` | Mới | — | 2B | Lấy nguyên vẹn. |
| 5 | `packages/ui/src/lib/audio-playback-coordinator.ts` | Mới | — | 2B | Lấy nguyên vẹn (`stopAllAppAudio`, `claimAudioPlayback`, `installGlobalAudioExclusivity`). |
| 6 | `packages/ui/src/lib/audio-playback-coordinator.test.ts` | Mới | — | 2B | Lấy nguyên vẹn. |
| 7 | `packages/ui/src/components/quiz/use-shadowing-speech.ts` | Sửa | Không | 2B | Lấy nguyên vẹn (tích hợp `selectBestSpeechVoice`, `warmSpeechVoices`, `claimAudioPlayback`, `stopAllAppAudio`). |
| 8 | `apps/student/src/lib/vocab-speech.ts` | Sửa | Không | 2B | Lấy + gọi thêm `sanitizeVocabSpeechText` từ `@teacher-os/api/lib/vieneu-vocab-audio` trước khi tạo `SpeechSynthesisUtterance` (đồng nhất text với VieNeu API). |
| 9 | `apps/student/src/lib/vocab-speech.test.ts` | Sửa | Không | 2B | Lấy + bổ sung test case `sanitizeVocabSpeechText` trong `speakVocabWord`. |
| 10 | `apps/student/src/components/vocab/vocab-pronunciation-buttons.tsx` | Sửa | Không | 2B | Lấy nguyên vẹn (ngăn chồng âm, `preload="auto"`, `disabled` stop, `claimAudioPlayback`, GC protection). |
| 11 | `apps/student/src/components/vocab/vocab-pronunciation-buttons.test.tsx` | Sửa | Không | 2B | Lấy nguyên vẹn. |
| 12 | `apps/student/src/components/vocab/prompt-listening-choice.tsx` | Sửa | Không | 2B | Lấy nguyên vẹn (+1 dòng truyền `disabled={disabled}`). |
| 13 | `apps/web/src/components/vocab/vocab-word-row.tsx` | Sửa | Không | 2B | Lấy phần `claimAudioPlayback` + `preload="auto"` + `onerror` + **bổ sung `cache: "no-store"`** khi fetch preview audio (tránh cache cũ 24h của proxy thư viện sau khi tạo lại giọng đọc) + kết hợp nút tạo/tạo lại giọng đọc VieNeu. |
| 14 | `apps/web/src/components/vocab/vocab-word-row.test.tsx` | Sửa | Không | 2B | Lấy + mở rộng test nút tạo/tạo lại giọng đọc. |
| 15 | `apps/web/src/main.tsx` | Sửa | Không | 2B | Lấy `installGlobalAudioExclusivity()` (+3 dòng). |
| 16 | `apps/student/src/main.tsx` | Sửa | Không | 2B | Lấy `installGlobalAudioExclusivity()` + gọi thêm `warmSpeechVoices()` lúc khởi động app. |
| 17 | `apps/admin/src/main.tsx` | Sửa | Không | 2B | Lấy `installGlobalAudioExclusivity()` (+3 dòng). |

### 6.2 Danh sách BỎ NGOÀI PHẠM VI PR này — 12 file (11 sửa + 1 mới)

| # | File | Trạng thái ở fix worktree | Drift so với `origin/develop` | Lý do bỏ |
| --- | --- | --- | --- | --- |
| 18 | `apps/server/src/app.ts` | Sửa | Có (643 dòng) | Chỉ thêm CORP cho `/api/student/dictionary/audio/:wordId`; không cần thiết cho VieNeu vocab audio, giảm rủi ro merge. |
| 19 | `apps/server/src/lib/media-response.test.ts` | Sửa | Có (2 dòng) | Test đi kèm thay đổi `app.ts` ở trên. |
| 20 | `apps/server/src/routes/student-dictionary.ts` | Sửa | Có (2 dòng) | Chuyển sang `serveStoredVocabAudio`/Range 206, ngoài phạm vi. |
| 21 | `apps/server/src/routes/student-dictionary.test.ts` | Sửa | Có (174 dòng) | Drift lớn trên `origin/develop`, đi kèm `student-dictionary.ts`. |
| 22 | `apps/server/src/routes/vocab.ts` | Sửa | Không | Range 206 không cần cho MP3 từ vựng ngắn (~14–21 KB) tải qua `fetch` → `Blob`. |
| 23 | `apps/server/src/routes/vocab.test.ts` | Sửa | Không | Test Range 206 đi kèm `vocab.ts`. |
| 24 | `apps/server/src/routes/vocab-teacher.ts` *(phần Range 206)* | Sửa | Có (41 dòng) | **Bỏ** diff `serveStoredVocabAudio`/Range 206 của nhánh fix (2A vẫn chỉnh file này cho endpoint `POST .../audio/generate` và hook auto-audio). |
| 25 | `apps/student/src/lib/repos/vocab.ts` | Sửa | Không | Retry transient CDN & alias `audio/mp3` — có thể tách PR nhỏ riêng nếu quan sát thấy lỗi mạng thực tế. |
| 26 | `apps/student/src/lib/repos/vocab.test.ts` | Mới | — | Test đi kèm `apps/student/src/lib/repos/vocab.ts`. |
| 27 | `packages/ui/src/components/quiz/quick-dictionary-popover.tsx` | Sửa | Có (38 dòng) | Đổi mặc định UX `pauseQuizAudioOnPronounce` (`false` → `true`) và drift; tách PR riêng để không ảnh hưởng luồng làm bài Listening. |
| 28 | `packages/ui/src/components/quiz/quick-dictionary.test.tsx` | Sửa | Có (252 dòng) | Drift lớn, đi kèm `quick-dictionary-popover.tsx`. |
| 29 | `apps/student/src/components/placement/placement-speaking-step.tsx` | Sửa | Không | Ngoài phạm vi từ vựng; giữ luồng bài kiểm tra đầu vào ổn định trong PR này. |

*(Kiểm kê: 17 lấy vào + 12 bỏ ngoài = **29/29 file** = 23 sửa + 6 mới.)*

---

## 7. Phân chia Đợt 2A vs Đợt 2B (0 chồng file)

Giao tập sở hữu `Đợt 2A ∩ Đợt 2B = ∅` để có thể triển khai song song hoặc nối tiếp sạch sẽ:

### Đợt 2A — Backend, Contracts, Backfill CLI, Infra & CI

- `packages/api/src/contracts.ts`
- `packages/api/src/lib/vieneu-vocab-audio.ts` *(mới)*
- `packages/api/src/lib/vieneu-vocab-audio.test.ts` *(mới)*
- `apps/server/src/app.ts` *(chỉ thêm `AppDeps.getVocabAudioGenerator`)*
- `apps/server/src/index.ts` *(memoize & inject `createVieneuVocabAudioGenerator(env)`)*
- `apps/server/src/lib/vocab/audio-generator.ts` *(mới)*
- `apps/server/src/lib/vocab/audio-generator.test.ts` *(mới)*
- `apps/server/src/lib/vocab/fake-audio-generator.ts` *(mới)*
- `apps/server/src/lib/vocab/auto-audio.ts` *(mới)*
- `apps/server/src/lib/vocab/auto-audio.test.ts` *(mới)*
- `apps/server/src/lib/vocab/vocab-media.ts` *(chỉ magic bytes proxy + helper reuse)*
- `apps/server/src/lib/vocab/vocab-media.test.ts` *(mới — chỉ test magic bytes/proxy)*
- `apps/server/src/lib/vocab/vocab-service.ts` *(hook `autoAudio?` cho 4 hàm mutation)*
- `apps/server/src/routes/kernel.ts` *(chỉ thêm `KernelDeps.getVocabAudioGenerator`)*
- `apps/server/src/routes/vocab-teacher.ts` *(endpoint `POST .../audio/generate`, hook auto-audio, cải thiện CAS manual `PUT .../audio`)*
- `apps/server/src/routes/vocab-teacher.test.ts` *(mở rộng test audio generate + CAS)*
- `apps/server/src/routes/mcp.ts` *(chuyển tiếp `getMediaStore`, `getVocabAudioGenerator`)*
- `apps/server/src/lib/mcp/helpers.ts` *(thêm optional deps vào `TeacherMcpDeps`)*
- `apps/server/src/lib/mcp/vocab-catalog.ts` & `apps/server/src/lib/mcp/vocab-tools.ts` *(hook auto-audio + cập nhật `mediaNotice` giữ `"/teacher/vocab"`)*
- `apps/server/src/routes/mcp-vocab.test.ts` *(bổ sung test auto-audio + bảo toàn audio thủ công)*
- `packages/db/src/seed/backfill-vocab-audio.ts` *(mới)*
- `packages/db/src/seed/backfill-vocab-audio.test.ts` *(mới)*
- `packages/db/scripts/backfill-vocab-audio.ts` *(mới)*
- `packages/infra/alchemy.run.ts` & `packages/infra/.env.example`
- `.github/workflows/backfill-vocab-audio.yml` *(mới)*
- `.github/workflows/deploy-staging.yml` & `.github/workflows/deploy.yml`
- `scripts/ci-workflow.test.mjs`
- `AGENTS.md`

### Đợt 2B — UI, Client Speech/Audio Hardening & E2E

- `packages/ui/src/lib/speech-voice.ts` & `packages/ui/src/lib/speech-voice.test.ts` *(mới)*
- `packages/ui/src/lib/audio-playback-coordinator.ts` & `packages/ui/src/lib/audio-playback-coordinator.test.ts` *(mới)*
- `packages/ui/src/components/quiz/use-shadowing-speech.ts`
- `apps/web/src/components/vocab/vocab-word-row.tsx` & `apps/web/src/components/vocab/vocab-word-row.test.tsx`
- `apps/web/src/components/vocab/vocab-deck-editor.tsx` *(thêm `handleGenerateAudio`, `handleGenerateMissingAudio`, progress bar + nút Dừng, khóa chéo với bulk image, cập nhật `words` tại chỗ bảo toàn dòng `draft-*`, xử lý êm `409 AUDIO_ALREADY_EXISTS`)*
- `apps/web/src/main.tsx`
- `apps/student/src/lib/vocab-speech.ts` & `apps/student/src/lib/vocab-speech.test.ts`
- `apps/student/src/components/vocab/vocab-pronunciation-buttons.tsx` & `apps/student/src/components/vocab/vocab-pronunciation-buttons.test.tsx`
- `apps/student/src/components/vocab/prompt-listening-choice.tsx`
- `apps/student/src/main.tsx`
- `apps/admin/src/main.tsx`
- `apps/e2e/src/boot.ts` *(inject `createFakeVocabAudioGenerator()`, **không** bật `runInBackground` toàn cục)*
- `apps/e2e/specs/vocab-ai-audio-generate.spec.ts` *(mới — kiểm tạo/tạo lại/bulk/preview audio offline + kiểm student phát audio; **không** thêm vào `e2e:smoke` để giữ nguyên contract 7 spec trong `scripts/ci-workflow.test.mjs`)*

### Pitfall cần nhớ khi triển khai & hợp nhất

1. **Không** bật `runInBackground` toàn cục trong `apps/e2e/src/boot.ts` (làm hỏng test mail log sync của `emitNotifications`).
2. **Không** sửa danh sách 7 spec `e2e:smoke` trong `apps/e2e/package.json` (`scripts/ci-workflow.test.mjs` assert cứng đúng 7 spec).
3. Giữ nguyên `"/teacher/vocab"` trong `mediaNotice` của `mcp/vocab-tools.ts` (`mcp-vocab.test.ts:452`).
4. Ở `VocabWordRow`, luôn fetch preview audio với `cache: "no-store"` để nghe ngay giọng đọc vừa tạo lại (bỏ qua cache 24h của `proxyAllowedLibraryMedia`).

---

## 8. Chiến lược kiểm thử tuần tự (An toàn RAM VPS: `--concurrency=1`)

Tránh chạy song song nhiều tiến trình `turbo`/`vitest` trên VPS để ngăn lỗi `SIGKILL` hết RAM. Chạy tuần tự theo thứ tự sau:

```bash
# 1. Lint & format (read-only)
pnpm exec biome check .

# 2. Unit / integration tests tuần tự từng gói
pnpm --filter @teacher-os/api test -- src/lib/vieneu-vocab-audio.test.ts
pnpm --filter server test -- \
  src/lib/vocab/audio-generator.test.ts \
  src/lib/vocab/auto-audio.test.ts \
  src/lib/vocab/vocab-media.test.ts \
  src/routes/vocab-teacher.test.ts \
  src/routes/mcp-vocab.test.ts
pnpm --filter @teacher-os/db test -- src/seed/backfill-vocab-audio.test.ts
pnpm test:ci-workflow && pnpm test:topology-drift
pnpm --filter @teacher-os/ui test -- \
  src/lib/speech-voice.test.ts \
  src/lib/audio-playback-coordinator.test.ts
pnpm --filter web test -- src/components/vocab/vocab-word-row.test.tsx
pnpm --filter student test -- \
  src/lib/vocab-speech.test.ts \
  src/components/vocab/vocab-pronunciation-buttons.test.tsx

# 3. Typecheck & build tuần tự toàn workspace
pnpm turbo run check-types --concurrency=1
pnpm turbo run build --concurrency=1

# 4. Targeted E2E lẻ (port override tránh xung đột dev stack 8000..8005; KHÔNG chạy full E2E local theo AGENTS.md)
E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 \
  pnpm --filter e2e e2e \
  specs/vocab-ai-audio-generate.spec.ts \
  specs/vocab-srs.spec.ts \
  specs/vocab-csv-import.spec.ts \
  specs/vocab-ai-image-generate.spec.ts
```

> Full 6-shard E2E chỉ chạy trên GitHub Actions khi mở/cập nhật PR vào `main` và khi `deploy.yml` chạy production.

---

## 9. Câu hỏi đối chiếu nhanh với `ux-spec.md` của Linh

Cần đối chiếu 6 điểm sau ngay khi `plans/261222-vocab-vieneu-audio/ux-spec.md` hoàn tất để Đợt 2B bám thống nhất:

1. **Đồng bộ UI ngay sau khi tạo/import từ mới:** Auto-audio chạy nền (~1–2s/từ) nên khi `loadWords()` xong ngay sau save, dòng mới có thể tạm chưa hiện `"Đã có audio"`. UX có muốn polling nhẹ ngắn hạn hay để giáo viên bấm nút tạo lại/refresh? Khi bấm nút đơn lẻ gặp `409 AUDIO_ALREADY_EXISTS` (do auto-audio vừa hoàn tất), client nên tự `loadWords()` và báo nhẹ thay vì toast lỗi đỏ.
2. **Bố cục & khóa chéo 2 nút bulk trong `VocabDeckEditorDialog`:** Hiển thị song song `"Tạo giọng đọc (N từ thiếu)"` và `"Tạo ảnh AI (M từ thiếu)"` như thế nào ở 3 viewport (`1440×900`, `768×1024`, `375×812`)? Thống nhất khóa chéo (không chạy song song 2 batch bulk) và bộ `data-testid` (`vocab-generate-audio-${id}`, `vocab-editor-generate-all-audio-btn`, `vocab-bulk-audio-progress`, `vocab-bulk-audio-stop-btn`).
3. **Nút "Tạo lại giọng đọc" với audio upload thủ công:** Có gọi thẳng `force: true` như `"Tạo lại AI"` của ảnh minh họa hay cần dialog xác nhận khi ghi đè audio hiện có? *(Lưu ý: `vocab-word` không có cột provenance ở wire DTO; nếu UX muốn phân biệt cảnh báo thủ công vs VieNeu thì kiểm prefix `vieneu-` từ `row.audioKey` đã có sẵn trong `VocabTeacherWord`.)*
4. **Hành vi UI trên bộ từ `lang !== "en"`:** Server auto-audio bỏ qua deck khác tiếng Anh; UX nên ẩn/disable nút tạo giọng đọc kèm tooltip giải thích hay vẫn cho bấm?
5. **Thông điệp tiếng Việt chuẩn cho 5 mã lỗi VieNeu:** Chốt copy ngắn gọn, thân thiện cho `VOCAB_AUDIO_GEN_DISABLED` (503), `VOCAB_AUDIO_GEN_RATE_LIMITED` (429), `VOCAB_AUDIO_GEN_QUOTA_EXCEEDED` (429 hết token), `VOCAB_AUDIO_GEN_INVALID_INPUT` (422 từ không đọc được), và `VOCAB_AUDIO_GEN_TIMEOUT` (504).
6. **Kỳ vọng UX khi sửa text `word`:** Xác nhận toast/hint (nếu có) giải thích rằng từ dùng giọng VieNeu sẽ tự cập nhật âm thanh nền, còn từ dùng file thu âm thủ công sẽ được giữ nguyên cho tới khi giáo viên chủ động tạo lại hoặc tải file mới.
