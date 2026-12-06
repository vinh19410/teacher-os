import { LIBRARY_AUDIO_MAX_BYTES } from "@teacher-os/api/contracts";
import { normalizeMediaType } from "@teacher-os/api/lib/quiz-media";
import {
	matchesVocabImageMagic,
	normalizeVocabImageMimeType,
	VOCAB_IMAGE_MAX_BYTES,
} from "@teacher-os/api/lib/vocab-media";
import { vocabWord } from "@teacher-os/db/schema/index";
import { eq } from "drizzle-orm";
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
				? normalizedContentType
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
		if (opts.kind === "image") {
			const detectedImageMime = detectAllowedLibraryImageMime(
				new Uint8Array(buffer.slice(0, Math.min(64, buffer.byteLength))),
			);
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

/**
 * Xoá các object R2 (`audioKey` / `imageKey`) chỉ khi không còn bản ghi `vocab_word`
 * nào khác (ví dụ từ các bộ từ đã clone) còn tham chiếu tới key đó.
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

	const uniqueAudioKeys = [
		...new Set(
			(keys.audioKeys ?? []).filter(
				(k): k is string => typeof k === "string" && k.trim().length > 0,
			),
		),
	];
	for (const key of uniqueAudioKeys) {
		const [stillReferenced] = await db
			.select({ id: vocabWord.id })
			.from(vocabWord)
			.where(eq(vocabWord.audioKey, key))
			.limit(1);
		if (!stillReferenced) {
			await store.delete(key).catch(() => undefined);
		}
	}

	const uniqueImageKeys = [
		...new Set(
			(keys.imageKeys ?? []).filter(
				(k): k is string => typeof k === "string" && k.trim().length > 0,
			),
		),
	];
	for (const key of uniqueImageKeys) {
		const [stillReferenced] = await db
			.select({ id: vocabWord.id })
			.from(vocabWord)
			.where(eq(vocabWord.imageKey, key))
			.limit(1);
		if (!stillReferenced) {
			await store.delete(key).catch(() => undefined);
		}
	}
}
