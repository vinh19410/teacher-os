import { VOCAB_ERROR_CODES, type VocabErrorCode } from "../contracts";
import { matchesLibraryAudioMagic } from "./media-magic";

export const VIENEU_TTS_DEFAULT_BASE_URL = "https://api.vieneu.io/api/v1";
export const VIENEU_TTS_DEFAULT_MODEL = "vieneu-v4";
export const VIENEU_TTS_DEFAULT_VOICE = "michael";
export const VIENEU_TTS_RESPONSE_FORMAT = "mp3";
export const VIENEU_TTS_TIMEOUT_MS = 20_000;
export const VIENEU_AUDIO_MAX_BYTES = 5 * 1024 * 1024;
export const VIENEU_SPEECH_MAX_CHARS = 240;

const RETRY_AFTER_MAX_MS = 120_000;
const EPOCH_SECONDS_THRESHOLD = 1_000_000_000;

const ACCEPTED_AUDIO_MIMES = new Set([
	"",
	"audio/mpeg",
	"audio/mp3",
	"application/octet-stream",
]);

const HARD_DISALLOWED_MIMES = new Set([
	"text/html",
	"application/xhtml+xml",
	"application/json",
	"image/svg+xml",
	"text/javascript",
	"application/javascript",
	"text/plain",
]);

const ANNOTATION_LABELS = new Set([
	"n",
	"v",
	"adj",
	"adv",
	"prep",
	"conj",
	"pron",
	"det",
	"num",
	"phr",
	"phr v",
	"idiom",
	"collocation",
	"us",
	"uk",
	"bre",
	"ame",
	"formal",
	"informal",
	"slang",
	"spoken",
	"written",
	"countable",
	"uncountable",
	"plural",
	"singular",
	"c",
	"u",
	"t",
	"i",
]);

const QUOTA_ERROR_RE = /insufficient|quota|balance|credit|out of tokens/i;
const CONTROL_AND_FORMAT_RE = /[\p{Cc}\p{Cf}]/gu;
const HAS_ALNUM_RE = /[\p{L}\p{N}]/u;
const STRUCTURAL_PLUS_TOKEN_RE =
	/^(?:to[\s-]+v0?|v(?:[-_]?ing|[-_]?ed|[0-3])?|np|n|o|adj\.?|adv\.?|clause|\.{2,}|…|_{2,})$/i;

const VOCAB_AUDIO_KEY_PREFIX_RE = /^vocab\/[^/]+\/[^/]+\/(.+)$/;
const STANDARD_UUID_FILE_RE =
	/^vieneu-([a-z0-9]+(?:-[a-z0-9]+)*)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp3$/i;
const SHORT_ID_FILE_RE =
	/^vieneu-([a-z0-9]+(?:-[a-z0-9]+)*?)-[0-9a-f]{8,}\.mp3$/i;
const KEY_SUFFIX_TAIL_RE = /^[0-9a-f][0-9a-f-]{7,}\.mp3$/i;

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

export function isEnglishDeckLang(lang?: string | null): boolean {
	const normalized = lang?.trim().toLowerCase() ?? "";
	return (
		normalized.length === 0 ||
		normalized === "en" ||
		normalized.startsWith("en-")
	);
}

export function normalizeVieneuVoiceSlug(voice?: string | null): string {
	const normalized = (voice ?? "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return normalized || VIENEU_TTS_DEFAULT_VOICE;
}

export function buildVieneuVocabAudioKey(params: {
	orgId: string;
	wordId: string;
	voiceSlug: string;
	uuid?: string;
}): string {
	const slug = normalizeVieneuVoiceSlug(params.voiceSlug);
	const suffix = params.uuid?.trim() || crypto.randomUUID();
	return `vocab/${params.orgId}/${params.wordId}/vieneu-${slug}-${suffix}.mp3`;
}

export function isVieneuAudioKey(
	key: string | null | undefined,
	voiceSlug?: string,
): boolean {
	if (typeof key !== "string") return false;
	const match = VOCAB_AUDIO_KEY_PREFIX_RE.exec(key);
	const fileName = match?.[1];
	if (!fileName) return false;

	if (voiceSlug !== undefined) {
		const expectedSlug = normalizeVieneuVoiceSlug(voiceSlug);
		const prefix = `vieneu-${expectedSlug}-`;
		const lower = fileName.toLowerCase();
		if (!lower.startsWith(prefix)) return false;
		const rest = fileName.slice(prefix.length);
		return (
			KEY_SUFFIX_TAIL_RE.test(rest) && !rest.toLowerCase().endsWith("-.mp3")
		);
	}

	return (
		STANDARD_UUID_FILE_RE.test(fileName) || SHORT_ID_FILE_RE.test(fileName)
	);
}

function isAnnotationGroupContent(content: string): boolean {
	const trimmed = content.trim();
	if (!trimmed) return true;
	const parts = trimmed.split(/[/,;]+/);
	return parts.every((part) => {
		const normalized = part
			.trim()
			.toLowerCase()
			.replace(/\./g, "")
			.replace(/\s+/g, " ");
		return normalized.length > 0 && ANNOTATION_LABELS.has(normalized);
	});
}

function isStructuralPlaceholderAfterPlus(candidate: string): boolean {
	const trimmed = candidate.trim();
	if (!trimmed) return false;
	const unwrapped = trimmed.replace(/^[([{\s]+|[)\]}\s]+$/g, "").trim();
	if (!unwrapped) return false;
	const parts = unwrapped.split(/\s*\/\s*/);
	return parts.every((part) => STRUCTURAL_PLUS_TOKEN_RE.test(part.trim()));
}

function truncateSafeUtf16(text: string, maxChars: number): string {
	if (text.length <= maxChars) return text;
	let end = maxChars;
	if (end > 0) {
		const code = text.charCodeAt(end - 1);
		if (code >= 0xd800 && code <= 0xdbff) {
			end -= 1;
		}
	}
	const slice = text.slice(0, end);
	const lastSpace = slice.lastIndexOf(" ");
	if (lastSpace > 0) {
		return slice.slice(0, lastSpace).trimEnd();
	}
	return slice.trimEnd();
}

export function sanitizeVocabSpeechText(raw: string): string {
	if (typeof raw !== "string") return "";

	// 1. Normalize Unicode, control chars, smart quotes, long dashes
	let text = raw
		.normalize("NFC")
		.replace(CONTROL_AND_FORMAT_RE, " ")
		.replace(/[‘’]/g, "'")
		.replace(/[“”]/g, '"')
		.replace(/[–—]/g, " - ");

	// 2. Strip annotation groups in (...) or [...]
	text = text.replace(/\(([^()]*)\)|\[([^[\]]*)\]/g, (full, p1, p2) => {
		const inner = String(p1 ?? p2 ?? "");
		return isAnnotationGroupContent(inner) ? " " : full;
	});

	// 3. Handle `+` formulas
	text = text.replace(/\+\s*([^\n+]+)/g, (full, rest: string) => {
		const trimmed = rest.trim();

		// + sb/sth or + sth/sb (optionally wrapped in parens/brackets)
		const sbSthMatch =
			/^(\(\s*(?:sb\.?\s*\/\s*sth\.?|sth\.?\s*\/\s*sb\.?)\s*\)|\[\s*(?:sb\.?\s*\/\s*sth\.?|sth\.?\s*\/\s*sb\.?)\s*\]|(?:sb\.?\s*\/\s*sth\.?|sth\.?\s*\/\s*sb\.?))(?=\s|$|[.,;!?/)\]])/i.exec(
				trimmed,
			);
		if (sbSthMatch) {
			return ` somebody or something${trimmed.slice(sbSthMatch[0].length)}`;
		}

		// + sb
		const sbMatch =
			/^(\(\s*sb\.?\s*\)|\[\s*sb\.?\s*\]|sb\.?)(?=\s|$|[.,;!?/)\]])/i.exec(
				trimmed,
			);
		if (sbMatch) {
			return ` somebody${trimmed.slice(sbMatch[0].length)}`;
		}

		// + sth
		const sthMatch =
			/^(\(\s*sth\.?\s*\)|\[\s*sth\.?\s*\]|sth\.?)(?=\s|$|[.,;!?/)\]])/i.exec(
				trimmed,
			);
		if (sthMatch) {
			return ` something${trimmed.slice(sthMatch[0].length)}`;
		}

		// + (city / country) — parenthetical containing `/`
		const parenSlashMatch = /^\([^()]*\/[^()]*\)|^\[[^[\]]*\/[^[\]]*\]/.exec(
			trimmed,
		);
		if (parenSlashMatch) {
			return ` ${trimmed.slice(parenSlashMatch[0].length)}`;
		}

		// + structural placeholder (V-ing, V0, to V, N/NP/V-ing, adj, adv, clause, O, ...)
		const placeholderMatch =
			/^(?:to[\s-]+v0?\b|(?:\([^()]*\)|\[[^[\]]*\]|[A-Za-z0-9_.\-…]+)(?:\s*\/\s*(?:[A-Za-z0-9_.\-…]+))*)/i.exec(
				trimmed,
			);
		if (
			placeholderMatch &&
			isStructuralPlaceholderAfterPlus(placeholderMatch[0])
		) {
			return ` ${trimmed.slice(placeholderMatch[0].length)}`;
		}

		return full;
	});

	// 4. Expand academic abbreviations
	text = text
		.replace(/\bsb\.?(?=\s|$|[.,;!?/)\]])/gi, "somebody")
		.replace(/\bsth\.?(?=\s|$|[.,;!?/)\]])/gi, "something");

	// 5. Unwrap remaining parentheses/brackets containing speakable content
	text = text.replace(/[()[\]]/g, "");

	// 6. Handle `/` and ellipses / blanks
	text = text
		.replace(/\bsomebody\s*\/\s*something\b/gi, "somebody or something")
		.replace(/\bsomething\s*\/\s*somebody\b/gi, "somebody or something")
		.replace(/\s*\/\s*/g, ", ")
		.replace(/(?:…|\.{2,}|_{2,})/g, ", ");

	// 7. Clean non-speakable symbols and stray punctuation
	text = text
		.replace(/[+*~•→⇄=<>"|`^\\]/g, " ")
		.replace(/\s+,/g, ",")
		.replace(/(?:,\s*){2,}/g, ", ")
		.replace(/,\s+/g, ", ")
		.replace(/^[\s,.;:!?/-]+|[\s,;:!?/-]+$/g, "")
		.replace(/\s+/g, " ")
		.trim();

	// 8. Safe fallback when stripping removed everything despite alphanumerics in input
	if (!text) {
		if (!HAS_ALNUM_RE.test(raw)) return "";
		text = raw
			.normalize("NFC")
			.replace(/[^\p{L}\p{N}'\- ,]/gu, " ")
			.replace(/\s+/g, " ")
			.trim();
	}

	// 9. Enforce max char cap without splitting UTF-16 surrogates
	return truncateSafeUtf16(text, VIENEU_SPEECH_MAX_CHARS);
}

export function buildVocabAudioDedupKey(
	orgId: string,
	rawWord: string,
): string {
	const spoken = sanitizeVocabSpeechText(rawWord);
	if (!spoken) return "";
	return JSON.stringify([orgId.trim(), spoken.toLocaleLowerCase("en")]);
}

function redactKey(text: string, apiKey: string): string {
	if (!apiKey) return text;
	return text.split(apiKey).join("[REDACTED]");
}

function sanitizeErrorMessage(
	raw: string,
	apiKey: string,
	maxChars = 240,
): string {
	return redactKey(raw, apiKey)
		.replace(CONTROL_AND_FORMAT_RE, " ")
		.trim()
		.slice(0, maxChars);
}

function parseNonNegativeIntHeader(raw: string | null): number | undefined {
	const trimmed = raw?.trim();
	if (!trimmed || !/^\d+$/.test(trimmed)) return undefined;
	const parsed = Number.parseInt(trimmed, 10);
	return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

function parseCleanIdHeader(raw: string | null): string | undefined {
	const trimmed = raw?.replace(CONTROL_AND_FORMAT_RE, "").trim();
	if (!trimmed) return undefined;
	return trimmed.slice(0, 128);
}

function extractVieneuTelemetry(headers: Headers): VieneuVocabAudioTelemetry {
	const telemetry: VieneuVocabAudioTelemetry = {};
	const tokensCharged = parseNonNegativeIntHeader(
		headers.get("x-tokens-charged"),
	);
	if (tokensCharged !== undefined) telemetry.tokensCharged = tokensCharged;
	const tokensRemaining = parseNonNegativeIntHeader(
		headers.get("x-tokens-remaining"),
	);
	if (tokensRemaining !== undefined) {
		telemetry.tokensRemaining = tokensRemaining;
	}
	const rateLimitLimit = parseNonNegativeIntHeader(
		headers.get("x-ratelimit-limit"),
	);
	if (rateLimitLimit !== undefined) telemetry.rateLimitLimit = rateLimitLimit;
	const rateLimitRemaining = parseNonNegativeIntHeader(
		headers.get("x-ratelimit-remaining"),
	);
	if (rateLimitRemaining !== undefined) {
		telemetry.rateLimitRemaining = rateLimitRemaining;
	}
	const rateLimitResetSec = parseNonNegativeIntHeader(
		headers.get("x-ratelimit-reset"),
	);
	if (rateLimitResetSec !== undefined) {
		telemetry.rateLimitResetSec = rateLimitResetSec;
	}
	const jobId = parseCleanIdHeader(headers.get("x-vieneu-job-id"));
	if (jobId) telemetry.jobId = jobId;
	const requestId = parseCleanIdHeader(headers.get("x-request-id"));
	if (requestId) telemetry.requestId = requestId;
	return telemetry;
}

function clampRetryAfterMs(ms: number): number {
	return Math.min(RETRY_AFTER_MAX_MS, Math.max(0, Math.round(ms)));
}

function parseRetryAfterMs(
	retryAfterHeader: string | null,
	rateLimitResetSec?: number,
): number | undefined {
	const trimmed = retryAfterHeader?.trim();
	if (trimmed) {
		if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
			const seconds = Number.parseFloat(trimmed);
			if (Number.isFinite(seconds)) {
				return clampRetryAfterMs(seconds * 1000);
			}
		} else {
			const parsedDateMs = Date.parse(trimmed);
			if (Number.isFinite(parsedDateMs)) {
				return clampRetryAfterMs(parsedDateMs - Date.now());
			}
		}
	}
	if (rateLimitResetSec !== undefined) {
		if (rateLimitResetSec >= EPOCH_SECONDS_THRESHOLD) {
			return clampRetryAfterMs(rateLimitResetSec * 1000 - Date.now());
		}
		return clampRetryAfterMs(rateLimitResetSec * 1000);
	}
	return undefined;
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
		controller.abort(
			new DOMException("VieNeu TTS request timed out", "TimeoutError"),
		);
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

function classifyVieneuHttpError(params: {
	status: number;
	rawBody: string;
	apiKey: string;
	headers: Headers;
	telemetry: VieneuVocabAudioTelemetry;
}): VieneuVocabAudioError {
	const { status, rawBody, apiKey, headers, telemetry } = params;
	const retryAfterMs = parseRetryAfterMs(
		headers.get("retry-after"),
		telemetry.rateLimitResetSec,
	);

	if (status === 401 || status === 403) {
		return new VieneuVocabAudioError(
			VOCAB_ERROR_CODES.AUDIO_GEN_FAILED,
			`VieNeu TTS authentication failed (${status})`,
			status,
			undefined,
			telemetry,
		);
	}

	let parsedMessage = "";
	try {
		const parsed = JSON.parse(rawBody) as {
			error?: { message?: string } | string;
			message?: string;
			detail?: string;
		};
		if (typeof parsed.error === "string") {
			parsedMessage = parsed.error;
		} else {
			parsedMessage =
				parsed.error?.message ?? parsed.message ?? parsed.detail ?? "";
		}
	} catch {
		parsedMessage = rawBody.slice(0, 200);
	}
	const combined = `${parsedMessage} ${rawBody.slice(0, 240)}`;
	const safeMsg = sanitizeErrorMessage(
		parsedMessage || `VieNeu TTS HTTP ${status}`,
		apiKey,
	);

	if (
		status === 402 ||
		(status === 429 &&
			(telemetry.tokensRemaining === 0 || QUOTA_ERROR_RE.test(combined)))
	) {
		return new VieneuVocabAudioError(
			VOCAB_ERROR_CODES.AUDIO_GEN_QUOTA_EXCEEDED,
			sanitizeErrorMessage(
				`VieNeu TTS quota exceeded (${status}): ${safeMsg}`,
				apiKey,
			),
			status,
			retryAfterMs,
			telemetry,
		);
	}

	if (status === 429) {
		return new VieneuVocabAudioError(
			VOCAB_ERROR_CODES.AUDIO_GEN_RATE_LIMITED,
			sanitizeErrorMessage(
				`VieNeu TTS rate limited (${status}): ${safeMsg}`,
				apiKey,
			),
			status,
			retryAfterMs,
			telemetry,
		);
	}

	if (status === 400 || status === 422) {
		return new VieneuVocabAudioError(
			VOCAB_ERROR_CODES.AUDIO_GEN_INVALID_INPUT,
			sanitizeErrorMessage(
				`VieNeu TTS invalid input (${status}): ${safeMsg}`,
				apiKey,
			),
			status,
			undefined,
			telemetry,
		);
	}

	return new VieneuVocabAudioError(
		VOCAB_ERROR_CODES.AUDIO_GEN_FAILED,
		sanitizeErrorMessage(`VieNeu TTS failed (${status}): ${safeMsg}`, apiKey),
		status,
		retryAfterMs,
		telemetry,
	);
}

export async function generateVieneuVocabAudio(
	input: VocabAudioSpeechInput,
	options: VieneuVocabAudioOptions,
): Promise<VieneuVocabAudioResult> {
	const apiKey = options.apiKey.trim();
	if (!apiKey) {
		throw new VieneuVocabAudioError(
			VOCAB_ERROR_CODES.AUDIO_GEN_DISABLED,
			"VIENEU_API_KEY is not configured",
		);
	}

	const spokenText = sanitizeVocabSpeechText(input.word);
	if (!spokenText) {
		throw new VieneuVocabAudioError(
			VOCAB_ERROR_CODES.AUDIO_GEN_INVALID_INPUT,
			"Word has no speakable text",
		);
	}

	if (options.signal?.aborted) {
		throw options.signal.reason ?? new Error("aborted");
	}

	const baseUrl = (
		options.baseUrl?.trim() || VIENEU_TTS_DEFAULT_BASE_URL
	).replace(/\/+$/, "");
	const model = options.model?.trim() || VIENEU_TTS_DEFAULT_MODEL;
	const voice = options.voice?.trim() || VIENEU_TTS_DEFAULT_VOICE;
	const timeoutMs = options.timeoutMs ?? VIENEU_TTS_TIMEOUT_MS;
	const maxBytes = options.maxBytes ?? VIENEU_AUDIO_MAX_BYTES;

	// Bind locally to preserve `this === globalThis` receiver on Cloudflare Workers (workerd)
	// and avoid leaking `options.apiKey` via `this` to custom `fetchImpl`.
	const doFetch: typeof fetch =
		options.fetchImpl && options.fetchImpl !== globalThis.fetch
			? options.fetchImpl
			: (fetchInput, init) => globalThis.fetch(fetchInput, init);

	const timeout = linkTimeoutSignal(timeoutMs, options.signal);
	let telemetry: VieneuVocabAudioTelemetry = {};

	try {
		const res = await doFetch(`${baseUrl}/audio/speech`, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${apiKey}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				model,
				voice,
				input: spokenText,
				response_format: VIENEU_TTS_RESPONSE_FORMAT,
			}),
			signal: timeout.signal,
		});

		telemetry = extractVieneuTelemetry(res.headers);

		if (!res.ok) {
			const rawBody = await res.text().catch(() => "");
			throw classifyVieneuHttpError({
				status: res.status,
				rawBody,
				apiKey,
				headers: res.headers,
				telemetry,
			});
		}

		const rawContentType = res.headers.get("content-type") ?? "";
		const baseMime = (rawContentType.split(";")[0] ?? "").trim().toLowerCase();
		if (
			HARD_DISALLOWED_MIMES.has(baseMime) ||
			!ACCEPTED_AUDIO_MIMES.has(baseMime)
		) {
			await res.body?.cancel().catch(() => undefined);
			throw new VieneuVocabAudioError(
				VOCAB_ERROR_CODES.AUDIO_GEN_FAILED,
				sanitizeErrorMessage(
					`VieNeu TTS returned unsupported content-type: ${baseMime || "unknown"}`,
					apiKey,
				),
				res.status,
				undefined,
				telemetry,
			);
		}

		const contentLengthHeader = res.headers.get("content-length");
		if (contentLengthHeader) {
			const declared = Number.parseInt(contentLengthHeader, 10);
			if (Number.isFinite(declared) && declared > maxBytes) {
				await res.body?.cancel().catch(() => undefined);
				throw new VieneuVocabAudioError(
					VOCAB_ERROR_CODES.AUDIO_GEN_FAILED,
					`VieNeu TTS audio exceeds ${maxBytes} bytes limit`,
					res.status,
					undefined,
					telemetry,
				);
			}
		}

		let bytes: Uint8Array;
		if (res.body) {
			const reader = res.body.getReader();
			const chunks: Uint8Array[] = [];
			let total = 0;
			try {
				while (true) {
					if (timeout.didTimeout()) {
						await reader.cancel("timeout").catch(() => undefined);
						throw new VieneuVocabAudioError(
							VOCAB_ERROR_CODES.AUDIO_GEN_TIMEOUT,
							"VieNeu TTS request timed out while reading audio",
							undefined,
							undefined,
							telemetry,
						);
					}
					if (options.signal?.aborted) {
						await reader.cancel("aborted").catch(() => undefined);
						throw options.signal.reason ?? new Error("aborted");
					}
					const { done, value } = await reader.read();
					if (timeout.didTimeout()) {
						if (!done) await reader.cancel("timeout").catch(() => undefined);
						throw new VieneuVocabAudioError(
							VOCAB_ERROR_CODES.AUDIO_GEN_TIMEOUT,
							"VieNeu TTS request timed out while reading audio",
							undefined,
							undefined,
							telemetry,
						);
					}
					if (options.signal?.aborted) {
						if (!done) await reader.cancel("aborted").catch(() => undefined);
						throw options.signal.reason ?? new Error("aborted");
					}
					if (done) break;
					if (value && value.byteLength > 0) {
						total += value.byteLength;
						if (total > maxBytes) {
							await reader.cancel("payload too large").catch(() => undefined);
							throw new VieneuVocabAudioError(
								VOCAB_ERROR_CODES.AUDIO_GEN_FAILED,
								`VieNeu TTS audio exceeds ${maxBytes} bytes limit`,
								res.status,
								undefined,
								telemetry,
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
			bytes = new Uint8Array(await res.arrayBuffer());
		}

		if (bytes.byteLength === 0) {
			throw new VieneuVocabAudioError(
				VOCAB_ERROR_CODES.AUDIO_GEN_FAILED,
				"VieNeu TTS returned empty audio payload",
				res.status,
				undefined,
				telemetry,
			);
		}
		if (bytes.byteLength > maxBytes) {
			throw new VieneuVocabAudioError(
				VOCAB_ERROR_CODES.AUDIO_GEN_FAILED,
				`VieNeu TTS audio exceeds ${maxBytes} bytes limit`,
				res.status,
				undefined,
				telemetry,
			);
		}

		const head = bytes.subarray(0, Math.min(64, bytes.byteLength));
		if (!matchesLibraryAudioMagic("audio/mpeg", head, bytes.byteLength)) {
			throw new VieneuVocabAudioError(
				VOCAB_ERROR_CODES.AUDIO_GEN_FAILED,
				"VieNeu TTS returned invalid MP3 magic bytes",
				res.status,
				undefined,
				telemetry,
			);
		}

		return {
			bytes,
			contentType: "audio/mpeg",
			spokenText,
			telemetry,
		};
	} catch (error) {
		if (error instanceof VieneuVocabAudioError) {
			throw error;
		}
		if (timeout.didTimeout()) {
			throw new VieneuVocabAudioError(
				VOCAB_ERROR_CODES.AUDIO_GEN_TIMEOUT,
				"VieNeu TTS request timed out",
				undefined,
				undefined,
				telemetry,
			);
		}
		if (options.signal?.aborted) {
			throw error;
		}
		const rawMsg = error instanceof Error ? error.message : String(error);
		throw new VieneuVocabAudioError(
			VOCAB_ERROR_CODES.AUDIO_GEN_FAILED,
			sanitizeErrorMessage(`VieNeu TTS network error: ${rawMsg}`, apiKey),
			undefined,
			undefined,
			telemetry,
		);
	} finally {
		timeout.cleanup();
	}
}
