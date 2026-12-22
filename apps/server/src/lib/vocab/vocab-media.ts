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
import type { MediaStore } from "../media-store";

const ALLOWED_LIBRARY_MEDIA_ORIGIN_HOSTS: Record<string, true> = {
	"mochien3.1-api.mochidemy.com": true,
};

const ALLOWED_LIBRARY_MEDIA_REDIRECT_HOSTS: Record<string, true> = {
	"mochien3.1-api.mochidemy.com": true,
	"mochien-server.mochidemy.com": true,
};

const LIBRARY_MEDIA_TIMEOUT_MS = 10_000;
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

export async function proxyAllowedLibraryMedia(opts: {
	url: string;
	kind: "audio" | "image";
	notFoundCode: string;
	maxBytes?: number;
	fetchImpl?: typeof fetch;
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

	try {
		let currentUrl = parsedOrigin.toString();
		let response: Response | null = null;

		for (let hop = 0; hop <= MAX_MEDIA_REDIRECT_HOPS; hop++) {
			const res = await doFetch(currentUrl, {
				method: "GET",
				redirect: "manual",
				signal: AbortSignal.timeout(LIBRARY_MEDIA_TIMEOUT_MS),
			});
			if (res.status >= 300 && res.status < 400) {
				await res.body?.cancel().catch(() => undefined);
				const location = res.headers.get("location");
				if (!location || hop === MAX_MEDIA_REDIRECT_HOPS) {
					return notFound();
				}
				const nextUrl = new URL(location, currentUrl);
				if (
					nextUrl.protocol !== "https:" ||
					!ALLOWED_LIBRARY_MEDIA_REDIRECT_HOSTS[nextUrl.hostname]
				) {
					return notFound();
				}
				currentUrl = nextUrl.toString();
				continue;
			}
			response = res;
			break;
		}

		if (!response?.ok) {
			await response?.body?.cancel().catch(() => undefined);
			return notFound();
		}
		if (response.url) {
			try {
				const finalUrl = new URL(response.url);
				if (
					finalUrl.protocol !== "https:" ||
					!ALLOWED_LIBRARY_MEDIA_REDIRECT_HOSTS[finalUrl.hostname]
				) {
					await response.body?.cancel().catch(() => undefined);
					return notFound();
				}
			} catch {
				await response.body?.cancel().catch(() => undefined);
				return notFound();
			}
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

		return new Response(buffer, {
			status: 200,
			headers: {
				"Content-Type": resolvedContentType,
				"Content-Length": String(buffer.byteLength),
				"Cache-Control": "private, max-age=86400",
				"X-Content-Type-Options": "nosniff",
				"Content-Security-Policy": "sandbox",
			},
		});
	} catch {
		return notFound();
	}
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
