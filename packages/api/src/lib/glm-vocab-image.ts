import { VOCAB_ERROR_CODES, type VocabErrorCode } from "../contracts";
import {
	matchesVocabImageMagic,
	VOCAB_IMAGE_MAX_BYTES,
	type VocabImageMime,
} from "./vocab-media";

export const GLM_IMAGE_DEFAULT_BASE_URL = "https://api.z.ai/api/paas/v4";
export const GLM_IMAGE_DEFAULT_MODEL = "glm-image";
export const GLM_IMAGE_DEFAULT_SIZE = "1280x1280";
export const GLM_IMAGE_DEFAULT_QUALITY = "hd";
export const GLM_IMAGE_TIMEOUT_MS = 90_000;
export const GLM_IMAGE_DOWNLOAD_TIMEOUT_MS = 20_000;
export const GLM_IMAGE_DOWNLOAD_RETRY_DELAYS_MS = [
	1_500, 3_000, 5_000,
] as const;

const MAX_IMAGE_REDIRECT_HOPS = 3;
const VOCAB_IMAGE_MAGIC_CANDIDATES: readonly VocabImageMime[] = [
	"image/png",
	"image/jpeg",
	"image/webp",
];
const DISALLOWED_ACTIVE_IMAGE_MIMES = new Set([
	"image/svg+xml",
	"text/html",
	"application/xhtml+xml",
	"text/javascript",
	"application/javascript",
]);
// MIME thực sự nguy hiểm — từ chối ngay không retry; HTML/XML/text 200 từ CDN
// thường là trang stub khi file đang lan truyền và sẽ được retry có giới hạn.
const HARD_DISALLOWED_ACTIVE_MIMES = new Set([
	"image/svg+xml",
	"text/javascript",
	"application/javascript",
]);
const RETRYABLE_DOWNLOAD_HTTP_STATUSES = new Set([
	404, 408, 429, 500, 502, 503, 504,
]);
const RETRY_AFTER_MAX_MS = 120_000;

export type GlmImageQuality = "hd" | "standard";

export interface VocabImagePromptInput {
	word: string;
	entryType?: "word" | "chunk";
	pos?: string | null;
	translation?: string | null;
	example?: string | null;
	topic?: string | null;
}

export interface GlmVocabImageOptions {
	apiKey: string;
	baseUrl?: string;
	model?: string;
	size?: string;
	quality?: GlmImageQuality;
	watermarkEnabled?: boolean;
	timeoutMs?: number;
	downloadTimeoutMs?: number;
	downloadRetryDelaysMs?: readonly number[];
	enableContentBlockFallback?: boolean;
	maxBytes?: number;
	fetchImpl?: typeof fetch;
	signal?: AbortSignal;
}

export interface GlmVocabImageResult {
	bytes: Uint8Array;
	contentType: VocabImageMime;
	prompt: string;
}

export class GlmVocabImageError extends Error {
	readonly code: VocabErrorCode;
	readonly status?: number;
	readonly retryAfterMs?: number;

	constructor(
		code: VocabErrorCode,
		message: string,
		status?: number,
		retryAfterMs?: number,
	) {
		super(message);
		this.name = "GlmVocabImageError";
		this.code = code;
		this.status = status;
		this.retryAfterMs = retryAfterMs;
	}
}

export function truncateClean(
	raw: string | null | undefined,
	maxChars: number,
): string {
	if (!raw) return "";
	const compact = raw.replace(/\s+/g, " ").trim();
	if (compact.length <= maxChars) return compact;
	return `${compact.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

/**
 * Xây dựng prompt tạo ảnh minh họa cho thẻ từ vựng (#1171):
 * tận dụng nghĩa tiếng Việt, từ loại, câu ví dụ và chủ đề để phân biệt từ đa nghĩa/chunk,
 * giữ phong cách minh họa editorial phẳng, sạch và cấm tuyệt đối chữ/watermark.
 */
export function buildVocabIllustrationPrompt(
	input: VocabImagePromptInput,
): string {
	const cleanWord = truncateClean(input.word, 120) || "vocabulary concept";
	const cleanTranslation = truncateClean(input.translation, 160);
	const cleanPos = truncateClean(input.pos, 40);
	const cleanExample = truncateClean(input.example, 240);
	const cleanTopic = truncateClean(input.topic, 100);
	const kindLabel =
		input.entryType === "chunk" ? "English phrase/collocation" : "English word";

	const conceptParts = [`${kindLabel}: "${cleanWord}"`];
	if (cleanPos) {
		conceptParts.push(`part of speech: ${cleanPos}`);
	}
	if (cleanTranslation) {
		conceptParts.push(`Vietnamese meaning: "${cleanTranslation}"`);
	}
	if (cleanTopic) {
		conceptParts.push(`learning topic: ${cleanTopic}`);
	}

	const lines = [
		`Create a clear, single-concept educational flashcard illustration representing the meaning of the ${conceptParts.join(", ")}.`,
		cleanExample
			? `Visual scene context inspired by this example sentence: "${cleanExample}".`
			: "",
		"Visual style: clean modern flat vector / editorial illustration, centered clear subject, warm approachable educational palette, uncluttered soft neutral light background, easy to recognize at thumbnail size.",
		"Strict negative rules: NO text, NO letters, NO words, NO numbers, NO labels, NO speech bubbles, NO captions, NO watermarks, NO logos, NO signatures.",
	];

	return lines.filter((line) => line.length > 0).join(" ");
}

/**
 * Prompt tiếng Anh tối giản dự phòng khi prompt đầy đủ bị bộ lọc GLM (1301) chặn nhầm.
 */
export function buildSafeFallbackVocabPrompt(
	input: VocabImagePromptInput,
): string {
	const cleanWord = truncateClean(input.word, 120) || "vocabulary concept";
	return `Create a clean, minimalist flat vector educational illustration depicting the everyday English concept "${cleanWord}" on a soft light neutral background, friendly textbook style, without any text or logos.`;
}

/**
 * Chuẩn hóa kích thước ảnh cho GLM Image API (512..2048px, chia hết cho 32).
 */
export function parseGlmImageSize(
	raw?: string | null,
	defaultSize: string = GLM_IMAGE_DEFAULT_SIZE,
): string {
	const trimmed = raw?.trim() ?? "";
	const match = /^(\d+)x(\d+)$/i.exec(trimmed);
	if (!match) return defaultSize;
	const width = Number.parseInt(match[1] ?? "", 10);
	const height = Number.parseInt(match[2] ?? "", 10);
	if (
		!Number.isInteger(width) ||
		!Number.isInteger(height) ||
		width < 512 ||
		width > 2048 ||
		height < 512 ||
		height > 2048 ||
		width % 32 !== 0 ||
		height % 32 !== 0
	) {
		return defaultSize;
	}
	return `${width}x${height}`;
}

export function parseGlmImageQuality(raw?: string | null): GlmImageQuality {
	return raw?.trim().toLowerCase() === "standard"
		? "standard"
		: GLM_IMAGE_DEFAULT_QUALITY;
}

export function parseGlmWatermarkEnv(
	raw: string | undefined,
): boolean | undefined {
	const normalized = raw?.trim().toLowerCase();
	if (normalized === "true") return true;
	if (normalized === "false") return false;
	return undefined;
}

function isDisallowedIpv4Octets(octets: readonly number[]): boolean {
	if (octets.length !== 4) return true;
	const [a, b] = octets as [number, number, number, number];
	if (a === 0) return true; // 0.0.0.0/8
	if (a === 10) return true; // 10.0.0.0/8
	if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
	if (a === 127) return true; // 127.0.0.0/8 loopback
	if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
	if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
	if (a === 192 && b === 0) return true; // 192.0.0.0/24
	if (a === 192 && b === 168) return true; // 192.168.0.0/16
	if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
	if (a >= 224) return true; // multicast + reserved
	return false;
}

function parseDottedIpv4(host: string): number[] | null {
	const parts = host.split(".");
	if (parts.length !== 4) return null;
	const octets: number[] = [];
	for (const part of parts) {
		if (!/^\d{1,3}$/.test(part)) return null;
		const val = Number.parseInt(part, 10);
		if (val < 0 || val > 255) return null;
		octets.push(val);
	}
	return octets;
}

function isDisallowedIpv6Host(host: string): boolean {
	const bare = host.replace(/^\[|\]$/g, "").toLowerCase();
	if (!bare) return true;
	if (bare.startsWith("::ffff:")) {
		const mapped = bare.slice("::ffff:".length);
		const dotted = parseDottedIpv4(mapped);
		if (dotted) {
			return isDisallowedIpv4Octets(dotted);
		}
		const hexPair = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
		if (hexPair) {
			const hi = Number.parseInt(hexPair[1] ?? "0", 16);
			const lo = Number.parseInt(hexPair[2] ?? "0", 16);
			return isDisallowedIpv4Octets([
				(hi >> 8) & 0xff,
				hi & 0xff,
				(lo >> 8) & 0xff,
				lo & 0xff,
			]);
		}
		return true;
	}
	// Chỉ cho phép global unicast 2000::/3 (chặn ::, ::1, ::/96, 64:ff9b::/96, 100::/64, fc00::/7, fe80::/10, fec0::/10, ff00::/8).
	const firstGroupMatch = /^([0-9a-f]{1,4}):/.exec(bare);
	if (!firstGroupMatch) return true;
	const firstGroup = Number.parseInt(firstGroupMatch[1] ?? "", 16);
	if (
		!Number.isFinite(firstGroup) ||
		firstGroup < 0x2000 ||
		firstGroup > 0x3fff
	) {
		return true;
	}
	// Chặn documentation range 2001:db8::/32
	if (/^2001:0?db8:/.test(bare)) {
		return true;
	}
	return false;
}

/**
 * Chặn SSRF cho URL ảnh trả về từ GLM API:
 * - Bắt buộc `https:`, không có username/password.
 * - Chặn localhost, `.local`, `.internal`, IPv4 private/loopback/link-local/metadata và IPv6 nội bộ.
 */
export function assertSafeGeneratedImageUrl(rawUrl: string): URL {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl);
	} catch {
		throw new GlmVocabImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
			"Generated image URL is malformed",
		);
	}
	if (parsed.protocol !== "https:") {
		throw new GlmVocabImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
			"Generated image URL must use HTTPS",
		);
	}
	if (parsed.username || parsed.password) {
		throw new GlmVocabImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
			"Generated image URL must not contain credentials",
		);
	}
	const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
	if (
		!host ||
		host === "localhost" ||
		host.endsWith(".localhost") ||
		host.endsWith(".local") ||
		host.endsWith(".internal")
	) {
		throw new GlmVocabImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
			"Generated image URL points to a disallowed local host",
		);
	}

	const ipv4 = parseDottedIpv4(host);
	if (ipv4) {
		if (isDisallowedIpv4Octets(ipv4)) {
			throw new GlmVocabImageError(
				VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
				"Generated image URL points to a disallowed IPv4 range",
			);
		}
		return parsed;
	}

	if (host.includes(":") || host.startsWith("[")) {
		if (isDisallowedIpv6Host(host)) {
			throw new GlmVocabImageError(
				VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
				"Generated image URL points to a disallowed IPv6 range",
			);
		}
		return parsed;
	}

	if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) {
		throw new GlmVocabImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
			"Generated image URL uses disallowed numeric host",
		);
	}

	return parsed;
}

/**
 * Xác định MIME ảnh PNG/JPEG/WEBP dựa vào chữ ký nhị phân (magic bytes).
 * Chặn MIME chủ động nguy hiểm (`image/svg+xml`, `text/html`, JS), còn CDN trả
 * `binary/octet-stream` hoặc lệch `image/png` vs `image/jpeg` vẫn nhận theo magic bytes.
 */
export function detectVocabImageMime(
	bytes: Uint8Array,
	rawContentType?: string | null,
): VocabImageMime | null {
	if (bytes.byteLength === 0) return null;
	const head = bytes.subarray(0, Math.min(64, bytes.byteLength));
	const trimmedType = rawContentType?.split(";")[0]?.trim().toLowerCase() ?? "";

	if (trimmedType && DISALLOWED_ACTIVE_IMAGE_MIMES.has(trimmedType)) {
		return null;
	}

	for (const candidate of VOCAB_IMAGE_MAGIC_CANDIDATES) {
		if (matchesVocabImageMagic(candidate, head)) {
			return candidate;
		}
	}
	return null;
}

export function formatMagicHexPrefix(bytes: Uint8Array): string {
	return Array.from(bytes.subarray(0, Math.min(8, bytes.byteLength)), (b) =>
		b.toString(16).padStart(2, "0"),
	).join(" ");
}

export function decodeBase64ToBytes(b64: string): Uint8Array {
	const cleaned = b64.replace(/^data:[^;]+;base64,/i, "").replace(/\s+/g, "");
	if (!cleaned) {
		throw new GlmVocabImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
			"Generated image base64 payload is empty",
		);
	}
	let binary: string;
	try {
		binary = atob(cleaned);
	} catch {
		throw new GlmVocabImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
			"Generated image base64 payload is invalid",
		);
	}
	const out = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i += 1) {
		out[i] = binary.charCodeAt(i);
	}
	return out;
}

function redactKey(text: string, apiKey: string): string {
	if (!apiKey) return text;
	return text.split(apiKey).join("[REDACTED]");
}

export function redactUrlQuery(text: string): string {
	return text.replace(/\?[^\s"'<>)]+/g, "?[REDACTED]");
}

function parseRetryAfterMs(rawHeader: string | null): number | undefined {
	const trimmed = rawHeader?.trim();
	if (!trimmed) return undefined;
	if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
		const seconds = Number.parseFloat(trimmed);
		if (!Number.isFinite(seconds)) return undefined;
		return Math.min(
			RETRY_AFTER_MAX_MS,
			Math.max(0, Math.round(seconds * 1000)),
		);
	}
	const parsedDateMs = Date.parse(trimmed);
	if (!Number.isFinite(parsedDateMs)) return undefined;
	const deltaMs = parsedDateMs - Date.now();
	return Math.min(RETRY_AFTER_MAX_MS, Math.max(0, Math.round(deltaMs)));
}

function classifyGlmError(
	status: number,
	rawBody: string,
	apiKey: string,
	retryAfterHeader?: string | null,
): GlmVocabImageError {
	let codeStr = "";
	let message = "";
	try {
		const parsed = JSON.parse(rawBody) as {
			error?: { code?: string | number; message?: string };
			code?: string | number;
			message?: string;
		};
		codeStr = String(parsed.error?.code ?? parsed.code ?? "").toLowerCase();
		message = String(parsed.error?.message ?? parsed.message ?? "");
	} catch {
		message = rawBody.slice(0, 200);
	}

	const combined = `${codeStr} ${message}`.toLowerCase();
	const safeMessage = redactKey(
		message.trim() || `GLM API HTTP ${status}`,
		apiKey,
	).slice(0, 240);
	const retryAfterMs =
		status === 429 || status === 503
			? parseRetryAfterMs(retryAfterHeader ?? null)
			: undefined;

	if (
		status === 429 ||
		codeStr === "1113" ||
		codeStr === "1302" ||
		codeStr === "1303" ||
		/rate.?limit|too many requests|quota/i.test(combined)
	) {
		return new GlmVocabImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED,
			`GLM rate limit (${status}): ${safeMessage}`,
			status,
			retryAfterMs,
		);
	}

	if (
		codeStr === "1301" ||
		/content.?filter|sensitive|safety|policy|blocked|unsafe/i.test(combined)
	) {
		return new GlmVocabImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_CONTENT_BLOCKED,
			`GLM content blocked (${status}): ${safeMessage}`,
			status,
		);
	}

	return new GlmVocabImageError(
		VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
		`GLM image generation failed (${status}): ${safeMessage}`,
		status,
		retryAfterMs,
	);
}

function linkTimeoutSignal(
	timeoutMs: number,
	callerSignal?: AbortSignal,
): {
	signal: AbortSignal;
	didTimeout: () => boolean;
	cleanup: () => void;
} {
	const controller = new AbortController();
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		controller.abort(new DOMException("GLM request timed out", "TimeoutError"));
	}, timeoutMs);

	const onCallerAbort = () => {
		controller.abort(callerSignal?.reason);
	};
	if (callerSignal) {
		if (callerSignal.aborted) {
			controller.abort(callerSignal.reason);
		} else {
			callerSignal.addEventListener("abort", onCallerAbort, { once: true });
		}
	}

	return {
		signal: controller.signal,
		didTimeout: () => timedOut,
		cleanup: () => {
			clearTimeout(timer);
			callerSignal?.removeEventListener("abort", onCallerAbort);
		},
	};
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
	if (ms <= 0) {
		return signal?.aborted
			? Promise.reject(signal.reason ?? new Error("aborted"))
			: Promise.resolve();
	}
	if (signal?.aborted) {
		return Promise.reject(signal.reason ?? new Error("aborted"));
	}
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal?.reason ?? new Error("aborted"));
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

function getSafeHostForLog(rawUrl: string): string {
	try {
		return new URL(rawUrl).hostname || "unknown";
	} catch {
		return "unknown";
	}
}

class RetryableDownloadError extends Error {
	readonly underlying: GlmVocabImageError;
	constructor(underlying: GlmVocabImageError) {
		super(underlying.message);
		this.underlying = underlying;
	}
}

function invokeFetch(
	fetchImpl: typeof fetch | undefined,
	input: Parameters<typeof fetch>[0],
	init?: Parameters<typeof fetch>[1],
): ReturnType<typeof fetch> {
	// Gọi trực tiếp qua globalThis.fetch để giữ receiver `this === globalThis` trên Cloudflare Workers.
	if (!fetchImpl || fetchImpl === globalThis.fetch) {
		return globalThis.fetch(input, init);
	}
	return fetchImpl(input, init);
}

async function downloadGeneratedImageAttempt(opts: {
	url: string;
	maxBytes: number;
	timeoutMs: number;
	fetchImpl?: typeof fetch;
	callerSignal?: AbortSignal;
	bypassCdnCache: boolean;
}): Promise<{ bytes: Uint8Array; contentType: VocabImageMime }> {
	let currentUrl = opts.url;
	const timeout = linkTimeoutSignal(opts.timeoutMs, opts.callerSignal);

	try {
		let finalResponse: Response | null = null;
		for (let hop = 0; hop <= MAX_IMAGE_REDIRECT_HOPS; hop += 1) {
			const init: RequestInit = {
				method: "GET",
				redirect: "manual",
				signal: timeout.signal,
			};
			if (opts.bypassCdnCache) {
				init.headers = { "Cache-Control": "no-cache" };
			}
			const res = await invokeFetch(opts.fetchImpl, currentUrl, init);

			if (res.status >= 300 && res.status < 400) {
				await res.body?.cancel().catch(() => undefined);
				const location = res.headers.get("location");
				if (!location || hop === MAX_IMAGE_REDIRECT_HOPS) {
					throw new GlmVocabImageError(
						VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
						"Generated image download exceeded redirect limit",
					);
				}
				const nextResolved = new URL(location, currentUrl).toString();
				currentUrl = assertSafeGeneratedImageUrl(nextResolved).toString();
				continue;
			}

			finalResponse = res;
			break;
		}

		if (!finalResponse?.ok) {
			const status = finalResponse?.status;
			const ct =
				finalResponse?.headers.get("content-type")?.split(";")[0]?.trim() ||
				"none";
			const safeHost = getSafeHostForLog(currentUrl);
			await finalResponse?.body?.cancel().catch(() => undefined);
			const err = new GlmVocabImageError(
				VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
				`Generated image download failed (${status ?? "no response"}, host=${safeHost}, contentType=${ct})`,
				status,
			);
			if (!status || RETRYABLE_DOWNLOAD_HTTP_STATUSES.has(status)) {
				throw new RetryableDownloadError(err);
			}
			throw err;
		}

		if (finalResponse.url) {
			assertSafeGeneratedImageUrl(finalResponse.url);
		}

		const contentLength = finalResponse.headers.get("content-length");
		if (contentLength) {
			const declared = Number.parseInt(contentLength, 10);
			if (Number.isFinite(declared) && declared > opts.maxBytes) {
				await finalResponse.body?.cancel().catch(() => undefined);
				throw new GlmVocabImageError(
					VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
					`Generated image exceeds ${opts.maxBytes} bytes limit`,
				);
			}
		}

		let bytes: Uint8Array;
		if (finalResponse.body) {
			const reader = finalResponse.body.getReader();
			const chunks: Uint8Array[] = [];
			let total = 0;
			try {
				while (true) {
					if (timeout.didTimeout()) {
						await reader.cancel("timeout").catch(() => undefined);
						throw new RetryableDownloadError(
							new GlmVocabImageError(
								VOCAB_ERROR_CODES.IMAGE_GEN_TIMEOUT,
								"Timed out while downloading generated image",
							),
						);
					}
					if (opts.callerSignal?.aborted) {
						await reader.cancel("aborted").catch(() => undefined);
						throw opts.callerSignal.reason ?? new Error("aborted");
					}
					const { done, value } = await reader.read();
					if (timeout.didTimeout()) {
						if (!done) await reader.cancel("timeout").catch(() => undefined);
						throw new RetryableDownloadError(
							new GlmVocabImageError(
								VOCAB_ERROR_CODES.IMAGE_GEN_TIMEOUT,
								"Timed out while downloading generated image",
							),
						);
					}
					if (opts.callerSignal?.aborted) {
						if (!done) await reader.cancel("aborted").catch(() => undefined);
						throw opts.callerSignal.reason ?? new Error("aborted");
					}
					if (done) break;
					if (value && value.byteLength > 0) {
						total += value.byteLength;
						if (total > opts.maxBytes) {
							await reader.cancel("payload too large").catch(() => undefined);
							throw new GlmVocabImageError(
								VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
								`Generated image exceeds ${opts.maxBytes} bytes limit`,
							);
						}
						chunks.push(value);
					}
				}
			} finally {
				reader.releaseLock();
			}
			bytes = new Uint8Array(total);
			let offset = 0;
			for (const chunk of chunks) {
				bytes.set(chunk, offset);
				offset += chunk.byteLength;
			}
		} else {
			bytes = new Uint8Array(await finalResponse.arrayBuffer());
		}
		if (bytes.byteLength === 0) {
			throw new RetryableDownloadError(
				new GlmVocabImageError(
					VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
					"Generated image size 0 is invalid",
				),
			);
		}
		if (bytes.byteLength > opts.maxBytes) {
			throw new GlmVocabImageError(
				VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
				`Generated image size ${bytes.byteLength} exceeds ${opts.maxBytes} bytes limit`,
			);
		}

		const rawContentType = finalResponse.headers.get("content-type");
		const contentType = detectVocabImageMime(bytes, rawContentType);
		if (!contentType) {
			const trimmedType =
				rawContentType?.split(";")[0]?.trim().toLowerCase() ?? "";
			const ctLabel = trimmedType || "none";
			const err = new GlmVocabImageError(
				VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
				`Generated image content type or magic bytes are unsupported (contentType=${ctLabel}, bytes=${bytes.byteLength}, magic=${formatMagicHexPrefix(bytes)})`,
			);
			if (HARD_DISALLOWED_ACTIVE_MIMES.has(trimmedType)) {
				throw err;
			}
			throw new RetryableDownloadError(err);
		}

		return { bytes, contentType };
	} catch (error) {
		if (error instanceof RetryableDownloadError) throw error;
		if (error instanceof GlmVocabImageError) throw error;
		if (timeout.didTimeout()) {
			throw new RetryableDownloadError(
				new GlmVocabImageError(
					VOCAB_ERROR_CODES.IMAGE_GEN_TIMEOUT,
					"Timed out while downloading generated image",
				),
			);
		}
		if (opts.callerSignal?.aborted) {
			throw error;
		}
		const safeHost = getSafeHostForLog(currentUrl);
		const rawMsg = error instanceof Error ? error.message : String(error);
		const detail =
			truncateClean(redactUrlQuery(rawMsg), 180) || "unknown error";
		throw new RetryableDownloadError(
			new GlmVocabImageError(
				VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
				`Failed to download generated image (host=${safeHost}): ${detail}`,
			),
		);
	} finally {
		timeout.cleanup();
	}
}

async function downloadGeneratedImage(opts: {
	url: string;
	maxBytes: number;
	timeoutMs: number;
	retryDelaysMs: readonly number[];
	fetchImpl?: typeof fetch;
	callerSignal?: AbortSignal;
}): Promise<{ bytes: Uint8Array; contentType: VocabImageMime }> {
	// Xác thực URL upfront nhưng giữ nguyên raw URL string cho hop 0 (tránh làm lệch chữ ký presigned nếu có).
	assertSafeGeneratedImageUrl(opts.url);

	for (let attempt = 0; attempt <= opts.retryDelaysMs.length; attempt += 1) {
		try {
			return await downloadGeneratedImageAttempt({
				url: opts.url,
				maxBytes: opts.maxBytes,
				timeoutMs: opts.timeoutMs,
				fetchImpl: opts.fetchImpl,
				callerSignal: opts.callerSignal,
				bypassCdnCache: attempt > 0,
			});
		} catch (error) {
			if (error instanceof RetryableDownloadError) {
				if (
					attempt < opts.retryDelaysMs.length &&
					!opts.callerSignal?.aborted
				) {
					await sleepWithSignal(
						opts.retryDelaysMs[attempt] ?? 0,
						opts.callerSignal,
					);
					continue;
				}
				throw error.underlying;
			}
			throw error;
		}
	}

	throw new GlmVocabImageError(
		VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
		"Failed to download generated image",
	);
}

async function requestGlmImageForPrompt(opts: {
	apiKey: string;
	baseUrl: string;
	model: string;
	prompt: string;
	size: string;
	quality: GlmImageQuality;
	watermarkEnabled?: boolean;
	timeoutMs: number;
	downloadTimeoutMs: number;
	downloadRetryDelaysMs: readonly number[];
	maxBytes: number;
	fetchImpl?: typeof fetch;
	signal?: AbortSignal;
}): Promise<GlmVocabImageResult> {
	const payload: Record<string, unknown> = {
		model: opts.model,
		prompt: opts.prompt,
		size: opts.size,
		quality: opts.quality,
	};
	if (typeof opts.watermarkEnabled === "boolean") {
		payload.watermark_enabled = opts.watermarkEnabled;
	}

	const timeout = linkTimeoutSignal(opts.timeoutMs, opts.signal);

	let rawText: string;
	let responseStatus: number;
	let responseOk: boolean;
	let retryAfterHeader: string | null;
	try {
		const res = await invokeFetch(
			opts.fetchImpl,
			`${opts.baseUrl}/images/generations`,
			{
				method: "POST",
				headers: {
					Authorization: `Bearer ${opts.apiKey}`,
					"Content-Type": "application/json",
				},
				body: JSON.stringify(payload),
				signal: timeout.signal,
			},
		);
		responseStatus = res.status;
		responseOk = res.ok;
		retryAfterHeader = res.headers.get("retry-after");
		rawText = await res.text();
	} catch (error) {
		if (timeout.didTimeout()) {
			throw new GlmVocabImageError(
				VOCAB_ERROR_CODES.IMAGE_GEN_TIMEOUT,
				"GLM image generation request timed out",
			);
		}
		if (opts.signal?.aborted) {
			throw error;
		}
		const rawMsg = error instanceof Error ? error.message : String(error);
		throw new GlmVocabImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
			redactKey(`GLM network error: ${rawMsg}`, opts.apiKey),
		);
	} finally {
		timeout.cleanup();
	}

	if (!responseOk) {
		throw classifyGlmError(
			responseStatus,
			rawText,
			opts.apiKey,
			retryAfterHeader,
		);
	}

	let parsed: {
		error?: { code?: string | number; message?: string };
		data?: Array<{ url?: string; b64_json?: string }>;
	};
	try {
		parsed = JSON.parse(rawText) as typeof parsed;
	} catch {
		throw new GlmVocabImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
			"GLM API returned invalid JSON",
		);
	}

	if (parsed.error) {
		throw classifyGlmError(
			responseStatus,
			rawText,
			opts.apiKey,
			retryAfterHeader,
		);
	}

	const first = parsed.data?.[0];
	if (!first) {
		throw new GlmVocabImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
			"GLM API returned empty data array",
		);
	}

	if (typeof first.b64_json === "string" && first.b64_json.trim().length > 0) {
		const bytes = decodeBase64ToBytes(first.b64_json);
		if (bytes.byteLength === 0 || bytes.byteLength > opts.maxBytes) {
			throw new GlmVocabImageError(
				VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
				`Generated base64 image size ${bytes.byteLength} is invalid`,
			);
		}
		const contentType = detectVocabImageMime(bytes, null);
		if (!contentType) {
			throw new GlmVocabImageError(
				VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
				`Generated base64 image has unsupported magic bytes (bytes=${bytes.byteLength}, magic=${formatMagicHexPrefix(bytes)})`,
			);
		}
		return { bytes, contentType, prompt: opts.prompt };
	}

	if (typeof first.url === "string" && first.url.trim().length > 0) {
		const downloaded = await downloadGeneratedImage({
			url: first.url.trim(),
			maxBytes: opts.maxBytes,
			timeoutMs: opts.downloadTimeoutMs,
			retryDelaysMs: opts.downloadRetryDelaysMs,
			fetchImpl: opts.fetchImpl,
			callerSignal: opts.signal,
		});
		return {
			bytes: downloaded.bytes,
			contentType: downloaded.contentType,
			prompt: opts.prompt,
		};
	}

	throw new GlmVocabImageError(
		VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
		"GLM API response item contains neither url nor b64_json",
	);
}

/**
 * Helper dùng chung để gọi GLM Image API với prompt chính, tuỳ chọn fallback
 * an toàn khi gặp mã 1301 content block, tải ảnh kèm chống SSRF + retry CDN
 * và xác thực magic bytes PNG/JPEG/WEBP.
 */
export async function executeGlmImageGeneration(params: {
	primaryPrompt: string;
	fallbackPrompt?: string;
	options: GlmVocabImageOptions;
	defaultSize?: string;
}): Promise<GlmVocabImageResult> {
	const { options } = params;
	const apiKey = options.apiKey.trim();
	if (!apiKey) {
		throw new GlmVocabImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_DISABLED,
			"GLM_API_KEY is not configured",
		);
	}

	const baseUrl = (
		options.baseUrl?.trim() || GLM_IMAGE_DEFAULT_BASE_URL
	).replace(/\/+$/, "");
	const model = options.model?.trim() || GLM_IMAGE_DEFAULT_MODEL;
	const size = parseGlmImageSize(
		options.size,
		params.defaultSize ?? GLM_IMAGE_DEFAULT_SIZE,
	);
	const quality: GlmImageQuality =
		options.quality === "standard" ? "standard" : GLM_IMAGE_DEFAULT_QUALITY;
	const maxBytes = options.maxBytes ?? VOCAB_IMAGE_MAX_BYTES;
	const timeoutMs = options.timeoutMs ?? GLM_IMAGE_TIMEOUT_MS;
	const downloadTimeoutMs =
		options.downloadTimeoutMs ?? GLM_IMAGE_DOWNLOAD_TIMEOUT_MS;
	const downloadRetryDelaysMs =
		options.downloadRetryDelaysMs ?? GLM_IMAGE_DOWNLOAD_RETRY_DELAYS_MS;

	try {
		return await requestGlmImageForPrompt({
			apiKey,
			baseUrl,
			model,
			prompt: params.primaryPrompt,
			size,
			quality,
			watermarkEnabled: options.watermarkEnabled,
			timeoutMs,
			downloadTimeoutMs,
			downloadRetryDelaysMs,
			maxBytes,
			fetchImpl: options.fetchImpl,
			signal: options.signal,
		});
	} catch (error) {
		if (
			error instanceof GlmVocabImageError &&
			error.code === VOCAB_ERROR_CODES.IMAGE_GEN_CONTENT_BLOCKED &&
			options.enableContentBlockFallback !== false &&
			params.fallbackPrompt &&
			params.fallbackPrompt !== params.primaryPrompt &&
			!options.signal?.aborted
		) {
			return await requestGlmImageForPrompt({
				apiKey,
				baseUrl,
				model,
				prompt: params.fallbackPrompt,
				size,
				quality,
				watermarkEnabled: options.watermarkEnabled,
				timeoutMs,
				downloadTimeoutMs,
				downloadRetryDelaysMs,
				maxBytes,
				fetchImpl: options.fetchImpl,
				signal: options.signal,
			});
		}
		throw error;
	}
}

/**
 * Gọi GLM Image API (`POST /images/generations`), tải ngay ảnh tạm thời về bộ nhớ
 * (có retry khi CDN trả 404 lan truyền chậm) và xác thực định dạng PNG/JPEG/WEBP + giới hạn dung lượng để lưu vĩnh viễn lên R2.
 */
export async function generateGlmVocabImage(
	input: VocabImagePromptInput,
	options: GlmVocabImageOptions,
): Promise<GlmVocabImageResult> {
	return executeGlmImageGeneration({
		primaryPrompt: buildVocabIllustrationPrompt(input),
		fallbackPrompt: buildSafeFallbackVocabPrompt(input),
		options,
		defaultSize: GLM_IMAGE_DEFAULT_SIZE,
	});
}
