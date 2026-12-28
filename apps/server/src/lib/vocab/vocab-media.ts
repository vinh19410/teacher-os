import { LIBRARY_AUDIO_MAX_BYTES } from "@teacher-os/api/contracts";
import { matchesLibraryAudioMagic } from "@teacher-os/api/lib/media-magic";
import { normalizeMediaType } from "@teacher-os/api/lib/quiz-media";
import {
	isVieneuAudioKey,
	normalizeVieneuVoiceSlug,
	sanitizeVocabSpeechText,
} from "@teacher-os/api/lib/vieneu-vocab-audio";
import {
	matchesVocabImageMagic,
	normalizeVocabImageMimeType,
	VOCAB_IMAGE_MAX_BYTES,
} from "@teacher-os/api/lib/vocab-media";
import { vocabDeck, vocabWord } from "@teacher-os/db/schema/index";
import {
	and,
	asc,
	desc,
	eq,
	inArray,
	isNotNull,
	ne,
	notInArray,
	sql,
} from "drizzle-orm";
import type { Db } from "../../app";
import { parseByteRange } from "../byte-range";
import { mediaObjectResponse } from "../media-response";
import type { MediaStore, StoredMedia } from "../media-store";

const ALLOWED_LIBRARY_MEDIA_ORIGIN_HOSTS: Record<string, true> = {
	"mochien3.1-api.mochidemy.com": true,
};

const ALLOWED_LIBRARY_MEDIA_REDIRECT_HOSTS: Record<string, true> = {
	"mochien3.1-api.mochidemy.com": true,
	"mochien-server.mochidemy.com": true,
};

const LIBRARY_MEDIA_TIMEOUT_MS = 10_000;
const LIBRARY_MEDIA_RETRY_DELAY_MS = 80;
const MAX_MEDIA_REDIRECT_HOPS = 3;
const ALLOWED_LIBRARY_IMAGE_MIMES = [
	"image/png",
	"image/jpeg",
	"image/webp",
] as const;

const AUDIO_MIME_ALIASES: Readonly<Record<string, string>> = {
	"audio/mp3": "audio/mpeg",
	"audio/x-mp3": "audio/mpeg",
	"audio/x-mpeg": "audio/mpeg",
	"audio/mpeg3": "audio/mpeg",
	"audio/x-mpeg-3": "audio/mpeg",
	"audio/x-wav": "audio/wav",
	"audio/wave": "audio/wav",
	"audio/vnd.wave": "audio/wav",
	"audio/x-m4a": "audio/mp4",
	"audio/m4a": "audio/mp4",
	"audio/mp4a-latm": "audio/mp4",
	"audio/x-aac": "audio/aac",
	"audio/aacp": "audio/aac",
	"audio/vnd.dlna.adts": "audio/aac",
	"audio/adts": "audio/aac",
	"audio/x-hx-aac-adts": "audio/aac",
	"audio/x-flac": "audio/flac",
	"audio/opus": "audio/ogg",
	"audio/x-opus+ogg": "audio/ogg",
	"audio/x-vorbis+ogg": "audio/ogg",
	"audio/x-speex+ogg": "audio/ogg",
	"application/ogg": "audio/ogg",
};

const AUDIO_EXT_BY_MIME: Readonly<Record<string, string>> = {
	"audio/mpeg": "mp3",
	"audio/wav": "wav",
	"audio/mp4": "m4a",
	"audio/ogg": "ogg",
	"audio/webm": "webm",
	"audio/aac": "aac",
	"audio/flac": "flac",
};

const LIBRARY_AUDIO_MAGIC_CANDIDATES = [
	"audio/mpeg",
	"audio/wav",
	"audio/ogg",
	"audio/mp4",
	"audio/webm",
	"audio/aac",
] as const;

export function normalizeLibraryAudioMime(raw: string): string {
	const normalized = normalizeMediaType(raw);
	return AUDIO_MIME_ALIASES[normalized] ?? normalized;
}

export function resolveAudioFileExtension(
	contentType: string | null | undefined,
): string {
	if (!contentType) return "mp3";
	const normalized = normalizeLibraryAudioMime(contentType);
	return AUDIO_EXT_BY_MIME[normalized] ?? "mp3";
}

/**
 * Kiểm tra chữ ký nhị phân (magic bytes) chặt bằng `matchesLibraryAudioMagic`
 * (chặn giả mạo 2-byte `0xFF 0xE*`, HTML/JSON/PNG/HEIC) + signature FLAC `fLaC`.
 */
export function detectAllowedLibraryAudioMime(
	head: Uint8Array,
	totalSize?: number,
): string | null {
	if (head.length < 4) return null;
	for (const candidate of LIBRARY_AUDIO_MAGIC_CANDIDATES) {
		if (matchesLibraryAudioMagic(candidate, head, totalSize)) {
			return candidate;
		}
	}
	// FLAC ("fLaC")
	if (
		head[0] === 0x66 &&
		head[1] === 0x4c &&
		head[2] === 0x61 &&
		head[3] === 0x43
	) {
		return "audio/flac";
	}
	return null;
}

/** Check GIF87a / GIF89a 6-byte file header signature. */
function isGifMagic(head: Uint8Array): boolean {
	if (head.length < 6) return false;
	return (
		head[0] === 0x47 && // G
		head[1] === 0x49 && // I
		head[2] === 0x46 && // F
		head[3] === 0x38 && // 8
		(head[4] === 0x37 || head[4] === 0x39) && // 7 or 9
		head[5] === 0x61 // a
	);
}

/**
 * Sniff actual image format from downloaded bytes among allowlisted safe raster types
 * (PNG, JPEG, WEBP, GIF). Rejects HTML/SVG/unknown payloads even if headers claim image/*.
 */
function detectAllowedLibraryImageMime(head: Uint8Array): string | null {
	for (const candidate of ALLOWED_LIBRARY_IMAGE_MIMES) {
		if (matchesVocabImageMagic(candidate, head)) {
			return candidate;
		}
	}
	if (isGifMagic(head)) {
		return "image/gif";
	}
	return null;
}

function sleepMs(ms: number): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, ms);
	});
}

function buildRangeNotSatisfiableResponse(
	totalLength: number,
	csp: string,
	includeCoop = false,
): Response {
	const headers: Record<string, string> = {
		"Content-Range": `bytes */${totalLength}`,
		"Accept-Ranges": "bytes",
		"X-Content-Type-Options": "nosniff",
		"Content-Security-Policy": csp,
	};
	if (includeCoop) {
		headers["Cross-Origin-Opener-Policy"] = "same-origin";
	}
	return new Response(null, { status: 416, headers });
}

async function fetchAllowlistedHop(opts: {
	startUrl: string;
	doFetch: typeof fetch;
	deadlineMs: number;
}): Promise<
	| { kind: "ok"; response: Response }
	| { kind: "retryable_status"; response: Response }
	| { kind: "terminal" }
> {
	let currentUrl = opts.startUrl;
	for (let hop = 0; hop <= MAX_MEDIA_REDIRECT_HOPS; hop++) {
		const remainingMs = opts.deadlineMs - Date.now();
		if (remainingMs <= 0) {
			return { kind: "terminal" };
		}
		const res = await opts.doFetch(currentUrl, {
			method: "GET",
			redirect: "manual",
			signal: AbortSignal.timeout(remainingMs),
		});
		if (res.status >= 300 && res.status < 400) {
			await res.body?.cancel().catch(() => undefined);
			const location = res.headers.get("location");
			if (!location || hop === MAX_MEDIA_REDIRECT_HOPS) {
				return { kind: "terminal" };
			}
			const nextUrl = new URL(location, currentUrl);
			if (
				nextUrl.protocol !== "https:" ||
				!ALLOWED_LIBRARY_MEDIA_REDIRECT_HOSTS[nextUrl.hostname]
			) {
				return { kind: "terminal" };
			}
			currentUrl = nextUrl.toString();
			continue;
		}
		if (res.status >= 500 && res.status < 600) {
			return { kind: "retryable_status", response: res };
		}
		if (!res.ok) {
			await res.body?.cancel().catch(() => undefined);
			return { kind: "terminal" };
		}
		if (res.url) {
			try {
				const finalUrl = new URL(res.url);
				if (
					finalUrl.protocol !== "https:" ||
					!ALLOWED_LIBRARY_MEDIA_REDIRECT_HOSTS[finalUrl.hostname]
				) {
					await res.body?.cancel().catch(() => undefined);
					return { kind: "terminal" };
				}
			} catch {
				await res.body?.cancel().catch(() => undefined);
				return { kind: "terminal" };
			}
		}
		return { kind: "ok", response: res };
	}
	return { kind: "terminal" };
}

export async function proxyAllowedLibraryMedia(opts: {
	url: string;
	kind: "audio" | "image";
	notFoundCode: string;
	maxBytes?: number;
	fetchImpl?: typeof fetch;
	rangeHeader?: string | null;
	cacheControl?: string;
}): Promise<Response> {
	const notFound = () =>
		Response.json(
			{
				error: opts.kind === "audio" ? "audio not found" : "image not found",
				code: opts.notFoundCode,
			},
			{ status: 404 },
		);

	let parsedOrigin: URL;
	try {
		parsedOrigin = new URL(opts.url);
	} catch {
		return notFound();
	}

	if (
		parsedOrigin.protocol !== "https:" ||
		!ALLOWED_LIBRARY_MEDIA_ORIGIN_HOSTS[parsedOrigin.hostname]
	) {
		return notFound();
	}

	const maxBytes =
		opts.maxBytes ??
		(opts.kind === "audio" ? LIBRARY_AUDIO_MAX_BYTES : VOCAB_IMAGE_MAX_BYTES);
	const doFetch = opts.fetchImpl ?? fetch;
	const deadlineMs = Date.now() + LIBRARY_MEDIA_TIMEOUT_MS;

	try {
		const startUrl = parsedOrigin.toString();
		let response: Response | null = null;

		for (let attempt = 0; attempt < 2; attempt++) {
			try {
				const hopResult = await fetchAllowlistedHop({
					startUrl,
					doFetch,
					deadlineMs,
				});
				if (hopResult.kind === "ok") {
					response = hopResult.response;
					break;
				}
				if (hopResult.kind === "retryable_status") {
					await hopResult.response.body?.cancel().catch(() => undefined);
					if (attempt === 0 && deadlineMs - Date.now() > 500) {
						await sleepMs(LIBRARY_MEDIA_RETRY_DELAY_MS);
						continue;
					}
					return notFound();
				}
				return notFound();
			} catch {
				if (attempt === 0 && deadlineMs - Date.now() > 500) {
					await sleepMs(LIBRARY_MEDIA_RETRY_DELAY_MS);
					continue;
				}
				return notFound();
			}
		}

		if (!response) {
			return notFound();
		}

		const rawContentType = response.headers.get("content-type") ?? "";
		const normalizedContentType = normalizeMediaType(rawContentType);
		const mimeType =
			opts.kind === "audio"
				? normalizeLibraryAudioMime(rawContentType)
				: (normalizeVocabImageMimeType(rawContentType) ??
					(normalizedContentType === "image/gif" ? "image/gif" : ""));

		if (
			opts.kind === "audio"
				? !mimeType.startsWith("audio/") || mimeType.length <= "audio/".length
				: !mimeType
		) {
			await response.body?.cancel().catch(() => undefined);
			return notFound();
		}

		const contentLengthHeader = response.headers.get("content-length");
		if (contentLengthHeader) {
			const declaredBytes = Number.parseInt(contentLengthHeader, 10);
			if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
				await response.body?.cancel().catch(() => undefined);
				return notFound();
			}
		}

		const buffer = await response.arrayBuffer();
		if (buffer.byteLength === 0 || buffer.byteLength > maxBytes) {
			return notFound();
		}

		let resolvedContentType =
			opts.kind === "audio" ? mimeType || "audio/mpeg" : mimeType;
		const headBytes = new Uint8Array(
			buffer.slice(0, Math.min(64, buffer.byteLength)),
		);
		if (opts.kind === "audio") {
			const detectedAudioMime = detectAllowedLibraryAudioMime(
				headBytes,
				buffer.byteLength,
			);
			if (!detectedAudioMime) {
				return notFound();
			}
			resolvedContentType = detectedAudioMime;
		} else {
			const detectedImageMime = detectAllowedLibraryImageMime(headBytes);
			if (!detectedImageMime) {
				return notFound();
			}
			// Upstream CDN (e.g. Mochi) sometimes serves JPEG/GIF bytes with image/png header.
			// Override Content-Type to match real bytes so X-Content-Type-Options: nosniff displays cleanly.
			resolvedContentType = detectedImageMime;
		}

		const baseHeaders: Record<string, string> = {
			"Content-Type": resolvedContentType,
			"Cache-Control": opts.cacheControl ?? "private, max-age=86400",
			"X-Content-Type-Options": "nosniff",
			"Content-Security-Policy": "sandbox",
		};

		if (opts.kind === "audio") {
			baseHeaders["Accept-Ranges"] = "bytes";
			const rawRange = opts.rangeHeader?.trim();
			if (rawRange) {
				const parsed = parseByteRange(rawRange, buffer.byteLength);
				if (!parsed) {
					return buildRangeNotSatisfiableResponse(buffer.byteLength, "sandbox");
				}
				const slice = buffer.slice(parsed.start, parsed.end + 1);
				return new Response(slice, {
					status: 206,
					headers: {
						...baseHeaders,
						"Content-Length": String(slice.byteLength),
						"Content-Range": `bytes ${parsed.start}-${parsed.end}/${buffer.byteLength}`,
					},
				});
			}
		}

		return new Response(buffer, {
			status: 200,
			headers: {
				...baseHeaders,
				"Content-Length": String(buffer.byteLength),
			},
		});
	} catch {
		return notFound();
	}
}

async function readStreamBytes(
	body: ReadableStream<Uint8Array>,
): Promise<Uint8Array> {
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		if (value) {
			chunks.push(value);
			total += value.byteLength;
		}
	}
	const combined = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		combined.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return combined;
}

function buildAudioRangeResponseFromObject(
	object: StoredMedia,
	word: string,
	parsed: { start: number; end: number },
): Promise<Response> | Response {
	const normalizedMime =
		normalizeLibraryAudioMime(object.contentType) || object.contentType;
	const mediaName = `${word}.${resolveAudioFileExtension(normalizedMime)}`;
	const effectiveEnd = Math.min(parsed.end, object.size - 1);
	const effectiveLength = effectiveEnd - parsed.start + 1;

	if (object.range) {
		if (
			object.range.offset === parsed.start &&
			object.range.length === effectiveLength
		) {
			return mediaObjectResponse(
				object,
				{ mediaType: normalizedMime, mediaName },
				{
					status: 206,
					acceptRanges: true,
					contentRange: `bytes ${parsed.start}-${effectiveEnd}/${object.size}`,
					contentLength: effectiveLength,
				},
			);
		}
		return object.body
			.cancel()
			.catch(() => undefined)
			.then(() =>
				buildRangeNotSatisfiableResponse(
					object.size,
					"default-src 'none'; sandbox",
					true,
				),
			);
	}

	// Fallback cho MediaStore tối giản không cài range slicing ở tầng storage
	if (object.size <= LIBRARY_AUDIO_MAX_BYTES) {
		return readStreamBytes(object.body).then((bytes) => {
			const slice = bytes.subarray(parsed.start, effectiveEnd + 1);
			const sliceObject: StoredMedia = {
				body: new ReadableStream({
					start(controller) {
						controller.enqueue(slice);
						controller.close();
					},
				}),
				contentType: normalizedMime,
				size: object.size,
				range: { offset: parsed.start, length: slice.byteLength },
			};
			return mediaObjectResponse(
				sliceObject,
				{ mediaType: normalizedMime, mediaName },
				{
					status: 206,
					acceptRanges: true,
					contentRange: `bytes ${parsed.start}-${effectiveEnd}/${object.size}`,
					contentLength: slice.byteLength,
				},
			);
		});
	}

	return mediaObjectResponse(
		object,
		{ mediaType: normalizedMime, mediaName },
		{ status: 200, acceptRanges: true },
	);
}

/**
 * Phục vụ audio từ vựng lưu trong R2/MediaStore với đầy đủ `Accept-Ranges: bytes`,
 * HTTP 206 Partial Content / 416 Range Not Satisfiable và đuôi file theo MIME.
 */
export async function serveStoredVocabAudio(opts: {
	store: MediaStore;
	key: string;
	word: string;
	notFoundCode: string;
	rangeHeader?: string | null;
}): Promise<Response> {
	const audioNotFound = () =>
		Response.json(
			{ error: "audio not found", code: opts.notFoundCode },
			{ status: 404 },
		);

	const rawRange = opts.rangeHeader?.trim();
	if (rawRange) {
		if (opts.store.head) {
			const head = await opts.store.head(opts.key);
			if (!head) {
				return audioNotFound();
			}
			const parsed = parseByteRange(rawRange, head.size);
			if (!parsed) {
				return buildRangeNotSatisfiableResponse(
					head.size,
					"default-src 'none'; sandbox",
					true,
				);
			}
			const requestedLength = parsed.end - parsed.start + 1;
			const object = await opts.store.get(opts.key, {
				offset: parsed.start,
				length: requestedLength,
			});
			if (!object) {
				return audioNotFound();
			}
			if (parsed.start >= object.size) {
				await object.body.cancel().catch(() => undefined);
				return buildRangeNotSatisfiableResponse(
					object.size,
					"default-src 'none'; sandbox",
					true,
				);
			}
			return buildAudioRangeResponseFromObject(object, opts.word, parsed);
		}

		const full = await opts.store.get(opts.key);
		if (!full) {
			return audioNotFound();
		}
		const parsed = parseByteRange(rawRange, full.size);
		if (!parsed) {
			await full.body.cancel().catch(() => undefined);
			return buildRangeNotSatisfiableResponse(
				full.size,
				"default-src 'none'; sandbox",
				true,
			);
		}
		await full.body.cancel().catch(() => undefined);
		const requestedLength = parsed.end - parsed.start + 1;
		const ranged = await opts.store.get(opts.key, {
			offset: parsed.start,
			length: requestedLength,
		});
		if (!ranged) {
			return audioNotFound();
		}
		if (parsed.start >= ranged.size) {
			await ranged.body.cancel().catch(() => undefined);
			return buildRangeNotSatisfiableResponse(
				ranged.size,
				"default-src 'none'; sandbox",
				true,
			);
		}
		return buildAudioRangeResponseFromObject(ranged, opts.word, parsed);
	}

	const object = await opts.store.get(opts.key);
	if (!object) {
		return audioNotFound();
	}
	const mediaType =
		normalizeLibraryAudioMime(object.contentType) || object.contentType;
	const mediaName = `${opts.word}.${resolveAudioFileExtension(mediaType)}`;
	return mediaObjectResponse(
		object,
		{ mediaType, mediaName },
		{ status: 200, acceptRanges: true },
	);
}

const MAX_MEDIA_REF_CHUNK = 50;
const MAX_MEDIA_DELETE_CONCURRENCY = 10;

async function deleteUnreferencedColumnKeys(
	db: Db,
	store: MediaStore,
	column: typeof vocabWord.audioKey | typeof vocabWord.imageKey,
	rawKeys: readonly (string | null | undefined)[] | undefined,
): Promise<void> {
	const uniqueKeys = [
		...new Set(
			(rawKeys ?? []).filter(
				(k): k is string => typeof k === "string" && k.trim().length > 0,
			),
		),
	];
	if (uniqueKeys.length === 0) return;

	const referenced = new Set<string>();
	for (let i = 0; i < uniqueKeys.length; i += MAX_MEDIA_REF_CHUNK) {
		const chunk = uniqueKeys.slice(i, i + MAX_MEDIA_REF_CHUNK);
		const rows = await db
			.selectDistinct({ key: column })
			.from(vocabWord)
			.where(inArray(column, chunk));
		for (const row of rows) {
			if (typeof row.key === "string" && row.key.length > 0) {
				referenced.add(row.key);
			}
		}
	}

	const toDelete = uniqueKeys.filter((k) => !referenced.has(k));
	for (let i = 0; i < toDelete.length; i += MAX_MEDIA_DELETE_CONCURRENCY) {
		const batch = toDelete.slice(i, i + MAX_MEDIA_DELETE_CONCURRENCY);
		await Promise.allSettled(
			batch.map((key) =>
				Promise.resolve()
					.then(() => store.delete(key))
					.catch(() => undefined),
			),
		);
	}
}

/**
 * Xoá các object R2 (`audioKey` / `imageKey`) chỉ khi không còn bản ghi `vocab_word`
 * nào khác (ví dụ từ các bộ từ đã clone) còn tham chiếu tới key đó.
 * Best-effort post-commit GC: truy vấn theo chunk <= 50 (D1-safe) và không làm fail request.
 */
export async function deleteUnreferencedVocabMediaKeys(
	db: Db,
	store: MediaStore | undefined,
	keys: {
		audioKeys?: readonly (string | null | undefined)[];
		imageKeys?: readonly (string | null | undefined)[];
	},
): Promise<void> {
	if (!store) return;

	try {
		await deleteUnreferencedColumnKeys(
			db,
			store,
			vocabWord.audioKey,
			keys.audioKeys,
		);
		await deleteUnreferencedColumnKeys(
			db,
			store,
			vocabWord.imageKey,
			keys.imageKeys,
		);
	} catch {
		// Best-effort post-commit R2 cleanup; never reject committed deck/word mutations.
	}
}

/**
 * Tìm `audioKey` VieNeu cùng `orgId` và cùng `voiceSlug` cho văn bản đã sanitize
 * để tái sử dụng không tốn token. Chỉ chọn key khớp `isVieneuAudioKey(k, voiceSlug)`
 * và xác minh tồn tại trên R2 qua `store.head` (nếu có) để tránh TOCTOU sau GC.
 */
export async function findReusableOrgVieneuAudioKey(
	db: Db,
	store: MediaStore,
	params: {
		orgId: string;
		voiceSlug: string;
		spokenText: string;
		excludeWordId?: string;
		excludeWordIds?: readonly string[];
	},
): Promise<string | null> {
	const spokenLower = params.spokenText.trim().toLocaleLowerCase("en");
	if (!spokenLower) return null;

	const normalizedSlug = normalizeVieneuVoiceSlug(params.voiceSlug);
	const orgPrefix = `vocab/${params.orgId}/`;
	const voiceMarker = `/vieneu-${normalizedSlug}-`;
	// Dùng instr(...) thay vì LIKE: Cloudflare D1 siết trần
	// SQLITE_MAX_LIKE_PATTERN_LENGTH = 50 bytes (orgId UUID 36 ký tự làm pattern
	// dài >= 61 bytes gây lỗi 500 LIKE pattern too complex), đồng thời khớp literal %/_.
	const conditions = [
		eq(vocabDeck.orgId, params.orgId),
		isNotNull(vocabWord.audioKey),
		sql`instr(${vocabWord.audioKey}, ${orgPrefix}) = 1`,
		sql`instr(lower(${vocabWord.audioKey}), ${voiceMarker}) > 0`,
	];
	const excludedIds = [
		...new Set(
			[
				...(params.excludeWordId ? [params.excludeWordId] : []),
				...(params.excludeWordIds ?? []),
			].filter((id) => id.trim().length > 0),
		),
	];
	if (excludedIds.length === 1 && excludedIds[0]) {
		conditions.push(ne(vocabWord.id, excludedIds[0]));
	} else if (excludedIds.length > 1) {
		conditions.push(notInArray(vocabWord.id, excludedIds));
	}

	const candidates = await db
		.select({
			word: vocabWord.word,
			audioKey: vocabWord.audioKey,
		})
		.from(vocabWord)
		.innerJoin(vocabDeck, eq(vocabWord.deckId, vocabDeck.id))
		.where(and(...conditions))
		.orderBy(desc(vocabWord.updatedAt), asc(vocabWord.id));

	const checkedKeys = new Set<string>();
	for (const row of candidates) {
		const candidateKey = row.audioKey?.trim() ?? "";
		if (!candidateKey || checkedKeys.has(candidateKey)) continue;
		if (!isVieneuAudioKey(candidateKey, normalizedSlug)) continue;
		if (
			sanitizeVocabSpeechText(row.word).toLocaleLowerCase("en") !== spokenLower
		) {
			continue;
		}
		checkedKeys.add(candidateKey);
		if (store.head) {
			const meta = await store.head(candidateKey).catch(() => null);
			if (!meta || meta.size <= 0) {
				continue;
			}
		}
		return candidateKey;
	}
	return null;
}
