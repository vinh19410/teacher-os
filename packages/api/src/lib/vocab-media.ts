import {
	MATERIAL_MAGIC_PEEK_BYTES,
	matchesMaterialMagic,
} from "../material-contracts";
import { normalizeMediaType, sanitizeMediaFileName } from "./quiz-media";

export const VOCAB_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const VOCAB_IMAGE_MAGIC_PEEK_BYTES = MATERIAL_MAGIC_PEEK_BYTES;

export const VOCAB_IMAGE_MIME = {
	"image/png": "PNG",
	"image/jpeg": "JPG",
	"image/webp": "WEBP",
} as const;

export type VocabImageMime = keyof typeof VOCAB_IMAGE_MIME;

const VOCAB_IMAGE_EXTENSION_TYPES: Readonly<Record<string, VocabImageMime>> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	webp: "image/webp",
};

const VOCAB_IMAGE_MIME_ALIASES: Readonly<Record<string, VocabImageMime>> = {
	"image/jpg": "image/jpeg",
	"image/pjpeg": "image/jpeg",
	"image/x-png": "image/png",
};

function imageExtensionMime(fileName: string): VocabImageMime | null {
	const clean = sanitizeMediaFileName(fileName);
	if (!clean || clean.startsWith(".")) return null;
	const dot = clean.lastIndexOf(".");
	if (dot <= 0 || dot === clean.length - 1) return null;
	const ext = clean.slice(dot + 1).toLowerCase();
	return Object.hasOwn(VOCAB_IMAGE_EXTENSION_TYPES, ext)
		? (VOCAB_IMAGE_EXTENSION_TYPES[ext] ?? null)
		: null;
}

/**
 * Chuẩn hoá Content-Type ảnh từ vựng (`image/jpg`/`image/pjpeg` → `image/jpeg`,
 * `image/x-png` → `image/png`) và kiểm tra nằm trong allowlist PNG/JPEG/WEBP.
 */
export function normalizeVocabImageMimeType(
	raw: string,
): VocabImageMime | null {
	const normalized = normalizeMediaType(raw);
	const canonical = Object.hasOwn(VOCAB_IMAGE_MIME_ALIASES, normalized)
		? (VOCAB_IMAGE_MIME_ALIASES[normalized] ?? normalized)
		: normalized;
	return Object.hasOwn(VOCAB_IMAGE_MIME, canonical)
		? (canonical as VocabImageMime)
		: null;
}

/**
 * Resolver MIME ảnh từ vựng dùng chung client/server: yêu cầu tên file hợp lệ
 * (`.png`, `.jpg`, `.jpeg`, `.webp`), và khi trình duyệt có `browserType` khác
 * rỗng/`application/octet-stream` thì bắt buộc khớp đúng loại ảnh của đuôi file.
 */
export function resolveVocabImageMimeType(
	fileName: string,
	browserType: string,
): VocabImageMime | null {
	const extMime = imageExtensionMime(fileName);
	if (!extMime) return null;
	const normalized = normalizeMediaType(browserType);
	if (normalized === "" || normalized === "application/octet-stream") {
		return extMime;
	}
	const canonical = normalizeVocabImageMimeType(normalized);
	return canonical === extMime ? canonical : null;
}

/** Kiểm tra tên file có phần thân và đuôi khớp đúng MIME ảnh đã chuẩn hoá. */
export function vocabImageExtensionMatches(
	fileName: string,
	mimeType: string,
): boolean {
	const canonical = normalizeVocabImageMimeType(mimeType);
	return canonical !== null && imageExtensionMime(fileName) === canonical;
}

/** Xác thực chữ ký nhị phân đầu file PNG/JPEG/WEBP (tái dùng matchesMaterialMagic). */
export function matchesVocabImageMagic(
	mimeType: string,
	head: Uint8Array,
): boolean {
	const canonical = normalizeVocabImageMimeType(mimeType);
	if (!canonical) return false;
	return matchesMaterialMagic(canonical, head);
}
