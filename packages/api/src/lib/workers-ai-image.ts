import { VOCAB_ERROR_CODES, type VocabErrorCode } from "../contracts";
import { collapseWhitespace, htmlToPlainText } from "../rich-text";
import {
	type ReadingIllustrationPromptInput,
	stripReadingTitlePrefix,
} from "./glm-reading-image";
import {
	decodeBase64ToBytes,
	detectVocabImageMime,
	formatMagicHexPrefix,
	GlmVocabImageError,
	truncateClean,
	type VocabImagePromptInput,
} from "./glm-vocab-image";
import { VOCAB_IMAGE_MAX_BYTES, type VocabImageMime } from "./vocab-media";

export const WORKERS_AI_IMAGE_DEFAULT_MODEL =
	"@cf/black-forest-labs/flux-2-klein-4b";
export const WORKERS_AI_VOCAB_DEFAULT_SIZE = "1024x1024";
export const WORKERS_AI_READING_DEFAULT_SIZE = "1024x576";
export const WORKERS_AI_IMAGE_MIN_DIM = 256;
export const WORKERS_AI_IMAGE_MAX_DIM = 1920;
export const WORKERS_AI_IMAGE_DIM_STEP = 16;
export const WORKERS_AI_IMAGE_DEFAULT_STEPS = 4;
export const WORKERS_AI_IMAGE_DEFAULT_TIMEOUT_MS = 60_000;

/**
 * Structural interface cho Cloudflare Workers AI binding (`env.AI`), tránh kéo
 * ambient `@cloudflare/workers-types` vào `@teacher-os/api` và `apps/e2e`.
 */
export interface WorkersAiImageBinding {
	run(
		model: string,
		inputs: Record<string, unknown>,
		options?: { signal?: AbortSignal },
	): Promise<unknown>;
}

export interface WorkersAiImageDimensions {
	width: number;
	height: number;
}

export interface WorkersAiImageResult {
	bytes: Uint8Array;
	contentType: VocabImageMime;
	prompt: string;
}

export interface GenerateWorkersAiImageOptions {
	ai: WorkersAiImageBinding;
	prompt: string;
	safeFallbackPrompt?: string;
	model?: string;
	size?: string;
	defaultSize?: string;
	maxBytes?: number;
	timeoutMs?: number;
	signal?: AbortSignal;
}

/**
 * Kế thừa `GlmVocabImageError` để các route Vocab & Reading sẵn có
 * ánh xạ nguyên vẹn HTTP status (422 / 429 / 503 / 504 / 502) và `code`.
 */
export class WorkersAiImageError extends GlmVocabImageError {
	constructor(
		code: VocabErrorCode,
		message: string,
		status?: number,
		retryAfterMs?: number,
	) {
		super(code, message, status, retryAfterMs);
		this.name = "WorkersAiImageError";
	}
}

function tryParseDimensions(
	raw: string | undefined,
): WorkersAiImageDimensions | null {
	const trimmed = raw?.trim();
	if (!trimmed) return null;
	const match = /^(\d{3,4})x(\d{3,4})$/i.exec(trimmed);
	if (!match) return null;
	const width = Number(match[1]);
	const height = Number(match[2]);
	if (
		!Number.isInteger(width) ||
		!Number.isInteger(height) ||
		width < WORKERS_AI_IMAGE_MIN_DIM ||
		width > WORKERS_AI_IMAGE_MAX_DIM ||
		height < WORKERS_AI_IMAGE_MIN_DIM ||
		height > WORKERS_AI_IMAGE_MAX_DIM ||
		width % WORKERS_AI_IMAGE_DIM_STEP !== 0 ||
		height % WORKERS_AI_IMAGE_DIM_STEP !== 0
	) {
		return null;
	}
	return { width, height };
}

/**
 * Chuẩn hóa kích thước ảnh cho Workers AI (`256..1920`, bội của 16).
 */
export function parseWorkersAiImageDimensions(
	raw: string | undefined,
	fallback: string = WORKERS_AI_VOCAB_DEFAULT_SIZE,
): WorkersAiImageDimensions {
	return (
		tryParseDimensions(raw) ??
		tryParseDimensions(fallback) ?? { width: 1024, height: 1024 }
	);
}

/**
 * Prompt khẳng định, ngắn gọn cho FLUX.2 để minh họa thẻ từ vựng.
 * FLUX.2 (rectified flow) không dùng negative prompt list và hiểu tốt
 * mô tả cảnh trực quan dương tính đặt chủ thể lên đầu.
 */
export function buildWorkersAiVocabPrompt(
	input: VocabImagePromptInput,
): string {
	const cleanWord = truncateClean(input.word, 120) || "vocabulary concept";
	const cleanTranslation = truncateClean(input.translation, 120);
	const cleanPos = truncateClean(input.pos, 32);
	const cleanExample = truncateClean(input.example, 220);
	const cleanTopic = truncateClean(input.topic, 80);
	const label = input.entryType === "chunk" ? "English phrase" : "English word";

	const subjectCue = cleanPos
		? `visually depicting the meaning of the ${label} "${cleanWord}" (${cleanPos})`
		: `visually depicting the meaning of the ${label} "${cleanWord}"`;

	const parts: string[] = [
		"Clean modern flat editorial vector illustration with soft textured shading and warm daylight,",
		`${subjectCue}.`,
	];
	if (cleanTranslation) {
		parts.push(`Meaning cue: ${cleanTranslation}.`);
	}
	if (cleanTopic) {
		parts.push(`Topic setting: ${cleanTopic}.`);
	}
	if (cleanExample) {
		parts.push(`Visual scene inspired by: ${cleanExample}.`);
	}
	parts.push(
		"Expressive everyday storytelling, single clear focal subject, clean uncluttered composition, harmonious colors, pure wordless artwork for an English flashcard.",
	);
	return parts.join(" ");
}

export function buildWorkersAiSafeFallbackVocabPrompt(
	input: VocabImagePromptInput,
): string {
	const cleanTopic =
		truncateClean(input.topic, 80) || "everyday life and learning";
	return `Warm sunlit flat editorial illustration representing the positive educational theme "${cleanTopic}", symbolic objects in a calm classroom or nature scene, clean minimalist composition, pure wordless artwork.`;
}

/**
 * Prompt khẳng định 16:9 cho FLUX.2 minh họa bài đọc IELTS Self Study Plan.
 */
export function buildWorkersAiReadingPrompt(
	input: ReadingIllustrationPromptInput,
): string {
	const cleanTitle =
		truncateClean(stripReadingTitlePrefix(input.title), 120) ||
		"Reading passage scene";
	const cleanCustom = truncateClean(input.customPrompt, 280);
	const plainPassage = collapseWhitespace(htmlToPlainText(input.passage ?? ""));
	const snippet = truncateClean(plainPassage, 320);

	const parts: string[] = [
		"Wide 16:9 modern editorial illustration with soft painterly texture and natural daylight,",
		`for an IELTS academic reading article titled "${cleanTitle}".`,
	];
	if (cleanCustom) {
		parts.push(`Scene focus: ${cleanCustom}.`);
	} else if (snippet) {
		parts.push(`Main visual scene: ${snippet}.`);
	}
	parts.push(
		"Rich atmospheric depth, clear foreground subject and environmental background, balanced colors, pure wordless editorial header artwork.",
	);
	return parts.join(" ");
}

export function buildWorkersAiSafeFallbackReadingPrompt(
	input: ReadingIllustrationPromptInput,
): string {
	const cleanTitle =
		truncateClean(stripReadingTitlePrefix(input.title), 120) ||
		"nature, culture and daily learning";
	return `Wide 16:9 calm sunlit editorial landscape illustration capturing the educational atmosphere of "${cleanTitle}", serene scenery and symbolic objects, balanced composition, pure wordless artwork.`;
}

function buildWorkersAiRunInput(opts: {
	model: string;
	prompt: string;
	width: number;
	height: number;
}): Record<string, unknown> {
	const normalized = opts.model.trim().toLowerCase();
	if (normalized.startsWith("@cf/black-forest-labs/flux-2-")) {
		const form = new FormData();
		form.append("prompt", opts.prompt);
		form.append("width", String(opts.width));
		form.append("height", String(opts.height));
		const formResponse = new Response(form);
		const contentType =
			formResponse.headers.get("content-type") ?? "multipart/form-data";
		if (!formResponse.body) {
			throw new WorkersAiImageError(
				VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
				"Workers AI multipart form body is missing",
			);
		}
		return {
			multipart: {
				body: formResponse.body,
				contentType,
			},
		};
	}
	if (normalized === "@cf/black-forest-labs/flux-1-schnell") {
		return {
			prompt: opts.prompt,
			steps: WORKERS_AI_IMAGE_DEFAULT_STEPS,
		};
	}
	return {
		prompt: opts.prompt,
		width: opts.width,
		height: opts.height,
	};
}

function cancelIfStreamOrResponse(val: unknown): void {
	if (val instanceof ReadableStream) {
		void val.cancel().catch(() => undefined);
		return;
	}
	if (val instanceof Response) {
		void val.body?.cancel().catch(() => undefined);
	}
}

function throwIfStreamAborted(
	signal?: AbortSignal,
	didTimeout?: () => boolean,
): void {
	if (!signal?.aborted) return;
	if (didTimeout?.()) {
		throw new WorkersAiImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_TIMEOUT,
			"Timed out while reading Workers AI image stream",
			504,
		);
	}
	throw (
		signal.reason ??
		new WorkersAiImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
			"Workers AI image stream was aborted",
		)
	);
}

async function readStreamWithLimit(
	stream: ReadableStream<Uint8Array>,
	maxBytes: number,
	signal?: AbortSignal,
	didTimeout?: () => boolean,
): Promise<Uint8Array> {
	const reader = stream.getReader();
	const chunks: Uint8Array[] = [];
	let totalBytes = 0;

	const onAbort = () => {
		void reader.cancel().catch(() => undefined);
	};
	signal?.addEventListener("abort", onAbort, { once: true });

	try {
		while (true) {
			throwIfStreamAborted(signal, didTimeout);
			const { done, value } = await reader.read();
			// WHATWG Streams giải quyết { done: true } khi cancel() được gọi lúc abort/timeout.
			throwIfStreamAborted(signal, didTimeout);
			if (done) break;
			if (!value || value.byteLength === 0) continue;
			totalBytes += value.byteLength;
			if (totalBytes > maxBytes) {
				await reader.cancel().catch(() => undefined);
				throw new WorkersAiImageError(
					VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
					`Workers AI generated image exceeds ${maxBytes} bytes limit`,
				);
			}
			chunks.push(value);
		}
	} catch (error) {
		if (error instanceof GlmVocabImageError) throw error;
		if (didTimeout?.()) {
			throw new WorkersAiImageError(
				VOCAB_ERROR_CODES.IMAGE_GEN_TIMEOUT,
				"Timed out while reading Workers AI image stream",
				504,
			);
		}
		if (signal?.aborted) {
			throw signal.reason ?? error;
		}
		throw error;
	} finally {
		signal?.removeEventListener("abort", onAbort);
		reader.releaseLock();
	}

	const merged = new Uint8Array(totalBytes);
	let offset = 0;
	for (const chunk of chunks) {
		merged.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return merged;
}

function extractWorkersAiErrorText(error: unknown): {
	message: string;
	codeStr: string | undefined;
	status: number | undefined;
} {
	if (error instanceof Error) {
		const rawCode = Reflect.get(error, "code");
		const rawStatus = Reflect.get(error, "status");
		const codeStr =
			typeof rawCode === "number" || typeof rawCode === "string"
				? String(rawCode)
				: undefined;
		const status = typeof rawStatus === "number" ? rawStatus : undefined;
		return { message: error.message, codeStr, status };
	}
	if (typeof error === "object" && error !== null) {
		const rawMessage = Reflect.get(error, "message");
		const rawCode = Reflect.get(error, "code");
		const rawStatus = Reflect.get(error, "status");
		const message =
			typeof rawMessage === "string" ? rawMessage : JSON.stringify(error);
		const codeStr =
			typeof rawCode === "number" || typeof rawCode === "string"
				? String(rawCode)
				: undefined;
		const status = typeof rawStatus === "number" ? rawStatus : undefined;
		return { message, codeStr, status };
	}
	return { message: String(error), codeStr: undefined, status: undefined };
}

export function classifyWorkersAiError(error: unknown): WorkersAiImageError {
	if (error instanceof WorkersAiImageError) return error;
	if (error instanceof GlmVocabImageError) {
		return new WorkersAiImageError(
			error.code,
			error.message,
			error.status,
			error.retryAfterMs,
		);
	}

	const { message, codeStr, status } = extractWorkersAiErrorText(error);
	const lower = message.toLowerCase();

	if (
		codeStr === "3030" ||
		/\b3030\b/.test(message) ||
		lower.includes("nsfw") ||
		lower.includes("content policy") ||
		lower.includes("safety") ||
		lower.includes("inappropriate") ||
		lower.includes("flagged")
	) {
		return new WorkersAiImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_CONTENT_BLOCKED,
			`Workers AI content blocked: ${truncateClean(message, 220)}`,
			422,
		);
	}

	if (
		codeStr === "3036" ||
		codeStr === "4006" ||
		status === 429 ||
		/\b(?:3036|4006|429)\b/.test(message) ||
		lower.includes("rate limit") ||
		lower.includes("quota") ||
		lower.includes("neurons") ||
		lower.includes("too many requests")
	) {
		return new WorkersAiImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED,
			`Workers AI quota or rate limit reached: ${truncateClean(message, 220)}`,
			429,
		);
	}

	if (
		codeStr === "5035" ||
		/\b5035\b/.test(message) ||
		lower.includes("paid plan") ||
		lower.includes("workers paid")
	) {
		return new WorkersAiImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
			`Workers AI model requires paid plan (5035): ${truncateClean(message, 220)}`,
			502,
		);
	}

	if (codeStr === "5004" || /\b5004\b/.test(message)) {
		return new WorkersAiImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
			`Workers AI rejected input parameters (5004): ${truncateClean(message, 220)}`,
			502,
		);
	}

	return new WorkersAiImageError(
		VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
		`Workers AI error: ${truncateClean(message, 240) || "unknown error"}`,
		502,
	);
}

async function extractImageBytes(opts: {
	output: unknown;
	maxBytes: number;
	signal?: AbortSignal;
	didTimeout?: () => boolean;
}): Promise<{ bytes: Uint8Array; rawContentType: string | null }> {
	const { output, maxBytes } = opts;

	if (output instanceof Response) {
		if (!output.ok) {
			let bodyText = "";
			if (output.body) {
				try {
					const errBytes = await readStreamWithLimit(
						output.body,
						4096,
						opts.signal,
						opts.didTimeout,
					);
					bodyText = truncateClean(new TextDecoder().decode(errBytes), 220);
				} catch (readErr) {
					if (opts.didTimeout?.() || opts.signal?.aborted) {
						throw readErr;
					}
					bodyText = "";
				}
			}
			throw classifyWorkersAiError({
				status: output.status,
				message: `HTTP ${output.status}${bodyText ? `: ${bodyText}` : ""}`,
			});
		}
		const rawContentType = output.headers.get("content-type");
		const declaredLen = Number(output.headers.get("content-length"));
		if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
			await output.body?.cancel().catch(() => undefined);
			throw new WorkersAiImageError(
				VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
				`Workers AI generated image exceeds ${maxBytes} bytes limit`,
			);
		}
		if (!output.body) {
			throw new WorkersAiImageError(
				VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
				"Workers AI returned empty HTTP response body",
			);
		}
		const bytes = await readStreamWithLimit(
			output.body,
			maxBytes,
			opts.signal,
			opts.didTimeout,
		);
		return { bytes, rawContentType };
	}

	if (output instanceof ReadableStream) {
		const bytes = await readStreamWithLimit(
			output,
			maxBytes,
			opts.signal,
			opts.didTimeout,
		);
		return { bytes, rawContentType: null };
	}

	if (output instanceof Uint8Array) {
		if (output.byteLength > maxBytes) {
			throw new WorkersAiImageError(
				VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
				`Workers AI generated image exceeds ${maxBytes} bytes limit`,
			);
		}
		return { bytes: output, rawContentType: null };
	}

	if (output instanceof ArrayBuffer) {
		if (output.byteLength > maxBytes) {
			throw new WorkersAiImageError(
				VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
				`Workers AI generated image exceeds ${maxBytes} bytes limit`,
			);
		}
		return { bytes: new Uint8Array(output), rawContentType: null };
	}

	if (typeof output === "object" && output !== null) {
		const rawImage = Reflect.get(output, "image");
		if (typeof rawImage === "string") {
			// Guard trước khi decode để tránh tốn CPU/RAM cho chuỗi base64 quá giới hạn.
			const maxBase64Chars = Math.ceil((maxBytes * 4) / 3) + 256;
			if (rawImage.length > maxBase64Chars * 1.25) {
				throw new WorkersAiImageError(
					VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
					`Workers AI base64 image exceeds ${maxBytes} bytes limit`,
				);
			}
			const cleaned = rawImage
				.replace(/^data:[^;]+;base64,/i, "")
				.replace(/\s+/g, "");
			if (cleaned.length > Math.ceil((maxBytes * 4) / 3) + 4) {
				throw new WorkersAiImageError(
					VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
					`Workers AI base64 image exceeds ${maxBytes} bytes limit`,
				);
			}
			const bytes = decodeBase64ToBytes(cleaned);
			if (bytes.byteLength > maxBytes) {
				throw new WorkersAiImageError(
					VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
					`Workers AI generated image exceeds ${maxBytes} bytes limit`,
				);
			}
			return { bytes, rawContentType: null };
		}
	}

	throw new WorkersAiImageError(
		VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
		"Workers AI returned unexpected image output format",
	);
}

async function runAttempt(opts: {
	ai: WorkersAiImageBinding;
	model: string;
	prompt: string;
	width: number;
	height: number;
	maxBytes: number;
	timeoutMs: number;
	signal?: AbortSignal;
}): Promise<WorkersAiImageResult> {
	if (opts.signal?.aborted) {
		throw (
			opts.signal.reason ??
			new WorkersAiImageError(
				VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
				"Workers AI image generation was aborted",
			)
		);
	}

	const input = buildWorkersAiRunInput({
		model: opts.model,
		prompt: opts.prompt,
		width: opts.width,
		height: opts.height,
	});

	let settled = false;
	let timedOut = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let onAbort: (() => void) | undefined;
	const timeoutController = new AbortController();

	const runPromise = Promise.resolve().then(() =>
		opts.ai.run(opts.model, input),
	);
	void runPromise.then(
		(res) => {
			if (settled) cancelIfStreamOrResponse(res);
		},
		() => undefined,
	);

	const controlPromise = new Promise<never>((_resolve, reject) => {
		timer = setTimeout(() => {
			timedOut = true;
			settled = true;
			const err = new WorkersAiImageError(
				VOCAB_ERROR_CODES.IMAGE_GEN_TIMEOUT,
				`Workers AI image generation timed out after ${opts.timeoutMs}ms`,
				504,
			);
			timeoutController.abort(err);
			reject(err);
		}, opts.timeoutMs);

		if (opts.signal) {
			onAbort = () => {
				settled = true;
				const reason =
					opts.signal?.reason ??
					new WorkersAiImageError(
						VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
						"Workers AI image generation was aborted",
					);
				timeoutController.abort(reason);
				reject(reason);
			};
			opts.signal.addEventListener("abort", onAbort, { once: true });
		}
	});

	try {
		const rawOutput = await Promise.race([runPromise, controlPromise]);
		const { bytes, rawContentType } = await extractImageBytes({
			output: rawOutput,
			maxBytes: opts.maxBytes,
			signal: timeoutController.signal,
			didTimeout: () => timedOut,
		});
		settled = true;

		if (bytes.byteLength === 0) {
			throw new WorkersAiImageError(
				VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
				"Workers AI returned empty image bytes",
			);
		}

		const contentType = detectVocabImageMime(bytes, rawContentType);
		if (!contentType) {
			const ctLabel = rawContentType?.split(";")[0]?.trim() || "none";
			throw new WorkersAiImageError(
				VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
				`Workers AI returned unsupported image format (contentType=${ctLabel}, bytes=${bytes.byteLength}, magic=${formatMagicHexPrefix(bytes)})`,
			);
		}

		return { bytes, contentType, prompt: opts.prompt };
	} catch (error) {
		settled = true;
		if (timedOut) {
			throw error instanceof WorkersAiImageError
				? error
				: new WorkersAiImageError(
						VOCAB_ERROR_CODES.IMAGE_GEN_TIMEOUT,
						`Workers AI image generation timed out after ${opts.timeoutMs}ms`,
						504,
					);
		}
		if (opts.signal?.aborted) {
			throw opts.signal.reason ?? error;
		}
		throw classifyWorkersAiError(error);
	} finally {
		if (timer !== undefined) clearTimeout(timer);
		if (onAbort && opts.signal) {
			opts.signal.removeEventListener("abort", onAbort);
		}
	}
}

export async function generateWorkersAiImage(
	opts: GenerateWorkersAiImageOptions,
): Promise<WorkersAiImageResult> {
	const model = opts.model?.trim() || WORKERS_AI_IMAGE_DEFAULT_MODEL;
	const { width, height } = parseWorkersAiImageDimensions(
		opts.size,
		opts.defaultSize ?? WORKERS_AI_VOCAB_DEFAULT_SIZE,
	);
	const maxBytes = opts.maxBytes ?? VOCAB_IMAGE_MAX_BYTES;
	const timeoutMs = opts.timeoutMs ?? WORKERS_AI_IMAGE_DEFAULT_TIMEOUT_MS;

	try {
		return await runAttempt({
			ai: opts.ai,
			model,
			prompt: opts.prompt,
			width,
			height,
			maxBytes,
			timeoutMs,
			signal: opts.signal,
		});
	} catch (error) {
		if (
			opts.safeFallbackPrompt &&
			error instanceof WorkersAiImageError &&
			error.code === VOCAB_ERROR_CODES.IMAGE_GEN_CONTENT_BLOCKED
		) {
			return runAttempt({
				ai: opts.ai,
				model,
				prompt: opts.safeFallbackPrompt,
				width,
				height,
				maxBytes,
				timeoutMs,
				signal: opts.signal,
			});
		}
		throw error;
	}
}

export type ImageGenProviderMode =
	| "auto"
	| "workers-ai"
	| "glm"
	| "disabled"
	| "invalid";

export function parseImageGenProviderMode(
	raw: string | undefined,
): ImageGenProviderMode {
	const normalized = raw?.trim().toLowerCase() ?? "";
	if (!normalized || normalized === "auto") return "auto";
	if (normalized === "workers-ai") return "workers-ai";
	if (normalized === "glm") return "glm";
	if (normalized === "disabled" || normalized === "off") return "disabled";
	return "invalid";
}

export function resolveActiveImageProvider(opts: {
	providerRaw?: string;
	hasAiBinding: boolean;
	hasGlmKey: boolean;
}): "workers-ai" | "glm" | "none" {
	const mode = parseImageGenProviderMode(opts.providerRaw);
	switch (mode) {
		case "disabled":
		case "invalid":
			return "none";
		case "workers-ai":
			return opts.hasAiBinding ? "workers-ai" : "none";
		case "glm":
			return opts.hasGlmKey ? "glm" : "none";
		case "auto":
			if (opts.hasGlmKey) return "glm";
			return opts.hasAiBinding ? "workers-ai" : "none";
	}
}

export async function generateWorkersAiVocabImage(opts: {
	ai: WorkersAiImageBinding;
	input: VocabImagePromptInput;
	model?: string;
	size?: string;
	maxBytes?: number;
	timeoutMs?: number;
	signal?: AbortSignal;
}): Promise<WorkersAiImageResult> {
	return generateWorkersAiImage({
		ai: opts.ai,
		prompt: buildWorkersAiVocabPrompt(opts.input),
		safeFallbackPrompt: buildWorkersAiSafeFallbackVocabPrompt(opts.input),
		model: opts.model,
		size: opts.size,
		defaultSize: WORKERS_AI_VOCAB_DEFAULT_SIZE,
		maxBytes: opts.maxBytes,
		timeoutMs: opts.timeoutMs,
		signal: opts.signal,
	});
}

export async function generateWorkersAiReadingIllustration(opts: {
	ai: WorkersAiImageBinding;
	input: ReadingIllustrationPromptInput;
	model?: string;
	size?: string;
	maxBytes?: number;
	timeoutMs?: number;
	signal?: AbortSignal;
}): Promise<WorkersAiImageResult> {
	const hasCustomPrompt = (opts.input.customPrompt ?? "").trim().length > 0;
	return generateWorkersAiImage({
		ai: opts.ai,
		prompt: buildWorkersAiReadingPrompt(opts.input),
		// Khi Admin nhập gợi ý mô tả tuỳ chọn, không lặng lẽ fallback để trả rõ 422.
		safeFallbackPrompt: hasCustomPrompt
			? undefined
			: buildWorkersAiSafeFallbackReadingPrompt(opts.input),
		model: opts.model,
		size: opts.size,
		defaultSize: WORKERS_AI_READING_DEFAULT_SIZE,
		maxBytes: opts.maxBytes,
		timeoutMs: opts.timeoutMs,
		signal: opts.signal,
	});
}
